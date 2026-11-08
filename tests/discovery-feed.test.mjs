import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {collectDiscovery, publishDiscovery, runDiscoveryJob} from '../scripts/book-deals-sync.mjs';
import {discoveryReason, discoveryFetch, inventoryHealth, redirectVerified} from '../src/discovery.js';
import {sampleMarketplaceFeed} from '../fixtures/coffee-cross-sell.sample.mjs';
import {sampleDiscoveryInput, discoverySampleNow} from '../fixtures/discovery.sample.mjs';
import {discoveryStatus} from '../lib/discovery-status.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const now = Date.parse('2026-11-08T03:00:00Z'), observed_at = '2026-11-08T02:00:00Z';
const expires_at = '2026-11-09T02:00:00Z';
const publisher = '7056405346456083290';
const aff = url => 'https://go.isclix.com/deep_link/' + publisher + '/4348614231480407268?url=' + encodeURIComponent(url);
const partners = JSON.parse(await readFile(new URL('../fixtures/partner-offers.sample.json', import.meta.url), 'utf8'));
function product(id = '1', title = 'Ly giữ nhiệt mẫu kiểm thử') {
 const source_url = 'https://tiki.vn/mau-p' + id + '.html?spid=' + id;
 return {id: 'product-' + id, status: 'AVAILABLE', title, category: /sạc|cáp/iu.test(title) ? 'Phụ kiện điện thoại' : 'Nhà cửa', merchant: 'tiki', product_id: id, spid: id,
  source_url, affiliate_url: aff(source_url), observed_at, expires_at, price_vnd: 80000, listing_price_vnd: 100000,
  image_url: 'https://vcdn.tikicdn.com/test.png', in_stock: true, source_updated_at: observed_at,
  priceSource: {provider: 'TIKI_API_V2', source_url, observed_at, source_updated_at: observed_at}};
}
function input() {
 const rows = [['sku','name','url','price','discount','image','desc','category']];
 const products = {}, affiliates = {};
 for (let i = 1; i <= 35; i++) {
  const spid = String(i), source = product(spid).source_url, title = 'Sách mẫu kiểm thử ' + i;
  rows.push([spid, title, source, '100000', '80000', 'https://vcdn.tikicdn.com/test.png', '', 'Nhà Sách Tiki > Sách kỹ năng']);
  affiliates[spid] = aff(source);
  products[spid] = {status: 200, observed_at, body: {id: i, name: title, price: 80000, original_price: 100000,
   inventory_status: 'available', current_seller: {name: 'Gian hàng mẫu kiểm thử', product_id: i, price: 80000},
   authors: [{name: 'Tác giả mẫu kiểm thử'}], images: [{base_url: 'https://vcdn.tikicdn.com/test.png'}],
   specifications: [{attributes: [
    {code: 'isbn13', name: 'ISBN', value: '9780306406157'},
    {code: 'publisher_vn', name: 'Nhà xuất bản', value: 'NXB mẫu kiểm thử'},
    {code: 'number_of_page', name: 'Số trang', value: '120'}, {code: 'book_cover', name: 'Loại bìa', value: 'Bìa mềm'}]}]}};
 }
 const partnerOffers = structuredClone(partners);
 partnerOffers.campaigns.observed_at = observed_at;
 for (const row of partnerOffers.campaignStatus.campaigns) row.checked_at = observed_at;
 for (const response of Object.values(partnerOffers.responses)) response.observed_at = observed_at;
 const marketplaceFeed = sampleMarketplaceFeed();
 marketplaceFeed.records = marketplaceFeed.records.filter(row => !['shopee-204', 'shopee-205', 'tiki-204'].includes(row.id))
  .map(row => ({...row, observed_at, source_updated_at: observed_at}));
 return {fixtureOnly: true, tiki: {observed_at, csv: rows.map(row => row.join(',')).join('\n'), products, affiliates},
  marketplaceFeed, partnerOffers};
}
function cinema() {
 return {id: 'cinema-cgv', bucket: 'cinema_dn', status: 'AVAILABLE', title: 'Lối tắt mẫu kiểm thử CGV', kind: 'OFFICIAL_SCHEDULE', cinema: 'cgv',
  link_policy: 'OFFICIAL_NO_AFFILIATE', no_affiliate_reason: 'Mẫu kiểm thử quy trình rà soát', reviewed_by: 'Người kiểm thử',
  source_url: 'https://www.cgv.vn/default/cinox/site/', action_url: 'https://www.cgv.vn/default/cinox/site/', observed_at, expires_at};
}
function event() {
 return {...cinema(), id: 'event-weekend', bucket: 'events_dn', title: 'Sự kiện mẫu kiểm thử', cinema: undefined,
  source_url: 'https://danangfantasticity.com/test-only', action_url: 'https://danangfantasticity.com/test-only',
  start_at: '2026-11-08T01:00:00Z', end_at: expires_at, location: 'Địa điểm mẫu', recurring: true, exceptions_checked_at: observed_at};
}
function witness(record) {
 return {affiliate_url: record.affiliate_url, publisher_id: publisher, observed_at,
  final_url: record.source_url + '&aff_id=' + publisher, tracking_key: 'aff_id', tracking_value: publisher};
}
function database() {
 const sqlite = new DatabaseSync(':memory:');
 const db = {prepare(sql) { return {bind(...args) { return {sql, args, async all() { return {results: sqlite.prepare(sql).all(...args)}; }}; }}; },
  async batch(statements) {
   sqlite.exec('BEGIN');
   try { for (const statement of statements) sqlite.prepare(statement.sql).run(...statement.args); sqlite.exec('COMMIT'); }
   catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  }};
 return {sqlite, db};
}

