import { test } from 'node:test';
import { deepStrictEqual } from 'node:assert';
import { budgetBadge } from '../lib/budget-badge.mjs';

const cases = [
  [1, { tierVnd: 50000, label: 'Dưới 50K' }],
  [50000, { tierVnd: 50000, label: '50K' }],
  [50001, { tierVnd: 100000, label: 'Dưới 100K' }],
  [100000, { tierVnd: 100000, label: '100K' }],
  [100001, { tierVnd: 300000, label: 'Dưới 300K' }],
  [300000, { tierVnd: 300000, label: '300K' }],
  [300001, { tierVnd: 500000, label: 'Dưới 500K' }],
  [500000, { tierVnd: 500000, label: '500K' }],
  [500001, { tierVnd: 1000000, label: 'Dưới 1 triệu' }],
  [1000000, { tierVnd: 1000000, label: '1 triệu' }],
  [1000001, null], [0, null], [-1, null], [1.5, null],
  ['50000', null], [null, null], [NaN, null], [Infinity, null],
];

for (const [price, expected] of cases) {
  test(`ngân sách: ${String(price)} -> ${expected?.label ?? 'null'}`, () => {
    deepStrictEqual(budgetBadge(price), expected);
  });
}
