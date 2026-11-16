import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {auditFeedRows} from '../scripts/feed-price-audit.mjs';

const fixture = values => ({source: 'fixture', observed_at: '2026-11-16T00:00:00Z', ...values});

for (const platform of ['shopee', 'lazada', 'tiktokshop']) {
 test(`gia ${platform}: du du lieu -> thong ke va ung vien`, () => {
  const result = auditFeedRows([{price: 100000, discount: 80000, discount_rate: 0.2, price_min: 80000, price_max: 100000}, {price: 200000, discount: 100000, discount_rate: 0.5}], platform);
  assert.deepEqual(result.fields.price, {count: 2, min: 100000, max: 200000, median: 150000, zeroRatio: 0, equalRatio: 0.5});
  assert.deepEqual(result.candidate, {platform, listing: 'price', sale: 'discount', discountRate: 'discount_rate', rateUnit: 'fraction'});
  // A multi-variant range cannot prove that these two prices belong to one listing.
  assert.deepEqual(result.suspicious, ['VARIANT_RANGE_NOT_SAME_LISTING']);
 });
}
test('thieu gia: khong du cap -> khong doan', () => {
 const result = auditFeedRows([{price: 100000}, {discount: null}], 'shopee');
 assert.equal(result.candidate.listing, null); assert.equal(result.fields.discount.median, null);
});
test('bien: khong va gia lap -> ty le dung', () => {
 const result = auditFeedRows([{price: 0}, {price: '0'}, {price: 12}, {price: 'bad'}], 'lazada');
 assert.equal(result.fields.price.zeroRatio, 2 / 3); assert.equal(result.fields.price.equalRatio, 2 / 3); assert.equal(result.fields.price.median, 0);
});
test('bat thuong: dao truong, phan tram, khoang dao va don vi -> canh bao', () => {
 const reversed = auditFeedRows([{price: 20, discount: 40, price_min: 50, price_max: 10}], 'tiktokshop');
 assert.equal(reversed.candidate.listing, 'discount');
 assert.ok(reversed.suspicious.includes('PRICE_DISCOUNT_POSSIBLY_REVERSED'));
 assert.ok(reversed.suspicious.includes('PRICE_RANGE_REVERSED'));
 assert.ok(reversed.suspicious.includes('PRICE_POSSIBLY_WRONG_UNIT'));
 const percent = auditFeedRows([{price: 100000, discount: 80000, discount_rate: 20}], 'shopee');
 assert.equal(percent.candidate.rateUnit, 'percent'); assert.ok(percent.suspicious.includes('DISCOUNT_RATE_POSSIBLY_PERCENT'));
 assert.ok(auditFeedRows([{price: 100000, discount: 80000, discount_rate: 70}], 'shopee').suspicious.includes('DISCOUNT_RATE_MISMATCH'));
});
test('tai: nhieu dong loi va mang rong -> thong ke rong', () => {
 for (const rows of [[], Array.from({length: 1000}, () => ({price: 'bad'}))]) {
  const result = auditFeedRows(rows, 'lazada'); assert.equal(result.fields.price.count, 0); assert.equal(result.candidate.sale, null);
 }
 assert.throws(() => auditFeedRows(null, 'lazada'), TypeError);
});

