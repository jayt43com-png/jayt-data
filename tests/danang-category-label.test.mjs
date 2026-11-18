import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryLabel } from '../lib/danang-category-label.mjs';

const cases = [
  ['food', { cuisine: 'vietnamese' }, 'Quán ăn Việt'],
  ['food', { cuisine: 'seafood' }, 'Hải sản'],
  ['food', { cuisine: 'noodle' }, 'Quán mì'],
  ['food', { cuisine: 'pho' }, 'Quán phở'],
  ['food', { cuisine: 'bun' }, 'Quán bún'],
  ['food', { cuisine: 'mi_quang' }, 'Quán mì Quảng'],
  ['food', {}, 'Quán ăn'],
  ['food', { cuisine: 'unknown' }, 'Quán ăn'],
  ['food', { cuisine: 'pho;seafood' }, 'Quán ăn'],
  ['food', { cuisine: ' PHO ' }, 'Quán phở'],
  ['food', { cuisine: 0 }, 'Quán ăn'],
  ['food', null, 'Quán ăn'],
  ['cafe', { cuisine: 'pho' }, 'Quán cà phê'],
  ['cinema', undefined, 'Rạp chiếu phim'],
  ['bookstore', {}, 'Hiệu sách'],
  ['unknown', { cuisine: 'pho' }, 'Địa điểm'],
  [undefined, undefined, 'Địa điểm'],
  ['food', { cuisine: 'toString' }, 'Quán ăn'],
];
for (const [category, tags, expected] of cases) {
  test(`nhãn: ${String(category)} ${JSON.stringify(tags)} -> ${expected}`, () => {
    assert.equal(categoryLabel(category, tags), expected);
  });
}
