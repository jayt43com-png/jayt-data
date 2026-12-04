// 04/12 TĐH: cleanProductTitle tách chữ dính "sạchHàng" nhưng không được bẻ đơn vị và tên hãng viết hoa giữa chữ (20000mAh, iPhone, AirPods, MacBook).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanProductTitle } from '../lib/hero-pick.mjs';

test('dương: chữ thường dính chữ hoa của từ kế vẫn được tách', () => {
 assert.equal(cleanProductTitle('Khăn lau đa năng làm sạchHàng Mới Về'), 'Khăn lau đa năng làm sạch Hàng Mới Về');
 assert.equal(cleanProductTitle('Ốp lưng điệnThoại chống sốc'), 'Ốp lưng điện Thoại chống sốc');
});

test('âm: đơn vị và tên hãng viết hoa giữa chữ giữ nguyên', () => {
 assert.equal(cleanProductTitle('Sạc dự phòng 20000mAh Gutek GT229 sạc nhanh 22,5w'), 'Sạc dự phòng 20000mAh Gutek GT229 sạc nhanh 22,5w');
 assert.equal(cleanProductTitle('Pin 10000 mAh mini'), 'Pin 10000 mAh mini');
 assert.equal(cleanProductTitle('Ốp lưng iPhone 15 Pro Max trong suốt'), 'Ốp lưng iPhone 15 Pro Max trong suốt');
 assert.equal(cleanProductTitle('Tai nghe AirPods Pro 2 chính hãng'), 'Tai nghe AirPods Pro 2 chính hãng');
 assert.equal(cleanProductTitle('Túi chống sốc MacBook Air M2 13 inch'), 'Túi chống sốc MacBook Air M2 13 inch');
 assert.equal(cleanProductTitle('Máy đọc sách eBook Kindle Paperwhite'), 'Máy đọc sách eBook Kindle Paperwhite');
});

test('biên: hậu tố danh mục dính vẫn bị cắt; chuỗi rỗng/không phải chuỗi trả rỗng', () => {
 assert.equal(cleanProductTitle('Bộ cọ vệ sinh tai nghe 3 trong 1 tiện lợi làm sạchPhụ Kiện Điện Thoại'), 'Bộ cọ vệ sinh tai nghe 3 trong 1 tiện lợi làm sạch');
 assert.equal(cleanProductTitle(''), '');
 assert.equal(cleanProductTitle(null), '');
});
