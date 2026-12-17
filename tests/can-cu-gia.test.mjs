// 16/12 M2 (TĐH duyệt): mã chưa đủ căn cứ không được in thành giá sau mã; món và mã vẫn giữ.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {duCanCuGia, chanGiaChuaChac} from '../lib/can-cu-gia.mjs';
import {matchItemCoupons} from '../lib/item-coupon-matcher.mjs';
import {chonMaChoMon} from '../lib/chon-ma.mjs';
const now = Date.parse('2026-12-16T06:00:00Z'), gio = '2026-12-16T05:30:00Z', han = '2026-12-31T05:00:00Z';
const ma = x => ({status: 'AVAILABLE', expiresAt: han, goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa', scope: 'platform_wide', pham_vi: 'toan_san', min_known: true, min_spend: 0, ...x, source: {checkedAt: gio, goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa', ...(x.source || {})}});
const mon = (platform, priceVnd = 2000000, x = {}) => ({id: platform + ':1', platform, title: 'Nồi cơm điện', status: 'AVAILABLE', priceVnd, ...x});
const opt = {now, includeAutoApply: true, includeFreeship: true};
const VPBANK = ma({id: 'lazada:vp', platform: 'lazada', title: 'Giảm 200K đơn Lazada từ 1,5TR ngày đôi và 15, 25 thẻ VPBank', terms: 'Giảm 200K đơn Lazada từ 1,5TR ngày đôi và 15, 25 thẻ VPBank.', kind: 'AMOUNT', discount_vnd: 200000, value: 200000, min_spend: 1500000});
const MUA_NHIEU = ma({id: 'lazada:mn', platform: 'lazada', title: 'Voucher Lazada giảm 50K đơn từ 249K mua nhiều giảm sâu', terms: 'Voucher Lazada giảm 50K đơn từ 249K mua nhiều giảm sâu.', kind: 'AMOUNT', discount_vnd: 50000, value: 50000, min_spend: 249000});
const giong = (c, m, label) => {
  const x = {...c, source: {...c.source, label}};
  const r = matchItemCoupons(m, [x], opt);
  assert.equal(r.best_coupon, null); assert.equal(r.price_after_coupon, null);
  assert.equal(chonMaChoMon({...m, best_coupon: null}, [x], now).chon, null);
  return r;
};
test('mã theo thẻ VPBank không bị ghép như mã mọi khách, kể cả nguồn là lazada.vn', () => {
  for (const l of ['dealngon.vn', 'lazada.vn']) giong(VPBANK, mon('lazada'), l);
});
test('mã "mua nhiều giảm sâu" không trừ vào giá một món, kể cả nguồn là lazada.vn', () => {
  for (const l of ['iprice.vn', 'lazada.vn']) { const r = giong(MUA_NHIEU, mon('lazada'), l); assert.equal(r.coupons_applicable[0]?.chua_xac_nhan, true, 'mã vẫn liệt kê'); }
});
test('7311250K và voucher Lazada từ trang tổng hợp: giữ trong danh sách, không sinh giá', () => {
  const sp = ma({id: 'shopee:platform-7311250k', platform: 'shopee', code: '7311250K', title: 'Mã Shopee 7311250K giảm 30% tối đa 50.000đ đơn từ 0đ', terms: 'giảm 30% tối đa 50.000đ', kind: 'PERCENT', value: 30, max_discount: 50000});
  const r = giong(sp, mon('shopee', 90000), 'bloggiamgia.vn (tổng hợp)');
  assert.deepEqual(r.coupons_applicable.map(c => [c.code, c.chua_xac_nhan]), [['7311250K', true]]);
  giong(ma({id: 'lazada:m', platform: 'lazada', title: 'Voucher Lazada Max giảm 6% tối đa 10K cho đơn từ 80K', terms: 'giảm 6% tối đa 10K', kind: 'PERCENT', value: 6, max_discount: 10000, min_spend: 80000}), mon('lazada', 100000), 'iprice.vn');
});
test('mã đủ căn cứ thắng mã giảm nhiều hơn nhưng chưa chắc; mã shop chính thức vẫn sinh giá', () => {
  const tot = ma({id: 'shopee:s', platform: 'shopee', code: '12CHA291', title: 'Mã shop', terms: 'Chỉ áp tại gian hàng A. Đơn tối thiểu 30.000đ.', scope: 'shop', pham_vi: 'rieng_shop', shop_id: '9', kind: 'AMOUNT', discount_vnd: 5000, value: 5000, min_spend: 30000, source: {label: 'shopee.vn'}});
  const yeu = ma({id: 'shopee:y', platform: 'shopee', code: 'YEU12345', title: 'Giảm 30% tối đa 50.000đ', terms: 'x', kind: 'PERCENT', value: 30, max_discount: 50000, source: {label: 'iprice.vn'}});
  const r = matchItemCoupons(mon('shopee', 90000, {shop_id: '9'}), [yeu, tot], opt);
  assert.equal(r.best_coupon.code, '12CHA291'); assert.equal(r.price_after_coupon, 85000);
  assert.deepEqual(r.coupons_applicable.map(c => c.code), ['12CHA291', 'YEU12345']);
  assert.equal(chonMaChoMon(mon('shopee', 90000, {shop_id: '9'}), [yeu, tot], now).chon.code, '12CHA291');
});
test('mã toàn sàn không ghi nguồn không được coi là nguồn sàn', () => {
  assert.equal(duCanCuGia({platform: 'shopee', scope: 'platform_wide', code: 'X'}), false);
  // 17/12 TĐH B7: hai kênh Telegram là CÙNG một nhóm nguồn -> không đủ; cần 2 nhóm khác nhau khớp đủ 5 trường (so_nhom_nguon).
  assert.equal(duCanCuGia({platform: 'shopee', scope: 'platform_wide', so_nguon: 2, source: {label: 't.me/a, t.me/b'}}), false);
  assert.equal(duCanCuGia({platform: 'shopee', scope: 'platform_wide', so_nhom_nguon: 2, source: {label: 't.me/a'}}), true);
  assert.equal(duCanCuGia({platform: 'tiki', scope: 'shop', source: 'tiki-promotion-rules'}), true);
});
test('lưới cuối: bỏ giá chưa chắc, giữ món, giữ mã', () => {
  const s = {shelves: [{id: 'deals', items: [
    {...mon('lazada'), price_after_coupon: 1, final_price_view: {}, coupon_scope: 'toàn sàn', best_coupon: {voucher_id: 'l', platform: 'lazada', scope: 'platform_wide', source: {label: 'iprice.vn'}}, coupons_applicable: [{voucher_id: 'l'}]},
    {...mon('tiki'), price_after_coupon: 2, final_price_view: {}, best_coupon: {voucher_id: 'tiki:rule-1', platform: 'tiki', scope: 'shop', source: {label: 'tiki.vn'}}}]}]};
  assert.deepEqual(chanGiaChuaChac(s), {lazada: {giu: 0, chan: 1}, tiki: {giu: 1, chan: 0}});
  const [a, b] = s.shelves[0].items;
  assert.ok(!('best_coupon' in a) && !('price_after_coupon' in a) && !('final_price_view' in a) && a.priceVnd === 2000000);
  assert.deepEqual(a.coupons_applicable, [{voucher_id: 'l', chua_xac_nhan: true, du_can_cu: false}]);
  assert.equal(b.price_after_coupon, 2); assert.equal(b.best_coupon.du_can_cu, true);
});
