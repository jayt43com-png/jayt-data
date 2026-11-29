import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizeCoupons, publicBasketTable, refreshBasketTable} from '../lib/coupon-basket-optimizer.mjs';
import {optimizerSample, now, config} from '../fixtures/coupon-basket-optimizer.sample.mjs';

const makeTable = () => {
 const optimized = optimizeCoupons(optimizerSample(), {now, config});
 const cell = optimized.bestCouponByBasket[100000].shopee;
 const items = [cell.coupon, ...cell.backupCoupons.map(entry => entry.coupon)]
  .map(row => ({id: `shopee:${row.id}`, code: row.code, status: 'AVAILABLE'}));
 return {optimized, cell, items, table: publicBasketTable(optimized, [{id: 'vouchers-shopee', items}])};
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

test('nối mã dự phòng: đúng id và code -> xuất đúng mã kệ và mức giảm', () => {
 const {cell, items, table} = makeTable();
 assert.deepEqual(table[100000].shopee.backupCoupons, cell.backupCoupons.map(entry => ({
  couponId: `shopee:${entry.coupon.id}`, discount_vnd: entry.discount_vnd
 })));
 for (const entry of table[100000].shopee.backupCoupons) {
  assert.equal(items.find(item => item.id === entry.couponId).code,
   cell.backupCoupons.find(row => `shopee:${row.coupon.id}` === entry.couponId).coupon.code);
 }
});

test('nối mã dự phòng: thiếu hoặc lệch code trên kệ -> loại đúng dự phòng lỗi', () => {
 const {optimized, items, cell} = makeTable();
 for (const code of [undefined, null, '', ' ', 'KHAC_NGUON']) {
  const changed = items.map((item, i) => i === 1 ? {...item, code} : item);
  const result = publicBasketTable(optimized, [{id: 'vouchers-shopee', items: changed}])[100000].shopee;
  assert.equal(result.couponId, items[0].id);
  assert.equal(result.discount_vnd, cell.discount_vnd);
  assert.deepEqual(result.backupCoupons, cell.backupCoupons.slice(1).map(entry => ({
   couponId: `shopee:${entry.coupon.id}`, discount_vnd: entry.discount_vnd
  })));
 }
});

test('nối mã dự phòng: code trùng nhưng sai id hoặc kệ -> không ghép thay thế', () => {
 const {optimized, items} = makeTable();
 for (const changed of [items.map((item, i) => i === 1 ? {...item, id: 'shopee:khac-id'} : item),
  items.filter((_, i) => i !== 1)]) {
  const result = publicBasketTable(optimized, [{id: 'vouchers-shopee', items: changed},
   {id: 'vouchers-tiki', items: [items[1]]}])[100000].shopee;
  assert.equal(result.couponId, items[0].id);
  assert.deepEqual(result.backupCoupons.map(entry => entry.couponId), items.slice(2).map(item => item.id));
 }
});

test('nối mã dự phòng: nhiều hàng lỗi hoặc kệ rỗng -> không xuất mã không chép được', () => {
 const {optimized, items} = makeTable();
 const invalid = Array.from({length: 2000}, (_, i) => ({...items[i % items.length], code: null}));
 for (const rows of [invalid, []]) {
  const result = publicBasketTable(optimized, [{id: 'vouchers-shopee', items: rows}])[100000].shopee;
  assert.equal(result.couponId, null);
  assert.equal(result.discount_vnd, 0);
  assert.deepEqual(result.backupCoupons, []);
  assert.equal(result.paymentPromo, null);
  assert.equal(result.reason, 'Chưa có mã đủ điều kiện đã xác minh cho giỏ này.');
 }
});
