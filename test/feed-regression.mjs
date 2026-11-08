// V2-251: mẫu tự dựng, reconstructed from local logs, schemas and job fixtures.
// No fixture is a price/affiliate/redirect witness or a production publication.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {D1Sim} from './d1-sim.mjs';
import {d1Client, runFeedJob} from '../scripts/price-feed-job.mjs';
import {runCouponJob} from '../scripts/coupon-job.mjs';
import {runDealJob} from '../scripts/deal-feed-job.mjs';
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';
import {collectTikTokShopProducts} from '../scripts/tiktokshop-feed-job.mjs';
import {collectLazadaProducts, parseLazAffiliateCsv} from '../scripts/lazada-feed-job.mjs';
import {runPartnerOffersJob, PARTNER_OFFERS_ENDPOINT} from '../scripts/partner-offers-job.mjs';
import {collectFeedJobs, JOBS} from '../scripts/feed-jobs.mjs';
import {publishDiscovery} from '../scripts/book-deals-sync.mjs';
import {fixtureHttp} from '../lib/fixture-http.mjs';
import {couponRows, dealRows, observedAt, publisherId} from '../tests/fixtures/local-delta-sync.mjs';
import {fixtureIsbn} from '../fixtures/tiki-books.sample.mjs';
import {couponMultiSample, sampleNow} from '../fixtures/coupon-multi.sample.mjs';
import {COUPON_JOBS, collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000251', CLOUDFLARE_API_TOKEN_V3: randomUUID()};
const now = () => Date.parse(observedAt) + 2 * 3600000;
const load = async name => JSON.parse(await readFile(new URL('../fixtures/' + name, import.meta.url), 'utf8'));
const temporary = await mkdtemp(new URL('../.tmp-feed-regression-', import.meta.url));
const results = [];
const client = sim => d1Client(env, sim.fetch, {sleep: async () => {}});
const pages = rows => [{rows, evidence: {observed_at: observedAt, endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false'}}];
function measured(job, sim, records, scope = 'actual writer / local SQLite only') {
 const metrics = {...sim.metrics};
 assert.equal(metrics.errors7400, 0, job + ': no unforced 7400');
 assert.ok(metrics.rows_read * 6 < 1000000, job + ': estimated six runs/day budget');
 results.push({job, records, ...metrics, estimated_reads_day: metrics.rows_read * 6, repeat_writes: 0, scope});
}
async function repeat(job, sim, run, table, minimum) {
 const first = await run();
 assert.equal(first.status, 'PUBLISHED', job + ': ' + JSON.stringify(first));
 const count = sim.db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
 assert.ok(count >= minimum * 0.95, job + ': >=95% valid rows persisted');
 const firstMetrics = {...sim.metrics};
 sim.resetMetrics();
 const second = await run();
 assert.equal(second.status, 'PUBLISHED', JSON.stringify(second));
 assert.equal(sim.metrics.rows_written, 0, job + ': replay must write zero rows');
 // Count reads of both cold and warm runs in the daily estimate.
 firstMetrics.rows_read += sim.metrics.rows_read;
 sim.metrics = firstMetrics; measured(job, sim, count);
}

async function limitsAndFaults() {
 const sim = new D1Sim({schema: 'CREATE TABLE probe(id INTEGER PRIMARY KEY, value TEXT CHECK(value != \'bad\'));'});
 const post = payload => sim.fetch('', {body: JSON.stringify(payload)});
 const select = n => ({sql: 'SELECT ' + Array(n).fill('?').join(','), params: Array(n).fill(1)});
 assert.equal((await post(select(100))).status, 200);
 assert.equal((await post(select(101))).status, 400);
 assert.equal((await post([{sql: 'SELECT 1', params: []}])).status, 400, 'catches legacy REST array envelope');
 assert.equal((await post({sql: 'SELECT 1 /*' + 'x'.repeat(100000) + '*/', params: []})).status, 400);
 assert.equal((await post({sql: 'SELECT ?', params: ['x'.repeat(1000000)]})).status, 413);
 sim.limits.restSingleEnvelope = false;
 assert.equal((await post(Array(100).fill({sql: 'SELECT 1', params: []}))).status, 200);
 assert.equal((await post(Array(101).fill({sql: 'SELECT 1', params: []}))).status, 400);
 assert.equal((await post([select(60), select(60)])).status, 200, 'bind limit is per SQL, not per request');
 const unicode = {sql: 'SELECT ?', params: ['đ'.repeat(100)]};
 sim.limits.requestBytes = Buffer.byteLength(JSON.stringify(unicode));
 assert.equal((await post(unicode)).status, 200);
 sim.limits.requestBytes--; assert.equal((await post(unicode)).status, 413, 'count UTF-8 bytes');
 sim.limits.requestBytes = 1000000;
 const rolled = await post([{sql: 'INSERT INTO probe VALUES (?,?)', params: [1, 'ok']}, {sql: 'INSERT INTO probe VALUES (?,?)', params: [2, 'bad']}]);
 assert.equal(rolled.status, 400); assert.equal(sim.db.prepare('SELECT COUNT(*) n FROM probe').get().n, 0, 'batch rollback');
 assert.equal(sim.metrics.rows_written, 0, 'rolled back writes are not committed writes');
 for (const body of ['{', 'null', '[null]', '42']) {
  const before = sim.metrics.errors7400;
  assert.equal((await sim.fetch('', {body})).status, 400);
  assert.equal(sim.metrics.errors7400, before + 1, 'malformed envelopes count 7400');
 }
 assert.equal((await post({sql: 'INSERT INTO probe VALUES (9,\'ok\'); DELETE FROM probe', params: []})).status, 400, 'never silently drop trailing SQL');
 assert.equal(sim.db.prepare('SELECT COUNT(*) n FROM probe').get().n, 0);
 sim.db.exec('CREATE TABLE audit(id INTEGER); CREATE TRIGGER probe_audit AFTER INSERT ON probe BEGIN INSERT INTO audit VALUES (NEW.id); END;');
 sim.resetMetrics();
 const returning = await (await post({sql: 'INSERT INTO probe VALUES (?,?) RETURNING id', params: [1, 'ok']})).json();
 assert.equal(returning.result[0].results[0].id, 1);
 assert.equal(returning.result[0].meta.changes, 1);
 assert.equal(returning.result[0].meta.rows_written, 2, 'RETURNING and trigger writes are counted');
 assert.equal(sim.metrics.rows_written, 2);
 const meters = await (await post([{sql: 'SELECT * FROM probe', params: []}, {sql: 'SELECT 1', params: []}])).json();
 assert.equal(meters.result[0].meta.rows_read, 1);
 assert.equal(meters.result[1].meta.rows_read, 0, 'per-statement metadata is not cumulative');
 const query = client(sim);
 for (const status of [429, 500, 502, 503]) {
  sim.inject({status, times: 2});
  const before = sim.metrics.requests;
  await query('SELECT 1'); assert.equal(sim.metrics.requests - before, 3);
 }
 for (const [status, code, attempts] of [[400, 7400, 1], [400, 7500, 1], [429, 7500, 3], [503, 7500, 3]]) {
  sim.inject({status, code, times: 10});
  const before = sim.metrics.requests;
  await assert.rejects(query('SELECT 1'), /D1_REQUEST_FAILED/);
  assert.equal(sim.metrics.requests - before, attempts); sim.faults = [];
 }
 sim.close();
}

async function coreJobs() {
 for (const [job, count] of [['coupon-shopee', 5000], ['deal-tiki', 1000], ['deal-cellphones', 359], ['deal-cellphones', 543]]) {
  const sim = new D1Sim({schema}), stateDir = join(temporary, job + '-' + count);
  const rows = job === 'coupon-shopee' ? couponRows(count) : dealRows(count);
  if (job === 'deal-tiki') for (const row of rows) {
   row.domain = 'tiki.vn'; row.product_id = String(Number(row.product_id) + 10000);
   row.discount = 300000; row.discount_rate = 0.4;
   row.aff_link = 'https://go.isclix.com/deep_link/' + publisherId + '/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/mau-p' + row.product_id + '.html?spid=' + row.product_id);
  }
  // One invalid source record must not hold the valid remainder.
  if (job === 'coupon-shopee') rows.push({...rows[0], id: 'bad-row', coupons: []});
  else rows.push({...rows[0], product_id: 'bad-row', price: -1});
  sim.inject({status: 503});
  if (job !== 'deal-cellphones') for (const table of job === 'coupon-shopee' ? ['coupon_feed_stage', 'coupon_feed_runs'] : ['deal_feed_stage', 'deal_feed_runs']) {
   sim.inject({status: 503, afterCommit: true, match: q => q.sql.startsWith('INSERT INTO ' + table)});
  }
  const run = job === 'coupon-shopee'
   ? () => runCouponJob({execute: true, publisherId, previousRows: 5000, pagesOverride: pages(rows)}, {now, env, stateDir, query: client(sim)})
   : () => runDealJob({execute: true, domain: rows[0].domain, pagesOverride: pages(rows)}, {now, env, stateDir,
    ...(job === 'deal-cellphones' ? {fetchImpl: sim.fetch, d1Options: {logFile: join(temporary, 'cellphones.log'), sleep: async () => {}}} : {query: client(sim), fetchImpl: async url => {
     const id = new URL(url).pathname.match(/products\/(\d+)/)?.[1];
     return new Response(JSON.stringify({id: Number(id), price: 300000, original_price: 500000, inventory_status: 'available', current_seller: {product_id: Number(id), price: 300000}}), {status: 200, headers: {'content-type': 'application/json', date: new Date(now()).toUTCString()}});
    }})});
  try { await repeat(job + (job === 'deal-cellphones' ? '-' + count : ''), sim, run, job === 'coupon-shopee' ? 'coupon_feed_shopee' : 'deal_feed', count); }
  finally { sim.close(); }
 }
 const sim = new D1Sim({schema});
 try {
  const csv = ['sku,name,url,price,discount,image,desc,category'];
  for (let i = 1; i <= 4982; i++) csv.push([i, 'Sách mẫu tự dựng', 'https://tiki.vn/mau-p' + i + '.html?spid=' + i, 100000, 80000, 'https://vcdn.tikicdn.com/test.png', '', 'Sách'].join(','));
  csv.push('9999,Sách lỗi,https://tiki.vn/mau-p9999.html?spid=9999,100000,0,https://vcdn.tikicdn.com/test.png,,Sách');
  const feedFile = join(temporary, 'price.csv'), spidsFile = join(temporary, 'spids.json');
  await writeFile(feedFile, csv.join('\n')); await writeFile(spidsFile, '[]');
  sim.inject({status: 429});
  for (const table of ['price_feed_stage', 'price_feed_runs']) sim.inject({status: 503, afterCommit: true, match: q => q.sql.startsWith('INSERT INTO ' + table)});
  const run = () => runFeedJob({execute: true, feedFile, spidsFile, lastModified: observedAt, previousRows: 4982}, {now, env, query: client(sim)});
  await repeat('price-job', sim, run, 'prices', 4982);
 } finally { sim.close(); }
}

async function isolatedCatalogFailure() {
 const sim = new D1Sim({schema}), rows = dealRows(359);
 const stateDir = join(temporary, 'isolated-catalog');
 const run = () => runDealJob({execute: true, domain: 'cellphones.com.vn', pagesOverride: pages(rows)}, {now, env, stateDir, fetchImpl: sim.fetch,
  d1Options: {logFile: join(temporary, 'isolated.log'), sleep: async () => {}}});
 try {
  sim.inject({times: 2, message: 'CHECK constraint failed: private_row_data', match: q => q.sql.startsWith('INSERT INTO catalog_items') && q.params[0] === 'cellphones:3'});
  const first = await run();
  assert.equal(first.status, 'PUBLISHED', JSON.stringify(first)); assert.equal(first.records, 358); assert.equal(first.held, 1);
  assert.equal(sim.db.prepare('SELECT COUNT(*) n FROM deal_feed').get().n, 358);
  sim.resetMetrics();
  assert.equal((await run()).status, 'PUBLISHED'); assert.equal(sim.metrics.rows_written, 0);
  const recovered = await run();
  assert.equal(recovered.changed_records, 1, 'failed row is not cached as published');
  assert.equal(sim.db.prepare('SELECT COUNT(*) n FROM deal_feed').get().n, 359);
  sim.db.exec('ALTER TABLE catalog_items RENAME COLUMN specs_json TO missing_specs_json');
  rows[0].name += ' thay đổi';
  const held = await run();
  assert.equal(held.status, 'HELD'); assert.equal(held.d1_message, 'D1_SCHEMA_OR_SQL', 'schema failures stay fatal; never discard the whole feed row by row');
 } finally { sim.close(); }
}

// These collectors have NO D1 writer in this checkout. Test the actual code,
// never substitute a made-up publisher to make the PUBLISHED count look green.
async function offlineOnly(job, run, expected) {
 const sim = new D1Sim({schema});
 try {
  const first = await run(), second = await run();
  assert.ok(first.records.length >= expected * 0.95, job + ': valid source records survive');
  assert.deepEqual(second.records, first.records, job + ': deterministic replay');
  assert.equal(first.writes ?? 0, 0); assert.notEqual(first.status, 'PUBLISHED');
  assert.equal(sim.db.prepare('SELECT COUNT(*) n FROM catalog_items').get().n, 0);
  measured(job, sim, first.records.length, 'collector only; NO D1 writer exercised; publication HELD');
 } finally { sim.close(); }
}

async function offlineJobs() {
 const shopee = await load('at-datafeed-shopee.sample.json');
 shopee.data = Array.from({length: 1000}, (_, i) => {
  const id = String(900000 + i), url = 'https://shopee.vn/product/800001/' + id;
  return {...shopee.data[0], product_id: id, url, aff_link: 'https://go.isclix.com/deep_link/' + publisherId + '/4751584435713464237?url=' + encodeURIComponent(url)};
 });
 shopee.data.push({...shopee.data[0], product_id: 'invalid', aff_link: ''});
 const s = collectShopeeProducts(shopee, {now: now()});
 assert.equal(s.held.length, 1); await offlineOnly('shopee-product', () => collectShopeeProducts(shopee, {now: now()}), 1000);
 const tiktok = await load('tiktokshop-product-feeds.sample.json');
 tiktok.data = Array.from({length: 1000}, (_, i) => ({...tiktok.data[0], product_id: String(900000 + i)}));
 tiktok.data.push({...tiktok.data[0], product_id: 'bad', aff_link: ''});
 const t = collectTikTokShopProducts(tiktok, {now: now()});
 assert.equal(t.publication, 'HELD_FIXTURE'); assert.equal(t.held.length, 1);
 await offlineOnly('tiktokshop-feed', () => collectTikTokShopProducts(tiktok, {now: now()}), 1000);
 const direct = parseLazAffiliateCsv(await readFile(new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url), 'utf8'))[0];
 const lazada = {fixtureOnly: true, data: Array.from({length: 1000}, (_, i) => {
  const id = String(3011563345 + i);
  return {...direct, product_id: id, product_url: 'https://www.lazada.vn/products/mau-i' + id + '-s14772687954.html'};
 })};
 lazada.data.push({...direct, price: 0});
 const l = collectLazadaProducts({lazaffiliate: lazada}, {now: now()});
 assert.equal(l.publication, 'HELD_FIXTURE'); assert.equal(l.held.length, 1);
 await offlineOnly('lazada-feed', () => collectLazadaProducts({lazaffiliate: lazada}, {now: now()}), 1000);
 const partner = await load('partner-offers.sample.json');
 const body = partner.responses[PARTNER_OFFERS_ENDPOINT].body;
 const original = body.data;
 body.data = Array.from({length: 49}, (_, i) => ({...original[i % original.length], id: 'TEST-' + i}));
 body.data.push({...original[0], id: 'BAD', content: ''}); body.count = 50;
 const p = await runPartnerOffersJob({...partner, now: now(), http: fixtureHttp(partner.responses)});
 assert.equal(p.publication, 'HELD_FIXTURE'); assert.equal(p.held.length, 1);
 await offlineOnly('partner-offers', () => runPartnerOffersJob({...partner, now: now(), http: fixtureHttp(partner.responses)}), 49);
 const csv = ['sku,name,url,price,discount,image,desc,category'], products = {}, affiliates = {};
 for (let i = 1; i <= 35; i++) {
  const url = 'https://tiki.vn/mau-p' + i + '.html?spid=' + i, title = 'Sách mẫu tự dựng ' + i;
  csv.push([i, title, url, 100000, 80000, 'https://vcdn.tikicdn.com/test.png', '', 'Sách kỹ năng'].join(','));
  products[i] = {status: 200, observed_at: observedAt, body: {id: i, name: title, price: 80000, original_price: 100000,
   inventory_status: 'available', current_seller: {name: 'Mẫu tự dựng', product_id: i, price: 80000}, authors: [{name: 'Mẫu tự dựng'}], images: [{base_url: 'https://vcdn.tikicdn.com/test.png'}],
   specifications: [{attributes: [{code: 'isbn13', name: 'ISBN', value: fixtureIsbn(i)},
    {code: 'publisher_vn', name: 'Nhà xuất bản', value: 'NXB mẫu tự dựng'},
    {code: 'number_of_page', name: 'Số trang', value: '120'}, {code: 'book_cover', name: 'Loại bìa', value: 'Bìa mềm'}]}]}};
  affiliates[i] = 'https://go.isclix.com/deep_link/' + publisherId + '/4348614231480407268?url=' + encodeURIComponent(url);
 }
 const b = await collectFeedJobs({fixtureOnly: true, tiki: {observed_at: observedAt, csv: csv.join('\n'), products, affiliates}}, {jobs: ['books-tiki'], now: now()});
 assert.equal(b.publication, 'HELD_FIXTURE');
 await assert.rejects(publishDiscovery(b, {}, {now: now()}), /PUBLICATION_HELD/);
 await offlineOnly('books-tiki', () => collectFeedJobs({fixtureOnly: true, tiki: {observed_at: observedAt, csv: csv.join('\n'), products, affiliates}}, {jobs: ['books-tiki'], now: now()}), 35);
 const ps = await readFile(new URL('../feed-jobs.ps1', import.meta.url), 'utf8');
 assert.ok(ps.includes('FEED_JOBS_EXECUTE_FORBIDDEN'));
 assert.ok(JOBS.every(j => j === 'books-tiki' || j.startsWith('partner-offers-')), 'actual runner inventory remains offline discovery only');
 assert.deepEqual([...new Set(results.map(r => r.job.replace(/-359$|-543$/, '')))].sort(),
  ['coupon-shopee', 'deal-tiki', 'deal-cellphones', 'price-job', 'shopee-product', 'tiktokshop-feed', 'lazada-feed', 'partner-offers', 'books-tiki'].sort());
}

// The runner also exposes coupon collectors added after the nine-job brief.
// Exercise its current inventory without inventing publication transports.
async function runnerCoverage() {
 const input = couponMultiSample();
 for (const job of COUPON_JOBS) {
  const expected = collectMultiCoupons(input, {jobs: [job], now: sampleNow});
  assert.ok(expected.records.length > 0, job + ': fixture includes valid coupons');
  const run = () => collectFeedJobs({fixtureOnly: true, coupons: input}, {jobs: [job], now: sampleNow});
  const first = await run(), second = await run();
  assert.deepEqual(first.coupons.records, expected.records, job + ': runner preserves coupon result');
  assert.deepEqual(second.coupons.records, first.coupons.records);
  assert.equal(first.publication, 'HELD_FIXTURE'); assert.equal(first.writes, 0);
 }
 const partnerOffers = await load('partner-offers.sample.json');
 for (const job of JOBS.filter(job => job.startsWith('partner-offers-'))) {
  const first = await collectFeedJobs({fixtureOnly: true, partnerOffers}, {jobs: [job], now: now()});
  const second = await collectFeedJobs({fixtureOnly: true, partnerOffers}, {jobs: [job], now: now(), previous: first});
  assert.equal(first.sources.find(source => source.job === job)?.enabled, true);
  assert.deepEqual(second.partnerRecords, first.partnerRecords);
  assert.equal(first.publication, 'HELD_FIXTURE'); assert.equal(first.writes, 0);
 }
 console.log('PASS runner inventory: ' + [...JOBS, ...COUPON_JOBS].join(', ') + '; collectors only, no publication claim.');
}

try {
 await limitsAndFaults(); await coreJobs(); await isolatedCatalogFailure(); await offlineJobs(); await runnerCoverage();
 console.log('PASS local regression — mẫu tự dựng; no network; no real D1. G3 NOT PROVEN: five collector-only jobs, no real schema/PRICE_JOB.log. rows_read = plan/trigger estimate, rows_written = SQLite total_changes, excluding index billing.');
 console.table(results);
} finally { await rm(temporary, {recursive: true, force: true}); }
