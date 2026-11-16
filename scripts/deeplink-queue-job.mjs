import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {createDeepLinks, eligibleUrl, DAILY_CAP} from '../lib/deeplink-creator.mjs';
import {unknownQueueRow} from '../lib/unknown-link-ingest.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {decideBudget, readRowsToday} from './d1-budget-guard.mjs';

const STATE = 'state/out/deeplinks-state.json', ROUTES = 'state/out/deeplink-routes.json';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const held = reason => ({status: 'HELD', reason, scanned: 0, created: 0});
function productURL(raw) {
 try {
  const row = unknownQueueRow({url: raw}, 0), eligible = eligibleUrl(row.product_url);
  return eligible.ok ? {url: eligible.url, platform: row.platform} : null;
 } catch { return null; }
}
function validLink(url, aff_link) {
 const product = productURL(url);
 return product?.url === url && guardRecord({platform: product.platform, product_url: url, aff_link}).status === 'AVAILABLE';
}
async function optional(file) {
 try { return JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw Error('DEEPLINK_STATE_INVALID'); }
}
async function save(file, value) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(value, null, 1) + '\n');
 await rename(file + '.tmp', file);
}

// Provider receipts authorize exact destinations only. The resolver still verifies
// the final marketplace redirect and tracking before returning a /go purchase link.
export async function readDeeplinkRoutes({routesFile = ROUTES} = {}) {
 const routes = await optional(routesFile) ?? {};
 if (!object(routes)) throw Error('DEEPLINK_ROUTES_INVALID');
 return Object.entries(routes).filter(([url, link]) => validLink(url, link)).map(([url, aff_link]) =>
  ({url, aff_link, verified: true, source: 'ACCESSTRADE_PRODUCT_LINK_API', fixtureOnly: false}));
}

export async function runDeeplinkQueue({execute = false, query, transport, env = process.env, fetchImpl = globalThis.fetch,
 now = Date.now(), rowsToday, stateFile = STATE, routesFile = ROUTES} = {}) {
 if (!execute) return {status: 'DRY_RUN', scanned: 0, created: 0};
 if (!query) return held('D1_CONFIG_REQUIRED');
 if (!transport && !env.ACCESSTRADE_API_TOKEN) return held('ISSUER_CONFIG_REQUIRED');
 if (env.JAYT_CLOUD_FEED_ENABLED !== 'true') return held('KILL_SWITCH_OFF');
 rowsToday ??= await readRowsToday({fetchImpl, token: env.CLOUDFLARE_API_TOKEN,
  accountId: env.CLOUDFLARE_ACCOUNT_ID, now: new Date(now)});
 const decision = decideBudget({enabled: env.JAYT_CLOUD_FEED_ENABLED, rowsToday, estimate: 20000,
  hourUtc: new Date(now).getUTCHours()});
 if (!decision.run_live) return held(decision.reason);
 let state, routes;
 try {
  state = await optional(stateFile);
  routes = await optional(routesFile) ?? {};
  if (!object(routes) || state !== undefined && (!object(state) || !Number.isSafeInteger(state.day) ||
    !Number.isSafeInteger(state.count) || state.count < 0 || state.count > DAILY_CAP || !object(state.done)))
   return held('DEEPLINK_STATE_INVALID');
  // Refuse corrupt private artifacts rather than reset today's cap or lose routes.
  if (![...Object.entries(routes), ...Object.entries(state?.done ?? {})].every(([url, link]) => validLink(url, link)))
   return held('DEEPLINK_STATE_INVALID');
 } catch { return held('DEEPLINK_STATE_INVALID'); }
 const day = new Date(now).toISOString().slice(0, 10);
 let selected;
 try {
  const checkedQuery = async (sql, params) => {
   const result = await query(sql, params);
   if (!object(result) || result.success === false || !Array.isArray(result.results)) throw Error('D1_QUERY_FAILED');
   return result;
  };
  await checkedQuery(`INSERT INTO unknown_link_budget(day, rows_read, reserved_rows, expires_at) VALUES(?, ?, 0, ?)
 ON CONFLICT(day) DO UPDATE SET rows_read = max(rows_read, excluded.rows_read), expires_at = excluded.expires_at`, [day, rowsToday, now + 3600000]);
  const reservation = await checkedQuery(`UPDATE unknown_link_budget SET reserved_rows = reserved_rows + 20000
 WHERE day = ? AND rows_read + reserved_rows + 20000 <= 3000000 RETURNING day`, [day]);
  if (!reservation.results.length) return held('DAILY_BUDGET');
  // Unlike the price collector, read checked rows too: it runs immediately before
  // this job and has already advanced last_checked_at for today's products.
  selected = await checkedQuery('SELECT product_url FROM unknown_link_queue ORDER BY last_checked_at, last_queued_at LIMIT 500', []);
 } catch { return held('D1_QUERY_FAILED'); }
 const rows = (selected.results ?? []).slice(0, DAILY_CAP);
 const urls = [...new Set(rows.map(row => productURL(row?.product_url)?.url).filter(Boolean))];
 const issue = transport ?? (async body => {
  const response = await fetchImpl('https://api.accesstrade.vn/v1/product_link/create', {method: 'POST', redirect: 'error',
   headers: {'Content-Type': 'application/json', Authorization: 'token ' + env.ACCESSTRADE_API_TOKEN},
   body: JSON.stringify(body), signal: AbortSignal.timeout(10000)});
  return {status: response.status, json: await response.json()};
 });
 const previousCount = state?.day === Math.floor((now + 7 * 3600000) / 86400000) ? state.count : 0;
 const result = await createDeepLinks(urls, state, {now, transport: async body => {
  try {
   const response = await issue(body);
   if (response?.status !== 200) return response;
   const links = response.json?.data?.success_link;
   return {status: 200, json: {data: {success_link: Array.isArray(links) ? links.filter(row =>
    body.urls.includes(row?.url_origin ?? row?.url) && validLink(row.url_origin ?? row.url, row.aff_link)) : links}}};
  } catch { return {status: 0}; }
 }});
 // State first: an interrupted route write is repaired from done next run without
 // spending the API quota again. Persist only canonical product URLs, never logs.
 await save(stateFile, result.state);
 await save(routesFile, {...routes, ...result.state.done});
 return {status: 'READY', scanned: rows.length, created: result.createdToday - previousCount,
  createdToday: result.createdToday, held: result.held};
}
