import test from 'node:test';
import assert from 'node:assert/strict';
import {determineCouponScope, matchBestCouponForDeal, attachDealCoupons} from '../lib/deal-coupon-matcher.mjs';
import {sample, now, iso} from './fixtures/V2-312/deal-coupons.mjs';

const match = input => matchBestCouponForDeal(input.deal, input);
const fallback = () => {
 const input = sample(), coupon = input.coupons[0];
 delete coupon.classification;
 Object.assign(coupon, {discount_value: 15000, min_spend: 50000,
  new_customer_only: false, content: 'mọi ngành'});
 return input;
};

test('tự phân loại: đủ điều kiện -> giảm đúng số tiền', () => {
 assert.equal(match(fallback()).discount_vnd, 15000);
});
test('tự phân loại: thiếu điều kiện khách hàng -> không ghép', () => {
 const input = fallback(); delete input.coupons[0].new_customer_only;
 assert.equal(match(input), null);
});
test('tự phân loại: ngưỡng đúng giá và vượt một đồng -> ghép rồi loại', () => {
 const input = fallback(); input.coupons[0].min_spend = input.deal.priceVnd;
 assert.equal(match(input).discount_vnd, 15000);
 input.coupons[0].min_spend++;
 assert.equal(match(input), null);
});
test('tự phân loại: nhiều mã thiếu điều kiện trước mã hợp lệ -> vẫn chọn mã hợp lệ', () => {
 const input = fallback(), valid = input.coupons[0];
 input.coupons = [...Array.from({length: 1000}, (_, i) => ({...valid, id: `bad-${i}`})), valid];
 assert.equal(match(input).voucher.id, 'shopee:fixture-voucher');
});
test('giờ kiểm dự phòng: thiếu giờ coupon -> dùng giờ voucher', () => {
 const input = sample(), coupon = input.coupons[0];
 delete coupon.checked_at; delete coupon.observed_at;
 assert.equal(match(input).checked_at, iso(now - 3600000));
 delete input.voucherItems[0].source.checkedAt;
 assert.equal(match(input), null);
});
test('giờ kiểm dự phòng: đúng 24 giờ -> nhận, quá một mili giây -> loại', () => {
 const input = sample(), coupon = input.coupons[0];
 delete coupon.checked_at; delete coupon.observed_at;
 input.voucherItems[0].source.checkedAt = iso(now - 86400000);
 assert.equal(match(input).discount_vnd, 15000);
 input.voucherItems[0].source.checkedAt = iso(now - 86400001);
 assert.equal(match(input), null);
});
test('phạm vi: shop có danh tính -> một shop', () => {
 assert.equal(determineCouponScope({shop_id: '123'}, {}), 'một shop');
});
test('phạm vi: danh mục có dấu -> ngành', () => {
 assert.equal(determineCouponScope({}, {categories: ['Sách']}), 'ngành');
});
test('phạm vi: shop bằng không và danh mục rỗng -> toàn sàn', () => {
 assert.equal(determineCouponScope({shop_id: 0}, {categories: []}), 'toàn sàn');
});
test('gắn mã: đủ dữ liệu trên hai kệ -> cùng giá sau mã', () => {
 const input = sample(), a = {...input.deal}, b = {...input.deal};
 const snapshot = {shelves: [{id: 'deals', items: [a]}, {id: 'quick-picks', items: [b]},
  {id: 'vouchers-shopee', items: input.voucherItems}]};
 attachDealCoupons(snapshot, {coupons: input.coupons, now});
 for (const item of [a, b]) {
  assert.equal(item.best_coupon.voucher_id, 'shopee:fixture-voucher');
  assert.equal(item.price_after_coupon, 224000);
 }
});
test('gắn mã: thiếu kho mã -> xóa mã cũ và giữ đường mua', () => {
 const input = sample(), item = {...input.deal, best_coupon: {}, price_after_coupon: 1,
  coupon_scope: 'toàn sàn', goPath: '/go/snapshot-fixture'};
 attachDealCoupons({shelves: [{id: 'deals', items: [item]}]}, {coupons: input.coupons, now});
 assert.equal(Object.hasOwn(item, 'best_coupon'), false);
 assert.equal(Object.hasOwn(item, 'price_after_coupon'), false);
 assert.equal(Object.hasOwn(item, 'coupon_scope'), false);
 assert.equal(item.goPath, '/go/snapshot-fixture');
});

test('giờ kiểm dự phòng: observedAt và rechecked_at -> nhận đúng thời điểm', () => {
 for (const field of ['observedAt', 'rechecked_at']) {
  const input = sample(), coupon = input.coupons[0];
  delete coupon.checked_at; delete coupon.observed_at;
  coupon[field] = iso(now - 2000);
  assert.equal(match(input).checked_at, iso(now - 2000));
 }
});
test('giờ kiểm dự phòng: giờ ưu tiên không hợp lệ -> không dùng giờ sau', () => {
 const input = sample(); input.coupons[0].checked_at = 'invalid';
 input.coupons[0].observed_at = iso(now - 1000);
 assert.equal(match(input), null);
});
test('gắn mã: snapshot thiếu kệ và danh sách rỗng -> không lỗi', () => {
 assert.doesNotThrow(() => attachDealCoupons(null));
 const snapshot = {shelves: [{id: 'deals', items: []}]};
 attachDealCoupons(snapshot, {now});
 assert.deepEqual(snapshot.shelves[0].items, []);
});
