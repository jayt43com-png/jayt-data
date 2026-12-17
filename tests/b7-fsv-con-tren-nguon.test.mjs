import test from 'node:test';
import assert from 'node:assert/strict';
import {fsvConTrenNguon, hanConTrenNguon} from '../lib/fsv-con-tren-nguon.mjs';
import {freeshipDatNoiBat} from '../lib/can-cu-cheo.mjs';
import {themPhamVi} from '../lib/ma-pham-vi.mjs';

// 17/12 TĐH B7: FSV AccessTrade (hạn giả 2038) chỉ đạt khi lượt đọc AccessTrade <= 3 giờ còn thấy mã; không bao giờ ra năm 2038.
const NOW = Date.now();
const BAT = {bat: true};
const rec = (extra = {}) => ({id: '395347604684800', code: 'FSV-395347604684800', merchant: 'shopee', title: 'Đơn hàng từ 45K', description: 'Áp dụng cho shop có Freeship Xtra. HSD 18/01/2038', minimum_spend: 45000, discount_value: 15000, max_value: null, scope: 'toan_san', shop_id: null, expiry_known: false, expires_at: null, observed_at: new Date(NOW - 3600e3).toISOString(), affiliate_url: 'https://go.isclix.com/deep_link/1?url=https%3A%2F%2Fshopee.vn%2Fx', source_url: 'https://shopee.vn/x', ...extra});

test('dương: lượt đọc AccessTrade 1 giờ trước còn thấy mã -> vào gói, hạn kiểu còn trên nguồn', () => {
  const r = fsvConTrenNguon([rec()], NOW, BAT);
  assert.equal(r.length, 1);
  assert.equal(r[0].han_kieu, 'con_tren_nguon');
  assert.equal(r[0].expires_at, null);
});

test('biên: lượt đọc cũ hơn 3 giờ thì không; đúng 3 giờ vẫn đạt', () => {
  assert.equal(fsvConTrenNguon([rec({observed_at: new Date(NOW - 3 * 3600e3 - 60e3).toISOString()})], NOW, BAT).length, 0);
  assert.equal(fsvConTrenNguon([rec({observed_at: new Date(NOW - 3 * 3600e3 + 60e3).toISOString()})], NOW, BAT).length, 1);
});

test('âm: mất khỏi nguồn (lượt đọc không còn mã) thì không có gì', () => {
  assert.deepEqual(fsvConTrenNguon([], NOW, BAT), []);
  assert.deepEqual(fsvConTrenNguon(undefined, NOW, BAT), []);
});

test('âm: chỉ FSV hạn giả của AccessTrade; mã câu lạc bộ, mã shop, mã có hạn thật, thiếu link, thiếu đơn tối thiểu thì không', () => {
  for (const x of [{code: 'SHOPEE50K'}, {title: 'Shopee Home Club'}, {title: 'Thành viên mới Beauty Club'}, {shop_id: '123', scope: 'shop'}, {expiry_known: true}, {affiliate_url: null}, {minimum_spend: null}])
    assert.equal(fsvConTrenNguon([rec(x)], NOW, BAT).length, 0, JSON.stringify(x));
});

test('chuỗi 2038 không bao giờ ra gói', () => {
  const r = fsvConTrenNguon([rec({title: 'Đơn hàng từ 45K đến 2038'})], NOW, BAT);
  const h = hanConTrenNguon(r[0].observed_at);
  assert.doesNotMatch(JSON.stringify({...r[0], ...h}), /2038/);
  assert.equal(h.han_that, false);
  assert.equal(h.han_kieu, 'con_tren_nguon');
});

const mon = (extra = {}) => ({id: 'shopee:fsv', platform: 'shopee', code: 'FSV-395347604684800', title: 'Đơn hàng từ 45K', kind: 'FREESHIP', min_spend: 45000, max_discount: 15000, status: 'AVAILABLE', source: {label: 'shopee.vn'}, terms: 'Mã vận chuyển Shopee giảm tối đa 15.000đ cho đơn từ 45.000đ. Áp dụng cho shop có Freeship Xtra.', ...hanConTrenNguon(new Date(NOW - 3600e3).toISOString()), ...extra});

test('ô nổi bật: freeship còn trên nguồn nhóm chính thức đạt; nguồn tổng hợp, lượt đọc cũ, không có hạn kiểu thì không', () => {
  assert.equal(freeshipDatNoiBat(mon(), NOW), true);
  assert.equal(freeshipDatNoiBat(mon({source: {label: 'iprice.vn (tổng hợp)'}}), NOW), false);
  assert.equal(freeshipDatNoiBat(mon({xem_lai_luc: new Date(NOW - 4 * 3600e3).toISOString()}), NOW), false);
  assert.equal(freeshipDatNoiBat(mon({han_kieu: undefined}), NOW), false);
  const r = themPhamVi([mon()]);
  assert.equal(r.toan_san.loai_dau, 'freeship');
  assert.equal(r.toan_san.nhan_dau, 'Freeship đơn từ 45.000đ');
  assert.equal(r.items[0].pham_vi_nhan, 'áp ở shop có Freeship Xtra trên Shopee');
  assert.doesNotMatch(JSON.stringify(r), /mọi shop|2038/);
});

test('CỜ TẮT (mặc định): 0 mã FSV vào gói dù lượt đọc mới', () => {
  assert.equal(process.env.JAYT_FSV_CON_TREN_NGUON === '1', false, 'môi trường test không được bật cờ');
  assert.deepEqual(fsvConTrenNguon([rec()], NOW), []);
  assert.deepEqual(fsvConTrenNguon([rec()], NOW, {bat: false}), []);
});