test('dry-run: 35 sample books, coffee offers with e-vouchers and contextual cross-sell; fixtures cannot publish', async () => {
 const result = await collectDiscovery(input(), {now});
 assert.equal(result.held.length, 0, JSON.stringify(result.held));
 assert.equal(result.records.filter(row => row.bucket === 'books').length, 35);
 assert.equal(result.records.filter(row => row.bucket === 'coffee_offers').length, 6);
 assert.equal(result.records.filter(row => row.bucket === 'cross_sell').length, 9);
 assert.equal(result.records.filter(row => row.bucket === 'book_coupons').length, 1);
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(result.honestyGate.status, 'PASS');
 assert.equal(result.affiliateGate.status, 'PASS');
 assert.equal(result.writes, 0);
 assert.ok(result.buckets.every(bucket => bucket.active_count === null && bucket.fixtureOnly));
 await assert.rejects(publishDiscovery(result, {}), /PUBLICATION_HELD/);
 const nested = input(); delete nested.fixtureOnly;
 const nestedResult = await collectDiscovery(nested, {now});
 assert.equal(nestedResult.fixtureOnly, true);
 assert.equal(nestedResult.publication, 'HELD_FIXTURE');
});

test('honesty-gate: exact 20% boundary, fresh prices, matching identity, no expired or unstocked books', async () => {
 for (const mutate of [
  value => { value.tiki.products['1'].body.price = 81000; },
  value => { value.tiki.products['1'].body.inventory_status = 'out_of_stock'; },
  value => { value.tiki.products['1'].body.current_seller.product_id = 999; },
  value => { value.tiki.products['1'].body.id = 999; },
  value => { value.tiki.products['1'].observed_at = '2026-11-06T02:00:00Z'; },
  value => { value.tiki.products['1'].observed_at = '2026-11-09T02:00:00Z'; },
  value => { value.tiki.products['1'].body.authors = []; }
 ]) {
  const value = input(); mutate(value);
  assert.equal((await collectDiscovery(value, {now})).records.filter(row => row.bucket === 'books').length, 34);
 }
 const stale = input(); stale.tiki.observed_at = '2026-11-06T02:00:00Z';
 await assert.rejects(collectDiscovery(stale, {now}), /TIKI_FEED_STALE/);
 const below = {...product(), bucket: 'cross_sell', price_vnd: 80001};
 assert.equal(discoveryReason(below, now), 'DISCOUNT_BELOW_20');
});

test('affiliate-gate: raw links, wrong owner, wrong product and missing final tracking are held', async () => {
 for (const affiliate of [row => row.source_url, row => aff(row.source_url).replace(publisher, '123'), row => aff(row.source_url.replace('spid=1', 'spid=2'))]) {
  const value = input(); value.tiki.affiliates['1'] = affiliate(product());
  assert.equal((await collectDiscovery(value, {now})).records.filter(row => row.bucket === 'books').length, 34);
 }
 const record = {...product(), bucket: 'cross_sell'};
 assert.equal(Boolean(redirectVerified(record, undefined, now)), false);
 assert.equal(redirectVerified(record, witness(record), now), true);
 assert.equal(redirectVerified(record, {...witness(record), final_url: record.source_url}, now), false);
 assert.equal(redirectVerified(record, {...witness(record), publisher_id: '123'}, now), false);
});

