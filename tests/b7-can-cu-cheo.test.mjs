import test from 'node:test';
import assert from 'node:assert/strict';
import {nhomNguon, khoaKhop, khop, danhCanCuCheo, freeshipDatNoiBat, tenKhoa} from '../lib/can-cu-cheo.mjs';
import {themPhamVi, xepNoiBat, tomToanSan} from '../lib/ma-pham-vi.mjs';
import {duCanCu} from '../lib/can-cu-gia.mjs';

// 17/12 TĐH B7 việc 2: căn cứ = 2 NHÓM nguồn khác nhau khớp đủ 5 trường (mã/tên, mức giảm, đơn tối thiểu, hạn cùng ngày, phạm vi).
const NGAY = d => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const HAN = `${NGAY(2)}T16:59:59.000Z`; // còn hạn khi chạy test
const ma = (id, label, extra = {}) => ({id, platform: 'lazada', title: 'Voucher Lazada Max giảm 10% tối đa 75K đơn từ 250K', kind: 'PERCENT', value: 10, max_discount: 75000, min_spend: 250000, scope: 'platform_wide', status: 'AVAILABLE', expiresAt: HAN, source: {label}, ...extra});

test('nhóm nguồn: Telegram, tổng hợp, chính thức; Telegram dẫn về trang tổng hợp tính là tổng hợp', () => {
  assert.equal(nhomNguon({source: {label: 't.me/hoisanma1'}}), 'telegram');
  assert.equal(nhomNguon({source: {label: 't.me/hoisanma1', url: 'https://iprice.vn/ma-giam-gia/lazada/'}}), 'tong_hop');
  assert.equal(nhomNguon({source: {label: 'iprice.vn'}}), 'tong_hop');
  assert.equal(nhomNguon({source: {label: 'bloggiamgia.vn (tổng hợp)'}}), 'tong_hop');
  assert.equal(nhomNguon({source: {label: 'dealngon.vn'}}), 'tong_hop');
  assert.equal(nhomNguon({source: {label: 'shopee.vn'}}), 'chinh_thuc');
  assert.equal(nhomNguon({source: {label: 'vpbank.com.vn'}}), null);
});

test('dương: Telegram + trang tổng hợp khớp đủ 5 trường thì có căn cứ, đứng ô nổi bật', () => {
  const a = ma('a', 't.me/hoisanma1'), b = ma('b', 'iprice.vn', {title: 'Voucher Lazada MAX giảm 10% tối đa 75.000đ cho đơn từ 250.000đ'});
  assert.equal(danhCanCuCheo([a, b]), 2);
  assert.deepEqual(a.can_cu_cheo.nhom, ['telegram', 'tong_hop']);
  assert.equal(a.so_nhom_nguon, 2);
  const r = themPhamVi([ma('a', 't.me/hoisanma1'), ma('b', 'iprice.vn')]);
  assert.ok(r.items.every(i => i.dat_noi_bat === true));
  assert.equal(r.toan_san.loai_dau, 'giam');
  assert.match(r.items[0].pham_vi_nhan, /mọi shop/);
});

test('âm: hai trang tổng hợp chép nhau không đạt', () => {
  const a = ma('a', 'iprice.vn'), b = ma('b', 'bloggiamgia.vn (tổng hợp)');
  assert.equal(danhCanCuCheo([a, b]), 0);
  assert.equal(duCanCu(a), false);
  assert.equal(themPhamVi([a, b]).items.some(i => i.dat_noi_bat), false);
});

test('âm: so_nguon 2 từ hai trang tổng hợp không còn đủ căn cứ', () => {
  assert.equal(duCanCu({...ma('a', 'iprice.vn'), so_nguon: 2}), false);
});

test('biên: lệch hạn một ngày thì không đạt', () => {
  const a = ma('a', 't.me/hoisanma1'), b = ma('b', 'iprice.vn', {expiresAt: `${NGAY(3)}T16:59:59.000Z`});
  assert.equal(danhCanCuCheo([a, b]), 0);
});

test('biên: hạn cùng ngày giờ VN (khác giờ) vẫn khớp; khác đơn tối thiểu, mức giảm, phạm vi thì không', () => {
  assert.equal(danhCanCuCheo([ma('a', 't.me/x'), ma('b', 'iprice.vn', {expiresAt: `${NGAY(2)}T10:00:00.000Z`})]), 2);
  assert.equal(danhCanCuCheo([ma('a', 't.me/x'), ma('b', 'iprice.vn', {min_spend: 200000})]), 0);
  assert.equal(danhCanCuCheo([ma('a', 't.me/x'), ma('b', 'iprice.vn', {max_discount: 50000})]), 0);
  assert.equal(danhCanCuCheo([ma('a', 't.me/x'), ma('b', 'iprice.vn', {scope: 'category', title: 'Voucher Lazada giảm 10% tối đa 75K đơn từ 250K cho Điện thoại'})]), 0);
});

