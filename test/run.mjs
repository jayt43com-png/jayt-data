import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
import worker, {runAllScheduled, runScheduled} from '../src/index.js';
import {campaignPage, collect, get} from '../src/accesstrade.js';
import {civil, currentFeedWindow, derive, minimum, normalize, qualify, route, sha} from '../src/normalize.js';
import {holdReason, savePriceSnapshot, saveSnapshot} from '../src/fuse.js';
import {collectTikiPrice, PRICE_TTL_MS, runTikiPrices, TIKI_BATCH_SIZE} from '../src/tiki.js';
import {testPriceFeed} from './price-feed.mjs';
import {testD1Client} from './d1-client.mjs';
import {testCouponFeed} from './coupon-feed.mjs';
import {testDealFeed} from './deal-feed.mjs';
import {testTikTokFeed} from './tiktok-feed.mjs';
import {testShopeeShopItems} from './shopee-shop-items.mjs';
import {testRevenue} from './revenue.mjs';
import {testHealth} from './health.mjs';
import {testTelegramDraft} from './telegram-draft.mjs';
import {testAffiliateReport} from './affiliate-report.mjs';
import {testDailyFunnel} from './daily-funnel.mjs';
import {testSourceAudit} from './source-audit.mjs';

// No real transport is available, even if an injection is accidentally omitted.
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
await testDailyFunnel();
await testSourceAudit();
await testAffiliateReport();
await testTelegramDraft();
await testPriceFeed();
await testD1Client();
await testCouponFeed();
await testDealFeed();
await testTikTokFeed();
await testShopeeShopItems();
await testRevenue();
await testHealth();
const require = createRequire(import.meta.url);
const reference = require('../reference/normalize.cjs');
const {project, recordReason} = require('../reference/voucher-superhub-r24.js');
const root = new URL('../', import.meta.url);
const fixture = async name => JSON.parse(await readFile(new URL('fixtures/' + name, import.meta.url), 'utf8'));
const [campaigns, coupons, merchants, expected] = await Promise.all(['campaigns-page.json', 'coupons-page.json', 'merchants.json', 'expected-record.json'].map(fixture));
const schema = await readFile(new URL('schema.sql', root), 'utf8');
const observed = Date.parse(expected.observed_at);
const now = () => observed;
const credential = crypto.randomUUID();
const config = {PUBLISHER_ID:expected.issuer_evidence.publisher_id, ['ACCESSTRADE_API_TOKEN']:credential};
const calls = [];

// Real SQLite executes schema/queries; only the D1 binding is emulated.
class MemoryD1 {
 constructor() { this.sqlite = new DatabaseSync(':memory:'); this.sqlite.exec(schema); }
 prepare(sql) {
  const statement = this.sqlite.prepare(sql);
  let values = [];
  const query = {
   bind(...args) { values = args; return query; },
   async first() { return statement.get(...values) ?? null; },
   async all() { return {success:true, results:statement.all(...values)}; },
   execute() { return statement.columns().length ? {success:true, results:statement.all(...values), meta:{changes:0}} : {success:true, meta:statement.run(...values)}; },
   async run() { return query.execute(); }
  };
  return query;
 }
 async batch(statements) {
  this.sqlite.exec('BEGIN');
  try {
   const result = [];
   for (const [i, s] of statements.entries()) {
    if (this.failBatchAt === i) throw Error('SIMULATED_D1_FAILURE');
    result.push(s.execute());
   }
   this.sqlite.exec('COMMIT');
   return result;
  } catch (error) { this.sqlite.exec('ROLLBACK'); throw error; }
 }
 snapshots() { return this.sqlite.prepare('SELECT * FROM coupon_snapshots ORDER BY id').all(); }
 runs() { return this.sqlite.prepare('SELECT * FROM data_runs ORDER BY id').all(); }
 close() { this.sqlite.close(); }
}

function transport({campaignPages = [campaigns], couponPages = [coupons], merchantData = merchants, fail = false} = {}) {
 const serialize = value => typeof value === 'string' ? value : JSON.stringify(value);
 campaignPages = campaignPages.map(serialize);
 couponPages = couponPages.map(serialize);
 merchantData = serialize(merchantData);
 return async (url, options) => {
  const u = new URL(url);
  calls.push({url, ...options});
  assert.equal(u.origin, 'https://api.accesstrade.vn');
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.credentials, undefined);
  assert.equal(options.headers.Authorization, ['token', credential].join(' '));
  if (fail) throw Error(credential); // Must never leak to D1.
  let value;
  const page = Number(u.searchParams.get('page'));
  if (u.pathname === '/v1/campaigns') {
   assert.equal(u.searchParams.get('approval'), 'successful');
   assert.equal(u.searchParams.get('limit'), '50');
   value = campaignPages[page - 1];
  } else if (u.pathname === '/v1/offers_informations/merchant_list') value = merchantData;
  else if (u.pathname === '/v1/offers_informations/coupon') {
   assert.equal(u.searchParams.get('merchant'), merchants.data.find(m => m.login_name === 'tikivn').id);
   assert.equal(u.searchParams.get('limit'), '50');
   assert.equal(u.searchParams.get('is_next_day_coupon'), 'false');
   value = couponPages[page - 1];
  } else assert.fail('Unexpected endpoint');
  assert.notEqual(value, undefined, 'Unexpected extra page');
  return {status:200, headers:new Headers({'Content-Type':'application/json'}), async text() { return value; }};
 };
}

