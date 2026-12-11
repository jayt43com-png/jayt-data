import test from 'node:test';
import assert from 'node:assert/strict';
import {chonMon, hetMua, SHOP_DUYET} from '../scripts/shopee-shop-ma-deals.mjs';

const now = Date.parse('2026-12-12T03:00:00Z');
const row = (o = {}) => ({shop_id: '199282415', product_id: '322_1234567', name: 'Bao Lì Xì Tết 2027 cao cấp hình Ông Thần Tài', price: 40000, discount: 45,
  url: 'https://shopee.vn/product/199282415/1234567', image: 'https://down-vn.img.susercontent.com/file/abc', update_time: '12-12-2026T09:00:00', cate: 'Nhà cửa', ...o});

test('chỉ shop được duyệt (Lá Tre); Vũ Gia bị loại', () => {
  assert.deepEqual(Object.keys(SHOP_DUYET), ['199282415']);
  assert.ok(chonMon(row(), now));
  assert.equal(chonMon(row({shop_id: '125656249', url: 'https://shopee.vn/product/125656249/1234567'}), now), null);
});
test('giảm dưới 30% hoặc trên 59% bị loại (cùng luật gom-deal)', () => {
  assert.equal(chonMon(row({discount: 20}), now), null);
  assert.equal(chonMon(row({discount: 70}), now), null);
});
test('shop lấy từ url khi feed để trống shop_id', () => {
  assert.equal(chonMon(row({shop_id: ''}), now)?.shop_id, '199282415');
});
test('hạn mùa: Noel rút sau 25/12, còn lại sau Tết', () => {
  assert.equal(hetMua('Decal Trang Trí Noel 2025'), '2026-12-25T16:59:59.000Z');
  assert.equal(hetMua('Bao Lì Xì Tết 2027'), '2027-02-11T16:59:59.000Z');
  assert.equal(chonMon(row({name: 'Decal Trang Trí Noel dán kính'}), Date.parse('2026-12-26T00:00:00Z')), null);
});
test('món ghi het_mua và shop_name', () => {
  const d = chonMon(row(), now);
  assert.equal(d.het_mua, '2027-02-11T16:59:59.000Z');
  assert.equal(d.shop_name, 'Lá Tre Shop 2018');
  assert.equal(d.priceVnd, 40000);
});
