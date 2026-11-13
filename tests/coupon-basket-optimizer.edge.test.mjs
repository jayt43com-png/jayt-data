import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizeCoupons, publicBasketTable, refreshBasketTable} from '../lib/coupon-basket-optimizer.mjs';
import {optimizerSample, now, config} from '../fixtures/coupon-basket-optimizer.sample.mjs';

const makeTable = () => {
 const optimized = optimizeCoupons(optimizerSample(), {now, config});
 const cell = optimized.bestCouponByBasket[100000].shopee;
 const items = [cell.coupon, ...cell.backupCoupons.map(entry => entry.coupon)]
  .map(row => ({id: `shopee:${row.id}`, status: 'AVAILABLE'}));
 return {cell, items, table: publicBasketTable(optimized, [{id: 'vouchers-shopee', items}])};
};
const refresh = (table, items) => refreshBasketTable(table, [{id: 'vouchers-shopee', items}])[100000].shopee;

test('du phong: ma chinh con hieu luc -> giu gia tri va thu tu', () => {
 const {cell, items, table} = makeTable();
 const result = refresh(table, items);
 assert.equal(result.couponId, items[0].id);
 assert.equal(result.discount_vnd, cell.discount_vnd);
 assert.deepEqual(result.backupCoupons.map(row => row.couponId), items.slice(1).map(row => row.id));
});

test('du phong: ma chinh khong con kha dung -> chon ma du phong dau tien', () => {
 const {cell, items, table} = makeTable();
 const result = refresh(table, [{...items[0], status: 'HELD'}, ...items.slice(1)]);
 assert.equal(result.couponId, items[1].id);
 assert.equal(result.discount_vnd, cell.backupCoupons[0].discount_vnd);
 assert.equal(result.paymentPromo, null);
});

test('du phong: chi con ma cuoi -> chon dung ma va khong con du phong', () => {
 const {cell, items, table} = makeTable();
 const result = refresh(table, items.slice(-1));
 assert.equal(result.couponId, items.at(-1).id);
 assert.equal(result.discount_vnd, cell.backupCoupons.at(-1).discount_vnd);
 assert.deepEqual(result.backupCoupons, []);
});

test('du phong: danh sach rong hoac sai san -> khong tu tao ma', () => {
 const {items, table} = makeTable();
 for (const shelves of [[], [{id: 'vouchers-tiki', items}]]) {
  const result = refreshBasketTable(table, shelves)[100000].shopee;
  assert.equal(result.couponId, null);
  assert.equal(result.discount_vnd, 0);
  assert.deepEqual(result.backupCoupons, []);
  assert.equal(result.paymentPromo, null);
 }
});
