import test from 'node:test';
import assert from 'node:assert/strict';
import {matchBestCouponForDeal} from '../lib/deal-coupon-matcher.mjs';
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
