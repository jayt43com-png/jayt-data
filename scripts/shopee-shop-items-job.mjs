import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {randomUUID} from 'node:crypto';
import {rawGet, readToken, parseSourceUpdatedAt, MAX_SOURCE_AGE_MS, ORIGIN} from './deal-feed-job.mjs';
import {envelope} from '../src/accesstrade.js';
import {d1Client, d1Diagnostics} from './price-feed-job.mjs';

export const DEFAULT_MAX_PAGES = 20;
export const MAX_SELECTED = 5000;
export const MAX_ITEMS_PER_SHOP = 8;
export const MIN_PRICE = 100000, MAX_PRICE = 3000000;
export const TARGET_SHOPS = 10;
export const SCAN_POLICY = 'v2-129-round-robin-8-full-spread';
const iso = value => new Date(value).toISOString();
function need(condition, code) { if (!condition) throw Error(code); }
function positive(value) { return Number.isSafeInteger(value) && value > 0; }
function plain(value) { return typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000) : ''; }
function folded(value) { return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function excludedName(value) {
 const name = folded(String(value ?? '').replace(/<[^>]*>/g, ' '));
 return /thanh ly|xa kho|thay the|tuong thich|hang loai|sticker|hashtag|my pham|son moi|kem duong|kem chong nang|sua rua mat|tay trang|thuc pham chuc nang|thuc pham bao ve suc khoe|vien uong/.test(name)
  || /\b(?:cosmetics?|skin ?care|make ?up|serum|collagen|tpcn|supplements?)\b/.test(name);
}
function shopId(value) {
 if (typeof value === 'number' && !positive(value)) return null;
 const id = String(value ?? '').trim();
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
 let passed = 0;
 const hold = held => ({held, passed});
 const shop_id = feedShopId(x);
 if (!shop_id || !shops.has(shop_id)) return hold('SHOP_NOT_TARGETED');
 if (x.domain !== 'shopee.vn') return hold('DOMAIN_MISMATCH');
 const product_id = typeof x.product_id === 'string' || positive(x.product_id) ? String(x.product_id).trim() : '';
 if (!product_id || product_id.length > 200) return hold('PRODUCT_ID_INVALID');
 const name = plain(x.name), shop_name = plain(x.shop_name);
 if (!name || !shop_name) return hold('NAME_REQUIRED');
 if (excludedName(x.name)) return hold('NAME_EXCLUDED');
 passed = 1;
 const price_vnd = typeof x.price === 'number' || (typeof x.price === 'string' && /^[1-9]\d*$/.test(x.price)) ? Number(x.price) : null;
 if (!positive(price_vnd)) return hold('PRICE_INVALID');
 if (price_vnd < MIN_PRICE || price_vnd > MAX_PRICE) return hold('PRICE_OUT_OF_RANGE');
 passed = 2;
 // The shared parser validates the calendar; also reject overflowing clocks.
 const clock = String(x.update_time ?? '').match(/T(\d{2}):(\d{2}):(\d{2})$/);
 const updated = parseSourceUpdatedAt(x.update_time), observed = Date.parse(observedAt);
 if (updated === null || (clock && (Number(clock[1]) > 23 || Number(clock[2]) > 59 || Number(clock[3]) > 59))) return hold('SOURCE_UPDATED_AT_INVALID');
 if (updated > observed || updated > now) return hold('SOURCE_UPDATED_AT_FUTURE');
 if (now - updated > MAX_SOURCE_AGE_MS) return hold('SOURCE_STALE');
 const image = https(x.image), source = https(x.url), aff = https(x.aff_link);
 if (!image) return hold('IMAGE_INVALID');
 if (!source || source.hostname !== 'shopee.vn') return hold('SOURCE_URL_INVALID');
 // Real datafeed link has ONE deep_link id. Keep the source link verbatim;
 // never manufacture an affiliate link from the product URL or a coupon.
 if (!aff || aff.hostname !== 'go.isclix.com' || !/^\/deep_link\/[a-z0-9]+$/i.test(aff.pathname) || aff.hash || aff.searchParams.getAll('url').length !== 1 || [...aff.searchParams.keys()].some(k => k !== 'url')) return hold('AFFILIATE_LINK_INVALID');
 const destination = https(aff.searchParams.get('url'));
 if (!destination || destination.hostname !== 'shopee.vn' || destination.href !== source.href) return hold('AFFILIATE_DESTINATION_MISMATCH');
 return {passed: 3, record: {product_id, shop_id, shop_name, name, price_vnd, image: x.image,
  source_url: x.url, affiliate_url: x.aff_link, source_updated_at: iso(updated), observed_at: iso(observed)}};
}

export function collectShopItems(pages, {shops, preferredShops = new Set(), now, allowEmptySelection = false}) {
 need(Array.isArray(pages) && pages.length > 0, 'SHOP_ITEMS_EMPTY');
 const held = [], seen = new Set(), byShop = new Map(), sourceShops = new Map();
 const matchedShops = new Set(), nameShops = new Set(), priceShops = new Set(), validShops = new Set();
 let total_rows = 0, matched_rows = 0, after_name_rows = 0, after_price_rows = 0, valid_rows = 0, duplicates = 0, source_missing_shop_id_rows = 0, source_unresolved_shop_id_rows = 0;
 for (const p of pages) {
  need(Array.isArray(p.rows) && p.rows.length <= 50, 'PROVIDER_PAGE_LIMIT_VIOLATION');
  const observed = Date.parse(p.evidence?.observed_at);
  const endpoint = ORIGIN + '/v1/datafeeds?domain=shopee.vn&limit=50&page=' + p.page;
  need(positive(p.page) && p.evidence?.endpoint === endpoint && Number.isFinite(observed) && observed <= now && now - observed <= MAX_SOURCE_AGE_MS, 'SHOP_ITEMS_EVIDENCE_INVALID');
  for (const x of p.rows) {
   total_rows++;
   if (!shopId(x?.shop_id)) source_missing_shop_id_rows++;
   const id = feedShopId(x);
   if (id) sourceShops.set(id, (sourceShops.get(id) || 0) + 1);
   else source_unresolved_shop_id_rows++;
   if (!shops.has(id)) continue;
   matched_rows++;
   matchedShops.add(id);
   const q = parseShopItem(x, shops, p.evidence.observed_at, now);
   if (q.passed >= 1) { after_name_rows++; nameShops.add(id); }
   if (q.passed >= 2) { after_price_rows++; priceShops.add(id); }
   if (q.held) { held.push({reason: q.held}); continue; }
   valid_rows++; validShops.add(id);
   const key = q.record.shop_id + '|' + q.record.product_id;
   if (seen.has(key)) { duplicates++; continue; }
   seen.add(key);
   const items = byShop.get(q.record.shop_id) || [];
   if (items.length >= MAX_ITEMS_PER_SHOP) { held.push({reason: 'SHOP_ITEM_CAP_REACHED'}); continue; }
   items.push(q.record); byShop.set(q.record.shop_id, items);
  }
 }
 // Take one item per shop per round so a quota never removes whole shops
 // merely because another shop appeared earlier in the source.
 const roundRobin = groups => Array.from({length: MAX_ITEMS_PER_SHOP}, (_, i) => groups.flatMap(items => items[i] ? [items[i]] : [])).flat();
 // Priority orders shops within each round; it never reserves empty slots
 // or discards ordinary coupon shops when preferred supply is scarce.
 const groups = [...byShop].sort(([a], [b]) => Number(preferredShops.has(b)) - Number(preferredShops.has(a)));
 const records = roundRobin(groups.map(([, items]) => items));
 need(records.length <= MAX_SELECTED, 'SHOP_ITEMS_SELECTION_OVERFLOW');
 const selected_shops = new Set(records.map(r => r.shop_id)).size;
 const preferred_items = records.filter(r => preferredShops.has(r.shop_id)).length, preferred_percent = records.length ? preferred_items * 100 / records.length : 0;
 const targets_met = selected_shops >= TARGET_SHOPS;
 // An unrelated slice can be empty and still advance the cursor. A slice
 // containing target-shop rows but no usable item must be investigated.
 need(allowEmptySelection || matched_rows === 0 || records.length > 0, 'SHOP_ITEMS_NO_SELECTION');
 const source_top_shops = [...sourceShops].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)).slice(0, 5).map(([shop_id, rows]) => ({shop_id, rows}));
 return {records, held, duplicates, total_rows, source_distinct_shops: sourceShops.size, source_top_shops, source_missing_shop_id_rows, source_unresolved_shop_id_rows, matched_rows, matched_shops: matchedShops.size,
  after_name_rows, after_name_shops: nameShops.size, after_price_rows, after_price_shops: priceShops.size,
  valid_rows, valid_shops: validShops.size, after_dedup_rows: seen.size,
  after_shop_cap_rows: records.length, selected_shops, preferred_items, preferred_percent, targets_met, observed_at: pages.at(-1).evidence.observed_at};
}