for (const field of ['price', 'discount', 'discount_rate', 'price_min', 'price_max']) {
 test(`${field}: số và chuỗi thập phân -> thống kê chính xác`, () => {
  const result = auditFeedRows([0, '2', 2, '8', 10].map(value => fixture({[field]: value})), 'shopee');
  assert.deepEqual(result.fields[field], {count: 5, min: 0, max: 10, median: 2, zeroRatio: 1 / 5, equalRatio: 2 / 5});
 });
 test(`${field}: thiếu và dữ liệu sai -> không điền số không`, () => {
  const result = auditFeedRows([undefined, null, '', ' ', true, {}, [], '1,000', '0x10', Infinity, NaN].map(value => fixture({[field]: value})), 'lazada');
  assert.deepEqual(result.fields[field], {count: 0, min: null, max: null, median: null, zeroRatio: null, equalRatio: null});
  assert.ok(result.suspicious.includes(`${field.toUpperCase()}_INVALID_NUMBER`));
  assert.equal(result.candidate.listing, null);
 });
 test(`${field}: hai giá trị trùng và trung vị chẵn -> tỷ lệ trên số hợp lệ`, () => {
  const result = auditFeedRows([fixture({[field]: -2}), fixture({[field]: -2}), fixture({[field]: '4.0'}), null, {}], 'tiktokshop');
  assert.deepEqual(result.fields[field], {count: 3, min: -2, max: 4, median: -2, zeroRatio: 0, equalRatio: 2 / 3});
  assert.equal(auditFeedRows([fixture({[field]: 2}), fixture({[field]: 4})], 'shopee').fields[field].median, 3);
 });
 test(`${field}: nhiều dòng lỗi xen một số thật -> không bỏ số cuối`, () => {
  const rows = [...Array.from({length: 2000}, () => fixture({[field]: 'bad'})), fixture({[field]: 200000})];
  const result = auditFeedRows(rows, 'lazada');
  assert.deepEqual(result.fields[field], {count: 1, min: 200000, max: 200000, median: 200000, zeroRatio: 0, equalRatio: 1});
 });
}

for (const platform of ['shopee', 'lazada', 'tiktokshop']) {
 test(`nghĩa trường ${platform}: cặp đảo và tỷ lệ khớp -> ứng viên theo dữ liệu`, () => {
  const result = auditFeedRows([fixture({price: 80000, discount: 100000, discount_rate: 0.2})], platform);
  assert.deepEqual(result.candidate, {platform, listing: 'discount', sale: 'price', discountRate: 'discount_rate', rateUnit: 'fraction'});
  assert.deepEqual(result.suspicious, ['PRICE_DISCOUNT_POSSIBLY_REVERSED']);
 });
 test(`nghĩa trường ${platform}: giá ở hai dòng khác nhau -> không ghép thành cặp`, () => {
  const result = auditFeedRows([fixture({price: 100000}), fixture({discount: 80000, discount_rate: 0.2})], platform);
  assert.deepEqual(result.candidate, {platform, listing: null, sale: null, discountRate: null, rateUnit: null});
 });
 test(`nghĩa trường ${platform}: giá bằng nhau và chỉ có khoảng -> không suy giá niêm yết`, () => {
  for (const row of [{price: 100000, discount: 100000}, {price_min: 80000, price_max: 100000}]) {
   const result = auditFeedRows([fixture(row)], platform);
   assert.equal(result.candidate.listing, null);
   assert.equal(result.candidate.sale, null);
  }
 });
 test(`nghĩa trường ${platform}: đa số thuận lẫn một dòng đảo -> cảnh báo và không đoán chung`, () => {
  const result = auditFeedRows([fixture({price: 80000, discount: 100000}), ...Array.from({length: 2000}, () => fixture({price: 100000, discount: 80000}))], platform);
  assert.equal(result.candidate.listing, null);
  assert.equal(result.candidate.sale, null);
  assert.ok(result.suspicious.includes('PRICE_DISCOUNT_MIXED_MEANING'));
 });
}

test('tỷ lệ: một dòng sai xen dòng đúng -> vẫn chỉ ra sai lệch', () => {
 const result = auditFeedRows([0.2, 0.7].map(discount_rate => fixture({price: 100000, discount: 80000, discount_rate})), 'shopee');
 assert.ok(result.suspicious.includes('DISCOUNT_RATE_MISMATCH'));
 assert.equal(result.candidate.discountRate, 'discount_rate');
});

test('tỷ lệ: phần trăm và phần số trộn -> không chọn một đơn vị chung', () => {
 const result = auditFeedRows([0.2, 20].map(discount_rate => fixture({price: 100000, discount: 80000, discount_rate})), 'lazada');
 assert.equal(result.candidate.rateUnit, null);
 assert.ok(result.suspicious.includes('DISCOUNT_RATE_MIXED_UNITS'));
 assert.ok(result.suspicious.includes('DISCOUNT_RATE_POSSIBLY_PERCENT'));
});

