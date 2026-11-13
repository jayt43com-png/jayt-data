import assert from 'node:assert/strict';
import {test} from 'node:test';
import {calculateFinalPrice} from '../lib/final-price.mjs';
import {finalPriceSample, sampleCoupon, sampleWallet, now} from '../fixtures/final-price.sample.mjs';

const sample = await finalPriceSample();
const item = {...sample.records[0], shop_id: '800001'};
const coupon = sampleCoupon(item);
const options = {now, paymentMethod: 'TESTONLY-WALLET'};
const price = (wallet, extra = {}) => calculateFinalPrice({...item, sourceWalletOffers: wallet}, {...options, ...extra});

test('thanh toán: nguồn thủ công hợp lệ -> trừ đúng sau mã', () => {
 const result = price(sampleWallet(item), {coupons: [coupon]});
 assert.equal(result.couponDiscount, 20000);
 assert.equal(result.paymentDiscount, 10000);
 assert.equal(result.finalPrice, 70000);
 assert.deepEqual(result.steps.map(step => step.balance), [100000, 80000, 70000]);
});

test('thanh toán: thiếu nguồn hoặc phương thức -> không giảm', () => {
 assert.equal(price(sampleWallet(item, {sourceUrl: null})).paymentState, 'MANUAL_SOURCE_REQUIRED');
 const result = price(sampleWallet(item), {paymentMethod: null});
 assert.equal(result.paymentState, 'PAYMENT_METHOD_REQUIRED');
 assert.equal(result.finalPrice, 100000);
});

test('thanh toán: ranh giới hạn duyệt và thời điểm bắt đầu -> chỉ áp dụng khi còn hạn', () => {
 const boundary = new Date(now).toISOString();
 assert.equal(price(sampleWallet(item, {reviewUntil: boundary})).paymentDiscount, 0);
 assert.equal(price(sampleWallet(item, {}, {expires_at: boundary})).paymentDiscount, 0);
 assert.equal(price(sampleWallet(item, {}, {starts_at: boundary})).paymentDiscount, 10000);
});

test('thanh toán: nhiều ưu đãi lỗi và ưu đãi hợp lệ -> chọn mức giảm lớn nhất', () => {
 const wallet = sampleWallet(item);
 const offer = wallet.offers[0];
 wallet.offers = [...Array.from({length: 100}, (_, i) => ({...offer, id: `invalid-${i}`, minimum_spend: null})),
  {...offer, id: 'small', discount_value: 5000}, {...offer, id: 'best', discount_value: 15000}];
 const result = price(wallet);
 assert.equal(result.finalPrice, 85000);
 assert.equal(result.steps.at(-1).id, 'best');
});

test('giá biến thể: thiếu giá cụ thể hoặc giá không hợp lệ -> không suy ra giá cuối', () => {
 for (const patch of [{priceKind: 'VARIANT_RANGE'}, {observedPrice: 0}, {observedPrice: -1}, {observedPrice: 1.5}]) {
  const result = calculateFinalPrice({...item, ...patch}, {now, coupons: [coupon]});
  assert.equal(result.finalPrice, null);
  assert.equal(result.paymentState, 'SELECTED_VARIANT_PRICE_REQUIRED');
  assert.deepEqual(result.steps, []);
 }
});
