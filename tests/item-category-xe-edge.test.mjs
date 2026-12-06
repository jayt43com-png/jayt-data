import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyItemCategory } from '../lib/item-category.mjs';
import { isNicheAccessory } from '../lib/hero-pick.mjs';

test('phụ tùng và đồ xe thật vẫn vào Xe & phụ tùng', () => {
 assert.equal(classifyItemCategory('Bộ Công Cụ Xả Bơm Phanh Dầu Xe Đạp EZmtb', '10100539').category, 'Xe & phụ tùng');
 assert.equal(classifyItemCategory('Má phanh đĩa xe máy Honda', 'home').category, 'Xe & phụ tùng');
 assert.equal(classifyItemCategory('Bạt phủ ô tô 3 lớp chống nắng', 'home').category, 'Xe & phụ tùng');
});

test('không bắt nhầm chuỗi con của ô tô như lô tô, phô tô, Cô Tô', () => {
 assert.notEqual(classifyItemCategory('Bộ lô tô 16 tờ truyền thống', 'home').category, 'Xe & phụ tùng');
 assert.notEqual(classifyItemCategory('Giấy in phô tô A4 Double A', null).category, 'Xe & phụ tùng');
 assert.notEqual(classifyItemCategory('Mực khô Cô Tô loại 1', null).category, 'Xe & phụ tùng');
});

test('không kéo nhầm gia dụng, thời trang, đồ chơi, xe đẩy, xe đạp tập vào Xe & phụ tùng', () => {
 const nonVehicleTitles = [
  'Nồi chiên không dầu 5L',
  'Xe đẩy em bé gấp gọn',
  'Áo mưa cánh dơi đi xe máy',
  'Gối tựa lưng văn phòng ô tô cao su non',
  'Máy hút bụi cầm tay mini gia đình ô tô',
  'Đồ chơi xe ô tô điều khiển từ xa cho bé',
  'Xe đạp tập thể dục tại nhà'
 ];
 for (const title of nonVehicleTitles) {
  assert.notEqual(classifyItemCategory(title, 'home').category, 'Xe & phụ tùng', title);
 }
});

test('sách về xe không bị nhận thành Xe & phụ tùng kể cả khi thiếu kind book', () => {
 assert.equal(classifyItemCategory('Hành trình xe đạp xuyên Việt', null, 'book').category, 'Sách');
 assert.notEqual(classifyItemCategory('Sách kỹ thuật sửa chữa phanh xe đạp', null).category, 'Xe & phụ tùng');
 assert.notEqual(classifyItemCategory('Hành trình xe đạp xuyên Việt', 'Sách').category, 'Xe & phụ tùng');
});

test('dữ liệu thiếu không gây lỗi', () => {
 assert.doesNotThrow(() => classifyItemCategory(null));
 assert.doesNotThrow(() => classifyItemCategory(undefined, null, ''));
 assert.equal(isNicheAccessory(null), false);
 assert.equal(isNicheAccessory({}), false);
});

test('isNicheAccessory bắt đúng dụng cụ sửa xe và không bắt nhầm xem hoặc xe đẩy', () => {
 assert.equal(isNicheAccessory({ title: 'Bộ Công Cụ Xả Bơm Phanh Dầu Xe Đạp EZmtb' }), true);
 assert.equal(isNicheAccessory({ title: 'Dụng cụ tháo lắp xích xe đạp' }), true);
 assert.equal(isNicheAccessory({ title: 'Bộ dụng cụ sửa chữa gia đình - xem chi tiết' }), false);
 assert.equal(isNicheAccessory({ title: 'Dụng cụ tháo ốc cho xe đẩy em bé' }), false);
 assert.equal(isNicheAccessory({ title: 'Tai nghe Bluetooth JBL Tune 520BT' }), false);
});
