import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {effectivePrice} from '../lib/effective-price.mjs';
import {finalPriceSample, sampleCoupon, now} from '../fixtures/final-price.sample.mjs';

const item = {...(await finalPriceSample()).records[0], source: 'fixture', observed_at: new Date(now).toISOString()};
const coupon = sampleCoupon(item, {voucher_id: 'fixture-voucher', observed_at: item.observed_at});
const shipping = {fee: 30000, discount: 50000, source: 'fixture', observed_at: item.observed_at, expires_at: '2026-11-08T00:00:00Z'};
const calculate = (patch = {}) => effectivePrice(item, {now, coupons: [coupon], shipping, ...patch});

for (const scope of ['platform_wide', 'category']) {
 const scoped = {...coupon, scope, classification: {...coupon.classification,
  categories: [item.category], minimum_spend: 100000}};
 const priceWith = coupons => calculate({coupons});
 test(`phạm vi ${scope}: đủ điều kiện -> giá sau mã và ship đúng, không sửa đầu vào`, () => {
  const original = structuredClone(scoped);
  const result = priceWith([scoped]);
  assert.equal(result.itemPrice, 80000);
  assert.equal(result.effectivePrice, 80000);
  assert.deepEqual(result.coupon, {voucher_id: scoped.voucher_id, discount: 20000});
  assert.equal(result.breakdown.reduce((sum, step) => sum + step.amount, 0), result.effectivePrice);
  assert.deepEqual(scoped, original);
 });
 test(`phạm vi ${scope}: thiếu điều kiện bắt buộc -> bỏ mã, giữ giá và ship`, () => {
  const invalid = {...scoped, classification: {...scoped.classification,
   ...(scope === 'category' ? {categories: null, books: null} : {minimum_spend: null})}};
  const result = priceWith([invalid]);
  assert.equal(result.coupon, null);
  assert.equal(result.itemPrice, 100000);
  assert.equal(result.effectivePrice, 100000);
 });
 test(`phạm vi ${scope}: ngưỡng đúng giá, vượt một đồng, hết hạn đúng giờ -> chỉ nhận mã còn áp được`, () => {
  assert.equal(priceWith([scoped]).itemPrice, 80000);
  for (const invalid of [{...scoped, expires_at: new Date(now).toISOString()},
   {...scoped, classification: {...scoped.classification, minimum_spend: 100001}},
   ...(scope === 'category' ? [{...scoped, classification: {...scoped.classification, categories: []}},
    {...scoped, classification: {...scoped.classification, categories: ['Không cùng ngành']}}] : [])]) {
   assert.equal(priceWith([invalid]).itemPrice, 100000);
  }
 });
 test(`phạm vi ${scope}: nhiều mã lỗi rồi mã đúng, toàn lỗi và rỗng -> chọn đúng hoặc giữ giá`, () => {
  const invalid = Array.from({length: 1000}, (_, i) => ({...scoped, voucher_id: `invalid-${i}`,
   classification: {...scoped.classification, minimum_spend: null}}));
  assert.equal(priceWith([...invalid, scoped]).itemPrice, 80000);
  assert.equal(priceWith(invalid).itemPrice, 100000);
  assert.equal(priceWith([]).itemPrice, 100000);
 });
}

test('phạm vi: làm hỏng ánh xạ hoặc mở rộng ngành -> phép kiểm bắt được sai giá', async () => {
 const url = new URL('../lib/effective-price.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 for (const [before, after, scope, categories, expected] of [
  ["coupon?.scope === 'platform_wide'", "coupon?.scope === 'disabled'", 'platform_wide', [item.category], 80000],
  ['all_categories: false', 'all_categories: true', 'category', ['Không cùng ngành'], 100000]
 ]) {
  assert.ok(source.includes(before));
  const changed = source.replace(before, after).replace(/from '(\.\/[^']+)'/g,
   (_, path) => `from '${new URL(path, url).href}'`);
  const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
  const input = {...coupon, scope, classification: {...coupon.classification, categories}};
  const oracle = fn => assert.equal(fn(item, {now, coupons: [input], shipping}).itemPrice, expected);
  oracle(effectivePrice);
  assert.throws(() => oracle(mutant.effectivePrice), assert.AssertionError);
 }
});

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

test('kho mã: mảng hợp lệ -> giảm đúng 20000, không thay đổi đầu vào', () => {
 const coupons = [structuredClone(coupon)], original = structuredClone(coupons);
 const result = calculate({coupons});
 assert.equal(result.itemPrice, 80000);
 assert.equal(result.effectivePrice, 80000);
 assert.deepEqual(coupons, original);
});

