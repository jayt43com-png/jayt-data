// Soát chéo 496e9593: bổ sung ca có dấu, tên hãng/mẫu máy phổ biến, biên đầu chuỗi. Dùng includes để không phụ thuộc các bước làm sạch khác.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanProductTitle } from '../lib/hero-pick.mjs';

test('dương: chữ Việt có dấu viết thường dính chữ hoa được tách', () => {
 const a = cleanProductTitle('Áo khoác chínhHãng mùa đông');
 assert.ok(a.includes('chính Hãng'), a);
 const b = cleanProductTitle('Tai nghe bảoHành 12 tháng');
 assert.ok(b.includes('bảo Hành'), b);
});

test('dương biên: từ dính nằm ngay đầu chuỗi vẫn được tách', () => {
 const out = cleanProductTitle('sạchHàng Mới Về');
 assert.ok(out.startsWith('sạch Hàng'), out);
});

test('âm: tên hãng, mẫu máy, đơn vị phổ biến không bị bẻ', () => {
 const cases = [
  ['Điện thoại eSIM 2 SIM', 'eSIM'],
  ['Ốp lưng iPad Air 5', 'iPad Air'],
  ['Túi chống sốc MacBook Pro 14', 'MacBook Pro'],
  ['Máy chạy ColorOS 14 mượt', 'ColorOS'],
  ['Điện thoại realme C55 8GB', 'realme C55'],
  ['Điện thoại vivo Y36 128GB', 'vivo Y36'],
  ['Điện thoại OPPO Reno 8 Pro', 'OPPO Reno'],
  ['Ốp Samsung Galaxy S24 Ultra', 'Galaxy S24'],
  ['Bộ phát Wi-Fi 6 AX3000', 'Wi-Fi 6'],
  ['Thẻ nhớ 128GB tốc độ cao', '128GB'],
  ['Pin sạc 20000mAh nhỏ gọn', '20000mAh'],
 ];
 for (const [raw, keep] of cases) {
  const out = cleanProductTitle(raw);
  assert.ok(out.includes(keep), `${raw} -> ${out}`);
 }
});

test('biên: không phải chuỗi trả rỗng', () => {
 assert.equal(cleanProductTitle(undefined), '');
 assert.equal(cleanProductTitle(null), '');
 assert.equal(cleanProductTitle(''), '');
});
