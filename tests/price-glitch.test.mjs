import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {detectPriceGlitch} from '../lib/price-glitch.mjs';
import {auditPriceIntegrity} from '../lib/price-integrity-auditor.mjs';
import {decide} from '../lib/decide.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {priceGlitchFixture, now} from './fixtures/V2-10407/price-glitch.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const input = await priceGlitchFixture(), record = input.records[0], history = input.priceObservations;
const options = {now, priceObservations: history};
const detect = (row = record, points = history, extra = {}) => detectPriceGlitch(row, {...options, priceObservations: points, ...extra});
const at = time => new Date(time).toISOString();
const priced = price => ({...record, observedPrice: price, salePrice: price,
 discountEvidence: {...record.discountEvidence, observedPrice: price}});

test('price drop: exactly 60 percent with seven days -> high confidence and exact evidence', () => {
 assert.deepEqual(detect(), {confidence: 'HIGH', medianPriceVnd: 250000, pointCount: 7,
  dropBasisPoints: 6000, source: 'TEST_API', observed_at: record.observed_at});
 assert.equal(detect(priced(99999)).dropBasisPoints, 6000);
 assert.equal(detect(priced(100001)), null);
 assert.equal(detect(priced(250000)), null);
});

test('price drop: even number of days -> median of the two central observed prices', () => {
 const points = [...history, {...history[0], observed_at: at(now - 8 * 86400000), price_vnd: 350000}]
  .map((point, index) => ({...point, price_vnd: index < 4 ? 250000 : 350000}));
 assert.equal(detect(record, points).medianPriceVnd, 300000);
 assert.equal(detect(record, points).pointCount, 8);
 assert.equal(detect(record, [...points].reverse()).medianPriceVnd, 300000);
});

test('history minimum: missing, empty or six days -> no alert or invented baseline', () => {
 assert.equal(detect(record, []), null);
 assert.equal(detect(record, history.slice(1)), null);
 assert.equal(detectPriceGlitch(record, {now}), null);
 assert.equal(detect({...record, medianPriceVnd: 250000, pointCount: 7}, []), null);
});

test('history identity: wrong or missing item, variant, seller, platform and source -> no alert', () => {
 for (const patch of [{item_id: 'other'}, {variant_key: 'other'}, {seller_key: 'other'}, {platform: 'tiki'},
  {seller_key: undefined}, {platform: undefined}, {source_url: 'https://example.test/other'},
  {source_url: 'http://example.test/product'}, {source_kind: 'OTHER_API'}, {source_kind: ''}]) {
  assert.equal(detect(record, history.map(point => ({...point, ...patch}))), null, JSON.stringify(patch));
 }
});

test('history identity: missing current provenance or seller -> no alert', () => {
 for (const patch of [{seller_key: undefined}, {id: undefined}, {platform: undefined},
  {priceSource: null, discountEvidence: null}, {priceSource: {...record.priceSource, provider: 'EDITORIAL'}},
  {product_url: 'https://example.test/other'}]) {
  assert.equal(detect({...record, ...patch}), null, JSON.stringify(patch));
 }
});

test('history source: product URL and affiliate evidence URL differ -> match the recorded product URL', () => {
 const product_url = 'https://example.test/product';
 const points = history.map(point => ({...point, source_url: product_url}));
 assert.deepEqual(detect({...record, product_url}, points), detect());
});

test('history window: thirty complete Vietnam days -> include boundary and exclude older, current and future days', () => {
 const oldest = {...history[0], observed_at: at(now - 30 * 86400000)};
 assert.equal(detect(record, [...history.slice(1), oldest]).pointCount, 7);
 const midnight = Date.parse(at(now + 7 * 3600000).slice(0, 10) + 'T00:00:00+07:00');
 for (const time of [midnight - 30 * 86400000 - 1, now, now + 86400000]) {
  assert.equal(detect(record, [...history.slice(1), {...oldest, observed_at: at(time)}]), null);
 }
});

test('history deduplication: repeated captures cannot turn six days into seven', () => {
 assert.equal(detect(record, history.flatMap(point => [point, {...point}])).pointCount, 7);
 const burst = history.slice(1).flatMap(point => Array.from({length: 20}, (_, i) =>
  ({...point, observed_at: at(Date.parse(point.observed_at) + i * 1000)})));
 assert.equal(detect(record, burst), null);
});

test('history conflicts: contradictory prices at one instant -> discard that instant', () => {
 assert.equal(detect(record, [...history, {...history[0], price_vnd: 260000}]), null);
 assert.equal(detect(record, history.map((point, i) => i ? point : {...point, conflicted: true})), null);
});