const db = new MemoryD1();
const result = await runScheduled({...config, JAYT_DATA_DB:db}, {fetchImpl:transport(), now});
assert.equal(result.status, 'PUBLISHED', JSON.stringify(result));
const original = db.snapshots()[0];
const payload = JSON.parse(original.payload);
assert.equal(payload.guard.held[0].reasons[0], 'SUSPICIOUS_EXPIRY');
assert.ok(payload.records.every(row => !String(row.provider_end_time).startsWith('2042')));
assert.ok(project(payload, observed + 1).length >= 1);
for (const record of payload.records) assert.equal(recordReason(record, observed + 1), null);
assert.equal(db.runs()[0].status, 'PUBLISHED');
assert.equal(db.runs()[0].records, payload.records.length);
const batch = await collect(config, {fetchImpl:transport(), now});
assert.deepEqual(derive(batch, [], observed), reference.derive(batch, [], observed));
const expectedRow = coupons.data.find(r => r.id === expected.id);
const actual = payload.records.find(r => r.id === expected.id);
// Original capture hashes/timestamps differ; all other fixture fields must match.
const comparable = structuredClone(expected);
comparable.account_approval_evidence.observed_at = expected.observed_at;
comparable.account_approval_evidence.response_sha256 = actual.account_approval_evidence.response_sha256;
comparable.source_response_sha256 = actual.source_response_sha256;
comparable.issuer_evidence.response_sha256 = actual.issuer_evidence.response_sha256;
assert.deepEqual(actual, comparable);
assert.equal(actual.source_response_sha256, await sha(JSON.stringify(coupons)));
assert.equal(actual.account_approval_evidence.response_sha256, await sha(JSON.stringify(campaigns.data[0])));
assert.equal(minimum('đơn hàng từ 499K'), 499000);
assert.equal(minimum('đơn từ 1,5 triệu'), 1500000);
assert.equal(minimum('đơn từ 1.500.000₫'), 1500000);
assert.equal(minimum('không có mức tối thiểu'), null);
assert.equal(civil('2026/02/30'), null);
assert.equal(route({...expectedRow, aff_link:'https://evil.example/'}, config.PUBLISHER_ID), false);

// Match every reference rejection and record field across filtering edge cases.
const mutations = [
 {}, {status:0}, {time_left:'Đã hết hạn'}, {time_left:'Còn lại 0 ngày 0 giờ 0 phút'},
 {start_time:'2027/01/01'}, {end_time:'2020/01/01'}, {coupons:[]},
 {coupons:[{coupon_code:'A'}, {coupon_code:'B'}]}, {name:''}, {content:''},
 {link:expectedRow.link.replace('sansandeals', 'unknown')},
 {aff_link:expectedRow.aff_link + '&extra=1'}, {start_date:'2026-10-30T00:00:00Z', end_date:'2026-11-01T00:00:00Z'}
];
for (const mutation of mutations) {
 const row = {...expectedRow, ...mutation};
 for (const at of [observed, observed - 1, observed + 25 * 3600000, observed + 49 * 3600000]) {
  assert.deepEqual(qualify(row, batch.pages[0].evidence, batch.campaigns, batch.publisher_id, at), reference.qualify(row, batch.pages[0].evidence, batch.campaigns, batch.publisher_id, at));
 }
 assert.deepEqual(currentFeedWindow(row, batch.pages[0].evidence), reference.currentFeedWindow(row, batch.pages[0].evidence));
}

// All three fuse cases retain the exact last PUBLISHED snapshot and log HELD.
for (const [candidate, reason] of [
 [{...payload, records:[]}, 'ZERO_RECORDS'],
 [{...payload, pagination_complete:false}, 'PAGINATION_INCOMPLETE'],
 [{...payload, records:payload.records.slice(0, Math.ceil(payload.records.length / 2) - 1)}, 'BELOW_HALF_PREVIOUS_PUBLISHED']
]) {
 const saved = await saveSnapshot(db, candidate, expected.observed_at, expected.observed_at);
 assert.equal(saved.status, 'HELD');
 assert.equal(saved.reason, reason);
 assert.deepEqual(db.snapshots(), [original]);
 assert.equal(db.runs().at(-1).reason, reason);
}
assert.equal(holdReason({...payload, records:Array(5)}, {records:10}), null, 'Exactly 50% is allowed');
assert.equal(holdReason({...payload, records:Array(4)}, {records:10}), 'BELOW_HALF_PREVIOUS_PUBLISHED');
db.failBatchAt = 1;
const runsBeforeFailure = db.runs();
await assert.rejects(saveSnapshot(db, payload, expected.observed_at, expected.observed_at), /SIMULATED_D1_FAILURE/);
delete db.failBatchAt;
assert.deepEqual(db.snapshots(), [original], 'D1 failure must roll back snapshot INSERT');
assert.deepEqual(db.runs(), runsBeforeFailure);

