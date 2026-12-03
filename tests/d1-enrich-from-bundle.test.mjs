import test from 'node:test';
import assert from 'node:assert/strict';
import {enrichSnapshotFromBundle} from '../lib/d1-enrich-from-bundle.mjs';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const cp = (exp = '2026-12-10T00:00:00Z') => ({voucher_id: 'v1', code: 'ABC', save_vnd: 20000, expires_at: exp});
const bundle = (over = {}) => ({shelves: [
 {id: 'hero', items: [{id: 'a', priceVnd: 100000, best_coupon: cp(), price_after_coupon: 1}]},
 {id: 'deals', items: [{id: 'a', priceVnd: 100000, best_coupon: cp(), price_after_coupon: 80000, final_price_view: {after: 80000}, cross_compare: {rows: [1]}, shop_id: '9', ...over}]},
 {id: 'vouchers-shopee', items: [{id: 'a', priceVnd: 100000, best_coupon: cp()}]}
]});
const snap = (it = {}) => ({shelves: [{id: 'deals', items: [{id: 'a', priceVnd: 100000, ...it}]}, {id: 'vouchers-shopee', items: [{id: 'a', priceVnd: 100000}]}]});

test('cùng id + cùng giá -> gắn mã, giá sau mã, so sàn (lấy bản cùng kệ)', () => {
 const s = snap(); const r = enrichSnapshotFromBundle(s, bundle(), {now: NOW});
 const it = s.shelves[0].items[0];
 assert.equal(it.best_coupon.code, 'ABC'); assert.equal(it.price_after_coupon, 80000); assert.deepEqual(it.cross_compare, {rows: [1]}); assert.equal(it.shop_id, '9');
 assert.deepEqual(r, {items: 1, coupons: 1, cross: 1});
});
test('kệ vouchers-* không đụng', () => {
 const s = snap(); enrichSnapshotFromBundle(s, bundle(), {now: NOW});
 assert.equal(s.shelves[1].items[0].best_coupon, undefined);
});
test('giá khác -> không gắn gì', () => {
 const s = snap({priceVnd: 99000}); enrichSnapshotFromBundle(s, bundle(), {now: NOW});
 assert.equal(s.shelves[0].items[0].best_coupon, undefined); assert.equal(s.shelves[0].items[0].cross_compare, undefined);
});
test('mã hết hạn -> bỏ nhóm mã, vẫn gắn so sàn', () => {
 const s = snap(); enrichSnapshotFromBundle(s, bundle({best_coupon: cp('2026-12-01T00:00:00Z')}), {now: NOW});
 const it = s.shelves[0].items[0];
 assert.equal(it.best_coupon, undefined); assert.equal(it.price_after_coupon, undefined); assert.equal(it.final_price_view, undefined);
 assert.deepEqual(it.cross_compare, {rows: [1]});
});
test('giá sau mã không nhỏ hơn giá -> không gắn mã', () => {
 const s = snap(); enrichSnapshotFromBundle(s, bundle({price_after_coupon: 100000}), {now: NOW});
 assert.equal(s.shelves[0].items[0].best_coupon, undefined);
});
test('D1 đã có mã -> giữ của D1', () => {
 const s = snap({best_coupon: {code: 'D1'}, price_after_coupon: 90000}); enrichSnapshotFromBundle(s, bundle(), {now: NOW});
 assert.equal(s.shelves[0].items[0].best_coupon.code, 'D1'); assert.equal(s.shelves[0].items[0].price_after_coupon, 90000);
});
test('đầu vào hỏng -> không ném lỗi', () => {
 assert.deepEqual(enrichSnapshotFromBundle(null, bundle()), {items: 0, coupons: 0, cross: 0});
 assert.deepEqual(enrichSnapshotFromBundle(snap(), {}), {items: 0, coupons: 0, cross: 0});
});
