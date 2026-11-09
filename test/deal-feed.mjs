import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {
 ALLOWED_DOMAINS, CAMPAIGN_IDS, DOMAIN_POLICIES, MAX_SELECTED, REPAIR_LINKS_SQL, argumentsFor, collectDeals, fetchDealPages, isJaytVertical, parseDealRow, parseSourceUpdatedAt,
 rawGet, readToken, runDealJob as runDealJobImpl, verifyTikiDeals, TIKI_PRICE_CHECK_LIMIT
} from '../scripts/deal-feed-job.mjs';
import {collectTikiDealPrice, tikiDealProductApi} from '../src/tiki.js';

const DOMAIN = 'shopee.vn';
function fixtureTikiId(id) { return String(100000 + [...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)); }
function aff(id, host = 'shopee.vn') { return 'https://go.isclix.com/deep_link/7056405346456083290/' + (CAMPAIGN_IDS[host.replace(/^www\./, '')] || '987654321') + '?url=' + encodeURIComponent('https://' + host + (['tiki.vn', 'www.tiki.vn'].includes(host) ? '/synthetic-p' + fixtureTikiId(id) + '.html?spid=201' : '/sp-' + id)); }
function tikiPriceResponse(url, overrides = {}, status = 200) {
 const id = new URL(url).pathname.split('/').pop();
 return new Response(JSON.stringify({id, price: 76300, current_seller: {product_id: '201', price: 76300}, inventory_status: 'available', ...overrides}),
  {status, headers: {'content-type': 'application/json', date: new Date(tikiNow).toUTCString()}});
}
// "now" sits just under 1 day after the source's own update_time, well inside the 3-day freshness window.
const now = Date.parse('2026-10-31T10:00:00Z');
function row(id, overrides = {}) {
 // Real CellphoneS row shape (31/10): price is the ORIGINAL price, discount is
 // what the customer actually pays, discount_rate is a 0-1 fraction (0.69 = 69%).
 return {domain: DOMAIN, product_id: id, merchant: 'shopee', name: 'Sạc dự phòng 10000mAh', cate: '',
  price: 500000, discount: 350000, discount_rate: 0.3, status_discount: 1,
  update_time: '31-10-2026', campaign: 'shopee-smartlink', promotion: 'Giảm 30%',
  image: 'https://cf.shopee.vn/img-' + id + '.jpg', aff_link: aff(id), ...overrides};
}
function evidence() { return {endpoint: 'https://api.accesstrade.vn/v1/datafeeds?domain=' + DOMAIN + '&limit=50&page=1', observed_at: '2026-10-31T10:00:00.000Z'}; }
const tikiNow = Date.parse('2026-11-02T10:00:00Z');
function tikiRow(id, overrides = {}) {
 // Supplied 02/11 shape; all generated rows below are offline fixtures.
 return row(id, {domain: 'tiki.vn', merchant: 'tiki', name: 'Sản phẩm thử nghiệm', cate: '',
  price: 218000, discount: 76300, discount_rate: 0.65, update_time: '02-11-2026',
  promotion: 'Giảm 65%', image: 'https://salt.tikicdn.com/img-' + id + '.jpg', aff_link: aff(id, 'tiki.vn'), ...overrides});
}
function tikiEvidence() { return {endpoint: 'https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&limit=50&page=1', observed_at: new Date(tikiNow).toISOString()}; }
function approvedRow(domain, id, overrides = {}) {
 // Synthetic fixtures only: real provider domains/field shapes still need measurement.
 return tikiRow(id, {domain, merchant: domain === 'concung.com' ? 'concung' : 'klookvn',
  aff_link: aff(id, domain), ...overrides});
}

function makeEnv() {
 const sqlite = new DatabaseSync(':memory:');
 return {sqlite, env: {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: randomUUID(), CLOUDFLARE_API_TOKEN_V3: randomUUID()}};
}
function makeTransport(sqlite) {
 return async (url, request) => {
  if (new URL(url).hostname === 'tiki.vn') return tikiPriceResponse(url);
  const payload = JSON.parse(request.body);
  const result = (Array.isArray(payload) ? payload : [payload]).map(({sql, params}) => {
   const statement = sqlite.prepare(sql);
   return statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
  });
  return {status: 200, async json() { return {success: true, result}; }};
 };
}
const count = (sqlite, table) => sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
// CellphoneS always counts as the vertical; Shopee/Lazada need an approved cate.
const CELLPHONES_APPROVED = [];

