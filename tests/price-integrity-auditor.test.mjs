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
 assert.ok(PRICE_FLOORS.length > 0);
 const result = selectDeals(sample, options);
 const ids = rows => rows.map(row => row.id).sort();
 assert.deepEqual(ids(result.exclusions.filter(row => row.reason === 'SUSPECTED_BAIT_VARIANT')), ids(sample.records.slice(0, 15)));
 assert.deepEqual(ids(result.exclusions.filter(row => row.reason === 'SALE_PRICE_ABOVE_30_DAY_MEDIAN')), ids(sample.records.slice(15, 30)));
 assert.deepEqual(ids(result.ranking), ids(sample.records.slice(30)));
 assert.deepEqual(ids(result.shelves.dealToday), ids(result.ranking));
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

test('main product determines floor before bundled gifts or broad marketplace categories', () => {
 for (const name of ['Điện thoại tặng tai nghe', 'Nồi chiên kèm bình giữ nhiệt', 'Máy tính bảng tặng bàn phím']) {
  for (const category_name of [undefined, 'Tai nghe']) assert.equal(audit({...record, name, category_name, observedPrice: 250000}, []).code,
   'SUSPECTED_BAIT_VARIANT', name);
 }
 for (const name of ['Giấy lót nồi chiên', 'Bao da máy tính bảng', 'Bàn di chuột']) {
  const result = audit({...record, name, category_name: 'Nồi chiên', observedPrice: 25000}, []);
  assert.equal(result.group, null, name);
  assert.equal(result.eligible, true, name);
 }
 assert.equal(audit({...record, name: 'Balo đựng máy tính bảng', observedPrice: 99000}, []).group, 'backpack');
});

test('selected accessory variants cannot hide behind option labels or empty variant aliases', () => {
 for (const patch of [
  {variant_name: 'Loại 1: Giấy lót nồi'},
  {variant_name: 'Phân loại: Giấy lót nồi'},
  {variant_name: '', selectedVariant: {name: 'Giấy lót nồi'}},
  {variantName: '', sku_name: 'Giấy lót nồi'},
  {variant_name: 'Mặc định', selectedVariant: {name: 'Giấy lót nồi'}}
 ]) {
  const row = {...record, name: 'Nồi chiên không dầu', observedPrice: 400000, ...patch};
  assert.equal(audit(row, []).code, 'SUSPECTED_BAIT_VARIANT', JSON.stringify(patch));
  assert.equal(decide(row, {now}).label, 'Nên đợi');
 }
 assert.equal(audit({...record, name: 'Nồi chiên không dầu', observedPrice: 400000,
  variant_name: 'Nồi 5L kèm giấy lót'}, []).eligible, true);
});

test('product title sets the floor even when feed group metadata names a cheaper product', async () => {
 const patches = [
  {name: 'Nồi chiên không dầu', productGroup: 'mouse'},
  {name: 'Nồi chiên không dầu tặng chuột', productGroup: 'mouse', category_name: 'Chuột'},
  {name: '', title: 'Nồi chiên không dầu', productGroup: 'mouse'},
  {name: '   ', title: 'Nồi chiên không dầu', category_name: 'Chuột'},
  {name: '', title: '   ', productGroup: 'air-fryer'}
 ];
 for (const patch of patches) {
  const row = {...record, ...patch, observedPrice: 250000, salePrice: 250000,
   discountEvidence: {...record.discountEvidence, observedPrice: 250000}};
  const result = audit(row, []);
  assert.equal(result.group, 'air-fryer', JSON.stringify(patch));
  assert.equal(result.code, 'SUSPECTED_BAIT_VARIANT');
  assert.equal(decide(row, {now}).label, 'Nên đợi');
  const catalog = {...sample, records: [row]};
  const selection = selectDeals(catalog, options);
  assert.equal(selection.ranking.length, 0);
  assert.equal(selection.exclusions[0].reason, row.name.trim() ? 'SUSPECTED_BAIT_VARIANT' : 'INVALID_OFFER');
  assert.equal(selection.honestyGate.status, 'PASS');
  const input = await snapshotSample();
  input.catalog = catalog;
  assert.equal(buildSnapshot(input, options).shelves.find(shelf => shelf.id === 'deals').items.length, 0);
 }
 for (const name of ['Giấy lót nồi chiên', 'Bàn di chuột', 'Balo đựng máy tính bảng']) {
  assert.equal(audit({...record, name, productGroup: 'air-fryer', observedPrice: 99000}, []).eligible, true, name);
 }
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
 assert.deepEqual(deals.map(item => item.id).sort(), selectDeals(sample, options).ranking.map(item => `${item.platform}:${item.id}`).sort());
 assert.equal(deals.filter(item => item.priceIntegrityBadge === 'Đúng giá đáy 30 ngày').length, 15);
 assert.equal(deals.filter(item => item.priceIntegrityBadge === 'Rẻ hơn trung bình tháng 100.000đ').length, 15);
 const checked = validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true});
 assert.equal(checked.status, 'PASS', checked.errors.join(','));
 const tampered = structuredClone(snapshot);
 tampered.shelves[0].items[0].decision.priceIntegrity.observationDays = 2;
 assert.equal(validateSnapshot(tampered, schema, {now, links: input.links, allowFixtures: true}).status, 'FAIL');
 for (const days of [undefined, '3', 3.5]) {
  const invalid = structuredClone(snapshot);
  invalid.shelves[0].items[0].decision.priceIntegrity.observationDays = days;
  assert.equal(validateSnapshot(invalid, schema, {now, links: input.links, allowFixtures: true}).status, 'FAIL');
 }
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
