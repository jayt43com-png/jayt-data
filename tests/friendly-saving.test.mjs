import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlySaving } from '../lib/friendly-saving.mjs';

const cases = [
  [4999, null], [5000, 5000], [5999, 5000], [99999, 99000],
  [100000, 100000], [104999, 100000], [155999, 155000],
  [999999, 995000], [1000000, 1000000], [1009999, 1000000],
  [1234567, 1230000],
];
for (const [saving, amount] of cases) {
  test(`làm tròn xuống: tiết kiệm ${saving} -> ${amount}`, () => {
    const result = friendlySaving({ priceVnd: 10000, listPriceVnd: 10000 + saving });
    if (amount === null) return assert.equal(result, null);
    assert.deepEqual(result, { amountVnd: amount, label: `Rẻ hơn khoảng ${String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ` });
    assert.ok(result.amountVnd <= saving);
    assert.doesNotMatch(result.label, /%/);
  });
}
test('nhãn: số tiền 150000 -> dấu chấm nghìn', () => {
  assert.deepEqual(friendlySaving({ priceVnd: 50000, listPriceVnd: 200000 }),
    { amountVnd: 150000, label: 'Rẻ hơn khoảng 150.000đ' });
});
for (const [name, input] of [
  ['thiếu giá niêm yết', { priceVnd: 50000 }],
  ['thiếu giá bán', { listPriceVnd: 50000 }],
  ['giá bằng nhau', { priceVnd: 50000, listPriceVnd: 50000 }],
  ['giá niêm yết thấp hơn', { priceVnd: 50000, listPriceVnd: 40000 }],
  ['giá bán bằng không', { priceVnd: 0, listPriceVnd: 50000 }],
  ['giá không hợp lệ', { priceVnd: NaN, listPriceVnd: 50000 }],
  ['giá dạng chữ', { priceVnd: 5000, listPriceVnd: '50000' }],
]) {
  test(`giá đầu vào: ${name} -> null`, () => assert.equal(friendlySaving(input), null));
}
