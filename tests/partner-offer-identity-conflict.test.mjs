import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {filterPartnerOffers, partnerOfferIdentity} from '../lib/partner-offer-filter.mjs';
import {runPartnerOffersJob} from '../scripts/partner-offers-job.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {offersFixture, now} from './fixtures/V2-11477/offers.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
// Reuse source-labelled offline fixtures; these are not live offer evidence.
const fixture = await offersFixture();
const options = {links: fixture.links, now, fixtureOnly: true};
const run = records => filterPartnerOffers(records, options);
const conflict = row => ({...row, terms: row.terms + ' Mẫu kiểm thử: chỉ áp dụng thứ hai, thứ ba.'});

function assertConflict(filter, row) {
 for (const records of [[row, conflict(row)], [conflict(row), row], [row, conflict(row), row]]) {
  const result = filter(records, options);
  assert.deepEqual(result.records, []);
  assert.deepEqual(result.held, [{id: row.id, partner: partnerOfferIdentity(row).partner,
   reason: 'OFFER_IDENTITY_CONFLICT'}]);
  const availability = result.availability.find(item => item.partner === partnerOfferIdentity(row).partner);
  assert.equal(availability.status, 'MISSING');
  assert.equal(availability.reason, 'NO_VERIFIED_OFFER_IN_FEED');
 }
}

for (const partner of ['agoda', 'vexere', 'gogi', 'goldengate']) {
 const row = fixture.records.find(item => partnerOfferIdentity(item)?.partner === partner);
 assert.ok(row, partner);

 test(`${partner}: trùng hoàn toàn -> giữ giá, điều kiện và một hành động affiliate`, () => {
  const result = run([row, structuredClone(row)]);
  assert.deepEqual(result.held, []);
  assert.deepEqual(result.records.map(item => item.id), [row.id]);
  assert.equal(result.records[0].salePrice, row.salePrice);
  assert.equal(result.records[0].terms, row.terms);
  assert.equal(result.records[0].source, 'fixture');
  assert.equal(result.records[0].observed_at, row.observed_at);
  assert.equal(result.records[0].sourceUrl, result.records[0].affiliateUrl);
  assert.match(result.records[0].affiliateUrl, /^\/go\/snapshot-/);
 });

 test(`${partner}: cùng danh tính khác điều kiện -> giữ lại cả nhóm, không phụ thuộc thứ tự`, () => {
  assertConflict(filterPartnerOffers, row);
 });

 test(`${partner}: thiếu điều kiện hoặc tracking -> giữ lý do cũ, không làm mất bản đúng`, () => {
  for (const [patch, reason] of [[{terms: '', description: undefined}, 'OFFER_TERMS_MISSING'],
   [{aff_link: row.product_url}, 'AFFILIATE_INVALID']]) {
   const result = run([{...row, ...patch}, row]);
   assert.deepEqual(result.records.map(item => item.id), [row.id]);
   assert.equal(result.held[0].reason, reason);
  }
 });

 test(`${partner}: cùng mã khác id, dấu tiếng Việt và dấu phẩy -> giữ từng ưu đãi`, () => {
  const first = {...row, code: 'TESTONLY-TRUNG'};
  const second = {...conflict(first), id: row.id + '-khac'};
  const result = run([first, second, first]);
  assert.deepEqual(result.records.map(item => item.id), [first.id, second.id]);
  assert.equal(result.records[1].terms, second.terms);
  assert.deepEqual(result.held, []);
  assert.deepEqual(run([]).records, []);
 });

 test(`${partner}: cùng danh tính khác giá hoặc hạn -> không chọn tùy tiện`, () => {
  for (const patch of [{salePrice: row.salePrice + 1},
   {expires_at: new Date(now + 1).toISOString()}]) {
   const result = run([row, {...row, ...patch}]);
   assert.deepEqual(result.records, []);
   assert.equal(result.held[0].reason, 'OFFER_IDENTITY_CONFLICT');
  }
 });

 test(`${partner}: nhiều xung đột rồi bản đúng -> loại nhóm sai, vẫn xử lý bản cuối`, () => {
  const conflicting = Array.from({length: 250}, (_, index) => {
   const first = {...row, id: `${row.id}-conflict-${index}`};
   return [first, conflict(first)];
  }).flat();
  const result = run([...conflicting, row]);
  assert.deepEqual(result.records.map(item => item.id), [row.id]);
  assert.equal(result.held.length * 2, conflicting.length);
  assert.ok(result.held.every(item => item.reason === 'OFFER_IDENTITY_CONFLICT'));
 });

 test(`${partner}: job và snapshot -> nhóm xung đột không lên kệ, bản khác vẫn có nút`, async () => {
  const records = [row, conflict(row), {...row, id: row.id + '-valid'}];
  const job = await runPartnerOffersJob({records, ...options});
  assert.equal(job.status, 'READY');
  assert.equal(job.writes, 0);
  assert.equal(job.held[0].reason, 'OFFER_IDENTITY_CONFLICT');
  assert.deepEqual(job.records.map(item => item.id), [row.id + '-valid']);
  const snapshot = buildSnapshot({fixtureOnly: true, feeds: {records}, links: fixture.links},
   {now, allowFixtures: true});
  const items = snapshot.shelves.find(shelf => shelf.id === partnerOfferIdentity(row).shelf).items;
  assert.deepEqual(items.map(item => item.id), [`${row.platform}:${row.id}-valid`]);
  assert.equal(items[0].goPath, items[0].source.goPath);
  assert.match(items[0].goPath, /^\/go\/snapshot-/);
 });
}

test('đột biến: bỏ ghi nhận xung đột -> hợp đồng bắt được lỗi', async () => {
 const url = new URL('../lib/partner-offer-filter.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 const target = 'conflicts.add(key);';
 assert.ok(source.includes(target));
 const changed = source.replace(target, '').replaceAll(/from '(\.\/[^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
 assert.throws(() => assertConflict(mutant.filterPartnerOffers, fixture.records[0]),
  {code: 'ERR_ASSERTION'});
});
