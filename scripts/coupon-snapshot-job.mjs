import {mkdir, readFile, writeFile, rename, rm} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {readToken, BASELINE_ROWS, ENDPOINT, fetchCouponPages, fetchCouponPagesComplete} from './coupon-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {parseJsonPreserveCampaignId, wrapFetchPreserveCampaignId} from '../lib/json-preserve-campaign-id.mjs';

const DEFAULT_OUTPUT = new URL('../state/inbox/coupons-accesstrade.json', import.meta.url);
const merchantFor = value => {
 if (typeof value !== 'string') return '';
 const key = value.trim().toLowerCase();
 return ({tiktok_cps: 'tiktokshop', tiktok: 'tiktokshop', 'tiktok-shop': 'tiktokshop', tikivn: 'tiki'})[key] ?? key;
};
const allowedMerchantsFor = channels => {
 const list = ['lazada', 'tiktokshop', 'shopee', 'tiki'];
 if (typeof channels?.cellphones?.campaignId === 'string' && channels.cellphones.campaignId.trim()) list.push('cellphones');
 return list;
};
const readCampaignId = row => {
 for (const value of [row.campaign_id_str, row.campaign_id, row.campaign?.id, row.campaignId]) {
  if (typeof value === 'string' && value.trim()) return {value: value.trim(), exact: true};
 }
 for (const value of [row.campaign_id, row.campaign?.id, row.campaignId]) {
  if (typeof value === 'bigint') return {value: value.toString(), exact: true};
  if (typeof value === 'number' && Number.isFinite(value)) return {value: String(value), exact: Number.isSafeInteger(value)};
 }
 return {value: '', exact: false};
};
const fields = ['id', 'merchant', 'campaign_id', 'status', 'time_left', 'name', 'content', 'link', 'aff_link',
 'start_time', 'end_time', 'discount_value', 'discount_percentage', 'max_value', 'minimum_spend', 'min_spend', 'shop_id', 'scope', 'observed_at',
 'payment_method', 'stackable_with_platform_coupon', 'stackability_source_url'];
const couponFields = ['coupon_code', 'coupon_desc', 'start_time', 'end_time', 'discount_value', 'discount_percentage', 'max_value', 'minimum_spend', 'min_spend',
 'payment_method', 'stackable_with_platform_coupon', 'stackability_source_url'];
