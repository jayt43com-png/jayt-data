import test from 'node:test';
import assert from 'node:assert/strict';
import {dnUuDaiChuoi, dnUuDaiChuoiKhoi} from '../lib/dn-uu-dai-chuoi.mjs';

const hl = (o = {}) => ({id: 'vp:highlands:1', chain_id: 'highlands', chain_name: 'Highlands Coffee', promo_label: 'Mua 1 tặng 1', promo_badge: 'Mua 1 tặng 1 · khách mới · hạn 30/12',
 title: 'Khách mới: mua 1 Trà size L tặng 1 Chanh Đá Xay size M', conditions: 'Đơn tối thiểu 1 ly size L. Lấy mã qua Zalo mini app Highlands rồi xuất trình tại quầy.',
 da_nang_branches: ['74 Bạch Đằng, Hải Châu, Đà Nẵng'], starts_at: '2026-12-01', expires_at: '2026-12-30', source_url: 'https://2ly.vn/highlands-coffee#ma-22', ...o});
const now = Date.parse('2026-12-10T12:00:00Z');

test('Highlands lay ma qua Zalo, con han, co chi nhanh Da Nang -> vao khoi, nut /go JayT', () => {
 const [r] = dnUuDaiChuoi({items: [hl()]}, now);
 assert.equal(r.go, '/go/brand-highlands-zalo'); assert.equal(r.han, '2026-12-30'); assert.equal(r.val, 'Mua 1 tặng 1'); assert.deepEqual(r.chi_nhanh, ['74 Bạch Đằng, Hải Châu, Đà Nẵng']);
});

test('bo: het han, chua bat dau, khong co chi nhanh Da Nang, khong qua Zalo, chuoi khong co trong so, thieu han', () => {
 const bo = [hl({expires_at: '2026-12-09'}), hl({starts_at: '2026-12-11'}), hl({da_nang_branches: []}), hl({conditions: 'Xuất trình tại quầy.'}),
  hl({chain_id: 'quan-la', chain_name: 'Quán lạ'}), hl({expires_at: ''})];
 assert.deepEqual(dnUuDaiChuoi({items: bo}, now), []);
});

test('ngay cuoi cung van hien (han tinh theo ngay Viet Nam)', () => {
 assert.equal(dnUuDaiChuoi({items: [hl({expires_at: '2026-12-10'})]}, Date.parse('2026-12-10T16:00:00Z')).length, 1); // 23:00 giờ VN
 assert.equal(dnUuDaiChuoi({items: [hl({expires_at: '2026-12-10'})]}, Date.parse('2026-12-10T17:30:00Z')).length, 0); // 00:30 ngày 11
});

test('khoi snapshot: luc = generated_at; khong co uu dai thi null', () => {
 const k = dnUuDaiChuoiKhoi({generated_at: '2026-12-10T05:00:00Z', items: [hl()]}, now);
 assert.equal(k.luc, '2026-12-10T05:00:00.000Z'); assert.equal(k.items.length, 1);
 assert.equal(dnUuDaiChuoiKhoi({items: []}, now), null);
});

