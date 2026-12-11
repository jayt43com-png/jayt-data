import test from 'node:test';
import assert from 'node:assert/strict';
import {khopChac, laCombo, chuan} from '../scripts/sach-nguon.mjs';

test('khopChac: dương - cùng tên, khác ngoặc tái bản và chữ "Sách"', () => {
  assert.equal(khopChac('Doraemon Tập 1: Chú Khủng Long Của Nobita', 'Sách Doraemon Tập 1: Chú Khủng Long Của Nobita [Tái Bản 2023]'), true);
});
test('khopChac: âm - khác tập, khác bộ (Plus), tên quá ngắn', () => {
  assert.equal(khopChac('Doraemon Tập 1', 'Doraemon Tập 10'), false);
  assert.equal(khopChac('Doraemon Tập 1', 'Doraemon Plus Tập 1'), false);
  assert.equal(khopChac('Abc', 'Abc'), false);
});
test('khopChac/laCombo: biên - dấu tiếng Việt và đ; combo nhận đúng', () => {
  assert.equal(chuan('Đội Quân'), 'doi quan');
  assert.equal(laCombo('Combo Thám Tử Lừng Danh Conan 5 tập'), true);
  assert.equal(laCombo('Trọn bộ Shin cậu bé bút chì'), true);
  assert.equal(laCombo('Bộ 3 cuốn Dế Mèn'), true);
  assert.equal(laCombo('Doraemon Tập 1'), false);
});