test('kho mã: null hoặc sai kiểu -> giữ giá món và phí ship thực, không bịa mã', () => {
 for (const coupons of [null, {}, 'TESTONLY20', 0, false, {0: coupon, length: 1}]) {
  const result = calculate({coupons});
  assert.equal(result.coupon, null);
  assert.equal(result.itemPrice, 100000);
  assert.equal(result.effectivePrice, 100000);
  assert.deepEqual(result.breakdown.map(step => step.amount), [100000, -0, 30000, -30000]);
  assert.deepEqual(result.omitted, ['COINS', 'CASHBACK']);
 }
});

test('kho mã: mảng rỗng hoặc không truyền -> không giảm tiền món', () => {
 for (const coupons of [[], undefined]) {
  assert.equal(effectivePrice(item, {now, shipping, coupons}).effectivePrice, 100000);
 }
});

test('kho mã: 2000 phần tử lỗi và mã đúng cuối mảng -> vẫn xử lý mã đúng', () => {
 const invalid = Array.from({length: 2000}, (_, i) => i % 2 ? null : {});
 assert.equal(calculate({coupons: invalid}).effectivePrice, 100000);
 const result = calculate({coupons: [...invalid, coupon]});
 assert.equal(result.coupon.voucher_id, coupon.voucher_id);
 assert.equal(result.effectivePrice, 80000);
});

test('danh tính mã: hai voucher cùng code -> chọn giảm thực theo voucher_id', () => {
 const better = {...coupon, voucher_id: 'shop-khác:giảm-30',
  classification: {...coupon.classification, discount_value: 30000}};
 const result = calculate({coupons: [coupon, better]});
 assert.deepEqual(result.coupon, {voucher_id: better.voucher_id, discount: 30000});
 assert.equal(result.effectivePrice, 70000);
});

test('danh tính mã: thiếu hoặc sai kiểu voucher_id -> bỏ mã, không dùng code thay thế', () => {
 for (const voucher_id of [undefined, null, 0, 123, true, {}, []]) {
  const result = calculate({coupons: [{...coupon, voucher_id}]});
  assert.equal(result.coupon, null);
  assert.equal(result.itemPrice, 100000);
  assert.equal(result.effectivePrice, 100000);
 }
});

test('danh tính mã: chuỗi rỗng hoặc khoảng trắng -> bỏ mã; tiếng Việt -> giữ nguyên id', () => {
 for (const voucher_id of ['', ' ', '\t\n']) {
  assert.equal(calculate({coupons: [{...coupon, voucher_id}]}).effectivePrice, 100000);
 }
 const voucher_id = 'shop:ưu-đãi';
 assert.deepEqual(calculate({coupons: [{...coupon, voucher_id}]}).coupon,
  {voucher_id, discount: 20000});
});

test('danh tính mã: 2000 mã giảm nhiều hơn nhưng id lỗi -> chọn mã hợp lệ, toàn lỗi giữ giá', () => {
 const invalid = Array.from({length: 2000}, (_, i) => ({...coupon,
  voucher_id: i % 2 ? ' ' : {id: i}, classification: {...coupon.classification, discount_value: 90000}}));
 const result = calculate({coupons: [...invalid, coupon]});
 assert.deepEqual(result.coupon, {voucher_id: coupon.voucher_id, discount: 20000});
 assert.equal(result.effectivePrice, 80000);
 assert.equal(calculate({coupons: invalid}).effectivePrice, 100000);
});

test('hợp đồng đầu vào: làm hỏng kiểm kho hoặc id -> test bắt được lỗi', async () => {
 const url = new URL('../lib/effective-price.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 for (const [before, after, coupons] of [
  ['(Array.isArray(coupons) ? coupons : [])', 'coupons', null],
  ["typeof coupon.voucher_id === 'string' && coupon.voucher_id.trim().length > 0", 'coupon.voucher_id', [{...coupon, voucher_id: ' '}]]
 ]) {
  assert.ok(source.includes(before));
  const changed = source.replace(before, after).replace(/from '(\.\/[^']+)'/g,
   (_, path) => `from '${new URL(path, url).href}'`);
  const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
  const oracle = fn => assert.equal(fn(item, {now, coupons, shipping}).effectivePrice, 100000);
  oracle(effectivePrice);
  assert.throws(() => oracle(mutant.effectivePrice));
 }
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
