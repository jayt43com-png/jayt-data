import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {runPartnerOffersJob} from '../scripts/partner-offers-job.mjs';
import {filterPartnerOffers} from '../lib/partner-offer-filter.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {travelOffersFixture, now} from './fixtures/V2-11503/travel-offers.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = await travelOffersFixture();
const time = offset => new Date(now + offset).toISOString();
const id = row => `${row.platform}:${row.id}`;
const build = (records, links = fixture.links, allowFixtures = true) => buildSnapshot(
 {fixtureOnly: true, feeds: {records}, links}, {now, allowFixtures});
const shelf = snapshot => snapshot.shelves.find(row => row.id === 'quick-picks');
const items = (records, links) => shelf(build(records, links)).items;

for (const [partner, title] of [['agoda', 'Agoda'], ['vexere', 'Vexere']]) {
 const records = fixture.records.filter(row => row.name.includes(title));
 const row = records[0];

 test(`${partner}: nguồn đủ và affiliate đã kiểm -> giá, điều kiện, schema đúng`, async () => {
  const job = await runPartnerOffersJob({records, links: fixture.links, now, fixtureOnly: true});
  assert.equal(job.status, 'READY');
  assert.equal(job.writes, 0);
  assert.deepEqual(job.held, []);
  assert.ok(job.records.every(record => record.partner === partner && record.source === 'fixture'));
  const snapshot = build(job.records);
  assert.deepEqual(validateSnapshot(snapshot, schema, {now, links: fixture.links, allowFixtures: true}),
   {status: 'PASS', errors: []});
  assert.deepEqual(new Set(shelf(snapshot).items.map(item => item.id)), new Set(records.map(id)));
  for (const item of shelf(snapshot).items) {
   const original = records.find(record => id(record) === item.id);
   const link = fixture.links.find(link => link.destination_url === original.product_url);
   assert.equal(item.priceVnd, original.salePrice);
   assert.equal(item.terms, original.terms);
   assert.equal(item.source.checkedAt, original.observed_at);
   assert.equal(item.goPath, link.goPath);
   assert.equal(item.source.goPath, link.goPath);
   assert.equal(item.expiresAt, original.expires_at);
  }
  assert.doesNotMatch(JSON.stringify(shelf(snapshot).items), /https:\/\/(?:shopee|go\.isclix|www\.lazada|www\.tiktok|tiki|cellphones)/);
 });

 test(`${partner}: thiếu điều kiện, giờ kiểm hoặc hạn -> không xuất ưu đãi`, () => {
  for (const patch of [{terms: '', description: undefined}, {observed_at: undefined, observedAt: undefined},
   {expires_at: undefined}, {observed_at: time(1)}, {provider_start_time: time(1)}]) {
   assert.deepEqual(items([{...row, ...patch}]), [], JSON.stringify(patch));
  }
 });

 test(`${partner}: hết hạn và 72 giờ đúng biên -> loại, trước biên một mili giây -> giữ`, () => {
  assert.equal(items([{...row, expires_at: time(1)}])[0].expiresAt, time(1));
  assert.deepEqual(items([{...row, expires_at: time(0)}]), []);
  assert.deepEqual(items([{...row, observed_at: time(-72 * 3600000)}]), []);
  const freshBoundary = {...row, observed_at: time(-72 * 3600000 + 1)};
  assert.deepEqual(filterPartnerOffers([freshBoundary], {links: fixture.links, now, fixtureOnly: true})
   .records.map(record => record.id), [row.id]);
  assert.equal(items([{...row, provider_start_time: time(0)}])[0].id, id(row));
  assert.equal(items([{...row, provider_end_time: time(60000)}])[0].expiresAt, time(60000));
  assert.deepEqual(items([{...row, provider_end_time: time(0)}]), []);
 });

 test(`${partner}: thiếu link, sai publisher hoặc mất tracking cuối -> không lộ link nguồn`, () => {
  assert.deepEqual(items([row], []), []);
  assert.deepEqual(items([{...row, aff_link: row.product_url}]), []);
  assert.deepEqual(items([{...row, aff_link: row.aff_link.replace('7056405346456083290', '123')}]), []);
  for (const patch of [result => { result.final_url = row.product_url; },
   result => { result.status = 'FAIL'; }, result => { result.final_url = 'https://example.invalid/?af_siteid=7056405346456083290'; }]) {
   const links = structuredClone(fixture.links);
   patch(links.find(link => link.destination_url === row.product_url).redirect_report.results[0]);
   assert.deepEqual(items([row], links), []);
  }
  assert.deepEqual(items([row], [...fixture.links, fixture.links.find(link => link.destination_url === row.product_url)]), []);
 });

 test(`${partner}: cùng giá và tên, khác tuyến hoặc điều kiện -> giữ từng hành động`, () => {
  const first = {...row, route: 'Đà Nẵng → Huế', terms: `${row.terms} Mẫu kiểm thử: áp dụng thứ hai, thứ ba.`};
  const variants = [first,
   {...first, id: row.id + '-route', route: 'Đà Nẵng → Hội An'},
   {...first, id: row.id + '-terms', terms: `${row.terms} Mẫu kiểm thử: áp dụng thứ tư.`},
   {...first, id: row.id + '-description', description: 'Mẫu kiểm thử: không hoàn hủy.'}];
  const result = items([...variants, {...first, id: row.id + '-duplicate'}]);
  assert.deepEqual(new Set(result.map(item => item.id)), new Set(variants.map(id)));
  assert.ok(result.every(item => item.goPath === item.source.goPath));
  assert.deepEqual(new Set(items(records).map(item => item.id)), new Set(records.map(id)));
 });

 test(`${partner}: nhiều bản ghi sai, rỗng và fixture ở chế độ thật -> rỗng có lý do`, async () => {
  const invalid = Array.from({length: 200}, (_, i) => ({...row, id: `invalid-${i}`, stock: 0}));
  const job = await runPartnerOffersJob({records: invalid, links: fixture.links, now, fixtureOnly: true});
  assert.equal(job.status, 'HELD');
  assert.equal(job.held.length, invalid.length);
  assert.deepEqual(job.records, []);
  assert.equal(job.availability.find(row => row.partner === partner).reason, 'NO_VERIFIED_OFFER_IN_FEED');
  assert.deepEqual(items([...invalid, row]).map(item => item.id), [id(row)]);
  assert.throws(() => build([row], fixture.links, false), /SNAPSHOT_FIXTURE_FORBIDDEN/);
  for (const snapshot of [build(invalid), build([])]) {
   assert.equal(shelf(snapshot).status, 'EMPTY');
   assert.equal(typeof shelf(snapshot).emptyReason, 'string');
   assert.ok(shelf(snapshot).emptyReason.length > 0);
   assert.deepEqual(shelf(snapshot).items, []);
  }
 });
}

function assertExpiryBoundary(filter) {
 for (const row of fixture.records) {
  const result = filter([{...row, expires_at: time(0)}], {links: fixture.links, now, fixtureOnly: true});
  assert.deepEqual(result.records, []);
  assert.equal(result.held[0].reason, 'OFFER_WINDOW_OR_STATUS_INVALID');
 }
}

test('đột biến: cho ưu đãi hết hạn đi qua -> bộ kiểm bắt được lỗi', async () => {
 assertExpiryBoundary(filterPartnerOffers);
 const url = new URL('../lib/partner-offer-filter.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.ok(source.includes('expiry > now'));
 const mutated = source.replace('expiry > now', 'expiry >= now')
  .replaceAll(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, url).href}'`);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => assertExpiryBoundary(mutant.filterPartnerOffers), {code: 'ERR_ASSERTION'});
});
