import test from 'node:test';
import assert from 'node:assert/strict';
import {auditPriceIntegrity} from '../lib/price-integrity-auditor.mjs';
import {detectPriceGlitch} from '../lib/price-glitch.mjs';
import {decide} from '../lib/decide.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {priceGlitchSample, now, DAY} from './fixtures/V2-10406/price-glitch.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const catalog = await priceGlitchSample(), record = catalog.records[0], points = catalog.priceObservations;
const audit = (row = record, priceObservations = points, time = now) =>
 auditPriceIntegrity(row, {now: time, priceObservations});
const absent = result => assert.equal(Object.hasOwn(result, 'priceGlitch'), false);
const alert = {confidence: 'HIGH', medianPriceVnd: 1000000, pointCount: 7,
 dropBasisPoints: 6000, source: 'TEST_API', observed_at: record.observed_at};

test('cảnh báo: bảy ngày giảm đúng 60% -> có bằng chứng và tín hiệu trong quyết định', () => {
 assert.deepEqual(detectPriceGlitch(record, {now, priceObservations: points}), alert);
 assert.deepEqual(audit().priceGlitch, alert);
 assert.equal(audit().medianSalePrice30d, 1000000);
 assert.equal(audit().minSalePrice30d, 1000000);
 const decision = decide(record, {now, priceObservations: points});
 assert.deepEqual(decision.priceIntegrity.priceGlitch, alert);
 assert.equal(decision.label, 'Nên mua');
});

test('điều kiện: thiếu tồn kho, shop tin cậy hoặc danh tính -> tín hiệu vắng mặt', () => {
 for (const patch of [{in_stock: undefined}, {in_stock: false}, {in_stock: 'true'},
  {trusted_shop: undefined}, {trusted_shop: false}, {trusted_shop: 'true'},
  {product_url: 'https://example.test/other'}, {seller_key: undefined}, {id: undefined},
  {observed_at: undefined, observedAt: undefined}]) absent(audit({...record, ...patch}));
});

test('ngưỡng: thiếu lịch sử, trùng ngày hoặc giảm dưới 60% -> tín hiệu vắng mặt', () => {
 absent(audit(record, []));
 absent(audit(record, points.slice(1)));
 absent(audit({...record, observedPrice: 400001}));
 assert.equal(audit({...record, observedPrice: 399999}).priceGlitch.dropBasisPoints, 6000);
 absent(audit(record, points.map(point => ({...point, observed_at: points[0].observed_at}))));
 assert.deepEqual(audit(record, [...points, ...points]).priceGlitch, alert);
});

test('nguồn: sai món, biến thể, sàn, shop hoặc nguồn -> không dùng làm bằng chứng', () => {
 for (const patch of [{item_id: 'other'}, {variant_key: 'other'}, {platform: 'tiki'},
  {seller_key: 'other'}, {source_url: 'https://example.test/other'}, {source_kind: ''},
  {price_vnd: 0}, {conflicted: true}, {observed_at: record.observed_at},
  {observed_at: new Date(now - 31 * DAY).toISOString()}]) {
  absent(audit(record, points.map(point => ({...point, ...patch}))));
 }
 absent(audit(record, [...points, {...points[0], price_vnd: 1000001}]));
 absent(audit({...record, fixtureOnly: false}));
});

test('độ mới: đúng 72 giờ và hạn thật -> giữ ranh giới hiện có', () => {
 const synced = {...record, priceSource: {...record.priceSource,
  observed_at: record.observed_at, source_updated_at: record.observed_at}};
 assert.deepEqual(audit(synced, points, now + 3 * DAY).priceGlitch, alert);
 absent(audit(synced, points, now + 3 * DAY + 1));
 absent(audit(record, points, now + 3 * DAY));
 absent(audit({...record, observed_at: new Date(now + 1).toISOString()}));
 absent(audit({...record, expires_at: new Date(now).toISOString()}));
 absent(audit({...record, expires_at: 'invalid'}));
 absent(audit({...record, historical: true}));
 assert.deepEqual(audit({...record, expires_at: new Date(now + 1).toISOString()}).priceGlitch, alert);
});

test('nâng giá: tăng kéo dài hoặc tăng trong ngày -> không tạo cảnh báo giả', async () => {
 const raised = await priceGlitchSample([500000, 500000, 500000, 1500000, 1500000, 1500000, 1500000]);
 absent(audit(record, raised.priceObservations));
 const intraday = [...points, {...points[0], price_vnd: 500000,
  observed_at: new Date(Date.parse(points[0].observed_at) - 3600000).toISOString()}];
 absent(audit(record, intraday));
 assert.equal(audit({...record, observedPrice: 200000}, intraday).priceGlitch.dropBasisPoints, 8000);
});

test('tải: hàng nghìn điểm lỗi -> không che bảy ngày thật hoặc tạo tín hiệu riêng', () => {
 const invalid = Array.from({length: 2000}, (_, index) => ({...points[index % points.length], source_url: null}));
 absent(audit(record, invalid));
 assert.deepEqual(audit(record, [...invalid, ...points]).priceGlitch, alert);
});

test('nối dây: build snapshot -> tín hiệu có trong schema hiện có và giữ đường affiliate', async () => {
 const input = await snapshotSample();
 input.catalog = catalog;
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const item = snapshot.shelves.find(shelf => shelf.id === 'deals').items.find(item => item.id === `${record.platform}:${record.id}`);
 assert.ok(item);
 assert.deepEqual(item.decision.priceIntegrity.priceGlitch, alert);
 assert.equal(item.priceVnd, 400000);
 assert.match(item.goPath, /^\/go\/snapshot-/);
 assert.equal(item.source.goPath, item.goPath);
 assert.equal(JSON.stringify(item.decision.priceIntegrity).includes('https://'), false);
 const checked = validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true});
 assert.equal(checked.status, 'PASS', checked.errors.join(','));
 const sparse = buildSnapshot({...input, catalog: {...catalog, priceObservations: points.slice(1)}}, {now, allowFixtures: true});
 const other = sparse.shelves.find(shelf => shelf.id === 'deals').items.find(row => row.id === item.id);
 assert.equal(other.goPath, item.goPath);
 absent(other.decision.priceIntegrity);
});
