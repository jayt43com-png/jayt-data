import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {discountAmount, itemPrice, matchCoupons} from '../lib/coupon-matcher.mjs';
import {finalPriceSample, sampleCoupon, now} from '../fixtures/final-price.sample.mjs';

const item = {...(await finalPriceSample()).records[0], shop_id: '800001'};
const coupon = sampleCoupon(item);
const amount = {kind: 'AMOUNT', discount_value: 20};
const percent = {kind: 'PERCENT', discount_percentage: 10, max_value: 100};

test('discountAmount: giá trị hợp lệ và biên -> giảm đúng', () => {
 assert.equal(discountAmount(amount, 100), 20);
 assert.equal(discountAmount(amount, 0), 0);
 assert.equal(discountAmount(percent, Number.MAX_SAFE_INTEGER), 100);
 assert.equal(discountAmount({...percent, max_value: 0}, 100), 0);
});
test('discountAmount: dữ liệu thiếu hoặc sai -> null', () => {
 for (const [benefit, price] of [[null, 100], [{}, 100], [amount, null], [amount, -1], [amount, '100'], [amount, Number.MAX_SAFE_INTEGER + 1], [{...percent, max_value: null}, 100], [{...percent, discount_percentage: 101}, 100]]) {
  assert.equal(discountAmount(benefit, price), null);
 }
});
test('itemPrice: giá hợp lệ và biên -> giá hoặc null', () => {
 assert.equal(itemPrice({price_vnd: Number.MAX_SAFE_INTEGER}), Number.MAX_SAFE_INTEGER);
 for (const price of [null, 0, -1, '', Number.MAX_SAFE_INTEGER + 1]) assert.equal(itemPrice({price_vnd: price}), null);
 assert.equal(itemPrice({price_vnd: 100, priceKind: 'VARIANT_RANGE'}), null);
});
test('matchCoupons: mã hợp lệ và mảng rỗng -> kết quả tương ứng', () => {
 assert.deepEqual(matchCoupons(item, [], {now}), {applicable: [], rejected: []});
 assert.equal(matchCoupons(item, [coupon], {now}).applicable[0].discount_vnd, 20000);
});
test('matchCoupons: giá biên hoặc phân loại thiếu -> từ chối có lý do', () => {
 for (const price of [null, 0, -1, '', Number.MAX_SAFE_INTEGER + 1]) {
  const invalid = {...item, observedPrice: price, price_vnd: price, priceVnd: price, salePrice: price};
  assert.ok(matchCoupons(invalid, [coupon], {now}).rejected[0].reasons.includes('SELECTED_VARIANT_PRICE_REQUIRED'));
 }
 assert.deepEqual(matchCoupons(item, [null, {}], {now}).rejected.map(entry => entry.reasons), [['CLASSIFICATION_MISSING'], ['CLASSIFICATION_MISSING']]);
});
test('matchCoupons: đầu vào sai -> báo lỗi', () => {
 assert.throws(() => matchCoupons(item, null, {now}), /COUPON_MATCH_INPUT_INVALID/);
 assert.throws(() => matchCoupons(item, [], {now: NaN}), /COUPON_MATCH_INPUT_INVALID/);
});

async function mutant(before, after) {
 const url = new URL('../lib/coupon-matcher.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.ok(source.includes(before), 'Không tìm thấy biểu thức cần đột biến');
 const changed = source.replace(before, after).replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, url).href}'`);
 return import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
}
test('discountAmount: đột biến giới hạn phần trăm -> test bắt lỗi', async () => {
 const changed = await mutant('percentage <= 100', 'percentage < 100');
 const oracle = fn => assert.equal(fn({kind: 'PERCENT', discount_percentage: 100, max_value: 100}, 100), 100);
 oracle(discountAmount);
 assert.throws(() => oracle(changed.discountAmount), assert.AssertionError);
});
test('matchCoupons: đột biến ngưỡng tối thiểu -> test bắt lỗi', async () => {
 const changed = await mutant('amount < c.minimum_spend', 'amount <= c.minimum_spend');
 const boundary = {...coupon, classification: {...coupon.classification, minimum_spend: item.observedPrice}};
 const oracle = fn => assert.equal(fn(item, [boundary], {now}).applicable[0]?.discount_vnd, 20000);
 oracle(matchCoupons);
 assert.throws(() => oracle(changed.matchCoupons), assert.AssertionError);
});
test('itemPrice: mutation of zero boundary is detected', async () => {
 const changed = await mutant('price > 0', 'price >= 0');
 const boundary = {...item, observedPrice: 0};
 const oracle = fn => assert.equal(fn(boundary), null);
 oracle(itemPrice);
 assert.throws(() => oracle(changed.itemPrice), assert.AssertionError);
});