function rows(count, offset = 0) {
 const valid = coupons.data.filter(row => payload.records.some(record => record.id === row.id));
 return Array.from({length:count}, (_, i) => ({...valid[i % valid.length], id:'sample-' + (i + offset), coupons:[{coupon_code:'SAMPLE_' + (i + offset), coupon_desc:valid[i % valid.length].coupons[0].coupon_desc}]}));
}
const fullPage = {data:rows(50)};
const repeated = await collect(config, {fetchImpl:transport({couponPages:[fullPage, fullPage]}), now});
assert.equal(repeated.pagination.stop_reason, 'REPEATED_PAGE');
assert.equal((await normalize(repeated, observed)).payload.pagination_complete, false);
const repeatResult = await runScheduled({...config, JAYT_DATA_DB:db}, {fetchImpl:transport({couponPages:[fullPage, fullPage]}), now});
assert.equal(repeatResult.reason, 'PAGINATION_INCOMPLETE');
assert.deepEqual(db.snapshots(), [original]);
const maxPages = Array.from({length:12}, (_, page) => ({data:rows(50, page * 50)}));
let callStart = calls.length;
const capped = await collect(config, {fetchImpl:transport({couponPages:maxPages}), now});
assert.equal(calls.length - callStart, 14);
assert.equal(capped.pagination.stop_reason, 'MAX_PAGES_REACHED');
assert.equal(capped.pagination.complete, false);
const exactCount = await collect(config, {fetchImpl:transport({couponPages:[{data:rows(50), count:50}]}), now});
assert.equal(exactCount.pagination.complete, true);
assert.equal(exactCount.pagination.stop_reason, 'PROVIDER_COUNT_REACHED');
const empty = await collect(config, {fetchImpl:transport({couponPages:[{data:[]}]}), now});
assert.equal(empty.pagination.complete, false);
assert.equal(empty.pagination.stop_reason, 'SCOPED_FEED_EMPTY_WHILE_MERCHANT_LISTS_OFFERS');
for (const [data, reason] of [[[], 'ZERO_RECORDS'], [rows(3), 'BELOW_HALF_PREVIOUS_PUBLISHED']]) {
 const held = await runScheduled({...config, JAYT_DATA_DB:db}, {fetchImpl:transport({couponPages:[{data}]}), now});
 assert.equal(held.reason, reason);
 assert.deepEqual(db.snapshots(), [original]);
}
const mixed = await collect(config, {fetchImpl:transport({couponPages:[{data:[{...expectedRow, merchant:'shopee'}]}]}), now});
assert.equal(mixed.pagination.complete, false);
const gap = structuredClone(batch);
gap.pages[0].page = 2;
assert.equal((await normalize(gap, observed)).payload.complete, false);

const campaignRows = Array.from({length:50}, (_, i) => ({...campaigns.data[1], id:String(i)}));
const campaignPages = Array.from({length:4}, (_, page) => ({data:campaignRows.map(r => ({...r, id:page + '-' + r.id}))}));
callStart = calls.length;
const cappedBoth = await collect(config, {fetchImpl:transport({campaignPages, couponPages:maxPages}), now});
assert.equal(calls.length - callStart, 17, 'At most 4 + 1 + 12 GETs, below 50');
assert.equal(cappedBoth.pagination.campaigns_complete, false);
assert.equal(cappedBoth.pagination.complete, false);
campaignPages[0].data[0] = campaigns.data[0];
const incompleteCampaigns = await runScheduled({...config, JAYT_DATA_DB:db}, {fetchImpl:transport({campaignPages}), now});
assert.equal(incompleteCampaigns.reason, 'PAGINATION_INCOMPLETE');
assert.deepEqual(db.snapshots(), [original]);
const malformed = await runScheduled({...config, JAYT_DATA_DB:db}, {fetchImpl:transport({couponPages:[{data:rows(51)}]}), now});
assert.equal(malformed.status, 'HELD');
assert.deepEqual(db.snapshots(), [original]);
const nested = JSON.stringify({success:true, data:{data:campaigns.data, count:3}});
assert.equal(campaignPage(nested).selected.length, 1);
for (const invalid of ['{}', '{"success":false,"data":[]}', '{"data":[] } trailing', '{"data":[{},]}', '{"data":[],"data":[]}']) assert.throws(() => campaignPage(invalid));

