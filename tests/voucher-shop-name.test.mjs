import test from 'node:test';
import assert from 'node:assert/strict';
import { voucherShopName } from '../lib/voucher-shop-name.mjs';

const cases = [
  ['ten shop: tieu de mau', '[SHOP X-MALL OFFICIAL FOR BABY]-Giam', 'SHOP X-MALL OFFICIAL FOR BABY'],
  ['ten shop: tieng Viet', '[Cửa hàng Mẹ và Bé] Giảm', 'Cửa hàng Mẹ và Bé'],
  ['khoang trang: nhieu khoang', '[  Shop   Me\tva Be  ]', 'Shop Me va Be'],
  ['ngoac: long nhau', '[Shop [Official] Baby] - sale', 'Shop [Official] Baby'],
  ['ngoac: long hai cap', '[A [B [C]] D]', 'A [B [C]] D'],
  ['ngoac: thieu dong', '[Shop sale', null],
  ['ngoac: ngoac long chua dong', '[Shop [Baby] sale', null],
  ['ngoac: khong co', 'Shop sale', null],
  ['ngoac: khong o dau', 'Sale [Shop]', null],
  ['ngoac: rong', '[] sale', null],
  ['ngoac: chi khoang trang', '[ \t ] sale', null],
  ['dau vao: null', null, null],
  ['do dai: dung 40', `[${'a'.repeat(40)}]`, 'a'.repeat(40)],
  ['do dai: cat tai ranh gioi tu', `[${'a'.repeat(35)} baby shop]`, `${'a'.repeat(35)} baby`],
  ['do dai: khong cat giua tu', `[${'a'.repeat(38)} baby]`, 'a'.repeat(38)],
  ['do dai: tu dau qua dai', `[${'a'.repeat(41)} shop]`, null],
];

for (const [label, input, expected] of cases) {
  test(`${label} -> ${String(expected)}`, () => {
    assert.equal(voucherShopName(input), expected);
  });
}
