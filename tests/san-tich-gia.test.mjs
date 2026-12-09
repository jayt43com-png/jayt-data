import test from 'node:test';
import assert from 'node:assert/strict';
import {pickItems, insertSql, countBy} from '../scripts/san-tich-gia.mjs';

const now = Date.parse('2026-12-09T08:00:00Z');
const mk = (id, platform, priceVnd, extra = {}) => ({id, platform, priceVnd, source: {checkedAt: '2026-12-09T07:00:00Z'}, expiresAt: '2026-12-10T00:00:00Z', ...extra});

test('chỉ lấy Shopee, Lazada, TikTok khách đang thấy, mỗi id một lần', () => {
 const snap = {shelves: [{id: 'deals', items: [
  mk('s1', 'shopee', 100000, {price_original: 200000}), mk('s1', 'shopee', 100000), mk('l1', 'Lazada', 50000),
  mk('t1', 'tiktok', 30000), mk('k1', 'tiki', 10000), mk('x1', 'shopee', 0), mk('x2', 'shopee', 12.5),
  mk('h1', 'shopee', 9000, {expiresAt: '2026-12-09T07:59:00Z'}), mk('f1', 'shopee', 9000, {source: {checkedAt: '2026-12-09T09:00:00Z'}})
 ]}], listingOffers: [mk('l2', 'lazada', 70000)]};
 const items = pickItems(snap, now);
 assert.deepEqual(items.map(r => r.product_id), ['s1', 'l1', 't1', 'l2']);
 assert.equal(items[0].discount_rate, 50);
 assert.deepEqual(countBy(items), {'shopee.vn': 1, 'lazada.vn': 2, 'shop.tiktok.com': 1});
});

test('rỗng thì không có món, không ném lỗi', () => {
 assert.deepEqual(pickItems({}), []);
 assert.deepEqual(countBy([]), {'shopee.vn': 0, 'lazada.vn': 0, 'shop.tiktok.com': 0});
});

test('câu ghi chỉ ghi khi giá đổi hoặc dòng cuối cũ quá 20 giờ, thoát dấu nháy', () => {
 const sql = insertSql([{domain: 'shopee.vn', product_id: "a'b", price_vnd: 1000, discount_rate: 30}], {observedAt: '2026-12-09T08:00:00.000Z', runId: 'r1'});
 assert.match(sql, /INSERT INTO deal_history/);
 assert.match(sql, /'a''b'/);
 assert.match(sql, /last\.price_vnd = 1000 AND last\.observed_at > '2026-12-08T12:00:00\.000Z'/);
 assert.match(sql, /ORDER BY id DESC LIMIT 1/);
 assert.equal(sql.trim().split('\n').length, 1);
 assert.match(insertSql([{domain: 'lazada.vn', product_id: 'x', price_vnd: 5, discount_rate: NaN}], {observedAt: '2026-12-09T08:00:00Z', runId: 'r'}), /, 5, NULL, /);
});