test('Tiki CSV replay also requires a valid ISBN and rejects unapproved editorial sentences', async () => {
 const value = input();
 value.tiki.products['1'].body.specifications[0].attributes[0].value = '9780000000000';
 value.booksCurated = {'2': {need: 'Kỹ năng', blurb: 'Đọc khi bạn… CHƯA DUYỆT'}};
 value.booksBlurbs = {'2': {approved: false, text: 'Đọc khi bạn… CHƯA DUYỆT'}};
 const result = await collectDiscovery(value, {now});
 assert.equal(result.records.filter(row => row.bucket === 'books').length, 34);
 assert.ok(!JSON.stringify(result.records).includes('CHƯA DUYỆT'));
});

test('manual cinema and recurring events require sources, expiry and exception review; midnight never renews them', async () => {
 const result = await collectDiscovery({fixtureOnly: true, manual: {records: [cinema(), event()]}}, {now});
 assert.equal(result.records.length, 2);
 for (const row of result.records) assert.ok(discoveryReason(row, Date.parse(expires_at)));
 assert.equal(discoveryReason({...cinema(), expires_at: undefined}, now), 'STALE_OR_EXPIRED');
 assert.equal(discoveryReason({...event(), exceptions_checked_at: undefined}, now), 'EXCEPTIONS_CHECK_REQUIRED');
 assert.equal(discoveryReason({...cinema(), source_url: 'https://example.com/'}, now), 'OFFICIAL_LINK_MISMATCH');
 assert.equal(discoveryReason({...event(), end_at: observed_at}, now), 'EVENT_WINDOW_REQUIRED');
});

test('SQLite publication and Worker feed: /go for sources, stale witnesses fail closed, expiry hides records', async () => {
 const {db, sqlite} = database();
 try {
  sqlite.exec(await readFile(new URL('../migrations/v2-247-discovery.sql', import.meta.url), 'utf8'));
  const row = {...product('1', 'Sạc dự phòng mẫu kiểm thử'), bucket: 'cross_sell'}, redirectWitnesses = {[row.id]: witness(row)};
  const pending = await collectDiscovery({fixtureOnly: false, products: [row], manual: {records: [cinema(), event()]}, redirectWitnesses}, {now});
  assert.equal(pending.publication, 'HELD_REDIRECT_NOT_CHECKED');
  await assert.rejects(publishDiscovery(pending, db, {now, redirectWitnesses}), /PUBLICATION_HELD/);
  const source_url = 'https://klook.com/fixture-only/event';
  const policy = JSON.parse(await readFile(new URL('../config/campaign-permissions.json', import.meta.url), 'utf8'));
  const manualEvent = {...event(), id: 'event-affiliate', link_policy: 'AFFILIATE', merchant: 'klookvn', source_url,
   affiliate_url: 'https://go.isclix.com/deep_link/' + publisher + '/' + policy.channels.klookvn.campaignId + '?url=' + encodeURIComponent(source_url)};
  redirectWitnesses[manualEvent.id] = {...witness(manualEvent), final_url: source_url + '?aff_id=' + publisher};
  const result = await collectDiscovery({fixtureOnly: false, products: [row], manual: {records: [manualEvent]}, redirectWitnesses}, {now});
  assert.equal(result.publication, 'READY_TO_PUBLISH');
  const publication = await publishDiscovery(result, db, {now, redirectWitnesses});
  assert.equal(publication.writes, 2);
  // Previously stored official links must also fail closed at read time.
  sqlite.prepare('INSERT INTO discovery_records VALUES (?,?,?,?,?,?,?,?)').run(cinema().id, 'cinema_dn', 'AVAILABLE', observed_at, expires_at,
   cinema().source_url, JSON.stringify(cinema()), null);
  const env = {JAYT_DATA_DB: db}, request = path => new Request('https://jayt-data.test' + path);
  const response = await discoveryFetch(request('/v1/discovery'), env, {now});
  const body = await response.json();
  assert.equal(body.records.length, 2);
  assert.ok(body.records.every(record => record.source_url.startsWith('/go/discovery?id=') && record.go_path === record.source_url));
  assert.ok(!JSON.stringify(body).includes('go.isclix.com'));
  const go = await discoveryFetch(request('/go/discovery?id=' + row.id), env, {now});
  assert.equal(go.status, 302); assert.equal(go.headers.get('Location'), row.affiliate_url);
  const expired = await discoveryFetch(request('/go/discovery?id=' + row.id), env, {now: Date.parse(expires_at)});
  assert.equal(expired.status, 410);
  const health = await (await discoveryFetch(request('/v1/inventory-health'), env, {now})).json();
  assert.equal(health.buckets.find(bucket => bucket.bucket_key === 'cinema_dn').active_count, 0);
  assert.equal((await discoveryFetch(request('/go/discovery?id=' + cinema().id), env, {now})).status, 410);
  assert.equal((await discoveryFetch(request('/go/discovery?id=' + manualEvent.id), env, {now})).headers.get('Location'), manualEvent.affiliate_url);
  assert.equal((await discoveryFetch(request('/go/discovery?id=' + manualEvent.id), env, {now: Date.parse(expires_at)})).status, 410);
  const expiredHealth = await (await discoveryFetch(request('/v1/inventory-health'), env, {now: Date.parse(expires_at)})).json();
  assert.equal(expiredHealth.buckets.find(bucket => bucket.bucket_key === 'cinema_dn').active_count, 0);
  assert.equal(expiredHealth.buckets.find(bucket => bucket.bucket_key === 'cinema_dn').total_tracked, 1);
  assert.equal((await (await discoveryFetch(request('/v1/discovery'), env, {now: now + 25 * 3600000})).json()).records.length, 0);
 } finally { sqlite.close(); }
});