// 3 MB campaign text: no full-response or non-Tiki object parsing is permitted.
const bigCampaignText = JSON.stringify({data:[{...campaigns.data[1], description:'escaped quote: " slash: \\ braces: {} [] ' + 'x'.repeat(3 * 1024 * 1024)}, campaigns.data[0]], total_page:1});
const parse = JSON.parse;
JSON.parse = function (value, ...args) {
 assert.ok(value.length < 100000, 'Large campaign JSON.parse forbidden');
 return parse(value, ...args);
};
let selected;
try { selected = campaignPage(bigCampaignText); } finally { JSON.parse = parse; }
assert.equal(selected.selected.length, 1);
assert.deepEqual(selected.selected[0].row, campaigns.data[0]);
assert.equal(selected.selected[0].raw, JSON.stringify(campaigns.data[0]));

const failed = await runScheduled({...config, JAYT_DATA_DB:db}, {fetchImpl:transport({fail:true}), now});
assert.equal(failed.status, 'HELD');
assert.deepEqual(db.snapshots(), [original]);
assert.ok(!JSON.stringify(db.runs()).includes(credential));
for (let i = 0; i < 16; i++) await saveSnapshot(db, payload, expected.observed_at, expected.observed_at);
assert.equal(db.snapshots().length, 14);
assert.equal(db.snapshots().at(-1).status, 'PUBLISHED');

// Timeout covers reading the response body, redirects are never followed.
for (const url of ['http://api.accesstrade.vn/v1/campaigns', 'https://api.accesstrade.vn.evil.example/', 'https://evil.example/', 'https://user:password@api.accesstrade.vn/']) {
 await assert.rejects(get(url, credential, () => assert.fail('Unsafe fetch reached')));
}
await assert.rejects(get('https://api.accesstrade.vn/', credential, async () => new Response('', {status:302, headers:{Location:'https://evil.example/'}})));
await assert.rejects(get('https://api.accesstrade.vn/', credential, async () => new Response('<html>', {headers:{'Content-Type':'text/html'}})));
await assert.rejects(get('https://api.accesstrade.vn/', credential, async () => new Response('{}', {headers:{'Content-Type':'application/json', 'Content-Length':String(5 * 1024 * 1024)}})));
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
let timeoutDelay, timerCleared = false;
globalThis.setTimeout = (fn, delay) => { timeoutDelay = delay; queueMicrotask(fn); return 123; };
globalThis.clearTimeout = id => { assert.equal(id, 123); timerCleared = true; };
try {
 await assert.rejects(get('https://api.accesstrade.vn/', credential, async (_url, options) => ({status:200, headers:new Headers({'Content-Type':'application/json'}), async text() { options.signal.throwIfAborted(); return '{}'; }})));
 assert.equal(timeoutDelay, 10000);
 assert.equal(timerCleared, true);
} finally { globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout; }

for (const path of ['/', '/data', '/voucher-superhub-r24.json', '/token']) {
 const response = await worker.fetch(new Request('https://worker.example' + path), config);
 assert.equal(response.status, 404);
 assert.equal(await response.text(), 'Not found');
}
const scheduledDB = new MemoryD1();
const noNetworkFetch = globalThis.fetch;
const realDateNow = Date.now;
let pending;
globalThis.fetch = transport();
Date.now = now;
try {
 worker.scheduled({}, {...config, JAYT_DATA_DB:scheduledDB}, {waitUntil(promise) { pending = promise; }});
 await pending;
 assert.equal(scheduledDB.runs().length, 1);
 assert.equal(scheduledDB.runs()[0].status, 'PUBLISHED');
 assert.equal(scheduledDB.runs()[0].records, payload.records.length);
} finally { globalThis.fetch = noNetworkFetch; Date.now = realDateNow; scheduledDB.close(); }

const raceDB = new MemoryD1();
const largerBatch = structuredClone(batch);
largerBatch.pages[0].rows = rows(36);
const {payload:largerPayload} = await normalize(largerBatch, observed);
const racing = await Promise.all([
 saveSnapshot(raceDB, largerPayload, expected.observed_at, expected.observed_at),
 saveSnapshot(raceDB, payload, expected.observed_at, expected.observed_at)
]);
assert.deepEqual(racing.map(r => r.status), ['PUBLISHED', 'HELD']);
assert.equal(raceDB.snapshots().length, 1);
assert.equal(raceDB.snapshots()[0].records, 36);
raceDB.close();

