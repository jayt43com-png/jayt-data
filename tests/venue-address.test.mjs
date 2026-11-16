import test from 'node:test';
import assert from 'node:assert/strict';
import { venueAddress } from '../lib/venue-address.mjs';

test('địa chỉ: đủ thẻ OSM -> đúng thứ tự và dấu', () => {
  assert.equal(venueAddress({ 'addr:housenumber': '46', 'addr:street': 'Trần Phú', 'addr:suburb': 'Hải Châu 1', 'addr:district': 'Hải Châu', 'addr:city': 'Đà Nẵng' }), 'Số 46 Trần Phú, Hải Châu 1, Hải Châu, Đà Nẵng');
});
test('địa chỉ: thiếu đường -> null', () => {
  assert.equal(venueAddress({ 'addr:housenumber': '46', 'addr:city': 'Đà Nẵng' }), null);
});
test('địa chỉ: chỉ có đường -> giữ nguyên đường', () => {
  assert.equal(venueAddress({ 'addr:street': 'Trần Phú' }), 'Trần Phú');
});
test('địa chỉ: Nominatim bổ sung trường thiếu -> đúng thứ tự', () => {
  assert.equal(venueAddress({ 'addr:housenumber': '46' }, { address: { road: 'Trần Phú', suburb: 'Hải Châu 1', city_district: 'Hải Châu' } }), 'Số 46 Trần Phú, Hải Châu 1, Hải Châu');
});
test('địa chỉ: thẻ OSM ưu tiên hơn đảo ngược -> không trộn cùng cấp', () => {
  assert.equal(venueAddress({ 'addr:street': 'Lê Lợi', 'addr:district': 'Hải Châu' }, { road: 'Trần Phú', city_district: 'Sơn Trà' }), 'Lê Lợi, Hải Châu');
});
test('địa chỉ: thành phố trùng quận -> không lặp', () => {
  assert.equal(venueAddress({ 'addr:street': 'Đường A', 'addr:district': 'Đà Nẵng', 'addr:city': 'đà nẵng' }), 'Đường A, Đà Nẵng');
});
test('địa chỉ: chuỗi trắng và đầu vào rỗng -> null', () => {
  assert.equal(venueAddress({ 'addr:street': '  ' }, { address: { road: ' ' } }), null);
  assert.equal(venueAddress(null, null), null);
});
test('địa chỉ: khoảng trắng và số nhà có chữ -> giữ giá trị', () => {
  assert.equal(venueAddress({ 'addr:housenumber': ' 46A/2 ', 'addr:street': ' Trần Phú ', 'addr:district': ' Hải Châu ' }), 'Số 46A/2 Trần Phú, Hải Châu');
});
test('địa chỉ: giá trị không phải chuỗi -> bỏ qua', () => {
  assert.equal(venueAddress({ 'addr:street': 123 }, { road: 'Bạch Đằng', suburb: [], city_district: {} }), 'Bạch Đằng');
});
test('địa chỉ: thành phố được cung cấp một lần -> không tự thêm', () => {
  assert.equal(venueAddress({ 'addr:street': 'Bạch Đằng', 'addr:city': 'Đà Nẵng' }), 'Bạch Đằng, Đà Nẵng');
  assert.equal(venueAddress({ 'addr:street': 'Bạch Đằng' }), 'Bạch Đằng');
});
