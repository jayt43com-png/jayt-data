import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPriceGlitch} from '../lib/price-glitch.mjs';

const now = Date.parse('2026-11-14T12:00:00Z');
const record = {id: 'a', platform: 'shopee', variant_key: 'v', seller_key: 's', source_url: 'https://example.com/a',
 price_vnd: 40, in_stock: true, trusted_shop: true, observed_at: new Date(now).toISOString()};
const history = prices => prices.map((price_vnd, i) => ({item_id: 'a', platform: 'shopee', variant_key: 'v', seller_key: 's',
 source_url: record.source_url, source_kind: 'fixture', price_vnd, observed_at: new Date(now - (prices.length - i) * 86400000).toISOString()}));
const run = (row = record, points = history(Array(7).fill(100))) => detectPriceGlitch(row, {now, priceObservations: points});

test('giảm giá: đủ bảy ngày và đúng 60% -> cảnh báo theo trung vị', () => {
 assert.deepEqual(run(), {median_price_vnd: 100, price_vnd: 40, discount_pct: 60, point_count: 7, source: record.source_url, observed_at: record.observed_at});
});
test('điều kiện: thiếu tồn kho hoặc shop tin cậy -> không cảnh báo', () => {
 for (const row of [{...record, in_stock: false}, {...record, trusted_shop: false}, {...record, source_url: null}, {...record, price_vnd: 0}]) assert.equal(run(row), null);
});
test('giá hiện tại: dữ liệu thiếu, hết hạn hoặc lịch sử -> không cảnh báo', () => {
 for (const row of [null, {...record, historical: true}, {...record, expires_at: new Date(now).toISOString()},
  {...record, expires_at: 'invalid'}]) assert.equal(run(row), null);
 assert.notEqual(run({...record, expires_at: new Date(now + 1).toISOString()}), null);
});
test('ngưỡng: thiếu ngày hoặc giảm dưới 60% -> không cảnh báo', () => {
 assert.equal(run(record, history(Array(6).fill(100))), null);
 assert.equal(run({...record, price_vnd: 41}), null);
 assert.equal(run(record, history(Array(7).fill(100)).map(p => ({...p, observed_at: history([100])[0].observed_at}))), null);
});
test('lịch sử: nâng giá gần đây hoặc khác nguồn -> không cảnh báo', () => {
 assert.equal(run({...record, price_vnd: 80}, history([100, 100, 100, 100, 300, 300, 300, 300, 300])), null);
 assert.equal(run(record, history(Array(20).fill(100)).map(p => ({...p, source_url: 'https://example.com/other'}))), null);
 assert.equal(run(record, history(Array(20).fill(0))), null);
});
test('nâng giá kéo dài: giá cũ thấp hơn không tạo cảnh báo giả', () => {
 assert.equal(run({...record, price_vnd: 80}, history([100, 100, 100, 300, 300, 300, 300, 300, 300, 300])), null);
 assert.notEqual(run({...record, price_vnd: 40}, history([100, 100, 100, 300, 300, 300, 300, 300, 300, 300])), null);
});