function filterSummary(feed) {
 const {total_rows, source_distinct_shops, source_top_shops, source_missing_shop_id_rows, source_unresolved_shop_id_rows, matched_rows, matched_shops, after_name_rows, after_name_shops, after_price_rows, after_price_shops,
  valid_rows, valid_shops, after_dedup_rows, after_shop_cap_rows, selected_shops, duplicates} = feed;
 const held_reasons = {};
 for (const {reason} of feed.held) held_reasons[reason] = (held_reasons[reason] || 0) + 1;
 return {total_rows, source_distinct_shops, source_top_shops, source_missing_shop_id_rows, source_unresolved_shop_id_rows, matched_rows, matched_shops, after_name_rows, after_name_shops, after_price_rows, after_price_shops,
  valid_rows, valid_shops, after_dedup_rows, after_shop_cap_rows, selected_shops, duplicates, held_reasons};
}

// A contiguous slice of this catalog can belong almost entirely to one shop.
// Spread the same GET budget over the advertised catalog; no undocumented
// shop filter or extra per-shop request is added. Adjacent runs fill the gaps.
export async function fetchShopItemPages(token, {shops, preferredShops, fetchImpl, now, maxPages, startPage, progress}) {
 const pages = [], seen = new Set(), ids = new Set();
 let page = startPage, stride = 1, lastPage = null;
 for (let i = 0; i < maxPages; i++) {
  Object.assign(progress, {stop: 'FETCH_FAILED', page, source_calls: progress.source_calls + 1});
  const url = ORIGIN + '/v1/datafeeds?domain=shopee.vn&limit=50&page=' + page;
  const x = await rawGet(url, token, fetchImpl, now);
  let body;
  try { body = JSON.parse(x.text.replace(/:\s*NaN\b/g, ': null')); } catch { throw Error('SHOP_ITEMS_SOURCE_JSON_INVALID'); }
  const e = envelope(body);
  need(e.rows.length <= 50, 'PROVIDER_PAGE_LIMIT_VIOLATION');
  progress.pages_fetched++;
  if (Number.isSafeInteger(e.count) && e.count >= 0) progress.provider_count = Math.max(progress.provider_count ?? 0, e.count);
  const signature = JSON.stringify(e.rows.map(r => [feedShopId(r), r?.product_id]));
  if (seen.has(signature)) { progress.stop = 'REPEATED_PAGE'; break; }
  seen.add(signature);
  for (const r of e.rows) if (r?.product_id != null) ids.add(feedShopId(r) + '|' + r.product_id);
  progress.unique_rows = ids.size;
  pages.push({page, rows: e.rows, evidence: {endpoint: url, observed_at: x.observed_at}, provider_count: e.count});
  const selection = collectShopItems(pages, {shops, preferredShops, now: now(), allowEmptySelection: true});
  Object.assign(progress, filterSummary(selection));
  if (i === 0 && maxPages > 1 && progress.provider_count !== null) {
   lastPage = Math.max(startPage, Math.ceil(progress.provider_count / 50));
   stride = Math.max(1, Math.floor((lastPage - startPage) / (maxPages - 1)));
  }
  progress.scan_stride = stride;
  if (e.rows.length < 50) { progress.stop = 'SHORT_PAGE'; break; }
  if (progress.provider_count !== null && page * 50 >= progress.provider_count) { progress.stop = 'PROVIDER_COUNT_REACHED'; break; }
  if (selection.targets_met) { progress.stop = 'COVERAGE_TARGET_REACHED'; break; }
  progress.stop = 'PAGE_CAP_REACHED';
  // Interpolate endpoints rather than rounding one stride down: count=12664
  // with 100 calls must reach page 254, not stop at page 199.
  page = lastPage !== null && lastPage - startPage >= maxPages - 1
   ? startPage + Math.floor((i + 1) * (lastPage - startPage) / (maxPages - 1)) : page + 1;
 }
 return {pages, stop: progress.stop};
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
 const progress = {stop: 'NOT_STARTED', page: 0, pages_fetched: 0, source_calls: 0, unique_rows: 0, provider_count: null, scan_stride: 1,
  source_distinct_shops: 0, source_top_shops: [], source_missing_shop_id_rows: 0, source_unresolved_shop_id_rows: 0};
 try {
  const requested_at = iso(now()), maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  need(positive(maxPages) && maxPages <= 100 && (options.startPage === undefined || (positive(options.startPage) && options.startPage < Number.MAX_SAFE_INTEGER - 100)), 'ARGUMENTS_INVALID');
  need(!(options.execute && options.shopsFile), 'SHOP_ITEMS_OFFLINE_EXECUTE_FORBIDDEN');
  const query = options.shopsFile ? null : injectedQuery || d1Client(env, fetchImpl);
  const targets = options.shopsFile ? JSON.parse(await readFile(options.shopsFile, 'utf8')) : (await query(`SELECT shop_id,
   MAX(CASE WHEN lower(title) LIKE '%official%' OR lower(title) LIKE '%mall%' THEN 1 ELSE 0 END) AS preferred
   FROM coupon_feed_shopee
   WHERE merchant = 'shopee' AND scope = 'shop' AND length(trim(code)) > 0
   AND julianday(observed_at) BETWEEN julianday(?) - 3 AND julianday(?)
   AND ((expiry_known = 0 AND expires_at IS NULL) OR julianday(expires_at) > julianday(?))
   GROUP BY shop_id ORDER BY preferred DESC, shop_id`, [requested_at, requested_at, requested_at])).results;
  need(Array.isArray(targets) && targets.every(r => shopId(typeof r === 'object' && r !== null ? r.shop_id : r)), 'SHOP_ITEMS_SHOPS_INVALID');
  const shops = new Set(), preferredShops = new Set();
  for (const target of targets) {
   const object = typeof target === 'object' && target !== null;
   const id = shopId(object ? target.shop_id : target); shops.add(id);
   if (object && (options.shopsFile ? /official|mall/i.test(target.title || '') : target.preferred === 1)) preferredShops.add(id);
  }
  need(shops.size > 0, 'SHOP_ITEMS_NO_SHOPS');
  const recent = query ? (await query('SELECT * FROM shopee_shop_items_runs ORDER BY rowid DESC LIMIT 1')).results : [];
  const parentRun = recent[0]?.run_id ?? null, startPage = options.startPage ?? recent[0]?.next_page ?? 1;
  let fetched;
  if (options.pagesOverride) fetched = options.pagesOverride;
  else if (options.feedFile) fetched = JSON.parse(await readFile(options.feedFile, 'utf8'));
  else fetched = await fetchShopItemPages(await readToken(options.envFile), {shops, preferredShops, fetchImpl, now, maxPages, startPage, progress});
  progress.stop = ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'PAGE_CAP_REACHED', 'COVERAGE_TARGET_REACHED', 'REPEATED_PAGE'].includes(fetched.stop) ? fetched.stop : 'UNKNOWN_STOP';
  const received_at = iso(now()), pages = fetched.pages;
  need(Array.isArray(pages) && pages.length > 0 && pages.length <= maxPages && pages.every((p, i) => positive(p.page) && (i === 0 ? p.page === startPage : p.page > pages[i - 1].page)), 'SHOP_ITEMS_PAGES_INVALID');
  if (options.pagesOverride || options.feedFile) {
   progress.pages_fetched = pages.length; progress.page = pages.at(-1).page;
   progress.unique_rows = new Set(pages.flatMap(p => p.rows.map(r => feedShopId(r) + '|' + r?.product_id))).size;
   const counts = pages.map(p => p.provider_count).filter(n => Number.isSafeInteger(n) && n >= 0);
   progress.provider_count = counts.length ? Math.max(...counts) : null;
   progress.scan_stride = pages.length > 1 ? pages[1].page - pages[0].page : 1;
  }
  need(['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'PAGE_CAP_REACHED', 'COVERAGE_TARGET_REACHED'].includes(progress.stop), 'SHOP_ITEMS_FETCH_INCOMPLETE');
  const feed = collectShopItems(pages, {shops, preferredShops, now: now(), allowEmptySelection: true});
  const guard = guardFeed(feed.records.map(r => ({...r, merchant: 'shopee'})), {now: now()});
  if (guard.status === 'HELD') return {status: 'HELD', reason: 'AFFILIATE_AND_TRUTH_GUARD', guard, records: 0, writes: 0};
  Object.assign(progress, filterSummary(feed));
  need(feed.matched_rows === 0 || feed.records.length > 0, 'SHOP_ITEMS_NO_SELECTION');
  need(progress.stop !== 'COVERAGE_TARGET_REACHED' || feed.targets_met, 'SHOP_ITEMS_FETCH_INCOMPLETE');
  need(feed.total_rows > 0 || startPage > 1, 'SHOP_ITEMS_EMPTY');
   const nextPage = progress.scan_stride > 1 || pages.some((p, i) => i > 0 && p.page - pages[i - 1].page > 1) ? startPage + 1 : ['PAGE_CAP_REACHED', 'COVERAGE_TARGET_REACHED'].includes(progress.stop) ? pages.at(-1).page + 1 : 1;
  // A page budget is not the actual window after spreading or early stop.
  // Legacy runs also used a different cap/filter policy; start a new baseline.
  const scanPages = JSON.stringify(pages.map(p => p.page));
  const history = query ? (await query(`SELECT r.total_rows, r.selected_rows FROM shopee_shop_items_runs r
   JOIN shopee_shop_items_scans s ON s.run_id = r.run_id
   WHERE r.start_page = ? AND r.max_pages = ? AND s.policy = ? AND s.pages = ?
   ORDER BY r.rowid DESC LIMIT 7`, [startPage, maxPages, SCAN_POLICY, scanPages])).results : [];
  if (history.length) {
   need(feed.total_rows * 2 >= Math.max(...history.map(r => r.total_rows)), 'SHOP_ITEMS_ROWS_BELOW_HALF');
   need(feed.records.length * 2 >= Math.max(...history.map(r => r.selected_rows)), 'SHOP_ITEMS_SELECTED_ROWS_BELOW_HALF');
  }
  const coverage_reason = feed.targets_met ? 'TARGET_REACHED' : 'FEWER_THAN_10_SHOPS';
  const summary = {total_rows: feed.total_rows, matched_rows: feed.matched_rows, records: feed.records.length, held: feed.held.length, duplicates: feed.duplicates, shops: shops.size,
   preferred_shops: preferredShops.size, selected_shops: feed.selected_shops, preferred_items: feed.preferred_items, preferred_percent: feed.preferred_percent,
   targets_met: feed.targets_met, coverage_reason, start_page: startPage, next_page: nextPage, observed_at: feed.observed_at,
   scan_policy: SCAN_POLICY, comparison_runs: history.length, ...progress};
  if (!options.execute) return {status: 'DRY_RUN', ...summary, writes: 0};
  const runId = randomUUID();
  let batchCount = 0;
  for (const batch of batches(feed.records)) await query('INSERT INTO shopee_shop_items_stage (run_id, batch_no, payload) VALUES (?, ?, ?) ON CONFLICT (run_id, batch_no) DO NOTHING', [runId, batchCount++, JSON.stringify(batch)]);
  await query('INSERT INTO shopee_shop_items_scans (run_id, policy, pages) VALUES (?, ?, ?) ON CONFLICT (run_id) DO NOTHING', [runId, SCAN_POLICY, scanPages]);
  await query(`INSERT INTO shopee_shop_items_runs (run_id, parent_run_id, requested_at, received_at, observed_at, published_at, start_page, max_pages, next_page, total_rows, matched_rows, selected_rows, batches)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING`, [runId, parentRun, requested_at, received_at, feed.observed_at, iso(now()), startPage, maxPages, nextPage, feed.total_rows, feed.matched_rows, feed.records.length, batchCount]);
  return {status: 'PUBLISHED', ...summary};
 } catch (error) {
  // Never echo arbitrary fetch/file/JSON errors, which may contain secrets.
  const known = /^(?:SHOP_ITEMS_(?:EMPTY|NO_SHOPS|SHOPS_INVALID|OFFLINE_EXECUTE_FORBIDDEN|EVIDENCE_INVALID|NO_SELECTION|SELECTION_OVERFLOW|ITEM_TOO_LARGE|FETCH_INCOMPLETE|PAGES_INVALID|SOURCE_JSON_INVALID|ROWS_BELOW_HALF|SELECTED_ROWS_BELOW_HALF)|DEAL_SOURCE_(?:FORBIDDEN_403|HTTP_FAILED|CONTENT_TYPE_INVALID|MAX_BYTES|ORIGIN_REJECTED)|ACCESSTRADE_(?:ENV_FILE_REQUIRED|API_TOKEN_MISSING)|D1_(?:CONFIG_REQUIRED|REQUEST_FAILED)|ENVELOPE_REJECTED|PROVIDER_PAGE_LIMIT_VIOLATION|ARGUMENTS_INVALID)$/;
  // Name and code frame only: never the message, which can carry secrets.
  const frame = String(error?.stack || '').split('\n')[1]?.match(/([\w-]+\.m?js:\d+)/)?.[1] ?? 'unknown';
   return {status: 'HELD', reason: known.test(error?.message || '') ? error.message : 'SHOP_ITEMS_JOB_FAILED', error: String(error?.name || 'Error').replace(/[^A-Za-z]/g, ''), at: frame, records: 0, ...progress, ...d1Diagnostics(error)};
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