// Synthetic Tiki identities and responses only; never production product data.
const tikiDB = new MemoryD1();
let tikiTime = Date.now();
const tikiNow = () => tikiTime++;
function tikiBaseline(id = '101', spid = '201') {
 const source = 'https://tiki.vn/synthetic-test-p' + id + '.html?spid=' + spid;
 return {id:'tiki:' + id, product_api:'https://tiki.vn/api/v2/products/' + id + '?spid=' + spid, source_url:source, affiliate_url:'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent(source), title:'Sản phẩm giả lập để kiểm thử', image:{source_url:'https://example.test/image.jpg'}, seller:{id:'301', name:'Người bán giả lập', sku:'TEST-SKU', seller_product_id:spid}};
}
function tikiProduct(base, price = 100000) {
 return {id:Number(base.id.slice(5)), name:base.title, current_seller:{...base.seller, product_id:base.seller.seller_product_id, price}, images:[{base_url:base.image.source_url}], inventory_status:'available', stock_item:{qty:1}, price, original_price:200000, rating_average:4, review_count:1};
}
function registerTiki(db, base) {
 const row = {product_id:base.id.slice(5), spid:base.seller.seller_product_id, baseline:JSON.stringify(base)};
 db.sqlite.prepare('INSERT INTO tiki_products (product_id, spid, baseline) VALUES (?, ?, ?)').run(row.product_id, row.spid, row.baseline);
 return row;
}
const tikiBase = tikiBaseline();
const tikiRow = registerTiki(tikiDB, tikiBase);
const tikiCalls = [];
function tikiTransport(product = tikiProduct(tikiBase), {status = 200, headers = {}} = {}) {
 return async (url, options) => {
  tikiCalls.push({url, options});
  assert.equal(url, 'https://tiki.vn/api/v2/products/' + (product?.id || tikiRow.product_id) + '?spid=' + (product?.current_seller?.product_id || tikiRow.spid));
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.cache, 'no-store');
  assert.deepEqual(options.headers, {Accept:'application/json'});
  return new Response(typeof product === 'string' ? product : JSON.stringify(product), {status, headers:{'Content-Type':'application/json', Date:new Date(tikiTime).toUTCString(), ...headers}});
 };
}
const tikiOptions = product => ({fetchImpl:tikiTransport(product), now:tikiNow});
let priceCandidate = await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase)));
assert.equal(priceCandidate.reason, null);
assert.ok(priceCandidate.requested_at < priceCandidate.received_at);
assert.ok(priceCandidate.received_at < priceCandidate.observed_at);
assert.ok(Date.parse(priceCandidate.expires_at) - Date.parse(priceCandidate.source_date) <= PRICE_TTL_MS);
assert.equal((await savePriceSnapshot(tikiDB, priceCandidate)).status, 'PUBLISHED');
const firstPrice = tikiDB.sqlite.prepare('SELECT * FROM prices').get();
assert.equal(firstPrice.price_vnd, 100000);
assert.equal(firstPrice.spid, tikiRow.spid);
assert.equal(JSON.parse(firstPrice.seller).name, tikiBase.seller.name);
const priceRows = table => tikiDB.sqlite.prepare('SELECT * FROM ' + table + ' ORDER BY ' + (table === 'price_history' ? 'id' : 'product_id')).all();
for (const [mutation, reason] of [
 [{price:undefined}, 'PRICE_MISSING_OR_INVALID'],
 [{price:0}, 'PRICE_MISSING_OR_INVALID'],
 [{price:'100000'}, 'PRICE_MISSING_OR_INVALID'],
 [{inventory_status:'unavailable'}, 'OUT_OF_STOCK'],
 [{stock_item:{qty:0}}, 'OUT_OF_STOCK'],
 [{original_price:undefined}, 'LISTING_PRICE_MISSING_OR_INVALID'],
 [{original_price:99999}, 'LISTING_PRICE_MISSING_OR_INVALID'],
 [{current_seller:{...tikiProduct(tikiBase).current_seller, id:'999'}}, 'SELLER_MISMATCH'],
 [{current_seller:{...tikiProduct(tikiBase).current_seller, price:99999}}, 'SELLER_PRICE_MISMATCH'],
 [{images:[]}, 'IMAGE_MISMATCH'],
 [{name:'Khác tên'}, 'TITLE_MISMATCH'],
 [{rating_average:6}, 'PRODUCT_EVIDENCE_INVALID']
]) {
 const product = {...tikiProduct(tikiBase), ...mutation};
 const candidate = await collectTikiPrice(tikiRow, tikiOptions(product));
 assert.equal(candidate.reason, reason);
 assert.equal((await savePriceSnapshot(tikiDB, candidate)).status, 'HELD');
 assert.equal(priceRows('prices')[0].price_vnd, null);
 assert.equal(priceRows('prices')[0].listing_price_vnd, null);
 assert.equal(priceRows('price_history').at(-1).reason, reason);
 assert.equal(priceRows('price_history')[0].price_vnd, 100000);
}
const failedPrice = await collectTikiPrice(tikiRow, {now:tikiNow, fetchImpl:async () => { throw Error(credential); }});
assert.equal(failedPrice.reason, 'PRODUCT_FETCH_OR_PARSE_FAILED');
assert.equal(failedPrice.received_at, null);
assert.equal(failedPrice.observed_at, null);
await savePriceSnapshot(tikiDB, failedPrice);
assert.ok(!JSON.stringify(priceRows('price_history')).includes(credential));
for (const [transportOptions, reason] of [
 [{status:403}, 'PRODUCT_HTTP'], [{status:302}, 'PRODUCT_HTTP'],
 [{headers:{'Content-Type':'text/html'}}, 'PRODUCT_CONTENT_TYPE'],
 [{headers:{'Content-Length':String(256 * 1024 + 1)}}, 'PRODUCT_TOO_LARGE'],
 [{headers:{Date:''}}, 'SOURCE_CLOCK_MISSING_OR_INVALID'],
 [{headers:{Age:'no'}}, 'SOURCE_CLOCK_MISSING_OR_INVALID'],
 [{headers:{Age:'43200'}}, 'SOURCE_CLOCK_STALE_OR_INVALID'],
 [{headers:{Date:new Date(tikiTime - PRICE_TTL_MS - 1000).toUTCString()}}, 'SOURCE_CLOCK_STALE_OR_INVALID'],
 [{headers:{Date:new Date(tikiTime + 600000).toUTCString()}}, 'SOURCE_CLOCK_STALE_OR_INVALID']
]) {
 const candidate = await collectTikiPrice(tikiRow, {now:tikiNow, fetchImpl:tikiTransport(tikiProduct(tikiBase), transportOptions)});
 assert.equal(candidate.reason, reason);
}
assert.equal((await collectTikiPrice(tikiRow, {now:tikiNow, fetchImpl:tikiTransport('{bad json')})).reason, 'PRODUCT_FETCH_OR_PARSE_FAILED');
assert.equal((await collectTikiPrice(tikiRow, {now:tikiNow, fetchImpl:tikiTransport('x'.repeat(256 * 1024 + 1))})).reason, 'PRODUCT_TOO_LARGE');
const agedPrice = await collectTikiPrice(tikiRow, {now:tikiNow, fetchImpl:tikiTransport(tikiProduct(tikiBase), {headers:{Age:'3600'}})});
assert.equal(agedPrice.reason, null);
assert.equal(Date.parse(agedPrice.expires_at), Date.parse(agedPrice.received_at) - 3600000 + PRICE_TTL_MS);
assert.equal((await collectTikiPrice(tikiRow, {now:tikiNow, fetchImpl:async () => new Response(null, {headers:{'Content-Type':'application/json'}})})).reason, 'PRODUCT_BODY_MISSING');
const staleBody = new ReadableStream({start() {}, cancel() {}});
globalThis.setTimeout = fn => { queueMicrotask(fn); return 123; };
globalThis.clearTimeout = () => {};
try {
 for (const fetchImpl of [async () => new Promise(() => {}), async () => new Response(staleBody, {headers:{'Content-Type':'application/json'}})]) {
  const timed = await collectTikiPrice(tikiRow, {fetchImpl, now:tikiNow});
  assert.equal(timed.reason, 'PRODUCT_TIMEOUT');
 }
} finally { globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout; }