test('tỷ lệ: ranh giới sai lệch một điểm phần trăm -> khớp; vượt biên -> sai', () => {
 for (const discount_rate of [0.19, 0.21, 19, 21]) {
  const result = auditFeedRows([fixture({price: 100000, discount: 80000, discount_rate})], 'shopee');
  assert.equal(result.candidate.rateUnit, discount_rate < 1 ? 'fraction' : 'percent');
  assert.equal(result.suspicious.includes('DISCOUNT_RATE_MISMATCH'), false);
 }
 for (const discount_rate of [0.189, 0.211, 18.9, 21.1, -1, 101]) {
  const result = auditFeedRows([fixture({price: 100000, discount: 80000, discount_rate})], 'shopee');
  assert.equal(result.candidate.discountRate, null);
  assert.ok(result.suspicious.includes('DISCOUNT_RATE_MISMATCH'));
 }
});

test('tỷ lệ: giảm nhỏ dễ lẫn đơn vị -> chọn cách khớp gần nhất', () => {
 for (const [discount_rate, expected] of [[0.005, 'fraction'], [0.5, 'percent']]) {
  const result = auditFeedRows([fixture({price: 100000, discount: 99500, discount_rate})], 'tiktokshop');
  assert.equal(result.candidate.rateUnit, expected);
 }
});

test('đơn vị tiền: số nhỏ chỉ cảnh báo, số không hợp lệ không bị sửa ngầm', () => {
 for (const field of ['price', 'discount', 'price_min', 'price_max']) {
  for (const [value, warning] of [[999, 'POSSIBLY_WRONG_UNIT'], [0, 'INVALID_MONEY'], [-1, 'INVALID_MONEY'], [1.5, 'INVALID_MONEY'], [Number.MAX_SAFE_INTEGER + 1, 'INVALID_MONEY']]) {
   const result = auditFeedRows([fixture({[field]: value})], 'shopee');
   assert.equal(result.fields[field].min, value);
   assert.ok(result.suspicious.includes(`${field.toUpperCase()}_${warning}`));
  }
  assert.equal(auditFeedRows([fixture({[field]: 1000})], 'shopee').suspicious.includes(`${field.toUpperCase()}_POSSIBLY_WRONG_UNIT`), false);
 }
});

test('khoảng: thứ tự đúng, đảo, bằng và thiếu -> chỉ cảnh báo khi có đủ cặp', () => {
 for (const [price_min, price_max, warnings] of [[1000, 2000, ['VARIANT_RANGE_NOT_SAME_LISTING']], [2000, 1000, ['PRICE_RANGE_REVERSED']], [1000, 1000, []], [undefined, 1000, []]]) {
  const result = auditFeedRows([fixture({price_min, price_max})], 'tiktokshop');
  assert.deepEqual(result.suspicious, warnings);
  assert.equal(result.candidate.sale, null);
 }
});

test('hàm thuần: đầu vào đóng băng -> không đổi dữ liệu và kết quả độc lập', () => {
 const row = Object.freeze(fixture({price: '100000', discount: 80000, discount_rate: 0.2}));
 const rows = Object.freeze([row]);
 const before = structuredClone(rows), first = auditFeedRows(rows, 'shopee');
 assert.deepEqual(first, auditFeedRows(rows, 'shopee'));
 first.fields.price.min = 0;
 assert.equal(auditFeedRows(rows, 'shopee').fields.price.min, 100000);
 assert.deepEqual(rows, before);
});

test('đột biến: bỏ kiểm tra tỷ lệ từng dòng -> hợp đồng bắt được lỗi', async () => {
 const source = await readFile(new URL('../scripts/feed-price-audit.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('if (mismatchedRate)', 'if (false)');
 assert.notEqual(mutated, source);
 const {auditFeedRows: broken} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 const check = audit => assert.ok(audit([0.2, 0.7].map(discount_rate => fixture({price: 100000, discount: 80000, discount_rate})), 'shopee').suspicious.includes('DISCOUNT_RATE_MISMATCH'));
 check(auditFeedRows);
 assert.throws(() => check(broken), assert.AssertionError);
});
