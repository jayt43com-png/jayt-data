import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {calculateFinalPrice} from '../lib/final-price.mjs';
import {bestCouponForBasket} from '../lib/coupon-benefits.mjs';
import {packagePdp} from '../lib/pdp-packager.mjs';
import {validatePricePayload} from '../scripts/final-price-job.mjs';
import {item, coupon, freeship, now} from './fixtures/V2-10355/effective-price.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const price = (coupons, patch = {}) => calculateFinalPrice({...item, ...patch}, {now, coupons});
const shipping = (coupons, patch = {}) => bestCouponForBasket({amount: 100000, now,
 coupons, shipping_fee: 15000, ...patch}, item.platform);

test('giá sau mã: nhiều mã hợp lệ -> chọn mức giảm lớn nhất, không cộng dồn', () => {
 const small = coupon({id: 'small'}, {discount_value: 10000});
 const best = coupon({id: 'best'}, {discount_value: 30000});
 const result = price([small, best]);
 assert.equal(result.finalPrice, 70000);
 assert.equal(result.couponDiscount, 30000);
 assert.deepEqual(result.steps.map(({kind, amount, balance}) => ({kind, amount, balance})), [
  {kind: 'SALE_PRICE', amount: 100000, balance: 100000},
  {kind: 'COUPON', amount: 30000, balance: 70000}
 ]);
 assert.equal(result.steps[1].id, 'best');
 assert.deepEqual(price([best, small]), result);
});

test('giá sau mã: thiếu nguồn hoặc điều kiện -> giữ giá quan sát và bước gốc', () => {
 for (const invalid of [coupon({source_url: null}), coupon({scope: null}),
  coupon({}, {minimum_spend: null}), coupon({}, {all_categories: null}),
  coupon({}, {new_customer_only: null})]) {
  const result = price([invalid]);
  assert.equal(result.finalPrice, 100000);
  assert.equal(result.couponDiscount, 0);
  assert.deepEqual(result.steps.map(step => step.kind), ['SALE_PRICE']);
  assert.equal(result.steps[0].sourceUrl, item.aff_link);
  assert.equal(result.steps[0].observedAt, item.observed_at);
 }
});

test('danh tính mã: cùng code khác id và shop -> chỉ chọn đúng shop', () => {
 const valid = coupon({id: 'right-shop', scope: 'shop', shop_id: item.shop_id});
 const wrong = coupon({id: 'wrong-shop', code: valid.code, scope: 'shop', shop_id: 'other'}, {discount_value: 90000});
 const result = price([wrong, valid]);
 assert.equal(result.finalPrice, 80000);
 assert.deepEqual(result.applicableCoupons.map(row => row.id), ['right-shop']);
});

test('ngưỡng giỏ: 100K, 300K, 500K -> chọn đúng mã tại ngưỡng bằng', () => {
 const coupons = [100000, 300000, 500000].map((amount, i) => coupon({id: `basket-${amount}`},
  {minimum_spend: amount, discount_value: (i + 1) * 10000}));
 for (const [amount, saving] of [[100000, 10000], [300000, 20000], [500000, 30000]]) {
  const result = price(coupons, {observedPrice: amount});
  assert.equal(result.couponDiscount, saving);
  assert.equal(result.finalPrice, amount - saving);
  assert.equal(result.steps[1].id, `basket-${amount}`);
 }
 assert.equal(price(coupons, {observedPrice: 99999}).finalPrice, 99999);
});

test('giá sau mã: phần trăm có trần -> giảm đúng, thiếu trần thì bỏ qua', () => {
 const percent = coupon({}, {kind: 'PERCENT', discount_value: null, discount_percentage: 33, max_value: 30000});
 assert.equal(price([percent]).finalPrice, 70000);
 assert.equal(price([{...percent, classification: {...percent.classification, max_value: null}}]).finalPrice, 100000);
 assert.equal(price([percent], {observedPrice: 99999}).finalPrice, 69999);
});

test('giá sau mã: nhiều mã lỗi hoặc toàn lỗi -> vẫn xử lý và không bịa giảm', () => {
 const invalid = Array.from({length: 1000}, (_, i) => coupon({id: `held-${i}`, validation: 'HELD'}));
 assert.equal(price([...invalid, coupon()]).finalPrice, 80000);
 const result = price(invalid);
 assert.equal(result.finalPrice, 100000);
 assert.deepEqual(result.applicableCoupons, []);
 assert.deepEqual(price([]).steps.map(step => step.balance), [100000]);
});

test('giá sau mã: thiếu giá biến thể -> không tạo giá cuối hoặc breakdown giả', () => {
 const result = price([coupon()], {priceKind: 'VARIANT_RANGE'});
 assert.equal(result.finalPrice, null);
 assert.deepEqual(result.steps, []);
 assert.equal(result.paymentState, 'SELECTED_VARIANT_PRICE_REQUIRED');
});

for (const [fee, cap, expected] of [[15000, 20000, 15000], [30000, 20000, 20000],
 [20000, 20000, 20000], [1, 20000, 1]]) {
 test(`freeship: phí ${fee}, trần ${cap} -> chỉ giảm ${expected} phí vận chuyển`, () => {
  const record = freeship({}, {max_value: cap});
  const result = shipping([record], {shipping_fee: fee});
  assert.equal(result.discount_vnd, expected);
  assert.equal(result.coupon.id, record.id);
  assert.match(result.reason, /phí vận chuyển/u);
  const itemPrice = price([coupon(), record]);
  assert.equal(itemPrice.finalPrice, 80000);
  assert.equal(itemPrice.couponDiscount, 20000);
  assert.equal(itemPrice.priceScope, 'ITEM_PRICE_EXCLUDING_SHIPPING');
  assert.deepEqual(itemPrice.steps.map(step => step.kind), ['SALE_PRICE', 'COUPON']);
 });
}