// Invalid registry entries cannot send a request, including another platform.
for (const mutation of [
 {product_api:'https://shopee.vn/api/v2/products/101?spid=201'},
 {product_api:tikiBase.product_api + '&redirect=https://example.test'},
 {affiliate_url:'https://evil.example/'}, {id:'shopee:101'},
 {source_url:'https://lazada.vn/test'}, {seller:{...tikiBase.seller, seller_product_id:'999'}}
]) {
 const held = await collectTikiPrice({...tikiRow, baseline:JSON.stringify({...tikiBase, ...mutation})}, {now:tikiNow, fetchImpl:() => assert.fail('Invalid identity sent a request')});
 assert.equal(held.reason, 'PRODUCT_CONFIG_INVALID');
}
const variantBase = {...tikiBase, selected_variant:'Đỏ'};
const variantRow = {...tikiRow, baseline:JSON.stringify(variantBase)};
assert.equal((await collectTikiPrice(variantRow, tikiOptions(tikiProduct(tikiBase)))).reason, 'VARIANT_MISMATCH');
const variantProduct = {...tikiProduct(tikiBase), configurable_products:[{id:'201', price:100000, option1:'Đỏ'}]};
assert.equal((await collectTikiPrice(variantRow, tikiOptions(variantProduct))).reason, null);

// A >50% jump is held against the last publication, not the last failed attempt.
for (const price of [49999, 150001]) {
 const held = await savePriceSnapshot(tikiDB, await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase, price))));
 assert.equal(held.reason, 'PRICE_JUMP');
 assert.equal(priceRows('prices')[0].price_vnd, null);
}
const recovery = await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase, 150000)));
assert.equal((await savePriceSnapshot(tikiDB, recovery)).status, 'PUBLISHED');
const beforeLate = priceRows('prices');
assert.equal((await savePriceSnapshot(tikiDB, priceCandidate)).reason, 'OUT_OF_ORDER');
assert.deepEqual(priceRows('prices'), beforeLate);
const historyBeforeRollback = priceRows('price_history');
tikiDB.failBatchAt = 1;
await assert.rejects(savePriceSnapshot(tikiDB, recovery), /SIMULATED_D1_FAILURE/);
delete tikiDB.failBatchAt;
assert.deepEqual(priceRows('price_history'), historyBeforeRollback);
assert.deepEqual(priceRows('prices'), beforeLate);
assert.ok(tikiDB.sqlite.prepare("SELECT * FROM current_tiki_prices").all().length === 1);
tikiDB.sqlite.prepare('UPDATE tiki_products SET enabled = 0').run();
assert.equal(tikiDB.sqlite.prepare('SELECT * FROM current_tiki_prices').all().length, 0);
assert.equal((await savePriceSnapshot(tikiDB, await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase))))).reason, 'PRODUCT_CONFIG_CHANGED');
tikiDB.sqlite.prepare('UPDATE tiki_products SET enabled = 1').run();
// The view filters expired prices even when no new cron has run.
await savePriceSnapshot(tikiDB, await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase))));
tikiDB.sqlite.prepare("UPDATE prices SET expires_at = ?, observed_at = ?").run('2001-01-02T00:00:00.000Z', '2001-01-01T00:00:00.000Z');
assert.equal(tikiDB.sqlite.prepare('SELECT * FROM current_tiki_prices').all().length, 0);
tikiDB.close();

