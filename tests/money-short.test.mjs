import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyShort } from '../lib/money-short.mjs';

const cases = [
  [1, '1đ'], [950, '950đ'], [999, '999đ'],
  [1000, '1K'], [1099, '1K'], [1500, '1,5K'], [9999, '9,9K'],
  [10000, '10K'], [10999, '10K'], [150999, '150K'], [999999, '999K'],
  [1000000, '1 triệu'], [1099999, '1 triệu'], [2417000, '2,4 triệu'],
  [999999999, '999,9 triệu'], [1000000000, '1 tỷ'],
  [1299999999, '1,2 tỷ'], [2000000000, '2 tỷ'],
  [0, null], [-1, null], [1.5, null], [NaN, null], [Infinity, null],
  ['1000', null], [null, null], [undefined, null], [{}, null]
];

for (const [input, expected] of cases) {
  test(`moneyShort: ${String(input)} -> ${expected}`, () => {
    assert.equal(moneyShort(input), expected);
  });
}

test('moneyShort: nhiều giá trị không hợp lệ -> vẫn xử lý giá hợp lệ cuối', () => {
  const inputs = [...Array(1000).fill(null), 1500];
  assert.deepEqual(inputs.map(moneyShort).filter(value => value !== null), ['1,5K']);
});
