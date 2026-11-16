import test from 'node:test';
import assert from 'node:assert/strict';
import { bookNeedFromBreadcrumb } from '../lib/book-need-from-breadcrumb.mjs';

const cases = [
  ['ngoại ngữ: breadcrumb Tiki', 'Nhà Sách Tiki>Sách tiếng Việt>Sách Học Ngoại Ngữ', 'Kỹ năng'],
  ['ngoại ngữ: tên đơn', 'Sách Học Ngoại Ngữ', 'Kỹ năng'],
  ['thiếu nhi: tên đơn', 'Sách thiếu nhi', 'Sách cho bé'],
  ['nuôi con: tên đơn', 'Nuôi dạy con', 'Sách cho bé'],
  ['tài chính: tên nhu cầu', 'Tài chính cá nhân', 'Tài chính cá nhân'],
  ['kỹ năng: tên nhu cầu', 'Kỹ năng', 'Kỹ năng'],
  ['sống chậm: tên nhu cầu', 'Sống chậm', 'Sống chậm'],
  ['kinh doanh: tên nhu cầu', 'Kinh doanh nhỏ', 'Kinh doanh nhỏ'],
  ['cho bé: tên nhu cầu', 'Sách cho bé', 'Sách cho bé'],
  ['văn học: không đủ căn cứ', 'Sách văn học', null],
  ['không khớp một phần', 'Sách Học Ngoại Ngữ nâng cao', null],
  ['không dấu: không tự đoán', 'Sach thieu nhi', null],
  ['trống', '', null],
  ['thiếu đầu vào', null, null],
  ['kiểu sai', ['Sách thiếu nhi'], null],
  ['khoảng trắng và chữ hoa', ' Nhà Sách Tiki > SÁCH THIẾU NHI ', 'Sách cho bé'],
  ['ưu tiên nhánh sâu', 'Sách thiếu nhi>Sách Học Ngoại Ngữ', 'Kỹ năng'],
  ['nhánh sâu không biết', 'Sách thiếu nhi>Truyện tranh', 'Sách cho bé'],
  ['chuẩn hóa dấu', 'Nuôi dạy con'.normalize('NFD'), 'Sách cho bé'],
];

for (const [name, input, expected] of cases) {
  test(`${name} -> ${expected}`, () => {
    assert.equal(bookNeedFromBreadcrumb(input), expected);
  });
}

const rules = [
  ['Tài chính cá nhân', 'Tài chính cá nhân'],
  ['Kỹ năng', 'Kỹ năng'],
  ['Sách Học Ngoại Ngữ', 'Kỹ năng'],
  ['Sống chậm', 'Sống chậm'],
  ['Kinh doanh nhỏ', 'Kinh doanh nhỏ'],
  ['Sách cho bé', 'Sách cho bé'],
  ['Sách thiếu nhi', 'Sách cho bé'],
  ['Nuôi dạy con', 'Sách cho bé'],
];

for (const [category, expected] of rules) {
  test(`${category}: breadcrumb đầy đủ -> ${expected}`, () => {
    assert.equal(bookNeedFromBreadcrumb(`Nhà Sách Tiki>Sách tiếng Việt>${category}`), expected);
  });
  test(`${category}: chỉ khớp một phần hoặc nối bằng dấu phẩy -> null`, () => {
    for (const input of [`Tiền tố ${category}`, `${category} hậu tố`, `Sách khác,${category}`]) {
      assert.equal(bookNeedFromBreadcrumb(input), null, input);
    }
  });
  test(`${category}: Unicode, chữ hoa, khoảng trắng và đoạn trùng -> ${expected}`, () => {
    const normalized = category.toLocaleUpperCase('vi').normalize('NFD');
    assert.equal(bookNeedFromBreadcrumb(` > ${normalized} >${category}> `), expected);
  });
  test(`${category}: nhiều nhánh con chưa biết -> ${expected}`, () => {
    const unknown = Array(2000).fill('Danh mục chưa có quy tắc').join('>');
    assert.equal(bookNeedFromBreadcrumb(`${category}>${unknown}`), expected);
  });
}

test('thiếu danh mục: mọi kiểu không phải chuỗi -> null', () => {
  for (const input of [undefined, false, 0, 123, {}, [], new String('Sách thiếu nhi')]) {
    assert.equal(bookNeedFromBreadcrumb(input), null);
  }
});

test('không có quy tắc: toàn đoạn rỗng hoặc chưa biết ở tải lớn -> null', () => {
  for (const input of ['   ', '>>>', 'Nhà Sách Tiki>Sách tiếng Việt>Sách văn học',
    Array(2000).fill('Sách khác').join('>')]) {
    assert.equal(bookNeedFromBreadcrumb(input), null);
  }
});

test('ưu tiên: đổi thứ tự hai danh mục đã biết -> nhu cầu của đoạn sâu nhất', () => {
  assert.equal(bookNeedFromBreadcrumb('Sách Học Ngoại Ngữ>Sách thiếu nhi'), 'Sách cho bé');
  assert.equal(bookNeedFromBreadcrumb('Tài chính cá nhân>Kinh doanh nhỏ>Chưa có quy tắc'), 'Kinh doanh nhỏ');
});