test('inflation: raised sale prices followed by the original low -> no false alert', () => {
 const raised = history.map((point, index) => ({...point, price_vnd: index === 6 ? 100000 : 300000}));
 assert.equal(detect(record, raised), null);
 assert.equal(detect(record, raised.map(point => ({...point, listing_price_vnd: 9000000}))), null);
 assert.equal(detect({...record, listingPrice: 9000000}, []), null);
 const hiddenLow = {...history[0], price_vnd: 100000, observed_at: at(Date.parse(history[0].observed_at) - 1000)};
 assert.equal(detect(record, [...history, hiddenLow]), null);
});

test('stock: explicit availability -> alert; missing, false, zero or contradictory evidence -> no alert', () => {
 assert.equal(detect({...record, in_stock: undefined, stock: 1}).confidence, 'HIGH');
 assert.equal(detect({...record, in_stock: undefined, has_inventory: true}).confidence, 'HIGH');
 for (const patch of [{in_stock: undefined}, {in_stock: false}, {stock: 0}, {stock: -1}, {stock: '1'}, {has_inventory: false},
  {in_stock: 'true'}, {in_stock: undefined, stock: -1}]) assert.equal(detect({...record, ...patch}), null);
});

test('shop reputation: sourced official or mall flag -> alert; unknown or truthy text -> no alert', () => {
 assert.equal(detect({...record, is_official: undefined, is_mall: true}).confidence, 'HIGH');
 assert.equal(detect({...record, is_official: undefined, shop: {is_official: true}}).confidence, 'HIGH');
 for (const value of [undefined, false, 'false', 'unknown']) assert.equal(detect({...record, is_official: value}), null);
});