const priceRaceDB = new MemoryD1();
registerTiki(priceRaceDB, tikiBase);
const lowPrice = await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase)));
const highPrice = await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase, 200000)));
const priceRace = await Promise.all([savePriceSnapshot(priceRaceDB, lowPrice), savePriceSnapshot(priceRaceDB, highPrice)]);
assert.deepEqual(priceRace.map(result => result.status), ['PUBLISHED', 'HELD']);
assert.equal(priceRace[1].reason, 'PRICE_JUMP');
const halfPrice = await collectTikiPrice(tikiRow, tikiOptions(tikiProduct(tikiBase, 50000)));
assert.equal((await savePriceSnapshot(priceRaceDB, halfPrice)).status, 'PUBLISHED', 'Exactly 50% down is allowed');
assert.equal(priceRaceDB.sqlite.prepare("SELECT COUNT(*) n FROM price_history WHERE status = 'PUBLISHED'").get().n, 2);
assert.throws(() => priceRaceDB.sqlite.prepare('UPDATE prices SET price_vnd = NULL').run(), /CHECK constraint failed/);
priceRaceDB.close();

// Rotation, bounded GET count and continuing after one product's network error.
const rotationDB = new MemoryD1();
for (let i = 0; i < 7; i++) registerTiki(rotationDB, tikiBaseline(String(101 + i), String(201 + i)));
const visited = [];
const rotationTransport = async (url, options) => {
 const u = new URL(url), id = u.pathname.split('/').at(-1), spid = u.searchParams.get('spid');
 visited.push(id);
 if (id === '101') throw Error('Network error');
 return tikiTransport(tikiProduct(tikiBaseline(id, spid)))(url, options);
};
for (let i = 0; i < 3; i++) {
 const start = visited.length;
 const run = await runTikiPrices({JAYT_DATA_DB:rotationDB}, {now:tikiNow, fetchImpl:rotationTransport});
 assert.equal(run.records, TIKI_BATCH_SIZE);
 assert.equal(visited.length - start, TIKI_BATCH_SIZE);
}
assert.deepEqual(visited.slice(0, 7), ['101', '102', '103', '104', '105', '106', '107']);
assert.equal(rotationDB.sqlite.prepare('SELECT COUNT(*) n FROM price_history').get().n, 9);
assert.equal(rotationDB.sqlite.prepare('SELECT reason FROM prices WHERE product_id = ?').get('101').reason, 'PRODUCT_FETCH_OR_PARSE_FAILED');
rotationDB.close();
const emptyTikiDB = new MemoryD1();
assert.deepEqual(await runTikiPrices({JAYT_DATA_DB:emptyTikiDB}, {fetchImpl:() => assert.fail('Empty registry fetched')}), {status:'HELD', reason:'TIKI_PRODUCTS_MISSING', records:0, results:[]});
registerTiki(emptyTikiDB, tikiBase);
const independent = await runAllScheduled({JAYT_DATA_DB:emptyTikiDB}, tikiOptions(tikiProduct(tikiBase)));
assert.equal(independent.coupons.value.status, 'HELD');
assert.equal(independent.prices.value.results[0].status, 'PUBLISHED');
emptyTikiDB.close();
const couponFailureDB = new MemoryD1();
registerTiki(couponFailureDB, tikiBase);
const independentDB = {
 prepare(sql) { if (sql.includes('data_runs')) throw Error('SIMULATED_D1_FAILURE'); return couponFailureDB.prepare(sql); },
 batch(statements) { return couponFailureDB.batch(statements); }
};
await assert.rejects(runAllScheduled({JAYT_DATA_DB:independentDB}, tikiOptions(tikiProduct(tikiBase))), /SCHEDULED_STORAGE_FAILED/);
assert.equal(couponFailureDB.sqlite.prepare('SELECT status FROM prices').get().status, 'PUBLISHED', 'Tiki still runs when coupon storage rejects; scheduled failure remains visible');
couponFailureDB.close();
console.log('PASS: Tiki missing/zero price, stock, network, clock/expiry, identity, timeout/body cap, price fuse, transactional history, rotation and independent scheduled pipeline; mocked transport only.');

