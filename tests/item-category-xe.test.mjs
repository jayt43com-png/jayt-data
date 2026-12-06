import test from 'node:test'; import assert from 'node:assert/strict';
import { classifyItemCategory } from '../lib/item-category.mjs';
test('đồ xe đạp shop gắn mã nhà cửa: không thành Gia dụng', () => {
  const r = classifyItemCategory('Bộ Công Cụ Xả Bơm Phanh Dầu Xe Đạp EZmtb', '10100539');
  assert.equal(r.category, 'Xe & phụ tùng');
});
test('đồ gia dụng thật giữ nguyên, xe đẩy em bé không bị nhận là xe', () => {
  assert.equal(classifyItemCategory('Nồi chiên không dầu 5L', 'home').category === 'Xe & phụ tùng', false);
  assert.notEqual(classifyItemCategory('Xe đẩy em bé gấp gọn', 'home').category, 'Xe & phụ tùng');
});
test('sách nói về xe đạp vẫn là Sách', () => {
  assert.equal(classifyItemCategory('Hành trình xe đạp xuyên Việt', null, 'book').category, 'Sách');
});
import { isNicheAccessory } from '../lib/hero-pick.mjs';
test('dụng cụ xả phanh xe đạp là món ngách (không lên Hero)', () => {
  assert.equal(isNicheAccessory({ title: 'Bộ Công Cụ Xả Bơm Phanh Dầu Xe Đạp EZmtb' }), true);
  assert.equal(isNicheAccessory({ title: 'Tai nghe Bluetooth JBL Tune 520BT' }), false);
});
