import assert from 'node:assert/strict';
import {test} from 'node:test';
import {VOUCHER_SHELF_MAX, capVoucherShelf, basketCouponKeys} from '../scripts/build-snapshot.mjs';

const mk = (n, value = i => 1000 + i) => {
 const rows = new Map(), items = [];
 for (let i = 0; i < n; i++) {
  const id = 'shopee:v' + i; rows.set(id, {id: 'v' + i, platform: 'shopee', max_value: value(i), minimum_spend: 100000});
  items.push({id, rank: i + 1, title: 'Voucher ' + i, expiresAt: '2026-11-14T00:00:00.000Z', terms: 'x'.repeat(1200), code: 'C' + i});
 }
 return {rows, shelf: {id: 'vouchers-shopee', items}};
};

test('the cap is the named constant 60', () => assert.equal(VOUCHER_SHELF_MAX, 60));
test('fewer than N items: nothing dropped, order and ranks kept', () => {
 const {rows, shelf} = mk(17); const before = shelf.items.map(i => i.id);
 capVoucherShelf(shelf, rows, new Set());
 assert.deepEqual(shelf.items.map(i => i.id), before); assert.deepEqual(shelf.items.map(i => i.rank), Array.from({length: 17}, (_v, i) => i + 1));
});
test('exactly N items: nothing dropped', () => { const {rows, shelf} = mk(60); capVoucherShelf(shelf, rows); assert.equal(shelf.items.length, 60); });
test('more than N: keeps the N highest face values, ranks 1..N follow that order', () => {
 const {rows, shelf} = mk(500); capVoucherShelf(shelf, rows);
 assert.equal(shelf.items.length, 60);
 assert.deepEqual(shelf.items.map(i => i.rank), Array.from({length: 60}, (_v, i) => i + 1));
 assert.equal(shelf.items[0].id, 'shopee:v499'); assert.equal(shelf.items[59].id, 'shopee:v440');
 const values = shelf.items.map(i => rows.get(i.id).max_value); assert.deepEqual(values, [...values].sort((a, b) => b - a));
});
test('a basket-best coupon is never dropped even when its face value is the lowest', () => {
 const {rows, shelf} = mk(500); const keep = new Set(['shopee:v0', 'shopee:v1']);
 capVoucherShelf(shelf, rows, keep);
 assert.equal(shelf.items.length, 60); const ids = new Set(shelf.items.map(i => i.id)); assert.ok(ids.has('shopee:v0') && ids.has('shopee:v1'));
});
test('ties break by lower minimum spend, later expiry, then id (deterministic)', () => {
 const {rows, shelf} = mk(100, () => 5000);
 rows.get('shopee:v7').minimum_spend = 1; shelf.items.find(i => i.id === 'shopee:v9').expiresAt = '2026-11-20T00:00:00.000Z';
 capVoucherShelf(shelf, rows);
 assert.equal(shelf.items[0].id, 'shopee:v7'); assert.equal(shelf.items[1].id, 'shopee:v9');
 const again = mk(100, () => 5000); again.rows.get('shopee:v7').minimum_spend = 1; again.shelf.items.find(i => i.id === 'shopee:v9').expiresAt = '2026-11-20T00:00:00.000Z';
 capVoucherShelf(again.shelf, again.rows); assert.deepEqual(again.shelf.items.map(i => i.id), shelf.items.map(i => i.id));
});
test('a full 4995-item Shopee shelf becomes a small output (< 1 MB, was 6.4 MB)', () => {
 const {rows, shelf} = mk(4995); const before = JSON.stringify(shelf).length; capVoucherShelf(shelf, rows);
 const after = JSON.stringify(shelf).length; assert.ok(before > 5 * 1024 * 1024, 'fixture is large: ' + before); assert.ok(after < 1024 * 1024, 'capped: ' + after); assert.equal(shelf.items.length, 60);
});
test('basketCouponKeys finds best, backup and payment-promo coupons anywhere in the table', () => {
 const table = {shopee: {50000: {coupon: {id: 'a', platform: 'shopee'}, ranking: [{coupon: {id: 'b', platform: 'shopee'}}], paymentPromo: {coupon: {id: 'c', platform: 'tiki'}}}}};
 assert.deepEqual([...basketCouponKeys(table)].sort(), ['shopee:a', 'shopee:b', 'tiki:c']);
 assert.equal(basketCouponKeys(null).size, 0);
});
