import test from 'node:test';
import assert from 'node:assert/strict';
import {couponNumber, classifyCoupon, bestCouponForBasket} from '../lib/coupon-benefits.mjs';

const now = Date.parse('2026-01-15T00:00:00Z');
const coupon = (overrides = {}) => ({
 id: 'fixture-1', code: 'SAME', platform: 'tiki', validation: 'PUBLISHED', scope: 'toan_san',
 source: 'fixture', observed_at: '2026-01-14T00:00:00Z',
 not_before: '2026-01-14T00:00:00Z', stop_display_at: '2026-01-16T00:00:00Z', expires_at: '2026-01-17T00:00:00Z',
 classification: {kind: 'AMOUNT', minimum_spend: 100000, new_customer_only: false, all_categories: true,
  categories: null, books: null, discount_value: 10000, max_value: null}, ...overrides
});
const choose = (coupons, extra = {}) => bestCouponForBasket({amount: 100000, coupons, now, ...extra}, 'tiki');

test('số coupon: số nguyên an toàn và chuỗi số -> giữ đúng giá trị', () => {
 assert.equal(couponNumber('0012'), 12);
 assert.equal(couponNumber(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
 assert.equal(couponNumber(0), 0);
});
test('số coupon: thiếu hoặc sai định dạng -> null hoặc NaN', () => {
 for (const value of [null, undefined, '']) assert.equal(couponNumber(value), null);
 for (const value of ['1.5', '-1', '1,000', '9007199254740992', Infinity]) assert.ok(Number.isNaN(couponNumber(value)));
});
test('phân loại: câu rõ nghĩa và dấu tiếng Việt -> đúng số và điều kiện', () => {
 const result = classifyCoupon({name: 'Giảm 10.000đ', content: 'Đơn từ 100K, áp dụng mọi ngành.'});
 assert.equal(result.kind, 'AMOUNT');
 assert.equal(result.discount_value, 10000);
 assert.equal(result.minimum_spend, 100000);
 assert.equal(result.all_categories, true);
});
test('phân loại: thiếu hoặc nhiều mức giảm -> không tự đoán', () => {
 assert.equal(classifyCoupon({name: 'Mã ưu đãi'}).discount_value, null);
 assert.equal(classifyCoupon({name: 'Giảm 10K hoặc giảm 20K'}).discount_value, null);
 assert.equal(classifyCoupon({name: 'Không có freeship'}).freeship, false);
});
test('điều kiện giỏ: đúng ngưỡng -> chọn, thiếu điều kiện -> bỏ', () => {
 assert.equal(choose([coupon()]).discount_vnd, 10000);
 assert.equal(choose([coupon()], {amount: 99999}).coupon, null);
 assert.equal(choose([coupon({classification: {...coupon().classification, minimum_spend: null}})]).coupon, null);
 assert.equal(choose([coupon({scope: null})]).coupon, null);
});
test('hạn mã: bắt đầu đúng lúc được chọn, hết hạn đúng lúc bị loại', () => {
 const instant = new Date(now).toISOString();
 assert.equal(choose([coupon({not_before: instant})]).discount_vnd, 10000);
 assert.equal(choose([coupon({expires_at: instant})]).coupon, null);
 assert.equal(choose([coupon({stop_display_at: instant})]).coupon, null);
});
test('giảm phần trăm: có trần tính đúng, thiếu trần bị loại', () => {
 const classification = {...coupon().classification, kind: 'PERCENT', discount_percentage: 20, max_value: 15000};
 assert.equal(choose([coupon({classification})]).discount_vnd, 15000);
 assert.equal(choose([coupon({classification: {...classification, max_value: null}})]).coupon, null);
});
test('tập mã: trùng code khác id vẫn xét, tập rỗng hoặc toàn lỗi không có lựa chọn', () => {
 const weak = coupon({id: 'a'});
 const strong = coupon({id: 'b', classification: {...weak.classification, discount_value: 20000}});
 assert.equal(choose([weak, strong]).coupon.id, 'b');
 assert.equal(choose([]).discount_vnd, 0);
 assert.equal(choose(Array.from({length: 100}, (_, i) => coupon({id: String(i), validation: 'HELD'}))).coupon, null);
});
test('phí vận chuyển: phí và trần đã biết -> giảm theo mức nhỏ hơn', () => {
 const classification = {...coupon().classification, kind: 'FREESHIP', max_value: 15000};
 const record = coupon({classification});
 assert.equal(choose([record], {shipping_fee: 12000}).discount_vnd, 12000);
 assert.equal(choose([record], {shipping_fee: 20000}).discount_vnd, 15000);
 assert.equal(choose([record]).coupon, null);
 assert.equal(choose([record], {shipping_fee: 0}).coupon, null);
});
test('phạm vi shop: đúng shop -> chọn, sai hoặc thiếu shop -> bỏ', () => {
 const record = coupon({scope: 'shop', shop_id: 'shop-1'});
 assert.equal(choose([record], {shop_id: 'shop-1'}).discount_vnd, 10000);
 assert.equal(choose([record], {shop_id: 'shop-2'}).coupon, null);
 assert.equal(choose([record]).coupon, null);
});
test('tập mã: nhiều mã không hợp lệ trước mã hợp lệ -> vẫn tìm được mã cuối', () => {
 const invalid = Array.from({length: 1000}, (_, i) => coupon({id: String(i), validation: 'HELD'}));
 const result = choose([...invalid, coupon({id: 'valid'})]);
 assert.equal(result.coupon.id, 'valid');
 assert.equal(result.discount_vnd, 10000);
 assert.equal(result.other_count, 0);
});
