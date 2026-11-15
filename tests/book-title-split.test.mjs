import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookTitleSplit } from '../lib/book-title-split.mjs';

const cases = [
  ['tách: Collins nhiều dấu -> giữ phần sau', 'Sách Collins - Get Ready For IELTS - Writing', 'Collins', 'Get Ready For IELTS - Writing'],
  ['tách: có CD -> giữ nguyên', 'Sách Tiếng Anh - Bài tập (Kèm CD)', 'Tiếng Anh', 'Bài tập (Kèm CD)'],
  ['tách: dấu hai chấm -> chia hai phần', 'Sach Tên chính : Tên phụ', 'Tên chính', 'Tên phụ'],
  ['tách: dấu đầu tiên -> giữ dấu sau', 'A : B - C', 'A', 'B - C'],
  ['tách: dấu gạch đầu tiên -> giữ hai chấm sau', 'A - B : C', 'A', 'B : C'],
  ['tách: nhiều khoảng trắng -> giữ chữ bên trong', 'A  B   -   C  D', 'A  B', 'C  D'],
  ['tiền tố: không dấu -> bỏ tiền tố', 'Sach Một cuốn sách', 'Một cuốn sách', null],
  ['tiền tố: chữ thường -> bỏ tiền tố', 'sách Truyện hay', 'Truyện hay', null],
  ['tiền tố: nằm trong từ -> giữ nguyên', 'SáchHay - Tập 1', 'SáchHay', 'Tập 1'],
  ['dấu: thiếu khoảng trắng trái -> không tách', 'A- B', 'A- B', null],
  ['dấu: thiếu khoảng trắng phải -> không tách', 'A :B', 'A :B', null],
  ['dấu: ký tự khác -> không tách', 'A – B', 'A – B', null],
  ['biên: không có tên phụ -> giữ tên', 'A - ', 'A -', null],
  ['biên: chỉ tiền tố -> giữ tên không rỗng', 'Sách', 'Sách', null],
  ['biên: khoảng trắng ngoài -> bỏ khoảng trắng', '  A - B  ', 'A', 'B'],
  ['biên: tên dài -> giữ nguyên chữ', `${'A'.repeat(10000)} - B`, 'A'.repeat(10000), 'B'],
];

for (const [name, input, main, sub] of cases) {
  test(name, () => assert.deepEqual(bookTitleSplit(input), { main, sub }));
}
test('đầu vào: chuỗi rỗng -> null', () => assert.equal(bookTitleSplit('  '), null));
test('đầu vào: thiếu tên -> null', () => assert.equal(bookTitleSplit(null), null));
