import test from 'node:test';
import assert from 'node:assert/strict';
import {filterSmallCoupons} from '../lib/coupon-min-value.mjs';

const row = (id, fields) => ({id, source: 'fixture', observed_at: '2026-11-15T00:00:00Z', ...fields});

test('mức tiền: trên ngưỡng -> giữ', () => {
 const coupon = row('a', {discount_value: 15000});
 assert.deepEqual(filterSmallCoupons([coupon]), {kept: [coupon], dropped: []});
});
test('mức tiền: dưới ngưỡng -> loại', () => {
 assert.deepEqual(filterSmallCoupons([row('a', {discount_value: 9999})]).dropped, [{id: 'a', reason: 'below_min_value'}]);
});
test('mức tiền: đúng ngưỡng -> giữ', () => {
 assert.equal(filterSmallCoupons([row('a', {discount_value: 10000})]).kept[0].id, 'a');
});
test('mức tiền: không có giá trị -> giữ và ghi chưa biết', () => {
 assert.equal(filterSmallCoupons([row('a', {})]).kept[0].reason, 'unknown_value');
});
test('phần trăm: có trần dưới ngưỡng -> loại theo trần', () => {
 assert.equal(filterSmallCoupons([row('a', {kind: 'PERCENT', discount_value: 50000, max_value: 9000})]).dropped[0].id, 'a');
});
test('phần trăm: trần đúng ngưỡng -> giữ', () => {
 assert.equal(filterSmallCoupons([row('a', {classification: {kind: 'PERCENT', max_value: 10000}})]).kept[0].id, 'a');
});
test('phần trăm: thiếu trần -> giữ và ghi chưa biết', () => {
 assert.equal(filterSmallCoupons([row('a', {discount_percentage: 10, discount_value: 5})]).kept[0].reason, 'unknown_value');
});
test('giá trị: số không -> loại, chuỗi và số âm -> chưa biết', () => {
 const result = filterSmallCoupons([row('zero', {discount_value: 0}), row('text', {discount_value: '9000'}), row('negative', {discount_value: -1})]);
 assert.deepEqual(result.dropped.map(x => x.id), ['zero']);
 assert.deepEqual(result.kept.map(x => x.reason), ['unknown_value', 'unknown_value']);
});
test('ngưỡng: cấu hình riêng -> dùng ngưỡng đó', () => {
 assert.equal(filterSmallCoupons([row('a', {discount_value: 5000})], {minVnd: 5000}).kept[0].id, 'a');
});
test('thứ tự: mã trùng code khác voucher_id -> giữ thứ tự và danh tính', () => {
 const rows = [row('1', {voucher_id: 'v1', code: 'SAME', discount_value: 1}), row('2', {code: 'SAME', discount_value: 10000}), row('3', {voucher_id: 'v3', code: 'SAME', discount_value: 2})];
 const result = filterSmallCoupons(rows);
 assert.deepEqual(result.dropped.map(x => x.id), ['v1', 'v3']);
 assert.deepEqual(result.kept.map(x => x.id), ['2']);
 assert.equal(rows[0].reason, undefined);
});
test('tải: mảng rỗng và tất cả dưới ngưỡng -> kết quả đầy đủ', () => {
 assert.deepEqual(filterSmallCoupons([]), {kept: [], dropped: []});
 const rows = Array.from({length: 50}, (_, id) => row(id, {discount_value: 1}));
 assert.equal(filterSmallCoupons(rows).dropped.length, rows.length);
});
test('phần trăm: trần trên ngưỡng -> giữ nguyên mã và giá trị nguồn', () => {
 const coupon = row('percent', {kind: 'PERCENT', discount_percentage: 5, max_value: 50000});
 assert.deepEqual(filterSmallCoupons([coupon]), {kept: [coupon], dropped: []});
 assert.equal(filterSmallCoupons([coupon]).kept[0].max_value, 50000);
});
test('phần trăm: chưa phân loại nhưng có phần trăm và trần nhỏ -> loại', () => {
 const coupon = row('percent', {discount_percentage: 20, max_value: 9999});
 assert.deepEqual(filterSmallCoupons([coupon]), {kept: [], dropped: [{id: 'percent', reason: 'below_min_value'}]});
});
test('phần trăm: trần bằng không hoặc không hợp lệ -> loại hoặc ghi chưa biết', () => {
 const zero = row('zero', {kind: 'PERCENT', max_value: 0});
 const unknown = [null, undefined, -1, NaN, Infinity, '20000'].map((max_value, id) => row(id, {kind: 'PERCENT', max_value}));
 assert.deepEqual(filterSmallCoupons([zero, ...unknown]), {
  kept: unknown.map(coupon => ({...coupon, reason: 'unknown_value'})),
  dropped: [{id: 'zero', reason: 'below_min_value'}]
 });
});
test('mức tiền: có max_value nhưng không phải phần trăm -> xét discount_value', () => {
 const small = row('small', {kind: 'AMOUNT', discount_value: 9000, max_value: 50000});
 const large = row('large', {kind: 'AMOUNT', discount_value: 20000, max_value: 9000});
 assert.deepEqual(filterSmallCoupons([small, large]), {
  kept: [large], dropped: [{id: 'small', reason: 'below_min_value'}]
 });
});
test('mức tiền: null hoặc số không hữu hạn -> giữ và ghi chưa biết', () => {
 const coupons = [null, NaN, Infinity, -Infinity].map((discount_value, id) => row(id, {discount_value}));
 assert.deepEqual(filterSmallCoupons(coupons), {kept: coupons.map(coupon => ({...coupon, reason: 'unknown_value'})), dropped: []});
});
test('phân loại: giá trị chuẩn hóa khác trường gốc -> dùng classification', () => {
 const small = row('small', {discount_value: 50000, classification: {kind: 'AMOUNT', discount_value: 9999}});
 const unknown = row('unknown', {max_value: 50000, classification: {kind: 'PERCENT', max_value: null}});
 assert.deepEqual(filterSmallCoupons([small, unknown]), {
  kept: [{...unknown, reason: 'unknown_value'}], dropped: [{id: 'small', reason: 'below_min_value'}]
 });
});
test('ngưỡng: bằng không -> giữ giá trị không và loại mọi suy đoán', () => {
 const zero = row('zero', {discount_value: 0});
 const unknown = row('unknown', {});
 assert.deepEqual(filterSmallCoupons([zero, unknown], {minVnd: 0}), {
  kept: [zero, {...unknown, reason: 'unknown_value'}], dropped: []
 });
});
test('ngưỡng: sai kiểu, âm hoặc không hữu hạn -> báo lỗi thay vì bỏ qua lọc', () => {
 for (const minVnd of [null, '10000', true, -1, NaN, Infinity, -Infinity]) {
  assert.throws(() => filterSmallCoupons([], {minVnd}), RangeError);
 }
});
test('tính thuần: đầu vào đóng băng và trộn kết quả -> giữ thứ tự, không đổi nguồn', () => {
 const coupons = Object.freeze([
  row('giữ-1', {discount_value: 10000}),
  row('loại-1', {voucher_id: 'voucher-1', discount_value: 1}),
  row('chưa-biết', {classification: Object.freeze({kind: 'PERCENT', max_value: null}), reason: 'source_reason'}),
  row('giữ-2', {discount_value: 30000}),
  row('loại-2', {voucher_id: 'voucher-2', discount_value: 9999})
 ].map(Object.freeze));
 const before = structuredClone(coupons);
 const result = filterSmallCoupons(coupons);
 assert.deepEqual(result.kept.map(coupon => coupon.id), ['giữ-1', 'chưa-biết', 'giữ-2']);
 assert.deepEqual(result.dropped, [{id: 'voucher-1', reason: 'below_min_value'}, {id: 'voucher-2', reason: 'below_min_value'}]);
 assert.equal(result.kept[1].reason, 'unknown_value');
 assert.deepEqual(coupons, before);
 assert.deepEqual(filterSmallCoupons(coupons), result);
});
