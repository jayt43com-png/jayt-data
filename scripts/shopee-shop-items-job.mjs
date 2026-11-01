import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {fetchDealPages, readToken, parseSourceUpdatedAt, MAX_SOURCE_AGE_MS, ORIGIN} from './deal-feed-job.mjs';
import {d1Client} from './price-feed-job.mjs';

export const DEFAULT_MAX_PAGES = 20;
export const MAX_SELECTED = 5000;
const iso = value => new Date(value).toISOString();
function need(condition, code) { if (!condition) throw Error(code); }
function positive(value) { return Number.isSafeInteger(value) && value > 0; }
function plain(value) { return typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000) : ''; }
function shopId(value) {
 if (typeof value === 'number' && !positive(value)) return null;
 const id = String(value ?? '');
 return /^[1-9]\d{0,29}$/.test(id) ? id : null;
}
// The datafeed leaves shop_id empty; its url is shopee.vn/product/<shop>/<item>.
function feedShopId(x) {
 const direct = shopId(x?.shop_id);
 if (direct) return direct;
 const m = /^https:\/\/shopee\.vn\/product\/(\d+)\/\d+(?:[/?#]|$)/.exec(String(x?.url ?? ''));
 return m ? shopId(m[1]) : null;
}
function https(value) {
 try {
  if (typeof value !== 'string') return null;
  const u = new URL(value);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null;
 } catch { return null; }
}

// Shopee's price is the selling price. discount=0/rate=1 and empty cate do
// not describe a sale; this catalog never invents a list price or a % saving.
export function parseShopItem(x, shops, observedAt, now) {
 const shop_id = feedShopId(x);
 if (!shop_id || !shops.has(shop_id)) return {held: 'SHOP_NOT_TARGETED'};
 if (x.domain !== 'shopee.vn') return {held: 'DOMAIN_MISMATCH'};
 const product_id = typeof x.product_id === 'string' || positive(x.product_id) ? String(x.product_id).trim() : '';
 if (!product_id || product_id.length > 200) return {held: 'PRODUCT_ID_INVALID'};
 const name = plain(x.name), shop_name = plain(x.shop_name);
 if (!name || !shop_name) return {held: 'NAME_REQUIRED'};
 const price_vnd = typeof x.price === 'number' || (typeof x.price === 'string' && /^[1-9]\d*$/.test(x.price)) ? Number(x.price) : null;
 if (!positive(price_vnd)) return {held: 'PRICE_INVALID'};
 // The shared parser validates the calendar; also reject overflowing clocks.
 const clock = String(x.update_time ?? '').match(/T(\d{2}):(\d{2}):(\d{2})$/);
 const updated = parseSourceUpdatedAt(x.update_time), observed = Date.parse(observedAt);
 if (updated === null || (clock && (Number(clock[1]) > 23 || Number(clock[2]) > 59 || Number(clock[3]) > 59))) return {held: 'SOURCE_UPDATED_AT_INVALID'};
 if (updated > observed || updated > now) return {held: 'SOURCE_UPDATED_AT_FUTURE'};
 if (now - updated > MAX_SOURCE_AGE_MS) return {held: 'SOURCE_STALE'};
 const image = https(x.image), source = https(x.url), aff = https(x.aff_link);
 if (!image) return {held: 'IMAGE_INVALID'};
 if (!source || source.hostname !== 'shopee.vn') return {held: 'SOURCE_URL_INVALID'};
 // Real datafeed link has ONE deep_link id. Keep the source link verbatim;
 // never manufacture an affiliate link from the product URL or a coupon.
 if (!aff || aff.hostname !== 'go.isclix.com' || !/^\/deep_link\/[a-z0-9]+$/i.test(aff.pathname) || aff.hash || aff.searchParams.getAll('url').length !== 1 || [...aff.searchParams.keys()].some(k => k !== 'url')) return {held: 'AFFILIATE_LINK_INVALID'};
 const destination = https(aff.searchParams.get('url'));
 if (!destination || destination.hostname !== 'shopee.vn' || destination.href !== source.href) return {held: 'AFFILIATE_DESTINATION_MISMATCH'};
 return {record: {product_id, shop_id, shop_name, name, price_vnd, image: x.image,
  source_url: x.url, affiliate_url: x.aff_link, source_updated_at: iso(updated), observed_at: iso(observed)}};
}

export function collectShopItems(pages, {shops, now}) {
 need(Array.isArray(pages) && pages.length > 0, 'SHOP_ITEMS_EMPTY');
 const records = [], held = [], seen = new Set();
 let total_rows = 0, matched_rows = 0, duplicates = 0;
 for (const p of pages) {
  need(Array.isArray(p.rows) && p.rows.length <= 50, 'PROVIDER_PAGE_LIMIT_VIOLATION');
  const observed = Date.parse(p.evidence?.observed_at);
  const endpoint = ORIGIN + '/v1/datafeeds?domain=shopee.vn&limit=50&page=' + p.page;
  need(positive(p.page) && p.evidence?.endpoint === endpoint && Number.isFinite(observed) && observed <= now && now - observed <= MAX_SOURCE_AGE_MS, 'SHOP_ITEMS_EVIDENCE_INVALID');
  for (const x of p.rows) {
   total_rows++;
   if (!shops.has(feedShopId(x))) continue;
   matched_rows++;
   const q = parseShopItem(x, shops, p.evidence.observed_at, now);
   if (q.held) { held.push({reason: q.held}); continue; }
   const key = q.record.shop_id + '|' + q.record.product_id;
   if (seen.has(key)) { duplicates++; continue; }
   seen.add(key); records.push(q.record);
   need(records.length <= MAX_SELECTED, 'SHOP_ITEMS_SELECTION_OVERFLOW');
  }
 }
 // An unrelated slice can be empty and still advance the cursor. A slice
 // containing target-shop rows but no usable item must be investigated.
 need(matched_rows === 0 || records.length > 0, 'SHOP_ITEMS_NO_SELECTION');
 return {records, held, duplicates, total_rows, matched_rows, observed_at: pages.at(-1).evidence.observed_at};
}

function* batches(records) {
 let batch = [], bytes = 2;
 for (const record of records) {
  const size = Buffer.byteLength(JSON.stringify(record)) + 1;
  need(size <= 48000, 'SHOP_ITEMS_ITEM_TOO_LARGE');
  if (batch.length && (batch.length >= 100 || bytes + size > 48000)) { yield batch; batch = []; bytes = 2; }
  batch.push(record); bytes += size;
 }
 if (batch.length) yield batch;
}

export async function runShopItemsJob(options = {}, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, env = process.env, query: injectedQuery} = {}) {
 try {
  const requested_at = iso(now()), maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  need(positive(maxPages) && maxPages <= 100 && (options.startPage === undefined || (positive(options.startPage) && options.startPage < Number.MAX_SAFE_INTEGER - 100)), 'ARGUMENTS_INVALID');
  need(!(options.execute && options.shopsFile), 'SHOP_ITEMS_OFFLINE_EXECUTE_FORBIDDEN');
  const query = options.shopsFile ? null : injectedQuery || d1Client(env, fetchImpl);
  const ids = options.shopsFile ? JSON.parse(await readFile(options.shopsFile, 'utf8')) : (await query(`SELECT DISTINCT shop_id FROM coupon_feed_shopee
   WHERE merchant = 'shopee' AND scope = 'shop' AND length(trim(code)) > 0
   AND julianday(observed_at) BETWEEN julianday(?) - 3 AND julianday(?)
   AND ((expiry_known = 0 AND expires_at IS NULL) OR julianday(expires_at) > julianday(?))`, [requested_at, requested_at, requested_at])).results.map(r => r.shop_id);
  need(Array.isArray(ids) && ids.every(id => shopId(id)), 'SHOP_ITEMS_SHOPS_INVALID');
  const shops = new Set(ids.map(shopId));
  need(shops.size > 0, 'SHOP_ITEMS_NO_SHOPS');
  const recent = query ? (await query('SELECT * FROM shopee_shop_items_runs ORDER BY rowid DESC LIMIT 1')).results : [];
  const parentRun = recent[0]?.run_id ?? null, startPage = options.startPage ?? recent[0]?.next_page ?? 1;
  let fetched;
  if (options.pagesOverride) fetched = options.pagesOverride;
  else if (options.feedFile) fetched = JSON.parse(await readFile(options.feedFile, 'utf8'));
  else fetched = await fetchDealPages(await readToken(options.envFile), {domain: 'shopee.vn', fetchImpl, now, maxPages, startPage});
  need(['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'PAGE_CAP_REACHED'].includes(fetched.stop), 'SHOP_ITEMS_FETCH_INCOMPLETE');
  const received_at = iso(now()), pages = fetched.pages;
  need(Array.isArray(pages) && pages.length > 0 && pages.length <= maxPages && pages.every((p, i) => p.page >= startPage && p.page < startPage + maxPages && (i === 0 || p.page > pages[i - 1].page)), 'SHOP_ITEMS_PAGES_INVALID');
  const feed = collectShopItems(pages, {shops, now: now()});
  need(feed.total_rows > 0 || startPage > 1, 'SHOP_ITEMS_EMPTY');
  const nextPage = fetched.stop === 'PAGE_CAP_REACHED' ? pages.at(-1).page + 1 : 1;
  // Compare like scan windows: disjoint rotating slices naturally contain
  // different shops. Comparing their selected counts would freeze rotation.
  const history = query ? (await query('SELECT total_rows, selected_rows FROM shopee_shop_items_runs WHERE start_page = ? AND max_pages = ? ORDER BY rowid DESC LIMIT 7', [startPage, maxPages])).results : [];
  if (history.length) {
   need(feed.total_rows * 2 >= Math.max(...history.map(r => r.total_rows)), 'SHOP_ITEMS_ROWS_BELOW_HALF');
   need(feed.records.length * 2 >= Math.max(...history.map(r => r.selected_rows)), 'SHOP_ITEMS_SELECTED_ROWS_BELOW_HALF');
  }
  const summary = {total_rows: feed.total_rows, matched_rows: feed.matched_rows, records: feed.records.length, held: feed.held.length, duplicates: feed.duplicates, shops: shops.size, start_page: startPage, next_page: nextPage, observed_at: feed.observed_at};
  if (!options.execute) return {status: 'DRY_RUN', ...summary, writes: 0};
  const runId = randomUUID();
  let batchCount = 0;
  for (const batch of batches(feed.records)) await query('INSERT INTO shopee_shop_items_stage (run_id, batch_no, payload) VALUES (?, ?, ?)', [runId, batchCount++, JSON.stringify(batch)]);
  await query(`INSERT INTO shopee_shop_items_runs (run_id, parent_run_id, requested_at, received_at, observed_at, published_at, start_page, max_pages, next_page, total_rows, matched_rows, selected_rows, batches)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [runId, parentRun, requested_at, received_at, feed.observed_at, iso(now()), startPage, maxPages, nextPage, feed.total_rows, feed.matched_rows, feed.records.length, batchCount]);
  return {status: 'PUBLISHED', ...summary};
 } catch (error) {
  // Never echo arbitrary fetch/file/JSON errors, which may contain secrets.
  const known = /^(?:SHOP_ITEMS_(?:EMPTY|NO_SHOPS|SHOPS_INVALID|OFFLINE_EXECUTE_FORBIDDEN|EVIDENCE_INVALID|NO_SELECTION|SELECTION_OVERFLOW|ITEM_TOO_LARGE|FETCH_INCOMPLETE|PAGES_INVALID|ROWS_BELOW_HALF|SELECTED_ROWS_BELOW_HALF)|DEAL_SOURCE_(?:FORBIDDEN_403|HTTP_FAILED|CONTENT_TYPE_INVALID|MAX_BYTES|ORIGIN_REJECTED)|ACCESSTRADE_(?:ENV_FILE_REQUIRED|API_TOKEN_MISSING)|D1_(?:CONFIG_REQUIRED|REQUEST_FAILED)|ENVELOPE_REJECTED|PROVIDER_PAGE_LIMIT_VIOLATION|ARGUMENTS_INVALID)$/;
  // Name and code frame only: never the message, which can carry secrets.
  const frame = String(error?.stack || '').split('\n')[1]?.match(/([\w-]+\.m?js:\d+)/)?.[1] ?? 'unknown';
  return {status: 'HELD', reason: known.test(error?.message || '') ? error.message : 'SHOP_ITEMS_JOB_FAILED', error: String(error?.name || 'Error').replace(/[^A-Za-z]/g, ''), at: frame, records: 0};
 }
}

export function argumentsFor(args) {
 const options = {}, flags = {'--max-pages': 'maxPages', '--start-page': 'startPage', '--feed-file': 'feedFile', '--shops-file': 'shopsFile'};
 let mode;
 for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--execute' || arg === '--dry-run') {
   need(!mode, 'ARGUMENTS_INVALID'); mode = arg; options.execute = arg === '--execute';
  } else {
   const key = flags[arg];
   need(key && options[key] === undefined && args[i + 1] && !args[i + 1].startsWith('--'), 'ARGUMENTS_INVALID');
   options[key] = args[++i];
  }
 }
 for (const key of ['maxPages', 'startPage']) {
  if (options[key] !== undefined) {
   need(/^[1-9]\d*$/.test(options[key]) && positive(Number(options[key])), 'ARGUMENTS_INVALID'); options[key] = Number(options[key]);
  }
 }
 need(options.maxPages === undefined || options.maxPages <= 100, 'ARGUMENTS_INVALID');
 need(!options.shopsFile || (options.feedFile && !options.execute), 'ARGUMENTS_INVALID');
 return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try {
  const options = argumentsFor(process.argv.slice(2));
  options.envFile = process.env.ACCESSTRADE_ENV_FILE;
  result = await runShopItemsJob(options);
 } catch { result = {status: 'HELD', reason: 'ARGUMENTS_INVALID', records: 0}; }
 console.log(JSON.stringify(result));
 if (result.status === 'HELD') process.exitCode = 1;
}
