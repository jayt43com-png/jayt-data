import {createReadStream, appendFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {randomUUID} from 'node:crypto';
import {feedPriceEvidence} from '../lib/feed-price-evidence.mjs';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {smallDealCategory, selectUnder50k} from '../lib/under50k.mjs';
import {createDeeplinkFactory} from '../lib/deeplink-factory.mjs';
import {fetchPriceFeed} from '../lib/accesstrade-feed-http.mjs';

// Price observations remain private. Promote proven small deals separately;
// an unavailable public link must not stop price collection.
export async function priceFeedSnapshotBatch(feed, {deeplinks = {}, links = [], http, now = Date.now(), publicationGate} = {}) {
 const factory = createDeeplinkFactory({...deeplinks, intervalMs: 0, maxRetries: 0});
 const batch = {records: [], links: []};
 for (const row of feed.records) {
  try {
   const seller = JSON.parse(row.seller);
   if (!(row.price_vnd > 0 && row.price_vnd < 50000) || !smallDealCategory(seller.category)) continue;
   const product_url = new URL(row.product_url);
   product_url.searchParams.set('spid', row.spid);
   const issued = links.find(link => link.destination_url === product_url.href) ?? await factory.create(product_url.href, 'tiki');
   const record = {...row, id: row.product_id + ':' + row.spid, platform: 'tiki', merchant: 'tiki',
    name: seller.name, category: seller.category, image: seller.image, product_url: product_url.href,
    aff_link: issued.aff_link, affiliateEvidence: issued.affiliateEvidence};
   if (!selectUnder50k([record], {now}).length) continue;
   const guard = guardFeed([record], {now});
   const gates = await publicationGate({records: [record], guard, total_rows: 1}, {http, now, minimumRecords: 1});
   batch.records.push(record); batch.links.push(...gates.snapshotLinks);
  } catch { /* Unproven or blocked deals stay private; snapshot reports missing supply. */ }
 }
 return batch;
}

export const FEED_URL = 'http://datafeed.accesstrade.me/tiki.vn.csv';
export const MAX_AGE_MS = 36 * 3600000;
export const MAX_SELECTED = 5000;
const INITIAL_ROWS = 45106;
const HEADERS = ['sku', 'name', 'url', 'price', 'discount', 'image', 'desc', 'category'];
const identifier = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const iso = value => new Date(value).toISOString();
function need(condition, code) { if (!condition) throw Error(code); }

// RFC 4180 state survives chunk boundaries, escaped quotes and multiline fields.
// The description is counted/parsed but never accumulated. Other fields are bounded.
export async function* csvRows(stream) {
 const decoder = new TextDecoder('utf-8', {fatal:true});
 let row = [], field = '', state = 'start', column = 0, skipCR = false, first = true, active = false, discardDesc = false;
 function append(c) {
  if (!discardDesc || column !== 6) {
   field += c;
   need(field.length <= 16384, 'FEED_FIELD_TOO_LARGE');
  }
 }
 function endField() { row.push(field); field = ''; column++; state = 'start'; }
 function* consume(text) {
  for (const c of text) {
   if (first) { first = false; if (c === '\uFEFF') continue; }
   if (skipCR) { skipCR = false; if (c === '\n') continue; }
   active = true;
   if (state === 'quoted') {
    if (c === '"') state = 'closed'; else append(c);
   } else if (state === 'closed' && c === '"') { append('"'); state = 'quoted'; }
   else if (c === ',') { endField(); need(column < 8, 'FEED_CSV_INVALID'); }
   else if (c === '\r' || c === '\n') {
    endField();
    yield row;
    row = []; column = 0; active = false; skipCR = c === '\r'; discardDesc = true;
   } else if (c === '"' && state === 'start') state = 'quoted';
   else {
    need(state !== 'closed' && c !== '"', 'FEED_CSV_INVALID');
    state = 'plain'; append(c);
   }
  }
 }
 for await (const chunk of stream) yield* consume(decoder.decode(chunk, {stream:true}));
 yield* consume(decoder.decode());
 need(state !== 'quoted', 'FEED_CSV_INVALID');
 if (active) { endField(); yield row; }
}

function money(value) {
 need(/^\d+(?:\.0+)?$/.test(value), 'FEED_PRICE_INVALID');
 const number = Number(value);
 need(Number.isSafeInteger(number) && number > 0, 'FEED_PRICE_INVALID');
 return number;
}

function product(row, {categoryOptional = false} = {}) {
 need(row.length === HEADERS.length, 'FEED_CSV_INVALID');
 const [spid, name, url, listing, sale, image, , category] = row;
 need(identifier(spid) && name.trim() && (categoryOptional || category.trim()), 'FEED_IDENTITY_INVALID');
 const source = new URL(url);
 const id = source.pathname.match(/-p([1-9]\d{0,19})\.html$/)?.[1];
 need(source.origin === 'https://tiki.vn' && !source.username && !source.password && id, 'FEED_URL_INVALID');
 const urlSpids = source.searchParams.getAll('spid');
 need(!urlSpids.length || urlSpids.length === 1 && urlSpids[0] === spid, 'FEED_SPID_MISMATCH');
 const picture = new URL(image);
 need(picture.protocol === 'https:' && !picture.username && !picture.password, 'FEED_IMAGE_INVALID');
 const listing_price_vnd = money(listing), price_vnd = money(sale);
 need(price_vnd <= listing_price_vnd, 'FEED_DISCOUNT_INVALID');
 return {product_id:id, spid, price_vnd, listing_price_vnd,
  seller:JSON.stringify({seller_product_id:spid, provider:'ACCESSTRADE_DATAFEED', seller_identity_verified:false,
   product_url:source.href, name, image, category})};
}

// Only explicit book category components, never a title keyword or "Nhà Sách"
// alone (which can also contain stationery). Numeric categories need an approved map.
export function isBook(category, approved = []) {
 // The live feed writes the separator as the HTML entity &gt;.
 return approved.includes(category) || category.replace(/&gt;/g, '>').split(/[>|/]/).some(part => /^(?:sách(?:\s|$)|books?$)/iu.test(part.trim()));
}

// 10/12 (M3): datafeed.accesstrade.me refuses every connection (port 80 and 443, home machine and GitHub
// alike) since 08/12; the CSV job failed 13 runs in a row as FEED_JOB_FAILED. AccessTrade API v1 serves the
// same Tiki feed (43,823 rows, 50 per page). One run reads a window of pages; the start page rotates every
// 2 hours so the whole feed is covered in about two days (luật 16). API rows carry no category (cate is
// empty), so books / small deals cannot be proven here; the window keeps rows with a real discount >= 20%
// as private price observations instead. A row older than MAX_AGE_MS (update_time) is skipped.
export const API_WINDOW_PAGES = 40, API_ROTATE_MS = 2 * 3600000;
export function apiStartPage(providerCount, now, windowPages = API_WINDOW_PAGES) {
 const pages = Math.max(1, Math.ceil(providerCount / 50));
 const windows = Math.max(1, Math.ceil(pages / windowPages));
 return (Math.floor(now / API_ROTATE_MS) % windows) * windowPages + 1;
}
export function apiRowToFeedRow(x, now) {
 if (!x || x.domain !== 'tiki.vn' || !identifier(String(x.sku ?? ''))) return null;
 const m = String(x.update_time ?? '').match(/^(\d{2})-(\d{2})-(\d{4})(?:T(\d{2}):(\d{2}):(\d{2}))?$/);
 if (!m) return null;
 const updated = Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - 7 * 3600000;
 if (!(updated <= now + 300000) || now - updated >= MAX_AGE_MS) return null;
 return [String(x.sku), String(x.name ?? ''), String(x.url ?? ''), String(x.price ?? ''), String(x.discount ?? ''), String(x.image ?? ''), '', String(x.cate ?? '')];
}
async function* apiFeedRows(pages, now) {
 yield HEADERS;
 for (const page of pages) for (const x of page.rows) { const row = apiRowToFeedRow(x, now); if (row) yield row; }
}

export async function collectFeed(stream, {spids, lastModified, previousRows = INITIAL_ROWS, bookCategories = [], peakLight = false, now = Date.now, rowSource, discountObservations = false}) {
 const observed = Date.parse(lastModified), started = now();
 need(Number.isFinite(observed) && observed <= started, 'FEED_CLOCK_INVALID');
 need(started - observed < MAX_AGE_MS, 'FEED_STALE');
 need(Array.isArray(spids) && spids.length <= MAX_SELECTED && spids.every(identifier) && new Set(spids).size === spids.length, 'SPID_FILE_INVALID');
 need(Number.isSafeInteger(previousRows) && previousRows > 0, 'PREVIOUS_ROWS_INVALID');
 need(Array.isArray(bookCategories) && bookCategories.every(x => typeof x === 'string' && x.trim()), 'BOOK_CATEGORIES_INVALID');
 const wanted = new Set(spids), jayt = new Map(), books = new Map();
 let total = 0, header = false;
 const held = [];
 for await (const row of (rowSource ?? csvRows(stream))) {
  if (!header) {
   need(row.length === 8 && row.every((v, i) => v === HEADERS[i]), 'FEED_HEADER_INVALID');
   header = true; continue;
  }
  total++;
  let item;
  try { item = product(row, {categoryOptional: !!rowSource}); }
  catch (error) {
   // A structurally valid CSV can contain one bad product. Keep file/envelope
   // failures fatal, and preserve the mass-loss/identity guards below.
   if (!/^FEED_(?:PRICE|IDENTITY|URL|SPID_MISMATCH|IMAGE|DISCOUNT)_INVALID$/.test(error.message) && error.message !== 'FEED_SPID_MISMATCH' && !(error instanceof TypeError)) throw error;
   held.push({row: total, reason: error instanceof TypeError ? 'FEED_URL_INVALID' : error.message});
   continue;
  }
  if (wanted.has(item.spid)) {
   need(!jayt.has(item.spid), 'FEED_DUPLICATE_SPID');
   jayt.set(item.spid, item);
  } else if ((!peakLight && isBook(row[7], bookCategories) && BigInt(item.price_vnd) * 100n <= BigInt(item.listing_price_vnd) * 80n) ||
    item.price_vnd < 50000 && smallDealCategory(row[7]) ||
    discountObservations && BigInt(item.price_vnd) * 100n <= BigInt(item.listing_price_vnd) * 80n) {
   if (books.has(item.spid)) need(JSON.stringify(books.get(item.spid)) === JSON.stringify(item), 'FEED_DUPLICATE_SPID');
   else if (books.size < MAX_SELECTED - spids.length) books.set(item.spid, item);
  }
 }
 need(header && total > 0, 'FEED_EMPTY');
 need(total * 2 >= previousRows, 'FEED_ROWS_BELOW_HALF');
 if (!jayt.size && !books.size && held.length) throw Error(held[0].reason);
 // The feed never carried every JayT item (25 of 44 on 31/10): a missing spid keeps its old state, a mass loss stops the run.
 // A rotating API window cannot hold every JayT spid; those keep their old state (the Worker's tiki_products queue checks them directly).
 need(rowSource || jayt.size * 2 >= wanted.size, 'FEED_JAYT_SPID_MISSING');
 need(now() - observed < MAX_AGE_MS, 'FEED_STALE');
 const items = [...jayt.values(), ...books.values()].map(item => ({...item,
  platform: 'tiki', observedAt: iso(observed),
  product_url: JSON.parse(item.seller).product_url,
  priceSource: {provider: 'ACCESSTRADE_DATAFEED', source_url: JSON.parse(item.seller).product_url, source_updated_at: iso(observed)},
  ...feedPriceEvidence({listing: item.listing_price_vnd, sale: item.price_vnd, observedAt: iso(observed),
   sourceUpdatedAt: iso(observed), sourceUrl: JSON.parse(item.seller).product_url, sourceKind: 'ACCESSTRADE_DATAFEED'})}));
 need(items.length > 0, 'FEED_NO_SELECTION');
 return {items, held, total_rows:total, missing_spids:wanted.size - jayt.size, observed_at:iso(observed), expires_at:iso(observed + MAX_AGE_MS)};
}

// Only numeric Cloudflare codes survive; never retain SQL, tokens or messages.
class D1RequestError extends Error {
 constructor(failure, status, codes, attempts) {
  super('D1_REQUEST_FAILED');
  this.diagnostics = {d1_failure:failure, d1_http_status:status, d1_error_codes:codes, d1_attempts:attempts};
 }
}
export function d1Diagnostics(error) {
 return error instanceof D1RequestError ? error.diagnostics : {};
}

// 11/11: the free D1 allowance counts rows READ. With JAYT_D1_ROWS_LOG=<file> every statement appends one JSON line (time, first 90 characters of the
// SQL with literals left out, bind count, rows_read, rows_written) so the next run shows exactly where reads go. Never logs binds, tokens or row data.
function logRowsRead(env, sql, result) {
 const file = env?.JAYT_D1_ROWS_LOG ?? process.env.JAYT_D1_ROWS_LOG;
 if (!file) return;
 try {
  const meta = result?.meta ?? {};
  appendFileSync(file, JSON.stringify({t: new Date().toISOString(), sql: String(sql).replace(/\s+/g, ' ').slice(0, 90),
   rows_read: meta.rows_read ?? null, rows_written: meta.rows_written ?? null, ms: meta.duration ?? null}) + '\n');
 } catch { /* Measuring must never break a feed. */ }
}

// Fixed endpoint, no redirects; retry transient failures at most twice.
// Shape of the failure line: the first 70 characters of the SQL (whitespace folded), its length, bind count, serialized bind bytes and D1's error codes.
// 12/12 M2: kèm lý do, chỉ lấy mã RAISE chữ hoa, tên cột của ràng buộc hoặc câu lỗi cố định của SQLite; không in giá trị.
export function d1LyDo(errors) {
 const t = (Array.isArray(errors) ? errors : []).map(e => String(e?.message ?? '')).join(' ');
 return t.match(/\b(?:UNIQUE|CHECK|NOT NULL|FOREIGN KEY) constraint failed(?:: [\w.]+(?:, [\w.]+)*)?|too many SQL variables|\bFEED_[A-Z_]+|\bSQLITE_[A-Z_]+/)?.[0].slice(0, 120) ?? null;
}
export function d1StatementFailure(sql, params = [], failure, status, codes, attempt, why = null) {
 return {...(why ? {why} : {}), sql: String(sql).replace(/\s+/g, ' ').slice(0, 70), sql_length: String(sql).length, binds: params.length, bind_bytes: Buffer.byteLength(JSON.stringify(params)), failure, http_status: status, codes, attempt};
}
/* 01/12: gói snapshot 5,6 MB ghi qua mạng chậm bị quá 30 s ba lần → dữ liệu khách thấy kẹt bản cũ. Trần thời gian theo cỡ gói: 30 s + 1 s mỗi 40 KB, tối đa 240 s. */
export function d1TimeoutFor(sql, params = [], base = 30000) {
  const bytes = String(sql).length + Buffer.byteLength(JSON.stringify(params));
  if (bytes <= 262144) return base;
  return Math.min(240000, Math.max(base, 30000 + Math.ceil(bytes / 40960) * 1000));
}

export function d1Client(env, fetchImpl = (...args) => globalThis.fetch(...args), {sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeoutMs = 30000} = {}) {
 need(/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID || '') && /^[a-f0-9-]{36}$/i.test(env.CLOUDFLARE_DATABASE_ID || '') && env.CLOUDFLARE_API_TOKEN_V3, 'D1_CONFIG_REQUIRED');
 const endpoint = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${env.CLOUDFLARE_DATABASE_ID}/query`;
 return async (sql, params = []) => {
  for (let attempt = 1; attempt <= 3; attempt++) {
   const signal = AbortSignal.timeout(d1TimeoutFor(sql, params, timeoutMs));
   let status = null, body, failure = 'TRANSPORT';
   try {
    const response = await fetchImpl(endpoint, {method:'POST', redirect:'manual', signal,
     headers:{Authorization:'Bearer ' + env.CLOUDFLARE_API_TOKEN_V3, 'Content-Type':'application/json'}, body:JSON.stringify({sql, params})});
    status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ? response.status : null;
    failure = status === 200 ? 'RESPONSE' : 'HTTP';
    body = await response.json();
    if (status === 200) {
     failure = 'API';
     if (body?.success === true && Array.isArray(body.result) && body.result.length === 1 && body.result[0]?.success === true && Array.isArray(body.result[0].results)) { logRowsRead(env, sql, body.result[0]); return body.result[0]; }
    }
   } catch (error) {
    if (signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') failure = 'TIMEOUT';
   }
   const codes = [...new Set([body?.errors, body?.result?.[0]?.errors].flatMap(errors => Array.isArray(errors) ? errors : [])
    .map(error => error?.code).filter(code => Number.isSafeInteger(code) && code >= 0 && code <= 4294967295))].slice(0, 5);
   const error = new D1RequestError(failure, status, codes, attempt);
   // 10/12 M2: a dropped connection (TRANSPORT, no HTTP status) held coupon-shopee 3 runs; retry it like a timeout.
   if (attempt === 3 || !(failure === 'TIMEOUT' || failure === 'TRANSPORT' || status === 429 || status >= 500)) {
    // 14/11: say WHICH statement failed (head of the SQL, sizes, D1 error codes); never the bound values or row data.
    console.error('D1_STATEMENT_FAILED ' + JSON.stringify(d1StatementFailure(sql, params, failure, status, codes, attempt, d1LyDo(body?.errors))));
    throw error;
   }
   await sleep((failure === 'TRANSPORT' ? 1500 : 250) * attempt);
  }
 };
}

function* batches(items) {
 let batch = [], bytes = 2;
 for (const item of items) {
  const size = Buffer.byteLength(JSON.stringify(item)) + 1;
  need(size <= 48000, 'FEED_ITEM_TOO_LARGE');
  if (batch.length && (batch.length >= 100 || bytes + size > 48000)) { yield batch; batch = []; bytes = 2; }
  batch.push(item); bytes += size;
 }
 if (batch.length) yield batch;
}

export async function runFeedJob(options, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, env = process.env, query:injectedQuery, beforePublish, sleep = (ms, signal) => wait(ms, undefined, {signal})} = {}) {
 let stream, timer, controller;
 const requested_at = iso(now());
 try {
  const spids = JSON.parse(await readFile(options.spidsFile, 'utf8'));
  const bookCategories = options.bookCategoriesFile ? JSON.parse(await readFile(options.bookCategoriesFile, 'utf8')) : [];
  let lastModified = options.lastModified, received_at, rowSource, api;
  const envFile = options.envFile ?? env?.ACCESSTRADE_ENV_FILE;
  let apiError;
  if (!options.feedFile && envFile && options.source !== 'csv') try {
   // API v1 window (see apiStartPage). The token is read from the private env file, never printed.
   const {readToken, fetchDealPages} = await import('./deal-feed-job.mjs');
   const token = await readToken(envFile);
   const probe = await fetchDealPages(token, {domain: 'tiki.vn', fetchImpl, now, maxPages: 1, startPage: 1});
   const providerCount = probe.pages[0]?.provider_count;
   need(Number.isSafeInteger(providerCount) && providerCount > 0, 'FEED_EMPTY');
   const start_page = apiStartPage(providerCount, now());
   const fetched = await fetchDealPages(token, {domain: 'tiki.vn', fetchImpl, now, maxPages: API_WINDOW_PAGES, startPage: start_page, paceMs: options.paceMs ?? 1100, extraWaits: [5000, 15000], sleep: ms => sleep(ms)});
   need(fetched.pages.length > 0, 'FEED_EMPTY');
   // 12/12 M2: observed_at la gio BAT DAU doc, khong phai gio tai xong: D1 bat observed_at <= requested_at <= received_at.
   received_at = iso(now()); lastModified = new Date(requested_at).toUTCString();
   api = {source: 'ACCESSTRADE_API_V1', provider_count: providerCount, start_page, pages_read: fetched.pages.length, stop: fetched.stop,
    rows_read: fetched.pages.reduce((n, p) => n + p.rows.length, 0)};
   rowSource = apiFeedRows(fetched.pages, now());
  } catch (error) { apiError = error; } // API failed: try the legacy CSV once; if that fails too, report the API reason.
  if (options.feedFile) { stream = createReadStream(options.feedFile); received_at = iso(now()); }
  else if (!api) try {
   need(!lastModified, 'FEED_HEADER_OVERRIDE_FORBIDDEN');
   controller = new AbortController();
   timer = setTimeout(() => controller.abort(), 300000);
   // 17/11: this machine's DNS drops lookups of datafeed.accesstrade.me now and then (ENOTFOUND, a one-minute blip held the price job 3 runs in a row): retry the connection, not the data.
   let response;
   for (let attempt = 1; ; attempt++) {
    try { response = await fetchPriceFeed(FEED_URL, {method:'GET', redirect:'manual', signal:controller.signal, headers:{Accept:'text/csv'}}, {fetchImpl, now, sleep}); break; }
    catch (error) { if (error?.http_status === 429 || attempt >= 4 || controller.signal.aborted) throw error; await sleep(10000 * attempt, controller.signal); }
   }
   received_at = iso(now()); stream = response.body;
   need(response.status === 200 && stream, 'FEED_HTTP_FAILED');
   lastModified = response.headers.get('last-modified');
  } catch (error) { throw apiError ?? error; }
  // Offline dry-run never instantiates the D1 client or needs a credential.
  const feed = await collectFeed(stream, {spids, lastModified, bookCategories, peakLight: options.peakLight, previousRows:options.execute || api ? 1 : options.previousRows ?? INITIAL_ROWS, now, rowSource, discountObservations: !!api});
  // A window is judged against the provider's own row count, not against a full CSV download.
  if (api) { feed.total_rows = api.provider_count; Object.assign(feed, {api}); }
  // Private price observations have no buy action; the public offer layer owns tracking.
  // Validate any supplied links without requiring them in the source price CSV.
  const links = options.affiliateLinksFile ? JSON.parse(await readFile(options.affiliateLinksFile, 'utf8')) : options.affiliateLinks || {};
  const guard = guardFeed(feed.items.map(r => ({...r, merchant: 'tiki', product_url: JSON.parse(r.seller).product_url, aff_link: links[r.spid]})), {now: now(), purpose: 'price-observation'});
  if (guard.status === 'HELD') {
   const rejected = new Set(guard.held.map(row => row.index));
   feed.items = feed.items.filter((_row, index) => !rejected.has(index));
   feed.held.push(...guard.held);
   if (!feed.items.length) return {status: 'HELD', reason: 'AFFILIATE_AND_TRUTH_GUARD', guard, records: 0, writes: 0};
  }
  if (!options.execute) return {status:'DRY_RUN', ...(api ? {api} : {}), total_rows:feed.total_rows, records:feed.items.length, held: feed.held.length, guard, observed_at:feed.observed_at, writes:0};
  await appendFeedPriceHistory(feed.items.map(row => ({...row, id: 'tiki:' + row.product_id + ':' + row.spid, platform: 'tiki',
   spid: row.spid, observed_at: feed.observed_at,
   source_url: JSON.parse(row.seller).product_url, source_kind: 'ACCESSTRADE_DATAFEED'})),
   {directory: options.historyDir, fixtureOnly: !!options.feedFile});
  await beforePublish?.({records: feed.items.map(row => ({...row, observed_at: feed.observed_at, expires_at: feed.expires_at})), guard, total_rows: feed.total_rows, purpose: 'price-observation'});
  const query = injectedQuery || d1Client(env, fetchImpl);
  const previous = await query('SELECT total_rows FROM price_feed_runs ORDER BY rowid DESC LIMIT 1');
  need(feed.total_rows * 2 >= (previous.results[0]?.total_rows ?? options.previousRows ?? INITIAL_ROWS), 'FEED_ROWS_BELOW_HALF');
  const changed = [];
  // Indexed identity probes, at most 100 binds per SQL. Never refresh prices
  // merely because the same source file was downloaded again.
  for (let offset = 0; offset < feed.items.length; offset += 50) {
   const group = feed.items.slice(offset, offset + 50);
   const stored = await query('SELECT product_id, spid, price_vnd, listing_price_vnd, seller, observed_at, status FROM prices WHERE ' + group.map(() => '(product_id = ? AND spid = ?)').join(' OR '), group.flatMap(r => [r.product_id, r.spid]));
   const byId = new Map(stored.results.map(r => [r.product_id + ':' + r.spid, r]));
   for (const item of group) {
    const old = byId.get(item.product_id + ':' + item.spid);
    if (!old || old.status !== 'PUBLISHED' || old.price_vnd !== item.price_vnd || old.listing_price_vnd !== item.listing_price_vnd || old.seller !== item.seller ||
     // 11/11: rewriting all 5000 rows on every new download of an unchanged feed cost ~100k D1 reads a run. An unchanged row is refreshed at most every 20 hours (expires_at is 36 h; 16/12 M1: was 12 h, D1 write cap).
     !(Date.parse(old.observed_at) > Date.parse(feed.observed_at) - 20 * 3600000)) changed.push(item);
   }
  }
  if (!changed.length) return {status: 'PUBLISHED', ...(api ? {api} : {}), total_rows: feed.total_rows, records: feed.items.length, held: feed.held.length, guard, changed_records: 0, writes: 0, observed_at: feed.observed_at};
  const runId = randomUUID();
  let batchCount = 0;
  for (const batch of batches(changed)) {
   need(now() < Date.parse(feed.expires_at), 'FEED_STALE');
   await query('INSERT INTO price_feed_stage (run_id, batch_no, payload) VALUES (?, ?, ?) ON CONFLICT (run_id, batch_no) DO NOTHING', [runId, batchCount++, JSON.stringify(batch)]);
  }
  need(now() < Date.parse(feed.expires_at), 'FEED_STALE');
  // The trigger publishes history + current prices atomically, or rolls back all.
  await query(`INSERT INTO price_feed_runs (run_id, requested_at, received_at, observed_at, published_at, expires_at, total_rows, selected_rows, batches, baseline_rows)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING`, [runId, requested_at, received_at, feed.observed_at, iso(now()), feed.expires_at, feed.total_rows, changed.length, batchCount, options.previousRows ?? INITIAL_ROWS]);
  return {status:'PUBLISHED', ...(api ? {api} : {}), total_rows:feed.total_rows, records:feed.items.length, held: feed.held.length, guard, changed_records: changed.length, observed_at:feed.observed_at};
 } catch (error) {
  // Only locally defined codes survive; transport errors can echo the token.
  const codes = /^(?:FEED_(?:FIELD_TOO_LARGE|CSV_INVALID|PRICE_INVALID|IDENTITY_INVALID|URL_INVALID|SPID_MISMATCH|IMAGE_INVALID|DISCOUNT_INVALID|CLOCK_INVALID|STALE|HEADER_INVALID|DUPLICATE_SPID|EMPTY|ROWS_BELOW_HALF|JAYT_SPID_MISSING|NO_SELECTION|ITEM_TOO_LARGE|HEADER_OVERRIDE_FORBIDDEN|HTTP_FAILED)|SPID_FILE_INVALID|PREVIOUS_ROWS_INVALID|ACCESSTRADE_(?:ENV_FILE_REQUIRED|API_TOKEN_MISSING)|DEAL_SOURCE_[A-Z0-9_]+|ENVELOPE_REJECTED|PROVIDER_PAGE_LIMIT_VIOLATION|BOOK_CATEGORIES_INVALID|D1_CONFIG_REQUIRED|D1_REQUEST_FAILED)$/;
  return {status:'HELD', reason:error?.message === 'FEED_RATE_LIMITED' ? error.message : codes.test(error?.message || '') ? error.message : 'FEED_JOB_FAILED', records:0,
   ...(error?.http_status === 429 ? {http_status: 429} : {}), ...d1Diagnostics(error)};
 } finally {
  clearTimeout(timer); controller?.abort();
  if (stream?.destroy) stream.destroy();
  else if (stream && !stream.locked) await stream.cancel().catch(() => {});
 }
}

export function argumentsFor(args) {
 const options = {};
 const flags = {'--spids':'spidsFile', '--feed-file':'feedFile', '--last-modified':'lastModified', '--previous-rows':'previousRows', '--book-categories':'bookCategoriesFile', '--affiliate-links':'affiliateLinksFile'};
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
 need(options.spidsFile && (!options.feedFile || options.lastModified) && (!options.lastModified || options.feedFile), 'ARGUMENTS_INVALID');
 if (options.previousRows !== undefined) {
  need(/^[1-9]\d*$/.test(options.previousRows) && Number.isSafeInteger(Number(options.previousRows)), 'ARGUMENTS_INVALID');
  options.previousRows = Number(options.previousRows);
 }
 return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 // No top-level await: the API path imports deal-feed-job, which imports this module; a pending
 // top-level await here would deadlock that cycle (seen 10/12 as "unsettled top-level await").
 const report = result => {
  console.log(JSON.stringify(result));
  if (result.status === 'HELD') { console.error('LEO_THANG ' + result.reason); process.exitCode = 1; }
 };
 let options;
 try { options = argumentsFor(process.argv.slice(2)); } catch { options = null; }
 if (!options) report({status:'HELD', reason:'ARGUMENTS_INVALID', records:0});
 else runFeedJob(options).then(report, () => report({status:'HELD', reason:'FEED_JOB_FAILED', records:0}));
}
