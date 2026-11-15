import test from 'node:test';
import assert from 'node:assert/strict';
import { unitPrice } from '../lib/unit-price.mjs';

const cases = [
  ['gam: 500g', 'Gạo 500g', 225000, { per: '100g', priceVnd: 45000, label: '45.000đ / 100 g' }],
  ['gam: làm tròn lên', 'Bột 300 g', 10000, { per: '100g', priceVnd: 4000, label: '4.000đ / 100 g' }],
  ['gam: đúng bậc nghìn', 'Bột 100g', 1000, { per: '100g', priceVnd: 1000, label: '1.000đ / 100 g' }],
  ['kilogam: dấu phẩy', 'Gạo 1,5 kg', 45000, { per: '1kg', priceVnd: 30000, label: '30.000đ / 1 kg' }],
  ['kilogam: dấu chấm', 'Gạo 0.5kg', 12000, { per: '1kg', priceVnd: 24000, label: '24.000đ / 1 kg' }],
  ['mililit: 330ml', 'Nước 330ml', 10000, { per: '100ml', priceVnd: 4000, label: '4.000đ / 100 ml' }],
  ['lít: không dấu', 'Dầu 2 lit', 50000, { per: '1l', priceVnd: 25000, label: '25.000đ / 1 l' }],
  ['lít: có dấu', 'Nước 2 lít', 51000, { per: '1l', priceVnd: 26000, label: '26.000đ / 1 l' }],
  ['lít: viết tắt', 'Nước 1L', 9000, { per: '1l', priceVnd: 9000, label: '9.000đ / 1 l' }],
  ['không rõ: tên thường', 'Gạo ngon', 10000, null],
  ['không rõ: combo nhân', 'Combo 3 x 500g', 10000, null],
  ['không rõ: combo nhân sau đơn vị', 'Combo 500g x 3', 10000, null],
  ['không rõ: dấu nhân', '3×500g', 10000, null],
  ['không rõ: hai lượng', '500g và 1kg', 10000, null],
  ['không rõ: khoảng', '500-700g', 10000, null],
  ['không rõ: đơn vị trong chữ', '500gram', 10000, null],
  ['không rõ: số không', 'Gạo 0g', 10000, null],
  ['giá: số không', 'Gạo 500g', 0, null],
  ['giá: không hữu hạn', 'Gạo 500g', Infinity, null],
  ['giá: thiếu', 'Gạo 500g', undefined, null],
  ['tên: thiếu', null, 10000, null],
  ['không rõ: nhiều lượng giống nhau', '500g + 500g', 10000, null],
  ['không rõ: số sai định dạng', '1,2,3kg', 10000, null],
];
for (const [name, title, price, expected] of cases) {
  test(`${name} -> ${expected === null ? 'null' : 'đơn giá'}`, () => assert.deepEqual(unitPrice(title, price), expected));
}
