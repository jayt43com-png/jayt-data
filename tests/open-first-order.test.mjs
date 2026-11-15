import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareOpenFirst } from '../lib/open-first-order.mjs';

const place = (name, isOpenNow, distanceMeters) => ({ name, isOpenNow, distanceMeters });
const cases = [
  ['mở trước: mở xa hơn -> mở trước', place('Z', true, 100), place('A', false, 1), -1],
  ['mở trước: đóng gần hơn -> đóng sau', place('A', false, 1), place('Z', true, 100), 1],
  ['khoảng cách: cùng mở gần hơn -> trước', place('Z', true, 1), place('A', true, 2), -1],
  ['khoảng cách: cùng mở xa hơn -> sau', place('A', true, 2), place('Z', true, 1), 1],
  ['khoảng cách: cùng đóng gần hơn -> trước', place('Z', false, 1), place('A', false, 2), -1],
  ['khoảng cách: số không -> gần hơn', place('Z', true, 0), place('A', true, 1), -1],
  ['tên: thiếu khoảng cách bên trái -> theo tên', place('A', true), place('B', true, 1), -1],
  ['tên: thiếu khoảng cách bên phải -> theo tên', place('B', true, 1), place('A', true), 1],
  ['tên: cả hai thiếu khoảng cách -> theo tên', place('A', false), place('B', false), -1],
  ['tên: khoảng cách bằng nhau -> theo tên', place('B', true, 1), place('A', true, 1), 1],
  ['tên: dấu tiếng Việt -> theo locale vi', place('Ăn', true), place('Ân', true), Math.sign('Ăn'.localeCompare('Ân', 'vi'))],
  ['ổn định: cùng tên và khoảng cách -> bằng nhau', place('An', true, 1), place('An', true, 1), 0],
  ['tên: khoảng cách không hữu hạn -> theo tên', place('A', true, NaN), place('B', true, 1), -1],
];
for (const [name, a, b, expected] of cases) {
  test(name, () => assert.equal(Math.sign(compareOpenFirst(a, b)), expected));
}
test('thuần: đầu vào đóng băng -> không đổi', () => {
  const a = Object.freeze(place('B', true, 2));
  const b = Object.freeze(place('A', true, 1));
  assert.equal(Math.sign(compareOpenFirst(a, b)), 1);
  assert.deepEqual(a, place('B', true, 2));
  assert.deepEqual(b, place('A', true, 1));
});
test('ổn định: các quán bằng nhau -> giữ thứ tự ban đầu', () => {
  const items = [place('An', true, 1), place('An', true, 1)];
  assert.deepEqual([...items].sort(compareOpenFirst), items);
});