test('mã chữ khác nhau thì không khớp; không mã thì so tên voucher', () => {
  assert.equal(danhCanCuCheo([ma('a', 't.me/x', {code: 'LAZ10'}), ma('b', 'iprice.vn', {code: 'LAZ11'})]), 0);
  assert.equal(danhCanCuCheo([ma('a', 't.me/x', {code: 'LAZ10'}), ma('b', 'iprice.vn', {code: 'laz10'})]), 2);
  assert.equal(danhCanCuCheo([ma('a', 't.me/x'), ma('b', 'iprice.vn', {title: 'Voucher Lazada Bách Hóa giảm 10% tối đa 75K đơn từ 250K'})]), 0);
  assert.equal(tenKhoa({title: 'Voucher Lazada Max giảm 10% tối đa 75K'}), 'max');
});

test('thiếu hạn, hạn giả 2038, thiếu đơn tối thiểu thì không đủ trường để khớp', () => {
  assert.equal(khoaKhop(ma('a', 't.me/x', {expiresAt: null})), null);
  assert.equal(khoaKhop(ma('a', 't.me/x', {expiresAt: '2038-01-18T00:00:00Z'})), null);
  assert.equal(khoaKhop(ma('a', 't.me/x', {min_spend: null})), null);
  assert.equal(khop(null, khoaKhop(ma('b', 'iprice.vn'))), false);
});

test('vòng sau mất cặp thì gỡ căn cứ cũ', () => {
  const a = ma('a', 't.me/x'); danhCanCuCheo([a, ma('b', 'iprice.vn')]);
  assert.equal(a.so_nhom_nguon, 2);
  danhCanCuCheo([a]);
  assert.equal(a.so_nhom_nguon, undefined);
});

const fsv = (extra = {}) => ({id: 'f', platform: 'shopee', code: 'FSV-395347604684800', title: 'Mã Freeship Shopee đơn từ 45K (giảm tối đa 15K phí ship)', kind: 'FREESHIP', scope: 'freeship', min_spend: 45000, max_discount: 15000, status: 'AVAILABLE', expiresAt: `${NGAY(10)}T16:59:59.000Z`, source: {label: 'shopee.vn'}, ...extra});
test('freeship nguồn chính thức, có hạn thật: đứng ô khi không có mã giảm có căn cứ; nhãn đúng loại', () => {
  assert.equal(freeshipDatNoiBat(fsv(), Date.now()), true);
  const r = themPhamVi([fsv(), ma('a', 'iprice.vn')]);
  assert.equal(r.toan_san.loai_dau, 'freeship');
  assert.equal(r.toan_san.dau_id, 'f');
  assert.equal(r.toan_san.nhan_dau, 'Freeship đơn từ 45.000đ');
  assert.doesNotMatch(r.toan_san.nhan_dau, /giảm|Lợi nhất/i);
  assert.equal(r.loi_nhat_gio.some(g => g.dung_moi_shop?.id === 'f'), false);
});

test('freeship âm: câu lạc bộ, thành viên mới, hạn giả, nguồn tổng hợp, hết hạn', () => {
  assert.equal(freeshipDatNoiBat(fsv({title: 'Shopee Home Club freeship'}), Date.now()), false);
  assert.equal(freeshipDatNoiBat(fsv({title: 'Thành viên mới Beauty Club'}), Date.now()), false);
  assert.equal(freeshipDatNoiBat(fsv({title: 'Shopee Mart - Siêu thị cuối tuần'}), Date.now()), false);
  assert.equal(freeshipDatNoiBat(fsv({expiresAt: '2038-01-18T00:00:00Z'}), Date.now()), false);
  assert.equal(freeshipDatNoiBat(fsv({expiresAt: null}), Date.now()), false);
  assert.equal(freeshipDatNoiBat(fsv({source: {label: 'iprice.vn (tổng hợp)'}}), Date.now()), false);
  assert.equal(freeshipDatNoiBat(fsv({expiresAt: new Date(Date.now() - 3600e3).toISOString()}), Date.now()), false);
});

test('thứ hạng: mã giảm có căn cứ trước, freeship sau; freeship Xtra ghi đúng phạm vi nguồn', () => {
  const r = themPhamVi([fsv(), ma('a', 't.me/x', {platform: 'shopee'}), ma('b', 'iprice.vn', {platform: 'shopee'})]);
  assert.deepEqual(r.items.slice(0, 3).map(i => i.id), ['a', 'b', 'f']);
  assert.equal(r.toan_san.loai_dau, 'giam');
  assert.equal(r.toan_san.nhan_dau, null);
  const x = xepNoiBat([{...fsv(), dat_noi_bat: true, pham_vi: 'freeship'}, {...ma('a', 'x'), dat_noi_bat: true, pham_vi: 'toan_san'}]);
  assert.equal(x[0].id, 'a');
  assert.equal(themPhamVi([fsv({terms: 'Áp dụng cho shop có Freeship Xtra'})]).items[0].pham_vi_nhan, 'áp ở shop có Freeship Xtra trên Shopee');
  assert.equal(tomToanSan([]).loai_dau, null);
});