test('YN-02: chuoi chua co chien dich di qua /go/chuoi-<id> trong so; toi da 3 uu dai moi chuoi; tom tat co loi + han', async () => {
 const { SO_CHUOI, loiNgan } = await import('../lib/dn-uu-dai-chuoi.mjs');
 const gogi = (o = {}) => hl({ id: 'vp:gogi:' + (o.n || 1), chain_id: 'gogi', chain_name: 'GoGi', promo_badge: 'Giảm 50.000đ · thành viên · hạn 31/12', title: 'Giảm 50K/khách khi dùng Buffet Xèo Xèo', conditions: 'Áp dụng giá vé Buffet người lớn.', expires_at: '2026-12-31', ...o });
 const [r] = dnUuDaiChuoi({ items: [gogi()] }, now);
 assert.equal(r.go, '/go/chuoi-gogi'); assert.equal(r.campaign, null); assert.equal(r.tom_tat, 'GoGi bớt 50.000đ, hạn 31/12');
 assert.ok(/^https:\/\//.test(SO_CHUOI.gogi.dich));
 for (const x of Object.values(SO_CHUOI)) assert.ok(x.chi_zalo ? /^\/go\//.test(x.go) : /^https:\/\/[^/?#]+\.[a-z]{2,}(\/|$)/.test(x.dich), x.id);
 assert.equal(dnUuDaiChuoi({ items: [1, 2, 3, 4, 5].map((n) => gogi({ n })) }, now).length, 3);
 assert.equal(loiNgan('Giảm 20%'), 'bớt 20%'); assert.equal(loiNgan('Mua 1 tặng 1'), 'mua 1 tặng 1'); assert.equal(loiNgan('Combo 118.000đ'), null);
});
test('M7 12/12: tom_tat co "cho hoa don tu X"; khong ra so thi de trong', async () => {
 const { tomTat } = await import('../lib/dn-uu-dai-chuoi.mjs');
 assert.equal(tomTat('Katinat', 'Giảm 40K', '2026-12-31', 'Giảm 40K cho đơn từ 120K khi trả bằng thẻ tín dụng VIB', ''), 'Katinat bớt 40.000đ cho hóa đơn từ 120.000đ, hạn 31/12');
 assert.equal(tomTat('Highlands Coffee', 'Giảm 30K', '2026-12-30', 'Giảm 30K cho hoá đơn từ 135K', ''), 'Highlands Coffee bớt 30.000đ cho hóa đơn từ 135.000đ, hạn 30/12');
 assert.equal(tomTat("Domino's Pizza", 'Combo 118.000đ', '2026-12-31', 'Deal Đôi', ''), '');
});

test('12/12: ưu đãi Highlands qua Zalo giữ đủ, không cắt còn 3', () => {
 const ds = [1, 2, 3, 4, 5, 6, 7, 8].map(n => hl({id: 'hl-' + n}));
 assert.equal(dnUuDaiChuoi({items: ds}, now).length, 8);
});

test('S59 DN-01: gio va gia quan hang chi vao khoi khi co link nguon, dung dang, con han', async () => {
 const {gioGiaHang} = await import('../lib/dn-uu-dai-chuoi.mjs');
 const so = (o, het = '2027-02-13') => ({ngay_xem: '2026-12-15', het, items: [{id: 'dominos', gio: [{noi: 'Núi Thành', tu: '10:00', den: '21:30'}], gio_nguon: 'https://dominos.vn/store-locations', gia: 'Pizza từ 165.000đ', gia_nguon: 'https://dominos.vn/product-listing', ...o}]});
 const t = Date.parse('2026-12-15T12:00:00Z');
 assert.equal(gioGiaHang(so({}), t).dominos.gio[0].den, '21:30'); assert.equal(gioGiaHang(so({}), t).dominos.gia, 'Pizza từ 165.000đ');
 assert.equal(gioGiaHang(so({gia_nguon: ''}), t).dominos.gia, undefined);
 assert.equal(gioGiaHang(so({gio_nguon: ''}), t).dominos.gio, undefined);
 assert.equal(gioGiaHang(so({gio: [{noi: 'x', tu: '25:00', den: '9h'}]}), t).dominos.gio, undefined);
 assert.deepEqual(gioGiaHang(so({id: 'quan-la'}), t), {});
 assert.deepEqual(gioGiaHang(so({}, '2026-12-14'), t), {});
 const k = dnUuDaiChuoiKhoi({generated_at: '2026-12-15T05:00:00Z', items: [hl()]}, t);
 assert.equal(Object.values(k.quan).filter(x => x.gio).length, 8); assert.equal(Object.values(k.quan).filter(x => x.gia).length, 6);
});
