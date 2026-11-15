import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import { priceRangeLabel } from '../lib/price-range-label.mjs';

const unknown = { kind: 'unknown', label: null };
const cases = [
  ['giá đơn: có giá -> single', { priceVnd: 45000 }, { kind: 'single', label: '45.000đ' }],
  ['giá đơn: một đồng -> single', { priceVnd: 1 }, { kind: 'single', label: '1đ' }],
  ['giá đơn: hàng triệu -> phân nhóm', { priceVnd: 1234567 }, { kind: 'single', label: '1.234.567đ' }],
  ['giá đơn: thiếu giá -> unknown', {}, unknown],
  ['giá đơn: bằng không -> unknown', { priceVnd: 0 }, unknown],
  ['giá đơn: số âm -> unknown', { priceVnd: -1 }, unknown],
  ['giá đơn: số lẻ -> unknown', { priceVnd: 1.5 }, unknown],
  ['giá đơn: chuỗi số -> unknown', { priceVnd: '45000' }, unknown],
  ['giá đơn: vượt số nguyên an toàn -> unknown', { priceVnd: Number.MAX_SAFE_INTEGER + 1 }, unknown],
  ['khoảng giá: hai đầu bằng nhau -> single', { priceMin: 45000, priceMax: 45000 }, { kind: 'single', label: '45.000đ' }],
  ['khoảng giá: đầu trên lớn hơn -> range', { priceMin: 45000, priceMax: 90000 }, { kind: 'range', label: 'Từ 45.000đ' }],
  ['khoảng giá: chênh một đồng -> range', { priceMin: 999, priceMax: 1000 }, { kind: 'range', label: 'Từ 999đ' }],
  ['khoảng giá: đầu trên nhỏ hơn -> unknown', { priceMin: 2, priceMax: 1 }, unknown],
  ['khoảng giá: thiếu đầu trên dù có giá đơn -> unknown', { priceMin: 45000, priceVnd: 45000 }, unknown],
  ['khoảng giá: thiếu đầu dưới -> unknown', { priceMax: 90000 }, unknown],
  ['khoảng giá: đầu dưới bằng không -> unknown', { priceMin: 0, priceMax: 1 }, unknown],
  ['khoảng giá: đầu trên không nguyên -> unknown', { priceMin: 1, priceMax: 1.5 }, unknown],
  ['khoảng giá: ưu tiên khoảng khi có giá đơn -> range', { priceMin: 1, priceMax: 2, priceVnd: 7 }, { kind: 'range', label: 'Từ 1đ' }],
];

for (const [name, input, expected] of cases) {
  test(name, () => assert.deepEqual(priceRangeLabel(input), expected));
}

test('khoảng giá: nhiều đầu vào lỗi -> không tạo nhãn', () => {
  const inputs = Array.from({length: 1000}, (_, i) => ({priceMin: i, priceMax: 0}));
  assert.ok(inputs.every(input => priceRangeLabel(input).kind === 'unknown'));
});

test('khoảng giá: bỏ kiểm tra thứ tự -> phép thử bắt lỗi', async () => {
  const original = await readFile(new URL('../lib/price-range-label.mjs', import.meta.url), 'utf8');
  const changed = original.replace('priceMax < priceMin', 'false');
  assert.notEqual(changed, original);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
  assert.deepEqual(priceRangeLabel({priceMin: 2, priceMax: 1}), unknown);
  assert.throws(() => assert.deepEqual(mutant.priceRangeLabel({priceMin: 2, priceMax: 1}), unknown), assert.AssertionError);
});
