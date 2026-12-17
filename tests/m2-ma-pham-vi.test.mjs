import test from 'node:test';
import assert from 'node:assert/strict';
import {themPhamVi, phamVi, moTa, giamChoGio, cachNhap, tuTieuDe} from '../lib/ma-pham-vi.mjs';
import {meoConHan, hetHanLuc} from '../lib/meo-san-ma.mjs';

const shop = {id: 's1', platform: 'shopee', title: '[Orico Official Mall.VN]-Giảm 200,000 VNĐ cho đơn tối thiểu 300,000 VNĐ', code: 'ORICGWJV', scope: 'shop', shop_id: '315066846', shop_name: 'Orico Official Mall.VN', min_spend: 300000, kind: 'AMOUNT', value: 200000, discount_vnd: 200000, goPath: '/go/a'};
const toanSan = {id: 't1', platform: 'tiktokshop', title: 'Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ', scope: 'platform_wide', kind: 'PERCENT', value: 30, max_discount: 120000, min_spend: 100000, code: null, goPath: '/go/b'};
const flash = {id: 't2', platform: 'tiktokshop', title: '[12.12 Sale] Khuyến mãi TikTok Shop giảm đến 90% flash sale to chốt năm', scope: 'platform_wide', kind: 'PERCENT', value: 90, kenh: 'flash', code: null, goPath: '/go/c'};
const fs1 = {id: 'f1', platform: 'shopee', title: 'Freeship', kind: 'FREESHIP', scope: 'platform_wide', code: 'FSV-505453823524864', max_discount: 20000, min_spend: 45000, goPath: '/go/f1'};
const fs2 = {id: 'f2', platform: 'shopee', title: 'Freeship', kind: 'FREESHIP', scope: 'platform_wide', code: 'FSV-395349433270272', max_discount: 15000, min_spend: 30000, goPath: '/go/f2'};

test('pham vi: rieng shop / toan san / chuong trinh / freeship', () => {
 assert.equal(phamVi(shop), 'rieng_shop');
 assert.equal(phamVi(toanSan), 'toan_san');
 assert.equal(phamVi(flash), 'chuong_trinh');
 assert.equal(phamVi(fs1), 'freeship');
});

test('mo ta chi tu truong nguon, ghi ro pham vi', () => {
 assert.equal(moTa(toanSan), 'Giảm 30% tối đa 120.000đ · đơn từ 100.000đ · dùng mọi shop');
 assert.equal(moTa(shop), 'Giảm 200.000đ · đơn từ 300.000đ · chỉ shop Orico Official Mall.VN');
 assert.match(moTa(flash), /Flash Sale trên TikTok/);
});

test('thu tu: toan san/freeship truoc, rieng shop sau; flash khong co ma xuong sau', () => {
 const r = themPhamVi([shop, flash, toanSan, fs1]);
 assert.deepEqual(r.items.map(x => x.id), ['t1', 'f1', 't2', 's1']);
 assert.deepEqual(r.items.map(x => x.rank), [1, 2, 3, 4]);
});

test('loi nhat cho gio: tach dung moi shop va rieng shop, co nhan pham vi; % khong tran thi khong hua', () => {
 // 17/12 B7: ô "dùng mọi shop" chỉ nhận mã toàn sàn có căn cứ (ở đây: máy xác nhận).
 const r = themPhamVi([shop, {...toanSan, may_xac_nhan: true}, flash]);
 const g300 = r.loi_nhat_gio.find(g => g.gio === 300000);
 assert.equal(g300.dung_moi_shop.nhan, '−90.000đ · TikTok · dùng mọi shop');
 assert.equal(g300.rieng_shop.nhan, '−200.000đ · Shopee · chỉ shop Orico Official Mall.VN');
 assert.equal(giamChoGio({kind: 'PERCENT', value: 90}, 300000), 0);
});

test('(5) id voucher FSV khong vao o ma, luu trong app qua /go', () => {
 assert.deepEqual(cachNhap(fs1), {loai_nhap: 'luu_trong_app', code: null, ma_chep: null, voucher_id: 'FSV-505453823524864', link_luu: '/go/f1'});
 assert.equal(cachNhap(shop).ma_chep, 'ORICGWJV');
});

test('(6) don_tu la dieu kien that, doc ca tu tieu de khi thieu min_spend', () => {
 const r = themPhamVi([toanSan, {id: 'l1', platform: 'lazada', title: '[12.12 Sale] Voucher Lazada giảm 12% lên đến 500K đơn hàng từ 1 Triệu', kind: 'PERCENT', value: 12, scope: 'platform_wide'}]);
 assert.equal(r.items.find(x => x.id === 't1').don_tu, 100000);
 const l1 = r.items.find(x => x.id === 'l1');
 assert.equal(l1.don_tu, 1000000); assert.equal(l1.giam_toi_da, 500000); assert.equal(l1.pham_vi, 'toan_san');
 assert.equal(tuTieuDe({title: 'Voucher Lazada giảm 14% đơn hàng tiêu dùng từ 200K'}).mon, 'tiêu dùng');
});

test('(8) freeship cung san gom mot nhom', () => {
 const r = themPhamVi([fs1, fs2, shop]);
 assert.deepEqual(r.nhom_freeship, {so_ma: 2, don_tu_thap_nhat: 30000, giam_toi_da_cao_nhat: 20000, ids: ['f1', 'f2']});
 assert.ok(r.items.filter(x => x.pham_vi === 'freeship').every(x => x.nhom === 'freeship'));
});

test('ma rieng shop gan sang mon cung shop_id', () => {
 const r = themPhamVi([shop], {deals: [{shop_id: 315066846, goPath: '/go/d1', title: 'Cap Orico'}, {shop_id: 1, goPath: '/go/x'}]});
 assert.deepEqual(r.items[0].mon_cua_shop, [{goPath: '/go/d1', title: 'Cap Orico'}]);
 assert.equal(r.gan_mon_shop, 1);
});

test('(7) meo het han tu an dung gio (cuoi ngay gio VN)', () => {
 assert.equal(hetHanLuc('2026-12-11'), '2026-12-11T23:59:59.999+07:00');
 const list = [{id: 'a', expires_at: '2026-12-11'}, {id: 'b', expires_at: '2026-12-12'}, {id: 'c'}];
 assert.deepEqual(meoConHan(list, Date.parse('2026-12-11T16:59:59Z')).map(m => m.id), ['a', 'b', 'c']);
 assert.deepEqual(meoConHan(list, Date.parse('2026-12-11T17:00:00Z')).map(m => m.id), ['b', 'c']);
});
