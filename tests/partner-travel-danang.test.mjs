import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {filterPartnerOffers} from '../lib/partner-offer-filter.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {runPartnerOffersJob} from '../scripts/partner-offers-job.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import {partnerMarketplaceSample, now} from '../fixtures/partner-marketplace.sample.mjs';

const applicability = JSON.parse(await readFile(new URL('./fixtures/V2-11502/applicability.json', import.meta.url), 'utf8'));
const schema = JSON.parse(await readFile(new URL('../config/site-snapshot-v1.schema.json', import.meta.url), 'utf8'));
const fixture = await partnerMarketplaceSample();
const offers = ['Agoda', 'Vexere'].map(brand => fixture.records.find(row => row.name.includes(brand)));
const run = (records, filter = filterPartnerOffers, links = fixture.links) => filter(records, {links, now, fixtureOnly: true});

for (const original of offers) {
 const brand = original.name.includes('Agoda') ? 'Agoda' : 'Vexere';
 test(`${brand}: đủ nguồn, điều kiện Đà Nẵng và tracking -> snapshot giữ giá và đường mua`, () => {
  const row = {...original, terms: applicability.accepted[0]};
  const selected = run([row]);
  assert.deepEqual(selected.held, []);
  assert.equal(selected.records[0].terms, row.terms);
  const snapshot = buildSnapshot({fixtureOnly: true, feeds: {records: [row]}, links: fixture.links}, {now, allowFixtures: true});
  const item = snapshot.shelves.find(shelf => shelf.id === 'quick-picks').items[0];
  assert.equal(item.priceVnd, 100000);
  assert.equal(Date.parse(item.source.checkedAt), Date.parse(row.observed_at ?? row.observedAt));
  assert.equal(item.source.goPath, item.goPath);
  assert.equal(item.goPath, selected.records[0].affiliateUrl);
  assert.match(item.goPath, /^\/go\/snapshot-/);
  assert.equal(item.terms, row.terms);
  assert.deepEqual(validateSnapshot(snapshot, schema, {now, links: fixture.links, allowFixtures: true}), {status: 'PASS', errors: []});
 });

 test(`${brand}: thiếu điều kiện hoặc phạm vi địa phương -> loại với lý do riêng`, () => {
  assert.equal(run([{...original, terms: '', description: undefined}]).held[0].reason, 'OFFER_TERMS_MISSING');
  for (const terms of applicability.rejected) {
   const result = run([{...original, terms}]);
   assert.deepEqual(result.records, [], terms);
   assert.equal(result.held[0].reason, 'DANANG_APPLICABILITY_MISSING', terms);
   assert.equal(result.availability.find(row => row.partner === brand.toLowerCase()).status, 'MISSING');
  }
 });

 test(`${brand}: dấu tiếng Việt, toàn quốc và trùng khóa -> nhận đúng một ưu đãi`, () => {
  for (const terms of applicability.accepted) {
   const row = {...original, terms};
   const result = run([row, row]);
   assert.deepEqual(result.records.map(item => item.id), [row.id]);
   assert.equal(result.records[0].terms, terms);
  }
 });

 test(`${brand}: hết hạn đúng ranh giới hoặc quan sát đủ 72 giờ -> giữ ngoài snapshot`, () => {
  for (const patch of [{expires_at: new Date(now).toISOString()},
   {observed_at: new Date(now - 72 * 3600000).toISOString()}, {observed_at: undefined, observedAt: undefined}]) {
   const result = run([{...original, ...patch}]);
   assert.deepEqual(result.records, []);
   assert.equal(result.held[0].reason, 'OFFER_WINDOW_OR_STATUS_INVALID');
  }
  assert.equal(run([{...original, expires_at: new Date(now + 1).toISOString()}]).records[0].expires_at, new Date(now + 1).toISOString());
 });

 test(`${brand}: thiếu link hoặc mất tracking đích -> không xuất đường mua`, () => {
  assert.deepEqual(run([original], filterPartnerOffers, []).records, []);
  const links = structuredClone(fixture.links);
  for (const link of links) link.redirect_report.results[0].final_url = link.destination_url;
  assert.deepEqual(run([original], filterPartnerOffers, links).records, []);
  const result = run([{...original, aff_link: original.source_url}]);
  assert.deepEqual(result.records, []);
  assert.equal(result.held[0].reason, 'AFFILIATE_INVALID');
 });
}

test('VeXeRe: tuyến nguồn qua Đà Nẵng -> nhận; tuyến khác hoặc bị loại trừ -> loại', () => {
 const row = {...offers[1], terms: 'Điều kiện fixture: chỉ đi thứ hai.', route: applicability.route};
 assert.equal(run([row]).records[0].route, applicability.route);
 for (const patch of [{route: applicability.otherRoute}, {route: undefined},
  {terms: 'Toàn quốc, không áp dụng tại Đà Nẵng'}]) {
  assert.equal(run([{...row, ...patch}]).held[0].reason, 'DANANG_APPLICABILITY_MISSING');
 }
 assert.equal(run([{...offers[0], terms: row.terms, route: row.route}]).held[0].reason, 'DANANG_APPLICABILITY_MISSING');
});

test('VeXeRe: giới hạn địa phương trong điều kiện được ưu tiên trước tuyến Đà Nẵng', () => {
 const row = {...offers[1], route: applicability.route};
 for (const terms of [applicability.rejected[0], 'Chỉ dùng tại Hà Nội']) {
  const result = run([{...row, terms}]);
  assert.deepEqual(result.records, [], terms);
  assert.equal(result.held[0].reason, 'DANANG_APPLICABILITY_MISSING', terms);
 }
 for (const terms of ['Chỉ áp dụng tại Đà Nẵng', 'Chỉ áp dụng tại TP. Đà Nẵng', 'Chỉ áp dụng tại Hà Nội và Đà Nẵng']) {
  assert.equal(run([{...row, terms}]).records.length, 1, terms);
 }
});

test('tải: tất cả ưu đãi sai và mảng rỗng -> giữ lý do; bản đúng phía sau vẫn qua job', async () => {
 const invalid = Array.from({length: 200}, (_, index) => ({...offers[index % offers.length], id: `invalid-${index}`, terms: applicability.rejected[0]}));
 const rejected = run(invalid);
 assert.deepEqual(rejected.records, []);
 assert.equal(rejected.held.length, invalid.length);
 assert.ok(rejected.held.every(row => row.reason === 'DANANG_APPLICABILITY_MISSING'));
 assert.deepEqual(run([]).records, []);
 const result = await runPartnerOffersJob({records: [...invalid, ...offers], links: fixture.links, now, fixtureOnly: true});
 assert.deepEqual(result.records.map(row => row.id), offers.map(row => row.id));
 assert.equal(result.held.length, invalid.length);
 assert.equal(result.status, 'READY');
});

test('đột biến: bỏ kiểm địa phương cho du lịch -> ca âm bắt được lỗi', async () => {
 const url = new URL('../lib/partner-offer-filter.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.ok(source.includes("identity.shelf.startsWith('danang-') || travel"));
 source = source.replace("identity.shelf.startsWith('danang-') || travel", "identity.shelf.startsWith('danang-')");
 source = source.replaceAll(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, url).href}'`);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 const assertLocality = filter => {
  for (const row of offers) assert.deepEqual(run([{...row, terms: applicability.rejected[0]}], filter).records, []);
 };
 assertLocality(filterPartnerOffers);
 assert.throws(() => assertLocality(mutant.filterPartnerOffers), {code: 'ERR_ASSERTION'});
});
