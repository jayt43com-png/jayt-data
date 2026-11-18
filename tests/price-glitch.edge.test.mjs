import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPriceGlitch} from '../lib/price-glitch.mjs';
import {priceGlitchSample, now} from './fixtures/V2-10406/price-glitch.mjs';

const catalog = await priceGlitchSample(), record = catalog.records[0], points = catalog.priceObservations;
const earlier = (point, price_vnd) => ({...point, price_vnd,
 observed_at: new Date(Date.parse(point.observed_at) - 3600000).toISOString()});
const run = (priceObservations, observedPrice = record.observedPrice) =>
 detectPriceGlitch({...record, observedPrice}, {now, priceObservations});

test('giá thấp trong ngày: giảm đúng 60% từ giá thấp thật -> cảnh báo có trung vị đúng', () => {
 const history = [...points, ...points.map(point => earlier(point, 500000))];
 assert.deepEqual(run(history, 200000), {median_price_vnd: 500000, price_vnd: 200000,
  discount_pct: 60, point_count: 7, source: record.source_url, observed_at: record.observed_at});
 assert.equal(run(history, 200001), null);
});

test('giá thấp trong ngày: giá thấp trước lần nâng giá -> không cảnh báo giả', () => {
 const history = [...points, earlier(points[0], 500000)];
 assert.equal(run(history), null);
 assert.equal(run([...points, earlier(points[0], 1000000)]).median_price_vnd, 1000000);
 assert.equal(run(history, 200000).price_vnd, 200000);
});

test('giá thấp trong ngày: thiếu nguồn hoặc sai shop -> không dùng điểm thấp làm bằng chứng', () => {
 for (const patch of [{source_url: null}, {source_kind: ''}, {seller_key: 'other'},
  {variant_key: 'other'}, {platform: 'tiki'}, {conflicted: true}]) {
  const result = run([...points, {...earlier(points[0], 500000), ...patch}]);
  assert.equal(result.median_price_vnd, 1000000);
  assert.equal(result.discount_pct, 60);
 }
});

test('giá thấp trong ngày: nhiều lần quan sát cùng ngày -> vẫn cần bảy ngày độc lập', () => {
 const sixDays = points.slice(1), history = [...sixDays, ...sixDays.map(point => earlier(point, 500000))];
 assert.equal(run(history, 200000), null);
 assert.equal(run([...history, earlier(points[0], 500000)], 200000).point_count, 7);
});

test('giá thấp trong ngày: đảo thứ tự hoặc lặp điểm -> cùng kết quả và không sửa đầu vào', () => {
 const history = [...points, ...points.map(point => earlier(point, 500000))];
 const before = structuredClone(history), result = run(history, 200000);
 assert.equal(result.median_price_vnd, 500000);
 assert.deepEqual(run([...history].reverse(), 200000), result);
 assert.deepEqual(run([...history, ...history], 200000), result);
 assert.deepEqual(history, before);
});

test('giá thấp trong ngày: hàng nghìn lần nâng giá -> không che giá thấp thật', () => {
 const burst = Array.from({length: 4000}, (_, index) => ({...points[index % points.length],
  observed_at: new Date(Date.parse(points[index % points.length].observed_at) + index + 1).toISOString()}));
 const history = [...points, earlier(points[0], 500000), ...burst];
 assert.equal(run(history), null);
 const result = run(history, 200000);
 assert.equal(result.median_price_vnd, 1000000);
 assert.equal(result.point_count, 7);
 assert.equal(result.discount_pct, 80);
});
