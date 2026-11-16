import test from 'node:test';
import assert from 'node:assert/strict';
import {effectivePrice} from '../lib/effective-price.mjs';
import {finalPriceSample, sampleCoupon, now} from '../fixtures/final-price.sample.mjs';

const item = {...(await finalPriceSample()).records[0], source: 'fixture', observed_at: new Date(now).toISOString()};
const coupon = sampleCoupon(item, {voucher_id: 'fixture-voucher', observed_at: item.observed_at});
const shipping = {fee: 30000, discount: 50000, source: 'fixture', observed_at: item.observed_at, expires_at: '2026-11-08T00:00:00Z'};
const calculate = (patch = {}) => effectivePrice(item, {now, coupons: [coupon], shipping, ...patch});

test('effective price: du du lieu -> tru ma va phi ship thuc', () => {
 const result = calculate();
 assert.equal(result.itemPrice, 80000); assert.equal(result.shippingDiscount, 30000);
 assert.equal(result.effectivePrice, 80000); assert.deepEqual(result.omitted, ['COINS', 'CASHBACK']);
 assert.deepEqual(result.breakdown.map(step => step.amount), [100000, -20000, 30000, -30000]);
});
test('effective price: thieu nguon hoac phi ship -> khong bia gia tong', () => {
 assert.equal(effectivePrice({...item, source: null}, {now}), null);
 assert.equal(calculate({shipping: {...shipping, source: null}}).effectivePrice, null);
 assert.equal(calculate({coupons: [{...coupon, scope: null}]}).itemPrice, 100000);
});
test('effective price: het han va ma bang gia -> khong ap', () => {
 assert.equal(calculate({shipping: {...shipping, expires_at: new Date(now).toISOString()}}).effectivePrice, null);
 assert.equal(calculate({coupons: [{...coupon, observed_at: new Date(now - 86400000).toISOString()}]}).itemPrice, 100000);
 assert.equal(calculate({coupons: [{...coupon, classification: {...coupon.classification, discount_value: 100000}}]}).itemPrice, 100000);
});
test('effective price: nhieu ma sai va trung code -> chon voucher hop le', () => {
 const invalid = Array.from({length: 100}, (_, i) => ({...coupon, voucher_id: String(i), scope: null}));
 const best = {...coupon, voucher_id: 'best', classification: {...coupon.classification, discount_value: 30000}};
 const result = calculate({coupons: [...invalid, coupon, best]});
 assert.equal(result.coupon.voucher_id, 'best'); assert.equal(result.itemPrice, 70000);
 assert.equal(calculate({coupons: invalid}).itemPrice, 100000);
});

for (const [name, source] of [['thiếu', undefined], ['null', null], ['rỗng', ''],
 ['chỉ khoảng trắng', ' \t '], ['sai kiểu', {}]]) {
 test(`nguồn giá: ${name} -> không tính từ số không có nguồn`, () => {
  assert.equal(effectivePrice({...item, source}, {now}), null);
 });
 test(`nguồn ship: ${name} -> giữ giá món, tổng chưa biết`, () => {
  const result = calculate({shipping: {...shipping, source}});
  assert.equal(result.itemPrice, 80000);
  assert.equal(result.effectivePrice, null);
  assert.equal(result.shippingFee, null);
  assert.equal(result.shippingDiscount, null);
  assert.deepEqual(result.breakdown.map(step => step.amount), [100000, -20000]);
 });
}

test('hạn giá món: còn một mili giây -> tính đúng tổng sau mã và ship', () => {
 const result = effectivePrice({...item, expires_at: new Date(now + 1).toISOString()}, {now, coupons: [coupon], shipping});
 assert.equal(result.itemPrice, 80000);
 assert.equal(result.effectivePrice, 80000);
});
for (const [name, expires_at] of [['đúng hạn', new Date(now).toISOString()],
 ['quá hạn', new Date(now - 1).toISOString()], ['hạn sai', 'không rõ']]) {
 test(`hạn giá món: ${name} -> không xuất giá cuối hết hiệu lực`, () => {
  assert.equal(effectivePrice({...item, expires_at}, {now, coupons: [coupon], shipping}), null);
 });
}

for (const [name, checked_at, expected] of [
 ['vừa kiểm', new Date(now).toISOString(), 80000],
 ['trước 24 giờ một mili giây', new Date(now - 86400000 + 1).toISOString(), 80000],
 ['đủ 24 giờ', new Date(now - 86400000).toISOString(), 100000],
 ['quá 24 giờ', new Date(now - 86400000 - 1).toISOString(), 100000],
 ['giờ tương lai', new Date(now + 1).toISOString(), 100000],
 ['giờ sai', 'không rõ', 100000]
]) test(`giờ kiểm mã: ${name} -> giá món ${expected}`, () => {
 const result = calculate({coupons: [{...coupon, checked_at}]});
 assert.equal(result.itemPrice, expected);
 assert.equal(result.effectivePrice, expected);
 assert.equal(result.coupon?.discount ?? 0, 100000 - expected);
});

test('giờ kiểm mã: 2000 mã chưa kiểm lại và một mã mới -> bỏ mã cũ, giữ mã mới', () => {
 const stale = Array.from({length: 2000}, (_, i) => ({...coupon, voucher_id: `old-${i}`,
  checked_at: new Date(now - 86400000).toISOString()}));
 const fresh = {...coupon, voucher_id: 'fresh', checked_at: new Date(now).toISOString()};
 const result = calculate({coupons: [...stale, fresh]});
 assert.equal(result.coupon.voucher_id, 'fresh');
 assert.equal(result.effectivePrice, 80000);
 const rejected = calculate({coupons: stale});
 assert.equal(rejected.coupon, null);
 assert.equal(rejected.itemPrice, 100000);
 assert.equal(rejected.effectivePrice, 100000);
});

test('đầu vào giá: thiếu món hoặc giờ dựng không hữu hạn -> không xuất giá', () => {
 for (const value of [null, undefined]) assert.equal(effectivePrice(value, {now}), null);
 for (const time of [NaN, Infinity, -Infinity]) assert.equal(calculate({now: time}), null);
});

test('nguồn và hạn giá: nhiều bản ghi lỗi rồi bản hợp lệ -> vẫn tính đúng bản hợp lệ', () => {
 const records = [...Array.from({length: 1000}, (_, i) => ({...item,
  ...(i % 2 ? {source: ' '} : {expires_at: new Date(now).toISOString()})})), item];
 const results = records.map(record => effectivePrice(record, {now, shipping}));
 assert.ok(results.slice(0, -1).every(result => result === null));
 assert.equal(results.at(-1).effectivePrice, 100000);
});

for (const [name, fee, discount, expected] of [
 ['miễn phí toàn bộ', 100, 100, Number.MAX_SAFE_INTEGER],
 ['hỗ trợ vượt phí', 100, 101, Number.MAX_SAFE_INTEGER],
 ['tổng vượt số nguyên an toàn', 100, 99, null],
 ['thiếu phí', undefined, 100, null]
]) test(`tổng tiền: ${name} -> không làm tròn mất đồng`, () => {
 const result = effectivePrice({...item, observedPrice: Number.MAX_SAFE_INTEGER},
  {now, shipping: {...shipping, fee, discount}});
 assert.equal(result.itemPrice, Number.MAX_SAFE_INTEGER);
 assert.equal(result.effectivePrice, expected);
 if (expected === null) {
  assert.equal(result.shippingFee, null);
  assert.equal(result.shippingDiscount, null);
 } else {
  assert.equal(result.shippingFee - result.shippingDiscount, 0);
 }
});
