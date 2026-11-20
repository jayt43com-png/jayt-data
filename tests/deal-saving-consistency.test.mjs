import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {checkDealSavingConsistency} from '../lib/deal-saving-consistency.mjs';

const record = (overrides = {}) => ({id: 'fixture:giá,đúng', source: 'fixture',
 observed_at: '2026-11-20T00:00:00Z', price: 80000, price_before: 100000,
 saving_vnd: 20000, discount_pct: 20, ...overrides});
const check = row => checkDealSavingConsistency([row]);
const has = (result, field, reason) => result.violations.some(v => v.field === field && v.reason === reason);

test('phép tính: đủ bốn số -> PASS, không sửa dữ liệu', () => {
 const row = Object.freeze(record()), input = Object.freeze([row]);
 assert.deepEqual(checkDealSavingConsistency(input), {status: 'PASS', checked: 1, violations: []});
 assert.equal(row.saving_vnd, 20000);
});
for (const field of ['price', 'price_before']) {
 test(`${field}: thiếu trường với mức giảm -> HELD`, () => {
  const row = record(); delete row[field];
  assert.equal(check(row).status, 'HELD');
  assert.equal(check(row).violations[0].field, field);
 });
 for (const value of [0, -1, 1.5, NaN, Infinity, -Infinity, '100000', null, true, undefined, Number.MAX_SAFE_INTEGER + 1])
  test(`${field}: ${String(value)} không phải tiền hợp lệ -> HELD`, () => {
   assert.equal(has(check(record({[field]: value})), field, 'POSITIVE_SAFE_INTEGER_REQUIRED'), true);
  });
}
test('giá: một đồng và không giảm -> PASS với tiết kiệm 0', () => {
 assert.equal(check(record({price: 1, price_before: 1, saving_vnd: 0, discount_pct: 0})).status, 'PASS');
});
test('giá gốc: thấp hơn giá bán -> HELD', () => {
 assert.equal(has(check(record({price_before: 79999})), 'price_before', 'BELOW_PRICE'), true);
});
test('giá gốc: vắng và không tuyên bố giảm -> PASS, không thêm số', () => {
 const row = {price: 80000, source: 'fixture', observed_at: '2026-11-20T00:00:00Z'};
 assert.equal(check(row).status, 'PASS'); assert.deepEqual(Object.keys(row), ['price', 'source', 'observed_at']);
});
for (const field of ['saving_vnd', 'discount_pct']) {
 test(`${field}: vắng khi có giá gốc -> PASS, không tự điền`, () => {
  const row = record(); delete row[field]; assert.equal(check(row).status, 'PASS');
  assert.equal(Object.hasOwn(row, field), false);
 });
 test(`${field}: thiếu giá gốc dù giá trị bằng 0 -> HELD`, () => {
  const row = {price: 80000, [field]: 0};
  assert.equal(has(check(row), 'price_before', 'REQUIRED_FOR_SAVING'), true);
 });
 test(`${field}: lệch một đơn vị -> HELD`, () => {
  const row = record(); row[field]++;
  assert.equal(has(check(row), field, 'ARITHMETIC_MISMATCH'), true);
 });
 for (const value of [-1, 0.5, NaN, Infinity, '20', null, true, undefined])
  test(`${field}: sai kiểu hoặc khoảng ${String(value)} -> HELD`, () => {
   assert.equal(check(record({[field]: value})).status, 'HELD');
  });
}
test('tiết kiệm: vượt giá gốc hoặc số an toàn -> HELD', () => {
 for (const saving_vnd of [100001, Number.MAX_SAFE_INTEGER + 1])
  assert.equal(check(record({saving_vnd})).status, 'HELD');
});
test('phần trăm: vượt 100 -> HELD', () => {
 assert.equal(has(check(record({discount_pct: 101})), 'discount_pct', 'INTEGER_PERCENT_REQUIRED'), true);
});
for (const [price, discount_pct] of [[134, 33], [133, 34], [132, 34], [199, 1]])
 test(`phần trăm: giá ${price}/200 tại biên làm tròn -> ${discount_pct}`, () => {
  assert.equal(check(record({price, price_before: 200, saving_vnd: 200 - price, discount_pct})).status, 'PASS');
  assert.equal(check(record({price, price_before: 200, saving_vnd: 200 - price, discount_pct: discount_pct + 1})).status, 'HELD');
 });
test('số lớn: gần giới hạn an toàn -> phép trừ và làm tròn chính xác', () => {
 const price_before = Number.MAX_SAFE_INTEGER;
 assert.equal(check(record({price: 1, price_before, saving_vnd: price_before - 1, discount_pct: 100})).status, 'PASS');
});
test('đầu vào: mảng rỗng -> PASS, cấu trúc sai -> lỗi rõ ràng', () => {
 assert.deepEqual(checkDealSavingConsistency([]), {status: 'PASS', checked: 0, violations: []});
 for (const input of [null, {}, undefined, '']) assert.throws(() => checkDealSavingConsistency(input), TypeError);
 for (const row of [null, undefined, [], 'deal', 1]) assert.equal(has(check(row), 'deal', 'TYPE'), true);
});
test('biên tải: 2000 dòng lỗi và id trùng -> kiểm hết tới dòng cuối, không gộp id', () => {
 const rows = Array.from({length: 2000}, () => record({saving_vnd: 1}));
 rows.push(record(), record({discount_pct: 19}));
 const result = checkDealSavingConsistency(rows);
 assert.equal(result.checked, rows.length); assert.equal(result.violations.length, rows.length - 1);
 assert.deepEqual(result.violations.at(-1), {index: rows.length - 1, id: rows.at(-1).id,
  field: 'discount_pct', reason: 'ARITHMETIC_MISMATCH'});
});
test('đột biến: bỏ điều kiện sai số tiết kiệm -> bộ kiểm hợp đồng bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/deal-saving-consistency.mjs', import.meta.url), 'utf8');
 const mutant = source.replace('deal.saving_vnd !== saving', 'false');
 assert.notEqual(mutant, source);
 const {checkDealSavingConsistency: broken} = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 const oracle = gate => assert.equal(gate([record({saving_vnd: 20001})]).status, 'HELD');
 oracle(checkDealSavingConsistency);
 assert.throws(() => oracle(broken), assert.AssertionError);
});