// Scan current files only, never git history. The generated test credential is
// runtime-only; source and config must not contain literal provider credentials.
async function scan(directory) {
 for (const entry of await readdir(directory, {withFileTypes:true})) {
  if (['.git', 'node_modules', '.wrangler'].includes(entry.name)) continue;
  const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
  if (entry.isDirectory()) await scan(path);
  else {
   const text = await readFile(path, 'utf8');
   assert.ok(!text.includes(credential), 'Credential persisted: ' + entry.name);
   assert.ok(!/(?:ACCESSTRADE_API_TOKEN|CLOUDFLARE_API_TOKEN_V3|TELEGRAM_BOT_TOKEN)\s*[:=]\s*['"][^'"\r\n]+['"]/.test(text), 'Literal credential: ' + entry.name);
   assert.ok(!/\b\d{6,}:[A-Za-z0-9_-]{30,}\b/.test(text), 'Literal Telegram credential: ' + entry.name);
   if (path.href.includes('/src/') || path.href.includes('/scripts/') || ['schema.sql', 'wrangler.toml', 'run.mjs', 'price-feed.mjs'].includes(entry.name)) assert.ok(!text.includes('\r'), 'LF required: ' + entry.name);
  }
 }
}
await scan(root);
const toml = await readFile(new URL('wrangler.toml', root), 'utf8');
for (const value of ['name = "jayt-data"', 'main = "src/index.js"', 'compatibility_date = "2026-10-01"', '"0 23 * * *"', '"0 11 * * *"', 'binding = "JAYT_DATA_DB"', 'database_id = "e96bd0b5-d582-476b-84bb-be2ab1d2bc7f"','PUBLISHER_ID = "7056405346456083290"']) assert.ok(toml.includes(value));
assert.ok(!toml.includes('ACCESSTRADE_API_TOKEN'));
assert.ok(calls.every(call => new URL(call.url).origin === 'https://api.accesstrade.vn' && call.method === 'GET'));

// Synthetic expansion of supplied sample rows; not production claims or data.
const expanded = rows(300);
const benchmarkPages = Array.from({length:6}, (_, page) => ({data:expanded.slice(page * 50, (page + 1) * 50), count:300}));
const cpuSamples = [], wallSamples = [], stageSamples = [];
let lastBenchBatch;
for (let i = 0; i < 6; i++) {
 const benchDB = new MemoryD1();
 const fetchImpl = transport({campaignPages:[bigCampaignText], couponPages:benchmarkPages});
 const startCPU = process.cpuUsage();
 const start = performance.now();
 const benchBatch = await collect(config, {fetchImpl, now});
 lastBenchBatch = benchBatch;
 const collectedAt = performance.now();
 const {payload:benchData} = await normalize(benchBatch, now());
 const normalizedAt = performance.now();
 const benchResult = await saveSnapshot(benchDB, benchData, expected.observed_at, expected.observed_at);
 const finishedAt = performance.now();
 const wall = finishedAt - start;
 const cpu = process.cpuUsage(startCPU);
 assert.equal(benchResult.status, 'PUBLISHED');
 assert.equal(benchResult.records, 300);
 const benchPayload = JSON.parse(benchDB.snapshots()[0].payload);
 assert.equal(project(benchPayload, observed + 1).length, 300);
 cpuSamples.push((cpu.user + cpu.system) / 1000);
 wallSamples.push(wall);
 stageSamples.push([collectedAt - start, normalizedAt - collectedAt, finishedAt - normalizedAt]);
 benchDB.close();
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
assert.deepEqual(derive(lastBenchBatch, [], observed), reference.derive(lastBenchBatch, [], observed), 'Cached normalization must preserve the 300-record reference result');
// Aggregate 30 iterations because Windows per-process CPU ticks are coarse.
const normalizationCPU = process.cpuUsage();
for (let i = 0; i < 30; i++) await normalize(lastBenchBatch, observed);
const normalizationUsage = process.cpuUsage(normalizationCPU);
console.log(`CPU local Node, 300 records + 3 MiB campaigns, full scheduled run: cold=${cpuSamples[0].toFixed(3)} ms; warm median=${median(cpuSamples.slice(1)).toFixed(3)} ms; wall warm median=${median(wallSamples.slice(1)).toFixed(3)} ms.`);
console.log('Warm stage wall medians (collection / normalization / D1 simulation): ' + [0, 1, 2].map(i => median(stageSamples.slice(1).map(stages => stages[i])).toFixed(3)).join(' / ') + ' ms.');
console.log(`CPU normalization only, 300 records, mean of 30 runs: ${((normalizationUsage.user + normalizationUsage.system) / 30000).toFixed(3)} ms.`);
console.log('Local Node CPU includes fake transport and SQLite; Cloudflare 10 ms CPU is not verified without deployment.');
console.log(`PASS: ${payload.records.length} fixture records accepted by project/recordReason; fuse, pagination, GET-only origin, timeout, D1 retention, 404, credential scan.`);
db.close();
