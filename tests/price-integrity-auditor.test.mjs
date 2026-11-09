import test from 'node:test';
import assert from 'node:assert/strict';
import {auditPriceIntegrity, PRICE_FLOORS} from '../lib/price-integrity-auditor.mjs';
import {priceIntegritySample, now} from '../fixtures/price-integrity.sample.mjs';
import {selectDeals, honestyGate} from '../scripts/deal-selector.mjs';
import {decide} from '../lib/decide.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {readFeedPriceHistory, appendFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {mkdtemp, rm} from 'node:fs/promises';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const sample = await priceIntegritySample(), options = {now, allowFixtures: true, topN: 100};
const record = sample.records[30];
const history = sample.priceObservations.filter(point => point.item_id === record.id);
const audit = (row = record, points = history) => auditPriceIntegrity(row, {now, priceObservations: points});

test('60 fixtures: block all 15 bait variants and 15 inflated sales; keep all 30 genuine discounts', () => {
 assert.equal(sample.records.length, 60);
 assert.equal(PRICE_FLOORS.length, 25);
 const result = selectDeals(sample, options);
 assert.equal(result.exclusions.filter(row => row.reason === 'SUSPECTED_BAIT_VARIANT').length, 15);
 assert.equal(result.exclusions.filter(row => row.reason === 'SALE_PRICE_ABOVE_30_DAY_MEDIAN').length, 15);
 assert.equal(result.ranking.length, 30);
 assert.equal(result.shelves.dealToday.length, 30);
 assert.ok(result.exclusions.every(row => row.label === 'Nên đợi'));
 assert.equal(result.honestyGate.status, 'PASS');
 for (const row of sample.records) {
  assert.equal(guardRecord(row, {now}).status, 'AVAILABLE');
  const decision = decide(row, {now, priceObservations: sample.priceObservations});
  if (!result.ranking.some(deal => deal.id === row.id)) assert.equal(decision.label, 'Nên đợi');
 }
 const mutated = structuredClone(result);
 mutated.ranking[0].priceIntegrityBadge = 'Đúng giá đáy 30 ngày giả';
 assert.equal(honestyGate(mutated, sample, options).status, 'FAIL');
});

test('all 25 policy floors match Vietnamese names and exact floor is allowed', () => {
 for (const group of PRICE_FLOORS) {
  const row = {...record, name: group.aliases[0], observedPrice: group.floorVnd - 1};
  assert.equal(audit(row).code, 'SUSPECTED_BAIT_VARIANT', group.group);
  assert.equal(audit({...row, observedPrice: group.floorVnd}).eligible, true, group.group);
 }
 assert.equal(audit({...record, name: 'Món chưa có nhóm', observedPrice: 9000}, []).group, null);
 assert.equal(audit({...record, name: 'Giấy lót nồi chiên', observedPrice: 25000}, []).eligible, true);
 assert.equal(audit({...record, name: 'Nồi chiên', variant_name: 'Giấy lót nồi', observedPrice: 400000}).code, 'SUSPECTED_BAIT_VARIANT');
});

test('zero history badges below three distinct previous Vietnam days, including replay bursts', () => {
 for (let count = 0; count < 3; count++) assert.equal(audit(record, history.slice(0, count)).priceIntegrityBadge, undefined);
 const bursts = Array.from({length: 12}, (_, index) => ({...history[0],
  observed_at: new Date(Date.parse(history[0].observed_at) + index * 60000).toISOString()}));
 assert.equal(audit(record, bursts).observationDays, 1);
 assert.equal(audit(record, bursts).priceIntegrityBadge, undefined);
 const points = history.map((point, index) => ({...point, observed_at: new Date(now - (index + 1) * 3600000).toISOString()}));
 assert.equal(decide(record, {now, priceObservations: points}).canClaimLowest, false);
 assert.equal(audit(record, points).priceIntegrityBadge, undefined);
});

test('median is daily weighted; exact 5% boundary passes and one dong above fails', () => {
 assert.equal(audit().medianSalePrice30d, 1200000);
 assert.equal(audit().minSalePrice30d, 900000);
 assert.equal(audit({...record, observedPrice: 1260000}).eligible, true);
 assert.equal(audit({...record, observedPrice: 1260001}).eligible, false);
 const burst = Array.from({length: 100}, (_, index) => ({...history[0], price_vnd: 10000,
  observed_at: new Date(Date.parse(history[0].observed_at) + index * 60000).toISOString()}));
 assert.equal(audit(record, [...history, ...burst]).medianSalePrice30d, 1200000);
});