test('current price: invalid money, stale, future and expired capture -> no alert', () => {
 for (const price of [0, -1, null, '100000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  assert.equal(detect({...record, observedPrice: price, salePrice: price}), null);
 }
 for (const patch of [{observed_at: undefined, observedAt: undefined}, {observed_at: at(now + 1)},
  {observed_at: at(now - 3 * 86400000 - 1)}, {expires_at: at(now)}, {historical: true},
  {source_updated_at: at(now + 1)}, {source_updated_at: at(now - 3 * 86400000 - 1)}]) {
  assert.equal(detect({...record, ...patch}), null, JSON.stringify(patch));
 }
 assert.equal(detect(record, history, {now: NaN}), null);
});

test('freshness boundary: exactly seventy-two hours -> alert; one millisecond later -> none', () => {
 const checked = Date.parse(record.observed_at) + 3 * 86400000;
 const row = {...record, source_updated_at: record.observed_at, priceSource: {...record.priceSource, source_updated_at: record.observed_at}};
 assert.equal(detect(row, history, {now: checked}).confidence, 'HIGH');
 assert.equal(detect(row, history, {now: checked + 1}), null);
});

test('history load: invalid observations cannot create a baseline or hide valid observations', () => {
 const invalid = Array.from({length: 2000}, (_, i) => ({...history[i % history.length],
  price_vnd: [0, -1, '250000', NaN][i % 4]}));
 assert.equal(detect(record, invalid), null);
 assert.deepEqual(detect(record, [...invalid, ...history]), detect());
 assert.equal(detect(record, history.map(point => ({...point, observed_at: 'bad'}))), null);
});

test('fixture isolation: synthetic observations -> no production alert', () => {
 assert.equal(detect({...record, fixtureOnly: false}), null);
 assert.equal(detect({...record, fixtureOnly: false}, history.map(point => ({...point, fixtureOnly: false}))), null);
});

test('wiring: audit and decision -> same alert; thin history -> field absent', () => {
 assert.deepEqual(auditPriceIntegrity(record, options).priceGlitch, detect());
 assert.deepEqual(decide(record, options).priceIntegrity.priceGlitch, detect());
 assert.equal(Object.hasOwn(auditPriceIntegrity(record, {...options, priceObservations: history.slice(1)}), 'priceGlitch'), false);
});

test('wiring: build snapshot -> alert reaches existing decision object and passes schema', async () => {
 const base = await snapshotSample(), snapshot = buildSnapshot({...base, catalog: input}, {now, allowFixtures: true});
 const deal = snapshot.shelves.find(shelf => shelf.id === 'deals').items.find(item => item.id === `${record.platform}:${record.id}`);
 assert.ok(deal);
 assert.deepEqual(deal.decision.priceIntegrity.priceGlitch, detect());
 assert.match(deal.goPath, /^\/go\//);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: base.links, allowFixtures: true}).status, 'PASS');
 for (const patch of [{pointCount: 6}, {confidence: 'LOW'}, {dropBasisPoints: 5999}, {medianPriceVnd: 0},
  {source: ''}, {observed_at: 'bad'}]) {
  const altered = structuredClone(snapshot);
  const item = altered.shelves.find(shelf => shelf.id === 'deals').items.find(item => item.id === deal.id);
  Object.assign(item.decision.priceIntegrity.priceGlitch, patch);
  assert.equal(validateSnapshot(altered, schema, {now, links: base.links, allowFixtures: true}).status, 'FAIL', JSON.stringify(patch));
 }
});

for (const [scenario, points] of [
 ['six previous days', history.slice(1)],
 ['price restored after an increase', history.map((point, index) => index === 6 ? {...point, price_vnd: 100000} : point)]
]) {
 test(`snapshot alert: ${scenario} -> deal remains available without an alert`, async () => {
  const base = await snapshotSample();
  const catalog = {...input, priceObservations: points};
  const snapshot = buildSnapshot({...base, catalog}, {now, allowFixtures: true});
  const deal = snapshot.shelves.find(shelf => shelf.id === 'deals').items.find(item => item.id === `${record.platform}:${record.id}`);
  assert.ok(deal);
  assert.equal(deal.decision.priceIntegrity.observationDays, points.length);
  assert.equal(Object.hasOwn(deal.decision.priceIntegrity, 'priceGlitch'), false);
  assert.match(deal.goPath, /^\/go\//);
 });
}

test('automation: live feed and snapshot already call the integrity audit -> alert uses real history', async () => {
 const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
 const [audit, selector, cloud, snapshot, workflow] = await Promise.all([
  read('lib/price-integrity-auditor.mjs'), read('scripts/deal-selector.mjs'), read('scripts/cloud-feed-jobs.mjs'),
  read('scripts/build-snapshot.mjs'), read('.github/workflows/feed-jobs.yml')]);
 assert.match(audit, /detectPriceGlitch\(record, options\)/);
 assert.match(selector, /auditPriceIntegrity\(record, opts\)/);
 assert.match(cloud, /const priceObservations = await readFeedPriceHistory\(/);
 assert.match(cloud, /selectDeals\(\{records: selected, coupons: [^,]+, priceObservations\}/);
 assert.match(snapshot, /decide\(raw, \{now, priceObservations: normalized.priceObservations/);
 assert.match(workflow, /node scripts\/cloud-feed-jobs\.mjs --live/);
});

const smallRecord = {...record, is_official: undefined, trusted_shop: true, observedPrice: 40};
const smallHistory = prices => prices.map((price_vnd, index) => ({...history[0], price_vnd,
 observed_at: at(now - (prices.length - index) * 86400000)}));
const run = (row = smallRecord, points = smallHistory(Array(7).fill(100))) => detect(row, points);

test('giảm giá: đủ bảy ngày và đúng 60% -> cảnh báo theo trung vị', () => {
 assert.deepEqual(run(), {confidence: 'HIGH', medianPriceVnd: 100, pointCount: 7,
  dropBasisPoints: 6000, source: 'TEST_API', observed_at: smallRecord.observed_at});
});
test('điều kiện: thiếu tồn kho hoặc shop tin cậy -> không cảnh báo', () => {
 for (const patch of [{in_stock: false}, {trusted_shop: false}, {product_url: 'https://example.test/other'},
  {observedPrice: 0}]) assert.equal(run({...smallRecord, ...patch}), null);
});
test('giá hiện tại: dữ liệu thiếu, hết hạn hoặc lịch sử -> không cảnh báo', () => {
 for (const row of [null, {...smallRecord, historical: true}, {...smallRecord, expires_at: at(now)},
  {...smallRecord, expires_at: 'invalid'}]) assert.equal(run(row), null);
 assert.equal(run({...smallRecord, expires_at: at(now + 1)}).dropBasisPoints, 6000);
});
test('ngưỡng: thiếu ngày hoặc giảm dưới 60% -> không cảnh báo', () => {
 const points = smallHistory(Array(7).fill(100));
 assert.equal(run(smallRecord, points.slice(1)), null);
 assert.equal(run({...smallRecord, observedPrice: 41}), null);
 assert.equal(run(smallRecord, points.map(point => ({...point, observed_at: points[0].observed_at}))), null);
});
test('lịch sử: nâng giá gần đây hoặc khác nguồn -> không cảnh báo', () => {
 assert.equal(run({...smallRecord, observedPrice: 80}, smallHistory([100, 100, 100, 100, 300, 300, 300, 300, 300])), null);
 assert.equal(run(smallRecord, smallHistory(Array(20).fill(100)).map(point => ({...point, source_url: 'https://example.test/other'}))), null);
 assert.equal(run(smallRecord, smallHistory(Array(20).fill(0))), null);
});
test('nâng giá kéo dài: giá cũ thấp hơn không tạo cảnh báo giả', () => {
 const points = smallHistory([100, 100, 100, 300, 300, 300, 300, 300, 300, 300]);
 assert.equal(run({...smallRecord, observedPrice: 80}, points), null);
 assert.equal(run(smallRecord, points).dropBasisPoints, 8666);
});