test('V2-247 dry-run sample: four truthful buckets, bounded book freshness, manual expiry and NEEDS_DATA', async () => {
 const value = await sampleDiscoveryInput(), sampleNow = discoverySampleNow;
 const result = await collectDiscovery(value, {now: sampleNow});
 assert.deepEqual(result.held, []);
 const counts = Object.fromEntries(result.buckets.map(bucket => [bucket.bucket_key, bucket.candidate_count]));
 assert.deepEqual(counts, {books: 35, coffee_offers: 9, cinema_dn: 5, events_dn: 5});
 assert.equal(result.honestyGate.status, 'PASS'); assert.equal(result.affiliateGate.status, 'PASS');
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.writes, 0);
 assert.ok(result.records.filter(row => row.bucket === 'books').every(row => Date.parse(row.expires_at) - Date.parse(row.observed_at) <= 24 * 3600000));
 const status = discoveryStatus(result, {now: sampleNow});
 assert.equal(status.result, 'DONE'); assert.equal(status.status, 'NEEDS_DATA');
 assert.equal(status.needsData.length, 4);
 assert.ok(status.buckets.every(bucket => bucket.active_count === null));
 assert.ok(status.needsData.every(row => row.required.length && row.inputFiles.length));
 assert.ok(result.records.filter(row => row.bucket === 'coffee_offers' && row.kind === 'COFFEE_GOODS').length >= 2);
 for (const row of value.manual.records) {
  assert.ok(discoveryReason(row, Date.parse(row.expires_at)));
  assert.equal(redirectVerified(row, witness(row), sampleNow), false);
 }
 const expired = await collectDiscovery({manual: value.manual, fixtureOnly: true, crossSellPicks: null}, {now: Date.parse(expires_at)});
 assert.equal(expired.records.length, 0);
 assert.equal(expired.held.length, 10);
 const missing = discoveryStatus(await collectDiscovery({crossSellPicks: null}, {now: sampleNow}), {now: sampleNow});
 assert.equal(missing.needsData.length, 4);
 assert.ok(missing.buckets.every(bucket => bucket.active_count === null && bucket.candidate_count === 0));
});

test('missing input keeps real stock unverified rather than inventing inventory', async () => {
 const result = await runDiscoveryJob({now});
 assert.equal(result.records.length, 0);
 assert.ok(result.buckets.every(row => row.active_count === null && row.health_state === 'UNVERIFIED'));
 assert.equal(inventoryHealth([], {now, publication: 'PUBLISHED'})[0].active_count, 0);
});