test('ignore future, sale-day, old, wrong variant/platform/seller and unsourced history; never trust aggregate claims', () => {
 for (const patch of [{item_id: 'other'}, {variant_key: 'other'}, {platform: 'other'}, {seller_key: 'other'},
  {source_url: null}, {source_kind: ''}, {price_vnd: 0},
  {observed_at: new Date(now + 1000).toISOString()}, {observed_at: new Date(now - 3600000).toISOString()},
  {observed_at: new Date(now - 32 * 86400000).toISOString()}]) {
  assert.equal(audit(record, history.map(point => ({...point, ...patch}))).priceIntegrityBadge, undefined, JSON.stringify(patch));
 }
 assert.equal(audit({...record, medianSalePrice30d: 9000000, minSalePrice30d: 9000000}, []).priceIntegrityBadge, undefined);
 assert.equal(audit({...record, fixtureOnly: false}, history).priceIntegrityBadge, undefined);
 assert.equal(audit({...record, observed_at: new Date(now - 4 * 86400000).toISOString()}).priceIntegrityBadge, undefined);
});

test('snapshot exports both badges only with evidence and keeps blocked products off all deal shelves', async () => {
 const input = await snapshotSample();
 input.catalog = sample;
 const snapshot = buildSnapshot(input, options);
 const deals = snapshot.shelves.find(shelf => shelf.id === 'deals').items;
 assert.equal(deals.length, 30);
 assert.equal(deals.filter(item => item.priceIntegrityBadge === 'Đúng giá đáy 30 ngày').length, 15);
 assert.equal(deals.filter(item => item.priceIntegrityBadge === 'Rẻ hơn trung bình tháng 100.000đ').length, 15);
 const checked = validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true});
 assert.equal(checked.status, 'PASS', checked.errors.join(','));
 const tampered = structuredClone(snapshot);
 tampered.shelves[0].items[0].decision.priceIntegrity.observationDays = 2;
 assert.equal(validateSnapshot(tampered, schema, {now, links: input.links, allowFixtures: true}).status, 'FAIL');
 const sparse = buildSnapshot({...input, catalog: {...sample, priceObservations: sample.priceObservations.filter((_, index) => index % 3 < 2)}}, options);
 assert.ok(sparse.shelves[0].items.every(item => !Object.hasOwn(item, 'priceIntegrityBadge')));
});

test('automatic history reader binds collector IDs to exact cloud products and excludes unrelated records', async () => {
 const directory = await mkdtemp(new URL('../.tmp-price-integrity-', import.meta.url));
 try {
  // Temporary synthetic source rows exercise the live-history reader only.
  // No selector, publication or outbound request uses this test source.
  const row = {id: 'cellphones:integrity-test', product_id: 'integrity-test', platform: 'cellphones',
   name: 'Nồi chiên', salePrice: 800000, observed_at: new Date(now - 3600000).toISOString(),
   source_url: 'https://example.test/integrity', source_kind: 'TEST_API'};
  for (let offset = 1; offset <= 3; offset++) await appendFeedPriceHistory([{...row,
   observed_at: new Date(now - offset * 86400000).toISOString()}], {directory});
  const cloud = {...row, id: 'cellphones.com.vn:integrity-test'};
  const points = await readFeedPriceHistory({directory, now, minimumDays: 0, records: [cloud]});
  assert.equal(points.length, 3);
  assert.ok(points.every(point => point.item_id === cloud.id));
  assert.equal(auditPriceIntegrity(cloud, {now, priceObservations: points}).priceIntegrityBadge, 'Đúng giá đáy 30 ngày');
  assert.deepEqual(await readFeedPriceHistory({directory, now, minimumDays: 0, records: []}), []);
  assert.deepEqual(await readFeedPriceHistory({directory, now, minimumDays: 0, records: [{...cloud, product_id: 'other'}]}), []);
 } finally { await rm(directory, {recursive: true, force: true}); }
});
