import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDistrict } from '../lib/district-normalize.mjs';

const cases = [
  ['tên: Hải Châu có dấu -> Hải Châu', 'Hải Châu', 'Hải Châu'],
  ['tên: Hai Chau không dấu -> Hải Châu', 'Hai Chau', 'Hải Châu'],
  ['tên: Thanh Khe -> Thanh Khê', 'Thanh Khe', 'Thanh Khê'],
  ['tên: Son Tra -> Sơn Trà', 'Son Tra', 'Sơn Trà'],
  ['tên: Ngu Hanh Son -> Ngũ Hành Sơn', 'Ngu Hanh Son', 'Ngũ Hành Sơn'],
  ['tên: Lien Chieu -> Liên Chiểu', 'Lien Chieu', 'Liên Chiểu'],
  ['tên: Cam Le -> Cẩm Lệ', 'Cam Le', 'Cẩm Lệ'],
  ['tên: Hoa Vang -> Hòa Vang', 'Hoa Vang', 'Hòa Vang'],
  ['tên: Hoang Sa -> Hoàng Sa', 'Hoang Sa', 'Hoàng Sa'],
  ['chữ hoa: sƠn TrÀ -> Sơn Trà', 'sƠn TrÀ', 'Sơn Trà'],
  ['chữ hoa: HOA VANG -> Hòa Vang', 'HOA VANG', 'Hòa Vang'],
  ['tiền tố: Quận Hải Châu -> Hải Châu', 'Quận Hải Châu', 'Hải Châu'],
  ['tiền tố: quan Thanh Khe -> Thanh Khê', 'quan Thanh Khe', 'Thanh Khê'],
  ['tiền tố: Huyện Hòa Vang -> Hòa Vang', 'Huyện Hòa Vang', 'Hòa Vang'],
  ['tiền tố: Q. Sơn Trà -> Sơn Trà', 'Q. Sơn Trà', 'Sơn Trà'],
  ['tiền tố: q.Hai Chau -> Hải Châu', 'q.Hai Chau', 'Hải Châu'],
  ['khoảng trắng: hai đầu -> tên chuẩn', '  Hải Châu  ', 'Hải Châu'],
  ['tên lạ: Đống Đa -> null', 'Đống Đa', null],
  ['tên lạ: tên chứa thêm địa chỉ -> null', 'Hải Châu, Đà Nẵng', null],
  ['tiền tố: chỉ Quận -> null', 'Quận', null],
  ['đầu vào: chuỗi rỗng -> null', '', null],
  ['đầu vào: null -> null', null, null],
  ['đầu vào: số -> null', 0, null],
  ['dấu tổ hợp: Hải Châu -> Hải Châu', 'Hải Châu', 'Hải Châu'],
];

for (const [name, input, expected] of cases) {
  test(name, () => assert.equal(normalizeDistrict(input), expected));
}