export async function testDealFeed() {
 const cacheDir = await mkdtemp(new URL('../.tmp-deal-delta-', import.meta.url));
 const cachePaths = new WeakMap();
 let cacheNumber = 0;
 const runDealJob = (options, deps) => {
  const transport = deps.query || deps.fetchImpl;
  if (!cachePaths.has(transport)) cachePaths.set(transport, cacheDir + '/' + cacheNumber++);
  return runDealJobImpl(options, {...deps, stateDir: cachePaths.get(transport), d1Options: {logFile: cacheDir + '/FEED_JOBS.log', sleep: async () => {}}});
 };
 const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');

 // --- parseSourceUpdatedAt: DD-MM-YYYY and DD-MM-YYYYTHH:mm:ss, VN wall clock ---
 assert.equal(new Date(parseSourceUpdatedAt('31-10-2026')).toISOString(), '2026-10-30T17:00:00.000Z');
 assert.equal(new Date(parseSourceUpdatedAt('31-10-2026T08:30:00')).toISOString(), '2026-10-31T01:30:00.000Z');
 assert.equal(parseSourceUpdatedAt('not-a-date'), null);
 assert.equal(parseSourceUpdatedAt('2026-10-31'), null, 'only the real DD-MM-YYYY shape is accepted, never guessed');

 // --- isJaytVertical: CellphoneS is always the vertical; Shopee/Lazada need an approved cate ---
 assert.equal(isJaytVertical('cellphones.com.vn', ''), true);
 assert.equal(isJaytVertical('shopee.vn', ''), false, 'empty cate (real Shopee shape) never defaults to selected');
 assert.equal(isJaytVertical('shopee.vn', 'Điện thoại', []), false, 'no keyword guessing: only an approved exact match counts');
 assert.equal(isJaytVertical('lazada.vn', 'health_and_beauty', ['mobiles_tablets']), false);
 assert.equal(isJaytVertical('lazada.vn', 'mobiles_tablets', ['mobiles_tablets']), true);
 assert.ok(ALLOWED_DOMAINS.includes('tiki.vn'));
 assert.equal(isJaytVertical('tiki.vn', ''), true, 'Tiki empty category needs no inferred vertical');

 // --- parseDealRow: real field shapes confirmed 31/10 ---
 const normal = parseDealRow(row('1'), DOMAIN, CELLPHONES_APPROVED, now);
 // Shopee's real cate is empty and has no approved list here, so plain Shopee
 // rows hold NOT_A_JAYT_VERTICAL; re-check the same row on cellphones.com.vn
 // (where category never blocks) to exercise the rest of the pipeline.
 assert.equal(normal.held, 'NOT_A_JAYT_VERTICAL');
 const cpRow = (id, overrides = {}) => row(id, {domain: 'cellphones.com.vn', aff_link: aff(id, 'cellphones.com.vn'), ...overrides});
 const cpNormal = parseDealRow(cpRow('1'), 'cellphones.com.vn', [], now);
 assert.ok(cpNormal.record, 'price 500000 -> discount 350000 is a real 30% drop, matches the stated rate');
 assert.equal(cpNormal.record.price_vnd, 350000, 'price_vnd is the price actually paid, not the original price');
 assert.equal(cpNormal.record.listing_price_vnd, 500000);
 assert.equal(cpNormal.record.discount_rate, 30);

 // Decode source text exactly once, on every storefront, before name guards.
 for (const domain of ALLOWED_DOMAINS) {
  const parse = overrides => parseDealRow(row('entities', {domain, cate: 'approved', aff_link: aff('entities', domain), ...overrides}), domain, ['approved'], now);
  for (const [input, expected] of [
   ['Lock&amp;Lock', 'Lock&Lock'], ['Lock&amp;amp;Lock', 'Lock&amp;Lock'],
   ['&quot;Lock&quot; &#39;Lock&#39;', '"Lock" \'Lock\''],
   ['Lock&#38;Lock &#x26; &#X1F600; &#128512;', 'Lock&Lock & 😀 😀'],
   ['Tên thường không đổi', 'Tên thường không đổi'],
   ['&#0; &#55296; &#x110000; &unknown;', '&#0; &#55296; &#x110000; &unknown;']
  ]) {
   const result = parse({name: input, merchant: input});
   assert.equal(result.record?.name, expected, domain + ': ' + input);
   assert.equal(result.record?.merchant, expected, domain + ': merchant ' + input);
  }
  for (const name of ['<b>Lock</b>', '&lt;b&gt;Lock&lt;/b&gt;', 'Lock &#60;b&#62;', 'Lock &#x3C;b&#x3e;', 'Lock <', 'Lock >']) {
   assert.equal(parse({name}).held, 'NAME_HAS_MARKUP', domain + ': ' + name);
  }
 }

 const cellphonesReal = parseDealRow(cpRow('2', {price: 15990000, discount: 4890000, discount_rate: 0.69}), 'cellphones.com.vn', [], now);
 assert.ok(cellphonesReal.record, 'real CellphoneS sample from 31/10');
 assert.equal(cellphonesReal.record.price_vnd, 4890000);
 assert.equal(cellphonesReal.record.listing_price_vnd, 15990000);
 assert.equal(cellphonesReal.record.discount_rate, 69);

 const rateTimes100 = parseDealRow(cpRow('3', {price: 100000, discount: 61000, discount_rate: 0.39}), 'cellphones.com.vn', [], now);
 assert.ok(rateTimes100.record, 'Math.round(0.39) must not be read as 0% and reject every row');
 assert.equal(rateTimes100.record.discount_rate, 39);

 const noSalePrice = parseDealRow(cpRow('4', {discount: 0, discount_rate: 1}), 'cellphones.com.vn', [], now);
 assert.equal(noSalePrice.held, 'NO_SALE_PRICE', 'discount=0, rate=1 (real Shopee shape) is "no price published", never a literal 100% off');

 const equalPrice = parseDealRow(cpRow('5', {discount: 500000, discount_rate: 0}), 'cellphones.com.vn', [], now);
 assert.equal(equalPrice.held, 'DISCOUNT_RATE_MISSING', 'an equal price is never a discount');

 const inactive = parseDealRow(cpRow('6', {status_discount: 0}), 'cellphones.com.vn', [], now);
 assert.equal(inactive.held, 'DEAL_STATUS_INACTIVE');

 const mismatch = parseDealRow(cpRow('7', {discount_rate: 0.9}), 'cellphones.com.vn', [], now);
 assert.equal(mismatch.held, 'DISCOUNT_RATE_MISMATCH', 'a stated rate that contradicts price/discount is held, not trusted blindly');

 const below = parseDealRow(cpRow('8', {price: 100000, discount: 85000, discount_rate: 0.15}), 'cellphones.com.vn', [], now);
 assert.equal(below.held, 'DISCOUNT_BELOW_THRESHOLD');

 // Lazada: update_time 5 years stale (real sample: 15-09-2021 vs. a 31/10/2026 run).
 const stale = parseDealRow(cpRow('9', {update_time: '15-09-2021'}), 'cellphones.com.vn', [], now);
 assert.equal(stale.held, 'SOURCE_STALE', 'a 2021 update_time while JayT runs in 2026 must never look fresh');
 const badClock = parseDealRow(cpRow('10', {update_time: 'garbage'}), 'cellphones.com.vn', [], now);
 assert.equal(badClock.held, 'SOURCE_UPDATED_AT_INVALID');

 const wrongDestination = parseDealRow(cpRow('11', {aff_link: aff('11', 'lazada.vn')}), 'cellphones.com.vn', [], now);
 assert.equal(wrongDestination.held, 'AFFILIATE_LINK_INVALID', 'the aff_link must land back on the row\'s own storefront');
 const realLink = 'https://go.isclix.com/deep_link/4751584435713464237?url=' + encodeURIComponent('https://cellphones.com.vn/p-12');
 assert.equal(parseDealRow(cpRow('12', {aff_link: realLink}), 'cellphones.com.vn', [], now).record.affiliate_url,
  realLink.replace('/4751584435713464237?', '/7056405346456083290/6259155740535091857?'), 'source links bind the JayT publisher and campaign');
 for (const [domain, campaign] of Object.entries(CAMPAIGN_IDS)) {
  const single = 'https://go.isclix.com/deep_link/7056405346456083290?url=https%3a%2f%2f' + domain + '%2fp%3fa%3d1%26b%3d2';
  const double = single.replace('?url=', '/' + campaign + '?url=');
  const parse = aff_link => parseDealRow(row('campaign', {domain, cate: 'approved', aff_link}), domain, ['approved'], now);
  assert.equal(parse(single).record.affiliate_url, double, domain + ': preserve encoded destination');
  assert.equal(parse(double).record.affiliate_url, double, domain + ': correct two-id link unchanged');
  assert.deepEqual(parse(single.replace('?url=', '/999?url=')), {held: 'AFFILIATE_CAMPAIGN_MISMATCH'});
 }
 {
  const {sqlite} = makeEnv(); sqlite.exec(schema);
  const original = 'https://go.isclix.com/deep_link/7056405346456083290?url=https%3a%2f%2fcellphones.com.vn%2fp%3fx%3d1%26y%3d2';
  const repaired = original.replace('?url=', '/6259155740535091857?url=');
  const isoFixture = () => new Date(now).toISOString();
  const insert = sqlite.prepare(`INSERT INTO deal_feed (domain, product_id, name, price_vnd, listing_price_vnd,
   discount_rate, affiliate_url, source_updated_at, observed_at, run_id) VALUES (?, ?, 'Fixture', 70, 100, 30, ?, ?, ?, 'fixture')`);
  const fixtures = [original, repaired, original.replace('?url=', '/999?url='),
   original.replace('/7056405346456083290?', '/bad/id?'), original.replace('https://go.', 'http://go.')];
  for (const [i, link] of fixtures.entries()) insert.run('cellphones.com.vn', String(i), link, isoFixture(), isoFixture());
  insert.run('tiki.vn', '0', original, isoFixture(), isoFixture());
  const before = sqlite.prepare('SELECT * FROM deal_feed ORDER BY domain, product_id').all();
  const calls = [];
  const query = async (sql, params) => {
   calls.push(sql);
   const stmt = sqlite.prepare(sql);
   return stmt.columns().length ? {results: stmt.all(...params)} : {meta: stmt.run(...params)};
  };
  const deps = {query, fetchImpl: () => assert.fail('Repair must not fetch feed or destination')};
  const dry = await runDealJob({domain: 'cellphones.com.vn', repairLinks: true}, deps);
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(dry.would_change, 1); assert.equal(dry.sample_link, repaired); assert.equal(dry.writes, 0);
  assert.deepEqual(sqlite.prepare('SELECT * FROM deal_feed ORDER BY domain, product_id').all(), before);
  console.log('PASS: CellphoneS repair offline dry-run would_change=' + dry.would_change + ', sample_link=' + dry.sample_link);
  calls.length = 0;
  const applied = await runDealJob({domain: 'cellphones.com.vn', repairLinks: true, execute: true}, deps);
  assert.equal(applied.changed_rows, 1); assert.deepEqual(calls, [REPAIR_LINKS_SQL], 'execute issues exactly one UPDATE');
  const after = sqlite.prepare('SELECT * FROM deal_feed ORDER BY domain, product_id').all();
  assert.deepEqual(after.map(r => ({...r})), before.map(r => ({...r, affiliate_url: r.domain === 'cellphones.com.vn' && r.product_id === '0' ? repaired : r.affiliate_url})), 'only affiliate_url of matching CellphoneS rows changes');
  assert.equal((await runDealJob({domain: 'cellphones.com.vn', repairLinks: true, execute: true}, deps)).changed_rows, 0, 'repair is idempotent');
  sqlite.close();
 }
 const extraPath = 'https://go.isclix.com/deep_link/1/2/3?url=' + encodeURIComponent('https://cellphones.com.vn/p-13');
 assert.equal(parseDealRow(cpRow('13', {aff_link: extraPath}), 'cellphones.com.vn', [], now).held, 'AFFILIATE_LINK_INVALID');

 const lazadaRow = (id, overrides = {}) => ({...row(id, {}), domain: 'lazada.vn', aff_link: aff(id, 'lazada.vn'), cate: 'mobiles_tablets', ...overrides});
 const lazadaOk = parseDealRow(lazadaRow('12'), 'lazada.vn', ['mobiles_tablets'], now);
 assert.ok(lazadaOk.record, 'an approved Lazada slug is selected');
 const lazadaUnapproved = parseDealRow(lazadaRow('13', {cate: 'health_and_beauty'}), 'lazada.vn', ['mobiles_tablets'], now);
 assert.equal(lazadaUnapproved.held, 'NOT_A_JAYT_VERTICAL');

 // --- Tiki supplied field shape, exclusions, complete media/link and 72-hour freshness ---
 const parseTiki = overrides => parseDealRow(tikiRow('t1', overrides), 'tiki.vn', [], tikiNow);
 const tikiNormal = parseTiki({}).record;
 assert.ok(tikiNormal);
 assert.equal(tikiNormal.price_vnd, 76300);
 assert.equal(tikiNormal.listing_price_vnd, 218000);
 assert.equal(tikiNormal.discount_rate, 65);
 assert.equal(tikiNormal.category, null, 'never infer a category from the product name');
 assert.equal(tikiNormal.source_updated_at, '2026-11-01T17:00:00.000Z');
 assert.equal(tikiNormal.affiliate_url, aff('t1', 'tiki.vn'));
 assert.equal(parseTiki({price: 70000}).held, 'DISCOUNT_RATE_MISSING', 'listing price below paid price is rejected');
 assert.ok(parseTiki({price: 100000, discount: 70000, discount_rate: 0.3}).record, 'exactly 30% passes');
 assert.equal(parseTiki({price: 100000, discount: 70001, discount_rate: 0.3}).held, 'DISCOUNT_BELOW_THRESHOLD', '29.999% must not round up into the selection');
 assert.equal(parseTiki({price: 100000, discount: 75000, discount_rate: 0.25}).held, 'DISCOUNT_BELOW_THRESHOLD');
 assert.ok(parseDealRow(cpRow('20', {price: 100000, discount: 80000, discount_rate: 0.2, image: null}), 'cellphones.com.vn', [], now).record, 'CellphoneS keeps its 20% threshold and optional image');
 for (const image of [undefined, null, '', 'not-a-url', 'http://salt.tikicdn.com/x', 'https://u:p@salt.tikicdn.com/x']) {
  assert.equal(parseTiki({image}).held, 'IMAGE_REQUIRED');
 }
 for (const aff_link of [undefined, '', aff('t1', 'evil.test'), aff('t1', 'tiki.vn.evil.test'), aff('t1', 'cellphones.com.vn'), aff('t1', 'tiki.vn').replace('go.isclix.com', 'evil.test'), aff('t1', 'tiki.vn').replace('https://go.', 'http://go.')]) {
  assert.equal(parseTiki({aff_link}).held, 'AFFILIATE_LINK_INVALID');
 }
 assert.ok(parseTiki({aff_link: aff('t1', 'www.tiki.vn')}).record);
 for (const name of ['Thuốc trị bệnh', 'Thực phẩm chức năng thử nghiệm', 'Thuốc lá', 'RƯỢU thử nghiệm', 'Hàng 18+', 'Gói vay tiêu dùng', 'Gói bảo hiểm']) {
  assert.equal(parseTiki({name}).held, 'EXCLUDED_PRODUCT', name);
 }
 assert.ok(parseTiki({name: 'Váy thử nghiệm'}).record, 'Vietnamese váy must not match vay');
 assert.ok(parseTiki({name: 'Sách thử nghiệm', cate: 'category_from_source'}).record, 'Tiki categories are preserved, never guessed or used as a whitelist');
 assert.equal(parseTiki({name: 'Sách thử nghiệm', cate: 'category_from_source'}).record.category, 'category_from_source');
 for (const domain of ALLOWED_DOMAINS) {
  for (const name of ['Điện thoại cũ', 'Máy LIKE NEW', 'Hàng trưng bày']) {
   assert.equal(parseDealRow(row('used', {domain, name, cate: 'approved', aff_link: aff('used', domain)}), domain, ['approved'], now).held, 'USED_PRODUCT', domain + ': ' + name);
  }
 }
 assert.ok(parseTiki({update_time: '30-10-2026T17:00:00'}).record, 'exactly 72 hours is accepted');
 assert.equal(parseTiki({update_time: '30-10-2026T16:59:59'}).held, 'SOURCE_STALE');
 assert.equal(parseTiki({update_time: '15-09-2021'}).held, 'SOURCE_STALE');
 assert.equal(parseTiki({update_time: '03-11-2026'}).held, 'SOURCE_UPDATED_AT_FUTURE');

 // --- Con Cung / Klook: shared name filter, exact threshold, strict destination hosts ---
 for (const domain of ['concung.com', 'klook.com']) {
  assert.ok(ALLOWED_DOMAINS.includes(domain));
  assert.equal(isJaytVertical(domain, ''), true);
  assert.deepEqual(DOMAIN_POLICIES[domain], {minDiscountRate: 30, maxSelected: 200, minFirstRun: 10});
  const parse = overrides => parseDealRow(approvedRow(domain, 'new', overrides), domain, [], tikiNow);
  assert.ok(parse({price: 100000, discount: 70000, discount_rate: 0.3}).record);
  assert.equal(parse({price: 100000, discount: 70001, discount_rate: 0.3}).held, 'DISCOUNT_BELOW_THRESHOLD');
  assert.ok(parse({aff_link: aff('new', 'www.' + domain)}).record);
  for (const host of ['evil.test', domain + '.evil.test', 'unknown.' + domain, 'tiki.vn', domain === 'concung.com' ? 'klook.com' : 'concung.com']) {
   assert.equal(parse({aff_link: aff('new', host)}).held, 'AFFILIATE_LINK_INVALID', host);
  }
  for (const aff_link of [undefined, 'https://' + domain + '/direct', aff('new', domain).replace('go.isclix.com', 'evil.test')]) {
   assert.equal(parse({aff_link}).held, 'AFFILIATE_LINK_INVALID');
  }
  assert.equal(parse({domain: 'unknown.test'}).held, 'DOMAIN_MISMATCH');
  assert.equal(parse({image: null}).held, 'IMAGE_REQUIRED');
  assert.equal(parse({update_time: '15-09-2021'}).held, 'SOURCE_STALE');
  const rows = [approvedRow(domain, 'keep'), approvedRow(domain, 'low', {discount: 200000, discount_rate: 0.08}),
   approvedRow(domain, 'excluded', {name: 'Sữa công thức cho trẻ dưới 12 tháng'}),
   approvedRow(domain, 'host', {aff_link: aff('host', 'evil.test')})];
  const pages = [{rows, evidence: {...tikiEvidence(), endpoint: 'https://api.accesstrade.vn/v1/datafeeds?domain=' + domain + '&limit=50&page=1'}}];
  const selected = collectDeals(pages, {domain, previousRows: 1, now: tikiNow});
  assert.deepEqual(selected.records.map(r => r.product_id), ['keep']);
  assert.deepEqual(selected.held.map(r => r.reason), ['DISCOUNT_BELOW_THRESHOLD', 'EXCLUDED_PRODUCT', 'AFFILIATE_LINK_INVALID']);
  const dry = await runDealJob({domain, pagesOverride: pages}, {now: () => tikiNow,
   fetchImpl: () => assert.fail('Offline fixtures must not fetch'), query: () => assert.fail('Dry-run must not access D1')});
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(dry.records, 1); assert.equal(dry.held, 3); assert.equal(dry.writes, 0);
  const capRows = Array.from({length: 200}, (_, i) => approvedRow(domain, 'cap' + i));
  assert.equal(collectDeals([{rows: capRows, evidence: tikiEvidence()}], {domain, previousRows: 1, now: tikiNow}).records.length, 200);
  assert.throws(() => collectDeals([{rows: [...capRows, approvedRow(domain, 'overflow')], evidence: tikiEvidence()}], {domain, previousRows: 1, now: tikiNow}), /DEAL_SELECTION_OVERFLOW/);
 }
 for (const domain of ['tiki.vn', 'concung.com', 'klook.com']) {
  const parse = name => parseDealRow(tikiRow('filter', {domain, name, aff_link: aff('filter', domain)}), domain, [], tikiNow);
  for (const name of ['Thuốc trị bệnh', 'Thực phẩm chức năng', 'Thuốc lá', 'Rượu', 'Hàng 18+', 'Gói vay', 'Gói bảo hiểm',
   'Sữa công thức cho trẻ dưới 12 tháng', 'Sữa bột 0-6 tháng', 'Sữa công thức 6–12 tháng', 'Sữa cho trẻ 6 đến 12 tháng',
   'SỮA CÔNG THỨC cho trẻ 9 tháng', 'Sữa công thức sơ sinh', 'Sữa cho trẻ từ khi sinh', 'Sữa công thức cho trẻ dưới 1 tuổi',
   'Sữa công thức cho trẻ 0-1 tuổi', 'Sữa công thức 0–1 tuổi', 'Sữa công thức 0—1 tuổi', 'Sữa công thức 0 đến 1 tuổi', 'Sữa công thức 0 tới 1 tuổi']) {
   assert.equal(parse(name).held, 'EXCLUDED_PRODUCT', domain + ': ' + name);
  }
  for (const name of ['Sữa công thức từ 12 tháng', 'Sữa công thức 12-24 tháng', 'Sữa công thức 1-3 tuổi', 'Sữa công thức 10-12 tuổi', 'Sữa tắm cho trẻ sơ sinh', 'Váy trẻ em', 'Vé tham quan thử nghiệm']) {
   assert.ok(parse(name).record, domain + ': ' + name);
  }
 }

 // Per-domain selection caps retain the existing 5000 per-run ceiling.
 assert.equal(MAX_SELECTED, 5000);
 assert.equal(DOMAIN_POLICIES['cellphones.com.vn'].maxSelected, MAX_SELECTED);
 const capPages = makeRow => [{rows: Array.from({length: DOMAIN_POLICIES['tiki.vn'].maxSelected + 1}, (_, i) => makeRow('cap' + i)), evidence: tikiEvidence()}];
 assert.throws(() => collectDeals(capPages(tikiRow), {domain: 'tiki.vn', previousRows: 1, now: tikiNow}), /DEAL_SELECTION_OVERFLOW/);
 assert.equal(collectDeals(capPages(cpRow), {domain: 'cellphones.com.vn', previousRows: 1, now}).records.length, 1001, 'Tiki cap cannot lower the CellphoneS cap');

 // --- collectDeals: duplicate id, fuse ---
 const pages = [
  {rows: [cpRow('1'), cpRow('x', {discount: 0, discount_rate: 1})], evidence: evidence()},
  {rows: [cpRow('1'), cpRow('y', {status_discount: 0})], evidence: evidence()}
 ];
 const feed = collectDeals(pages, {domain: 'cellphones.com.vn', previousRows: 2, now});
 assert.equal(feed.total_rows, 4); assert.equal(feed.records.length, 1); assert.equal(feed.duplicates.length, 1);
 assert.ok(feed.held.some(h => h.reason === 'NO_SALE_PRICE'));
 assert.ok(feed.held.some(h => h.reason === 'DEAL_STATUS_INACTIVE'));

 // --- rawGet: 403 held with its own code, never read as an empty feed ---
 const forbidden = async () => ({status: 403, headers: new Headers(), async text() { return ''; }});
 await assert.rejects(rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=1', 'tok', forbidden, () => now), /DEAL_SOURCE_FORBIDDEN_403/);
 const otherFail = async () => ({status: 500, headers: new Headers(), async text() { return ''; }});
 await assert.rejects(rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=1', 'tok', otherFail, () => now), /DEAL_SOURCE_HTTP_FAILED/);

 // --- fetchDealPages: PAGE_CAP_REACHED (deliberate) vs REPEATED_PAGE (unexpected), --start-page rotation ---
 function page(rows, count) {
  return {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: rows, count}}); }};
 }
 const seenPages = [];
 const fullEveryTime = async (url) => { const n = Number(new URL(url).searchParams.get('page')); seenPages.push(n); return page(Array.from({length: 50}, (_, i) => cpRow('p' + n + '-' + i)), 1000000); };
 const capResult = await fetchDealPages('tok', {domain: 'cellphones.com.vn', fetchImpl: fullEveryTime, now: () => now, maxPages: 3});
 assert.equal(capResult.stop, 'PAGE_CAP_REACHED'); assert.deepEqual(seenPages, [1, 2, 3]);

 seenPages.length = 0;
 const rotated = await fetchDealPages('tok', {domain: 'cellphones.com.vn', fetchImpl: fullEveryTime, now: () => now, maxPages: 2, startPage: 21});
 assert.equal(rotated.stop, 'PAGE_CAP_REACHED'); assert.deepEqual(seenPages, [21, 22], '--start-page must actually rotate which pages are read');

 let repeatCalls = 0;
 const samePageAlways = async () => { repeatCalls++; return page(Array.from({length: 50}, (_, i) => cpRow('r' + i)), 1000000); };
 const repeatResult = await fetchDealPages('tok', {domain: 'cellphones.com.vn', fetchImpl: samePageAlways, now: () => now, maxPages: 10});
 assert.equal(repeatResult.stop, 'REPEATED_PAGE'); assert.equal(repeatCalls, 2);

 // --- runDealJob end-to-end: dry-run, publish, held-fetch gating, upsert-only, D1 round trip ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  const base = {domain: 'cellphones.com.vn', pagesOverride: [{rows: [cpRow('1'), cpRow('x', {discount: 0, discount_rate: 1})], evidence: evidence()}], previousRows: 2, minFirstRun: 1};

  const dry = await runDealJob(base, {now: () => now, env, fetchImpl: transport});
  assert.equal(dry.status, 'DRY_RUN', JSON.stringify(dry)); assert.equal(count(sqlite, 'deal_feed'), 0);

  const published = await runDealJob({...base, execute: true}, {now: () => now, env, fetchImpl: transport});
  assert.equal(published.status, 'PUBLISHED');
  assert.equal(count(sqlite, 'deal_feed'), 1); assert.equal(count(sqlite, 'deal_history'), 1); assert.equal(count(sqlite, 'deal_feed_stage'), 0);
  const stored = sqlite.prepare('SELECT * FROM deal_feed WHERE product_id = ?').get('1');
  assert.equal(stored.price_vnd, 350000); assert.equal(stored.listing_price_vnd, 500000);

  // Existing encoded names must be replaced even when the price has not changed.
  sqlite.prepare('UPDATE deal_feed SET name = ?, merchant = ? WHERE product_id = ?').run('Lock&amp;Lock', 'Shop&amp;Shop', '1');
  // Simulate the operator invalidating cache after an external repair.
  await rm(cachePaths.get(transport), {recursive: true, force: true});
  const rerun = await runDealJob({...base, pagesOverride: [{rows: [cpRow('1', {name: 'Lock&amp;Lock', merchant: 'Shop&amp;Shop'}), cpRow('x', {discount: 0, discount_rate: 1})], evidence: evidence()}], execute: true}, {now: () => now, env, fetchImpl: transport});
  assert.equal(rerun.status, 'PUBLISHED');
  assert.deepEqual({...sqlite.prepare('SELECT name, merchant FROM deal_feed WHERE product_id = ?').get('1')}, {name: 'Lock&Lock', merchant: 'Shop&Shop'});
  assert.equal(count(sqlite, 'deal_feed'), 1);
  assert.equal(count(sqlite, 'deal_history'), 1, 'text updates do not invent a price change');

  const capped = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: {pages: [{rows: [cpRow('10')], evidence: evidence()}], stop: 'PAGE_CAP_REACHED'}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(capped.status, 'PUBLISHED');
  assert.equal(count(sqlite, 'deal_feed'), 2, 'never deletes a deal outside this run\'s scanned slice');
  assert.ok(sqlite.prepare('SELECT 1 x FROM deal_feed WHERE product_id = ?').get('1'), 'the earlier deal must still be there');

  const incomplete = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: {pages: [{rows: [cpRow('11')], evidence: evidence()}], stop: 'REPEATED_PAGE'}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(incomplete.status, 'HELD'); assert.equal(incomplete.reason, 'DEAL_FETCH_INCOMPLETE');
  assert.equal(count(sqlite, 'deal_feed'), 2, 'a held fetch writes nothing');

  const badDomain = await runDealJob({...base, domain: 'evil.test'}, {now: () => now, env, fetchImpl: transport});
  assert.equal(badDomain.status, 'HELD'); assert.equal(badDomain.reason, 'DOMAIN_NOT_ALLOWED');
  sqlite.close();
 }

 // --- Tiki dry-run over a mocked 45017-row source: 20 pages, 160 real >=30% fixtures, zero writes ---
 {
  const seen = [];
  const fetchImpl = async url => {
   const u = new URL(url), n = Number(u.searchParams.get('page'));
   assert.equal(u.searchParams.get('domain'), 'tiki.vn'); seen.push(n);
   return page(Array.from({length: 50}, (_, i) => tikiRow('p' + n + '-' + i, i < 8 ? {} : {price: 100000, discount: 80000, discount_rate: 0.2})), 45017);
  };
  const fetched = await fetchDealPages('offline-token', {domain: 'tiki.vn', fetchImpl, now: () => tikiNow});
  assert.equal(fetched.stop, 'PAGE_CAP_REACHED');
  assert.deepEqual(seen, Array.from({length: 20}, (_, i) => i + 1));
  const dry = await runDealJob({domain: 'tiki.vn', pagesOverride: fetched}, {now: () => tikiNow, fetchImpl: async url => tikiPriceResponse(url), query: () => { throw Error('DRY_RUN_D1_FORBIDDEN'); }});
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(dry.total_rows, 1000);
  assert.equal(dry.records, 160); assert.equal(dry.writes, 0);
  assert.equal(dry.price_check.calls, 30); assert.equal(dry.price_check.matched, 30);
  assert.equal(dry.price_check.unchecked, 130);
  const selected = collectDeals(fetched.pages, {domain: 'tiki.vn', previousRows: 1, now: tikiNow}).records;
  assert.ok(selected.every(r => r.discount_rate >= 30 && r.listing_price_vnd > r.price_vnd && r.image && r.affiliate_url && tikiNow - Date.parse(r.source_updated_at) <= 72 * 3600000));
 }

 // V2-145: offline synthetic 144-item selection, not a live provider measurement.
 {
  const rows = Array.from({length: 144}, (_, i) => tikiRow('text-' + i, {name: 'Bình Giữ Nhiệt Lock&amp;Lock &quot;Mẫu&#39; &#38; &#x26;', merchant: 'Shop&amp;Shop'}));
  const pages = [{rows, evidence: tikiEvidence()}];
  const selected = collectDeals(pages, {domain: 'tiki.vn', previousRows: 1, now: tikiNow});
  const baseline = collectDeals([{rows: rows.map(r => ({...r, name: 'Bình Giữ Nhiệt Lock&Lock'})), evidence: tikiEvidence()}], {domain: 'tiki.vn', previousRows: 1, now: tikiNow});
  assert.equal(selected.records.length, baseline.records.length);
  const encodedNames = selected.records.filter(r => /&(?:amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/i.test(r.name)).length;
  assert.equal(encodedNames, 0);
  const dry = await runDealJob({domain: 'tiki.vn', pagesOverride: pages}, {now: () => tikiNow,
   fetchImpl: async url => { assert.equal(new URL(url).hostname, 'tiki.vn'); return tikiPriceResponse(url); },
   query: () => assert.fail('Dry-run must not access D1')});
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(dry.records, 144); assert.equal(dry.writes, 0);
  console.log('PASS: Tiki synthetic offline dry-run records=' + dry.records + ', encoded_names=' + encodedNames + ', writes=' + dry.writes);
 }

 // --- V2-138: API match, both 5% boundaries, failures and hard budget; offline only ---
 {
  const record = parseDealRow(tikiRow('verify'), 'tiki.vn', [], tikiNow).record;
  const api = tikiDealProductApi(record);
  const check = async (overrides, status = 200) => collectTikiDealPrice(record, {now: () => tikiNow, fetchImpl: async (url, request) => {
   assert.equal(url, api.url); assert.equal(request.method, 'GET');
   assert.equal(request.redirect, 'manual'); assert.equal(request.cache, 'no-store');
   assert.equal(request.headers.Authorization, undefined, 'never send AccessTrade credentials to Tiki');
   return tikiPriceResponse(url, overrides, status);
  }});
  assert.equal((await check({})).price_vnd, 76300);
  for (const fetchImpl of [
   async () => new Response('{invalid', {headers: {'content-type': 'application/json'}}),
   async () => { throw Error('provider secret'); }
  ]) assert.equal((await collectTikiDealPrice(record, {now: () => tikiNow, fetchImpl})).reason, 'PRODUCT_FETCH_OR_PARSE_FAILED');
  const stale = await collectTikiDealPrice(record, {now: () => tikiNow, fetchImpl: async url => {
   const response = tikiPriceResponse(url); response.headers.set('age', '43200'); return response;
  }});
  assert.equal(stale.reason, 'SOURCE_CLOCK_STALE_OR_INVALID');
  for (const [overrides, status, reason] of [
   [{}, 503, 'PRODUCT_HTTP'], [{id: '999'}, 200, 'PRODUCT_ID_MISMATCH'],
   [{current_seller: {product_id: '999', price: 76300}}, 200, 'SELLER_MISMATCH'],
   [{price: 0}, 200, 'PRICE_MISSING_OR_INVALID'], [{inventory_status: 'unavailable'}, 200, 'OUT_OF_STOCK'],
   [{current_seller: {product_id: '201', price: 1}}, 200, 'SELLER_PRICE_MISMATCH']
  ]) assert.equal((await check(overrides, status)).reason, reason);
  for (const price_vnd of [95000, 105000, 94999, 105001]) {
   const feed = {records: [{...record, price_vnd}], held: []};
   const stats = await verifyTikiDeals(feed, {now: () => tikiNow, fetchImpl: async url => tikiPriceResponse(url, {price: 100000, current_seller: {product_id: '201', price: 100000}})});
   const mismatch = price_vnd < 95000 || price_vnd > 105000;
   assert.equal(stats.matched, mismatch ? 0 : 1);
   assert.equal(feed.records.length, mismatch ? 0 : 1);
   if (mismatch) assert.equal(feed.held[0].reason, 'TIKI_PRICE_MISMATCH');
  }
  let calls = 0;
  const rows = Array.from({length: 35}, (_, i) => tikiRow('budget' + i, {price: 100000, discount: 69000 - i * 1000, discount_rate: (31000 + i * 1000) / 100000}));
  const feed = collectDeals([{rows, evidence: tikiEvidence()}], {domain: 'tiki.vn', previousRows: 1, now: tikiNow});
  const stats = await verifyTikiDeals(feed, {now: () => tikiNow, fetchImpl: async () => { calls++; throw Error('secret-provider-error'); }});
  assert.equal(calls, TIKI_PRICE_CHECK_LIMIT); assert.equal(stats.calls, 30);
  assert.equal(stats.checked, 30); assert.equal(stats.held, 30); assert.equal(stats.unchecked, 5);
  assert.equal(stats.reasons.PRODUCT_FETCH_OR_PARSE_FAILED, 30);
  assert.equal(stats.results[0].id, 'budget34', 'check deepest discount first, not feed order');
  assert.deepEqual(feed.records.map(r => r.product_id), ['budget0', 'budget1', 'budget2', 'budget3', 'budget4'], 'do not refill failed top 30 with more API calls');
  const duplicate = {records: [record, {...record, product_id: 'alias'}], held: []};
  assert.equal((await verifyTikiDeals(duplicate, {now: () => tikiNow, fetchImpl: async url => tikiPriceResponse(url)})).calls, 1, 'same product/seller API is fetched once');
  const invalid = await collectTikiDealPrice({...record, affiliate_url: aff('bad', 'shopee.vn')}, {fetchImpl: () => { throw Error('must not call'); }});
  assert.equal(invalid.reason, 'PRODUCT_CONFIG_INVALID');
 }

 // --- Verification filters the actual staging payload and reports held runs ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const rows = ['match', 'mismatch', 'error'].map(id => tikiRow(id));
  const transport = makeTransport(sqlite);
  const fetchImpl = async (url, request) => {
   if (new URL(url).hostname !== 'tiki.vn') return transport(url, request);
   if (url.includes('/' + fixtureTikiId('error') + '?')) return tikiPriceResponse(url, {}, 503);
   if (url.includes('/' + fixtureTikiId('mismatch') + '?')) return tikiPriceResponse(url, {price: 100000, current_seller: {product_id: '201', price: 100000}});
   return tikiPriceResponse(url);
  };
  const result = await runDealJob({domain: 'tiki.vn', pagesOverride: [{rows, evidence: tikiEvidence()}], execute: true, minFirstRun: 1}, {env, now: () => tikiNow, fetchImpl});
  assert.equal(result.status, 'PUBLISHED'); assert.equal(result.records, 1); assert.equal(result.held, 2);
  assert.equal(result.price_check.reasons.TIKI_PRICE_MISMATCH, 1); assert.equal(result.price_check.reasons.PRODUCT_HTTP, 1);
  assert.deepEqual(sqlite.prepare('SELECT product_id FROM deal_feed').all().map(r => r.product_id), ['match']);
  const held = await runDealJob({domain: 'tiki.vn', pagesOverride: [{rows: [rows[2]], evidence: tikiEvidence()}], execute: true}, {env, now: () => tikiNow, fetchImpl});
  assert.equal(held.reason, 'DEAL_NO_SELECTION'); assert.equal(held.price_check.held, 1);
  assert.equal(count(sqlite, 'deal_feed'), 1);
  sqlite.close();
 }

 // --- Two domains retain one another, including a shared product id; fuses remain per domain ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite), deps = {now: () => tikiNow, env, fetchImpl: transport};
  const publish = (domain, rows) => runDealJob({domain, pagesOverride: [{rows, evidence: tikiEvidence()}], execute: true}, deps);
  const cpRows = Array.from({length: 300}, (_, i) => cpRow('shared' + i, {update_time: '02-11-2026'}));
  assert.equal((await publish('cellphones.com.vn', cpRows)).status, 'PUBLISHED');
  const cpBefore = sqlite.prepare('SELECT * FROM deal_feed WHERE domain = ? ORDER BY product_id').all('cellphones.com.vn');
  const tikiRows = Array.from({length: 100}, (_, i) => tikiRow('shared' + i));
  const tooSmall = await publish('tiki.vn', tikiRows.slice(0, 99));
  assert.equal(tooSmall.reason, 'DEAL_FIRST_RUN_TOO_SMALL');
  assert.equal(count(sqlite, 'deal_feed_stage'), 0);
  assert.equal((await publish('tiki.vn', tikiRows)).status, 'PUBLISHED', 'first Tiki run must not inherit the 300-row CellphoneS baseline');
  assert.deepEqual(sqlite.prepare('SELECT * FROM deal_feed WHERE domain = ? ORDER BY product_id').all('cellphones.com.vn'), cpBefore);
  assert.equal(count(sqlite, 'deal_feed'), 400, 'same product ids on different domains remain separate');
  const tikiBefore = sqlite.prepare('SELECT * FROM deal_feed WHERE domain = ? ORDER BY product_id').all('tiki.vn');
  assert.equal((await publish('cellphones.com.vn', cpRows)).status, 'PUBLISHED');
  assert.deepEqual(sqlite.prepare('SELECT * FROM deal_feed WHERE domain = ? ORDER BY product_id').all('tiki.vn'), tikiBefore);
  const declined = await publish('tiki.vn', tikiRows.slice(0, 49));
  assert.equal(declined.reason, 'DEAL_ROWS_BELOW_HALF');
  const selectionDeclined = await publish('tiki.vn', tikiRows.map((r, i) => i < 49 ? r : {...r, discount: 0}));
  assert.equal(selectionDeclined.reason, 'DEAL_SELECTED_ROWS_BELOW_HALF');
  assert.equal((await publish('tiki.vn', tikiRows.slice(0, 50))).status, 'PUBLISHED', 'subsequent Tiki run uses its own history and accepts the half boundary');
  const creepingDecline = await publish('tiki.vn', tikiRows.slice(0, 49));
  assert.equal(creepingDecline.reason, 'DEAL_ROWS_BELOW_HALF', 'maximum of last seven Tiki runs prevents creeping decline');
  assert.equal(count(sqlite, 'deal_feed'), 400, 'partial/held Tiki scans preserve unseen Tiki and all CellphoneS rows');
  assert.equal(count(sqlite, 'deal_feed_stage'), 0);
  sqlite.close();
 }

 // --- New domains share ids safely; partial/held runs preserve every domain's rows ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const deps = {now: () => tikiNow, env, fetchImpl: makeTransport(sqlite)};
  const publish = (domain, rows) => runDealJob({domain, pagesOverride: [{rows, evidence: tikiEvidence()}], execute: true}, deps);
  const snapshot = () => sqlite.prepare('SELECT * FROM deal_feed ORDER BY domain, product_id').all();
  for (const domain of ['concung.com', 'klook.com']) {
   const before = snapshot();
   const rows = Array.from({length: 200}, (_, i) => approvedRow(domain, 'shared' + i));
   assert.equal((await publish(domain, rows)).status, 'PUBLISHED');
   assert.deepEqual(snapshot().filter(r => r.domain !== domain), before);
  }
  assert.equal(count(sqlite, 'deal_feed'), 400);
  for (const domain of ['concung.com', 'klook.com']) {
   const before = snapshot();
   const rows = Array.from({length: 100}, (_, i) => approvedRow(domain, 'shared' + i));
   assert.equal((await publish(domain, rows)).status, 'PUBLISHED', 'baseline must use only this domain');
   const after = snapshot();
   assert.deepEqual(after.filter(r => r.domain !== domain || Number(r.product_id.slice(6)) >= 100),
    before.filter(r => r.domain !== domain || Number(r.product_id.slice(6)) >= 100), 'partial scan preserves unseen rows and the other domain');
   assert.equal(after.length, 400);
   assert.equal((await publish(domain, rows.slice(0, 49))).reason, 'DEAL_ROWS_BELOW_HALF');
   const overflow = await publish(domain, Array.from({length: 201}, (_, i) => approvedRow(domain, 'overflow' + i)));
   assert.equal(overflow.reason, 'DEAL_SELECTION_OVERFLOW');
   assert.deepEqual(snapshot(), after, 'held scans write nothing');
  }
  assert.equal(count(sqlite, 'deal_feed_stage'), 0);
  sqlite.close();
 }

 // --- Regression: CellphoneS deal share and broken source are separate ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  const goodPages = [{rows: Array.from({length: 10}, (_, i) => cpRow('g' + i)), evidence: evidence()}];
  const setup = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: goodPages, execute: true, previousRows: 1, minFirstRun: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(setup.status, 'PUBLISHED'); assert.equal(count(sqlite, 'deal_feed'), 10);
  const brokenPages = [{rows: [cpRow('g0'), ...Array.from({length: 9}, (_, i) => cpRow('b' + i, {discount: 0, discount_rate: 1}))], evidence: evidence()}];
  const broken = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: brokenPages, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(broken.status, 'PUBLISHED'); assert.equal(broken.records, 1); assert.equal(broken.reference_records, 9);
  assert.equal(count(sqlite, 'deal_feed'), 10, 'unseen good deals survive a reference-only slice');
  const malformed = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: [{rows: [cpRow('g0'), ...Array.from({length: 99}, (_, i) => ({product_id: 'bad' + i}))], evidence: evidence()}], execute: true}, {now: () => now, env, fetchImpl: transport});
  assert.equal(malformed.status, 'HELD'); assert.equal(malformed.reason, 'DEAL_SOURCE_STRUCTURE_BELOW_TENTH');
  assert.equal(count(sqlite, 'deal_feed'), 10, 'broken source writes nothing');
  sqlite.close();
 }

 // --- Regression: clock order, a real advancing clock through the real fetch path ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  let tick = now;
  const advancing = () => (tick += 1000);
  const dir = await mkdtemp(new URL('../.tmp-deal-feed-clock-', import.meta.url));
  const envFile = dir + '/env.collector';
  await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=secret\n');
  const onePage = {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: [cpRow('1')], count: 1}}); }};
  const fetchImpl = async (url, request) => new URL(url).hostname === 'api.accesstrade.vn' ? onePage : transport(url, request);
  const r = await runDealJob({domain: 'cellphones.com.vn', envFile, execute: true, previousRows: 1, minFirstRun: 1}, {now: advancing, env, fetchImpl});
  assert.equal(r.status, 'PUBLISHED', 'a real advancing clock must not die on the observed_at/requested_at ordering: ' + JSON.stringify(r));
  assert.equal(count(sqlite, 'deal_feed'), 1);
  sqlite.close();
  await rm(dir, {recursive: true, force: true});
 }

 // --- readToken: never printed, missing file/line fail closed ---
 {
  const dir = await mkdtemp(new URL('../.tmp-deal-feed-token-', import.meta.url));
  const envFile = dir + '/env.collector';
  await writeFile(envFile, 'OTHER=x\nACCESSTRADE_API_TOKEN=tok-xyz\n');
  assert.equal(await readToken(envFile), 'tok-xyz');
  await assert.rejects(readToken(dir + '/missing'), /ENOENT|no such file/);
  await writeFile(dir + '/notoken', 'OTHER=x\n');
  await assert.rejects(readToken(dir + '/notoken'), /ACCESSTRADE_API_TOKEN_MISSING/);
  await rm(dir, {recursive: true, force: true});
 }

 // --- argumentsFor ---
 assert.equal(argumentsFor(['--domain', DOMAIN]).execute, undefined);
 assert.equal(argumentsFor(['--domain', DOMAIN, '--execute']).execute, true);
 assert.equal(argumentsFor(['--domain', DOMAIN, '--dry-run']).execute, false);
 assert.equal(argumentsFor(['--domain', DOMAIN, '--start-page', '21']).startPage, 21);
 assert.equal(argumentsFor(['--domain', 'cellphones.com.vn', '--repair-links', '--dry-run']).repairLinks, true);
 for (const args of [['--domain', DOMAIN, '--repair-links'], ['--domain', 'cellphones.com.vn', '--repair-links', '--repair-links'], ['--domain', 'cellphones.com.vn', '--repair-links', '--max-pages', '1']]) {
  assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 }
 for (const args of [[], ['--execute'], ['--domain', DOMAIN, '--execute', '--dry-run'], ['--domain', DOMAIN, '--previous-rows', '0'], ['--domain', DOMAIN, '--unknown']]) {
  assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 }

 await rm(cacheDir, {recursive: true, force: true});
 console.log('PASS: deal feed (Shopee/CellphoneS/Lazada/Tiki/Con Cung/Klook) — field shapes, >=30% and 72h, shared name/infant formula exclusions, used products held, media/affiliate hosts, per-domain caps (Con Cung/Klook 200), Tiki top-30 API price checks/5% boundary/errors/budget/staging, offline dry-run, isolated upserts/fuses, 403, pagination/rotation, advancing clock, token file never printed, no real network.');
}
