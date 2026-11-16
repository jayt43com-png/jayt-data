import { test } from 'node:test';
import { deepStrictEqual } from 'node:assert';
import { voucherBasketHint } from '../lib/voucher-basket-hint.mjs';

const cases = [
  ['cố định: đủ dữ liệu', { minimum_spend: 110000, discount_value: 5000 }, { basketVnd: 110000, savingVnd: 5000, label: 'Mua từ 110.000đ, giảm 5.000đ' }],
  ['phần trăm: có trần', { minimum_spend: 50000, discount_percentage: 10, max_value: 50000 }, { basketVnd: 50000, savingVnd: null, label: 'Mua từ 50.000đ, giảm 10% (tối đa 50.000đ)' }],
  ['phần trăm: thiếu trần', { minimum_spend: 50000, discount_percentage: 10 }, { basketVnd: 50000, savingVnd: null, label: 'Mua từ 50.000đ, giảm 10%' }],
  ['mốc giỏ: bằng không', { minimum_spend: 0, discount_value: 5000 }, { basketVnd: 0, savingVnd: 5000, label: 'Không cần mua tối thiểu, giảm 5.000đ' }],
  ['mốc giỏ: thiếu', { discount_value: 5000 }, { basketVnd: 0, savingVnd: 5000, label: 'Không cần mua tối thiểu, giảm 5.000đ' }],
  ['mốc giỏ: null', { minimum_spend: null }, { basketVnd: 0, savingVnd: null, label: 'Không cần mua tối thiểu' }],
  ['mốc giỏ: âm', { minimum_spend: -1, discount_value: 100 }, { basketVnd: null, savingVnd: 100, label: 'giảm 100đ' }],
  ['mốc giỏ: chuỗi', { minimum_spend: '50000' }, { basketVnd: null, savingVnd: null, label: '' }],
  ['giảm cố định: thiếu', { minimum_spend: 1000 }, { basketVnd: 1000, savingVnd: null, label: 'Mua từ 1.000đ' }],
  ['giảm cố định: bằng không', { minimum_spend: 1000, discount_value: 0 }, { basketVnd: 1000, savingVnd: null, label: 'Mua từ 1.000đ' }],
  ['giảm cố định: âm', { discount_value: -10 }, { basketVnd: 0, savingVnd: null, label: 'Không cần mua tối thiểu' }],
  ['phần trăm: trần bằng không', { discount_percentage: 10, max_value: 0 }, { basketVnd: 0, savingVnd: null, label: 'Không cần mua tối thiểu, giảm 10%' }],
  ['phần trăm: vượt 100', { discount_percentage: 101 }, { basketVnd: 0, savingVnd: null, label: 'Không cần mua tối thiểu' }],
  ['phần trăm: số lẻ', { discount_percentage: 2.5 }, { basketVnd: 0, savingVnd: null, label: 'Không cần mua tối thiểu, giảm 2,5%' }],
  ['giá trị: không hữu hạn', { minimum_spend: Infinity, discount_value: NaN }, { basketVnd: null, savingVnd: null, label: '' }],
  ['đầu vào: rỗng', {}, { basketVnd: 0, savingVnd: null, label: 'Không cần mua tối thiểu' }],
];

for (const [name, input, expected] of cases) {
  test(`${name} -> kết quả đúng`, () => deepStrictEqual(voucherBasketHint(input), expected));
}

test('percent: 100 and cap -> exact values', () => {
  deepStrictEqual(voucherBasketHint({ minimum_spend: 1, discount_percentage: 100, max_value: 1 }),
    { basketVnd: 1, savingVnd: null, label: 'Mua t\u1eeb 1\u0111, gi\u1ea3m 100% (t\u1ed1i \u0111a 1\u0111)' });
});
test('invalid values: string and negative cap -> no invented amount', () => {
  deepStrictEqual(voucherBasketHint({ minimum_spend: 50000, discount_percentage: 10, max_value: -1, discount_value: '5000' }),
    { basketVnd: 50000, savingVnd: null, label: 'Mua t\u1eeb 50.000\u0111, gi\u1ea3m 10%' });
});
test('both discounts: valid percent -> prefer percent', () => {
  deepStrictEqual(voucherBasketHint({ minimum_spend: 50000, discount_percentage: 10, discount_value: 5000, max_value: 10000 }),
    { basketVnd: 50000, savingVnd: null, label: 'Mua t\u1eeb 50.000\u0111, gi\u1ea3m 10% (t\u1ed1i \u0111a 10.000\u0111)' });
});
test('load: many invalid inputs -> no invented amounts', () => {
  const results = Array.from({ length: 1000 }, () => voucherBasketHint({ minimum_spend: -1, discount_value: NaN, discount_percentage: Infinity }));
  deepStrictEqual(results.every(result => result.basketVnd === null && result.savingVnd === null && result.label === ''), true);
});