test('freeship: phí thiếu, sai hoặc bằng 0 -> không khẳng định tiết kiệm', () => {
 for (const shipping_fee of [undefined, null, -1, 1.5, '15000', Infinity, 0]) {
  const result = shipping([freeship()], {shipping_fee});
  assert.equal(result.discount_vnd, 0);
  assert.equal(result.coupon, null);
  assert.match(result.reason, /Chưa có mã/u);
 }
});

test('freeship: thiếu cả trần và mức giảm -> bỏ qua, mức giảm nguồn vẫn dùng được', () => {
 const missing = shipping([freeship({}, {max_value: null, discount_value: null})]);
 assert.equal(missing.coupon, null);
 assert.equal(missing.discount_vnd, 0);
 assert.equal(shipping([freeship({}, {max_value: null, discount_value: 10000})]).discount_vnd, 10000);
 assert.equal(shipping([freeship({}, {max_value: 0})]).discount_vnd, 0);
});

test('freeship: hạn và ngưỡng tại ranh giới -> chỉ áp khi đủ điều kiện', () => {
 const instant = new Date(now).toISOString();
 assert.equal(shipping([freeship({not_before: instant}, {minimum_spend: 100000})]).discount_vnd, 15000);
 for (const record of [freeship({expires_at: instant}), freeship({stop_display_at: instant}),
  freeship({not_before: new Date(now + 1).toISOString()}), freeship({}, {minimum_spend: 100001}),
  freeship({}, {minimum_spend: null}), freeship({scope: null})]) {
  assert.equal(shipping([record]).coupon, null);
 }
});

test('freeship: nhiều mã lỗi, mã nhỏ rồi mã tốt -> chọn đúng và giữ đầu vào', () => {
 const invalid = Array.from({length: 1000}, (_, i) => freeship({id: `held-${i}`, validation: 'HELD'}));
 const coupons = [...invalid, freeship({id: 'small'}, {max_value: 5000}), freeship({id: 'best'})];
 const before = structuredClone(coupons);
 const result = shipping(coupons);
 assert.equal(result.coupon.id, 'best');
 assert.equal(result.discount_vnd, 15000);
 assert.deepEqual(coupons, before);
 assert.equal(shipping(invalid).coupon, null);
 assert.equal(shipping([]).discount_vnd, 0);
});

test('xu và hoàn tiền: thiếu dữ liệu hoặc chỉ có lợi ích xu -> không trừ thành tiền mặt', () => {
 for (const coupons of [[], [coupon({id: 'coins'}, {kind: 'COINS', discount_value: 90000})],
  [coupon({id: 'cashback'}, {kind: 'CASHBACK', discount_value: 90000})],
  [freeship(), coupon({id: 'coins'}, {kind: 'COINS', discount_value: 90000})]]) {
  const result = price([coupon(), ...coupons]);
  assert.equal(result.finalPrice, 80000);
  assert.equal(result.paymentDiscount, 0);
  assert.equal(result.paymentState, 'MISSING');
  assert.deepEqual(result.steps.map(step => step.kind), ['SALE_PRICE', 'COUPON']);
 }
});

test('nối PDP: mã tiền, freeship và xu -> payload giữ giá món cùng nguồn affiliate', () => {
 const coupons = [coupon(), freeship(), coupon({id: 'coins'}, {kind: 'COINS'})];
 const payload = JSON.parse(packagePdp(item, {now, coupons}).pdp_payload_json);
 assert.equal(validatePricePayload(payload), true);
 const row = payload.finalPriceTable.find(row => row.id === item.id && row.platform === item.platform);
 assert.equal(row.finalPrice, 80000);
 assert.equal(row.couponDiscount, 20000);
 assert.deepEqual(row.steps.map(step => step.balance), [100000, 80000]);
 assert.ok(row.steps.every(step => step.sourceUrl === item.aff_link && step.observedAt === item.observed_at));
 assert.equal(payload.affiliateVerification, 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED');
});

async function mutant(file, before, after) {
 const url = new URL(file, import.meta.url), source = await readFile(url, 'utf8');
 assert.ok(source.includes(before), 'Không tìm thấy điều kiện cần làm hỏng');
 const changed = source.replace(before, after).replace(/from '(\.\/[^']+)'/g,
  (_, relative) => `from '${new URL(relative, url).href}'`);
 return import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
}

test('đột biến freeship: đổi min thành max -> ca phí thấp hơn trần bắt lỗi', async () => {
 const changed = await mutant('../lib/coupon-benefits.mjs',
  'Math.min(basket.shipping_fee, shippingCap)', 'Math.max(basket.shipping_fee, shippingCap)');
 const basket = {amount: 100000, now, coupons: [freeship()], shipping_fee: 15000};
 const oracle = fn => assert.equal(fn(basket, item.platform).discount_vnd, 15000);
 oracle(bestCouponForBasket);
 assert.throws(() => oracle(changed.bestCouponForBasket), assert.AssertionError);
});

test('đột biến giá sau mã: đổi phép trừ thành cộng -> ca breakdown bắt lỗi', async () => {
 const changed = await mutant('../lib/final-price.mjs', 'price - couponDiscount', 'price + couponDiscount');
 const oracle = fn => {
  const result = fn(item, {now, coupons: [coupon()]});
  assert.equal(result.finalPrice, 80000);
  assert.deepEqual(result.steps.map(step => step.balance), [100000, 80000]);
 };
 oracle(calculateFinalPrice);
 assert.throws(() => oracle(changed.calculateFinalPrice), assert.AssertionError);
});