const pick = (row, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
const need = (ok, code) => { if (!ok) throw Error(code); };

// Acquisition only: publication eligibility remains in marketplace-coupon-job.
// Keep Lazada candidates even while its campaign publication is held.
export function couponSnapshot(fetched, {fixtureOnly = false, peakLight = false, privateShopee = false, channels = permissions?.channels} = {}) {
 const stop = fetched?.stop;
 const partial = peakLight && stop === 'MAX_PAGES_REACHED';
 // 09/12: the feed must be read to its end (SHORT_PAGE / PROVIDER_COUNT_REACHED, rule 16) and cover >= 98% of the provider count, the same gate
 // coupon-job.mjs uses on this endpoint. The old 100% gate held 12 runs in a row: provider_count is the MAX seen over a ~20 min offset read of a
 // changing feed, so ids that expire mid-read leave a deficit no repair pass can close. Failures now carry their numbers (safe-diagnostic error_detail).
 const count = fetched?.provider_count, unique = fetched?.unique_rows;
 const coverage = Number.isFinite(count) && count > 0 && Number.isFinite(unique) ? Math.floor(unique * 10000 / count) / 100 : null;
 if (!partial && !(['SHORT_PAGE', 'PROVIDER_COUNT_REACHED'].includes(stop) && (count == null || unique * 100 >= count * 98))) {
  const error = Error('COUPON_FETCH_INCOMPLETE');
  error.detail = Object.fromEntries(Object.entries({stop: typeof stop === 'string' ? stop : null, pages_fetched: fetched?.pages_fetched, unique_rows: unique,
   provider_count: count, coverage_pct: coverage, repair_passes: fetched?.repair_passes, first_pass_unique: fetched?.first_pass_unique}).filter(([, v]) => v !== undefined));
  throw error;
 }
 const pages = Array.isArray(fetched?.pages) ? fetched.pages : [];
 const allowedMerchants = allowedMerchantsFor(channels);
 const drops = {merchant_ngoai_danh_sach: 0, campaign_khac: {}, khong_co_ma: 0, khong_freeship: 0};
 const data = [], seen = new Set();
 let rowCount = 0;
 for (const page of pages) for (const row of (Array.isArray(page?.rows) ? page.rows : [])) {
  if (!row || typeof row !== 'object') continue;
  rowCount++;
  const merchant = merchantFor(row.merchant), channel = channels?.[merchant];
  if (!allowedMerchants.includes(merchant)) { drops.merchant_ngoai_danh_sach++; continue; }
  const campaign = readCampaignId(row);
  if (!channel?.campaignId || !campaign.exact || campaign.value !== channel.campaignId) {
   const bucket = drops.campaign_khac[merchant] ?? (drops.campaign_khac[merchant] = []);
   const seenId = (campaign.value || '(missing)').slice(0, 64);
   if (bucket.length < 5 && !bucket.includes(seenId)) bucket.push(seenId);
   continue;
  }
  const coupons = Array.isArray(row.coupons) ? row.coupons.filter(c => c && typeof c === 'object') : [];
  if (!coupons.some(c => typeof c.coupon_code === 'string' && c.coupon_code.trim())) { drops.khong_co_ma++; continue; }
  const freeship = /(?:\bfreeship\b|miễn phí (?:vận chuyển|giao hàng))/iu.test([row.name, ...coupons.map(c => c.coupon_desc)].join(' '));
  // Shopee codes are published by coupon-shopee, so only its freeship rows belong here. 09/12: Tiki has no other AccessTrade coupon job and
  // the live feed (98 Tiki rows, 0 freeship) left the selection empty: its coded rows of the approved campaign are kept.
  if (privateShopee && merchant !== 'shopee') continue;
  if (!privateShopee && !peakLight && merchant === 'shopee' && !freeship) { drops.khong_freeship++; continue; }
  const id = String(row.id ?? '');
  need(id.length > 0, 'COUPON_ROW_ID_REQUIRED');
  const key = merchant + ':' + id;
  if (seen.has(key)) continue;
  seen.add(key);
  data.push({...pick(row, fields), campaign_id: campaign.value, observed_at: row.observed_at ?? page?.evidence?.observed_at,
   coupons: coupons.map(c => pick(c, couponFields))});
 }
 const times = pages.map(page => Date.parse(page?.evidence?.observed_at));
 need(times.length > 0 && times.every(Number.isFinite), 'COUPON_CAPTURE_TIME_INVALID');
 const uniqueRows = typeof fetched?.unique_rows === 'number' ? fetched.unique_rows : rowCount;
 if (uniqueRows > 0 && data.length === 0) {
  process.stderr.write(JSON.stringify({code: 'COUPON_SELECTION_EMPTY', unique_rows: uniqueRows, drops}) + '\n');
  const error = new Error('COUPON_SELECTION_EMPTY');
  error.drops = drops;
  throw error;
 }
 return {schema: 'jayt-coupon-snapshot-v1', endpoint: ENDPOINT + '?is_next_day_coupon=false',
  observed_at: new Date(Math.max(...times)).toISOString(), success: true, fixtureOnly,
  publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', data,
  acquisition: {stop: fetched.stop, ...(partial ? {partial: true} : {}), pages_fetched: fetched.pages_fetched, unique_rows: fetched.unique_rows,
   provider_count: fetched.provider_count, ...(coverage !== null ? {coverage_pct: coverage, deficit: Math.max(0, count - unique)} : {}),
   ...(fetched.repair_passes !== undefined ? {repair_passes: fetched.repair_passes, first_pass_unique: fetched.first_pass_unique} : {}),
   selected_rows: data.length, drops}};
}

// Private capture from the independently read, complete unfiltered feed. Never
// persist this set in the shared inbox or count a partial page as a full feed.
export function shopeeDiscovery(fetched) {
 if (!Number.isSafeInteger(fetched?.provider_count) || fetched.provider_count < BASELINE_ROWS ||
     !Number.isSafeInteger(fetched.unique_rows) || fetched.unique_rows < BASELINE_ROWS ||
     fetched.unique_rows > fetched.provider_count) return null;
 const capture = couponSnapshot(fetched, {privateShopee:true});
 if (capture.data.length < BASELINE_ROWS) return null;
 return capture;
}

export async function runCouponSnapshotJob(options = {}, {fetchImpl, now = Date.now, env = process.env, waitImpl} = {}) {
 options = options ?? {};
 const fixedNow = Number.isFinite(now) ? now : null;
 if (typeof now !== 'function') now = fixedNow !== null ? () => fixedNow : Date.now;
 need(!options.execute && !(options.fetch && options.fixtureFile) && (!options.dryRun || options.fixtureFile), 'COUPON_SNAPSHOT_ARGUMENT_INVALID');
 need(options.merchantId === undefined || typeof options.merchantId === 'string' && /^[A-Za-z0-9_-]+$/.test(options.merchantId), 'COUPON_SNAPSHOT_ARGUMENT_INVALID');
 const output = options.outputFile ? resolve(options.outputFile) : fileURLToPath(DEFAULT_OUTPUT);
 // Filtered captures and simulated data must never replace the shared inbox.
 if (options.fixtureFile || options.merchantId !== undefined || options.peakLight) {
  need(options.outputFile && output.toLowerCase() !== fileURLToPath(DEFAULT_OUTPUT).toLowerCase(), 'COUPON_SNAPSHOT_SEPARATE_OUTPUT_REQUIRED');
 }
 let token, fixtureOnly = false;
 if (options.fixtureFile) {
  const fixture = parseJsonPreserveCampaignId(await readFile(options.fixtureFile, 'utf8'));
  need(fixture?.fixtureOnly === true && Array.isArray(fixture.pages) && Number.isFinite(Date.parse(fixture.now)), 'COUPON_FIXTURE_INVALID');
  fixtureOnly = true;
  now = () => Date.parse(fixture.now);
  token = 'offline-fixture';
  fetchImpl = async url => {
   const page = Number(new URL(url).searchParams.get('page'));
   need(page > 0 && page <= fixture.pages.length, 'COUPON_FIXTURE_PAGE_MISSING');
   return new Response(JSON.stringify(fixture.pages[page - 1]), {headers: {'content-type': 'application/json'}});
  };
  waitImpl = async () => {};
 } else {
  need(options.fetch === true, 'COUPON_SNAPSHOT_FETCH_OPT_IN_REQUIRED');
  token = await readToken(env.ACCESSTRADE_ENV_FILE);
  fetchImpl = wrapFetchPreserveCampaignId(fetchImpl);
 }
 // A full pass repairs offset drift (see fetchCouponPagesComplete); the one-page peak-light read keeps the plain fetch.
 const fetched = await (options.peakLight ? fetchCouponPages : fetchCouponPagesComplete)(token, {merchantId: options.merchantId, fetchImpl, now, waitImpl, maxPages: options.peakLight ? 1 : options.maxPages, repair: !options.fixtureFile,
  // 21/11: a real read retries the SAME page after bounded waits on a 429 (including peak-light); full passes also pace one page at a time (the job failed 107 runs in a row with API_RATE_LIMITED).
  ...(!options.fixtureFile ? {rateLimitWaits: [15000, 30000, 60000], ...(!options.peakLight ? {wave: 1, paceMs: 1100} : {})} : {})});
 const snapshot = couponSnapshot(fetched, {fixtureOnly, peakLight: options.peakLight});
 if (!fixtureOnly && !options.peakLight && options.merchantId === undefined && options.onPrivateShopee) {
  try { const discovery = shopeeDiscovery(fetched); if (discovery) options.onPrivateShopee(discovery); }
  catch { console.error('SUPPLEMENTAL_CAPTURE HELD'); }
 }
 // Never replace the last complete capture with a partial response or failed API call.
 await mkdir(dirname(output), {recursive: true});
 const temporary = output + '.' + randomUUID() + '.tmp';
 try {
  await writeFile(temporary, JSON.stringify(snapshot, null, 1) + '\n', {flag: 'wx'});
  await rename(temporary, output);
 } finally { await rm(temporary, {force: true}); }
 const {collectMultiCoupons} = await import('./coupon-multi-job.mjs');
 const {runCouponOptimizer} = await import('./coupon-basket-optimizer.mjs');
 await runCouponOptimizer({input: collectMultiCoupons({snapshots: [snapshot]}, {now: now()}),
  now: now(), outputFile: fixtureOnly || options.outputFile ? dirname(output) + '/coupons-optimized.json' : undefined});
 return {status: 'SNAPSHOT_WRITTEN', fixtureOnly, rows: snapshot.data.length,
  observed_at: snapshot.observed_at, publication: snapshot.publication, d1Writes: 0};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, flags = {'--fetch': 'fetch', '--dry-run': 'dryRun'},
   keys = {'--fixture': 'fixtureFile', '--output': 'outputFile', '--merchant': 'merchantId'};
  for (let i = 0; i < args.length; i++) {
   const key = flags[args[i]] ?? keys[args[i]];
   need(key && !Object.hasOwn(options, key), 'COUPON_SNAPSHOT_ARGUMENT_INVALID');
   if (flags[args[i]]) options[key] = true;
   else { const value = args[++i]; need(value && !value.startsWith('--'), 'COUPON_SNAPSHOT_ARGUMENT_INVALID'); options[key] = value; }
  }
  process.stdout.write(JSON.stringify(await runCouponSnapshotJob(options)) + '\n');
 } catch {
  // Transport/file errors can contain credentials. Emit no raw exception or API body.
  process.stderr.write('COUPON_SNAPSHOT_JOB_FAILED\n'); process.exitCode = 1;
 }
}