test('phép tính: cả tiền và phần trăm sai -> trả đủ hai lỗi, giữ nguyên bản ghi', () => {
 const row = Object.freeze(record({saving_vnd: 19999, discount_pct: 19}));
 assert.deepEqual(checkDealSavingConsistency(Object.freeze([row])), {
  status: 'HELD', checked: 1, violations: [
   {index: 0, id: row.id, field: 'saving_vnd', reason: 'ARITHMETIC_MISMATCH'},
   {index: 0, id: row.id, field: 'discount_pct', reason: 'ARITHMETIC_MISMATCH'}
  ]
 });
 assert.equal(row.saving_vnd, 19999);
 assert.equal(row.discount_pct, 19);
});

test('giá: thiếu cả hai giá -> trả lỗi bắt buộc, không suy giá từ mức giảm', () => {
 const row = record(); delete row.price; delete row.price_before;
 assert.deepEqual(check(row), {status: 'HELD', checked: 1, violations: [
  {index: 0, id: row.id, field: 'price', reason: 'POSITIVE_SAFE_INTEGER_REQUIRED'},
  {index: 0, id: row.id, field: 'price_before', reason: 'REQUIRED_FOR_SAVING'}
 ]});
 assert.equal(Object.hasOwn(row, 'price'), false);
 assert.equal(Object.hasOwn(row, 'price_before'), false);
});

for (const [field, value, reason] of [
 ['price', 0, 'POSITIVE_SAFE_INTEGER_REQUIRED'],
 ['price_before', null, 'POSITIVE_SAFE_INTEGER_REQUIRED'],
 ['saving_vnd', -1, 'NON_NEGATIVE_SAFE_INTEGER_REQUIRED'],
 ['discount_pct', 101, 'INTEGER_PERCENT_REQUIRED']
]) {
 test(`${field}: cả lô lỗi rồi một dòng đúng -> giữ đủ chẩn đoán và kiểm đến cuối`, () => {
  const invalid = Array.from({length: 256}, () => record({[field]: value}));
  const expected = invalid.map((row, index) => ({index, id: row.id, field, reason}));
  assert.deepEqual(checkDealSavingConsistency(invalid), {
   status: 'HELD', checked: invalid.length, violations: expected
  });
  const rows = [...invalid, record({id: 'fixture:cuối'})];
  assert.deepEqual(checkDealSavingConsistency(rows), {
   status: 'HELD', checked: rows.length, violations: expected
  });
 });
}

test('đầu vào: phần tử trống và sai kiểu xen dòng đúng -> giữ chỉ số và không dừng sớm', () => {
 const rows = [record(), , null, record({id: 'fixture:cuối', saving_vnd: 20001})];
 assert.deepEqual(checkDealSavingConsistency(rows), {status: 'HELD', checked: rows.length, violations: [
  {index: 1, id: null, field: 'deal', reason: 'TYPE'},
  {index: 2, id: null, field: 'deal', reason: 'TYPE'},
  {index: 3, id: 'fixture:cuối', field: 'saving_vnd', reason: 'ARITHMETIC_MISMATCH'}
 ]});
});

// This anchor is divisible by 200: the half-percent points are exact VND.
const largeAnchor = 9007199254740800;
for (const [twicePercent, rounded] of [[1, 1], [67, 34], [199, 100]]) {
 for (const [offset, expected] of [[-1, rounded - 1], [0, rounded], [1, rounded]]) {
  test(`phần trăm: ${twicePercent}/2%, lệch ${offset} đồng ở số lớn -> ${expected}%`, () => {
   const saving_vnd = Number(BigInt(largeAnchor) * BigInt(twicePercent) / 200n) + offset;
   const row = record({price: largeAnchor - saving_vnd, price_before: largeAnchor,
    saving_vnd, discount_pct: expected});
   assert.deepEqual(check(row), {status: 'PASS', checked: 1, violations: []});
   assert.deepEqual(check({...row, discount_pct: expected === 100 ? 99 : expected + 1}), {
    status: 'HELD', checked: 1, violations: [
     {index: 0, id: row.id, field: 'discount_pct', reason: 'ARITHMETIC_MISMATCH'}
    ]
   });
  });
 }
}

test('phần trăm: tiết kiệm một đồng làm tròn 0% -> PASS khi phép trừ đúng', () => {
 assert.deepEqual(check(record({price: 99999, saving_vnd: 1, discount_pct: 0})), {
  status: 'PASS', checked: 1, violations: []
 });
});

test('đột biến: làm tròn xuống thay vì gần nhất -> ca nửa phần trăm bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/deal-saving-consistency.mjs', import.meta.url), 'utf8');
 const mutant = source.replace('BigInt(saving) * 200n + before', 'BigInt(saving) * 200n');
 assert.notEqual(mutant, source);
 const {checkDealSavingConsistency: broken} = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 const oracle = gate => assert.deepEqual(gate([record({price: 199, price_before: 200,
  saving_vnd: 1, discount_pct: 1})]), {status: 'PASS', checked: 1, violations: []});
 oracle(checkDealSavingConsistency);
 assert.throws(() => oracle(broken), assert.AssertionError);
});
