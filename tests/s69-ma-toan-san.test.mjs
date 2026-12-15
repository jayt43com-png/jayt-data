// S69 (15/12, TĐH): phạm vi mã đọc đúng, mã Shopee theo ngày, link của mã ngoài gói bấm được.
import test from 'node:test';
import assert from 'node:assert/strict';
import {themPhamVi, phamVi, phamViNhan} from '../lib/ma-pham-vi.mjs';
import {docMaNgay, tien, trangShopee} from '../lib/ma-shopee-ngay.mjs';
import {publishMaKv} from '../scripts/publish-ma-kv.mjs';

const NOW = Date.parse('2026-12-15T03:00:00Z');
const lz = title => ({id: 'lazada:x', platform: 'lazada', title, kind: 'PERCENT', value: 12, max_discount: 100000, min_spend: 400000, scope: 'platform_wide', code: null, status: 'AVAILABLE', expiresAt: '2026-12-17T17:00:00Z', goPath: '/go/snapshot-' + 'a'.repeat(24)});

test('"hoá đơn từ 400K" là đơn tối thiểu, không phải ngành hàng (cả 2 cách bỏ dấu, cả dạng tổ hợp)', () => {
 for (const chu of ['hoá đơn', 'hóa đơn', 'Hoá Đơn', 'hoá đơn'.normalize('NFD')]) {
  const it = lz(`[Sale giữa tháng] Voucher Lazada giảm 12% tối đa 100K ${chu} từ 400K`);
  assert.equal(phamVi(it), 'toan_san', chu); assert.equal(phamViNhan(it), 'dùng mọi shop', chu);
 }
 assert.equal(phamVi(lz('Voucher Lazada giảm 20% hoá mỹ phẩm từ 400K')), 'nganh_hang');
});

test('mã riêng shop thiếu scope thì gắn scope shop; mã khác không bị đổi', () => {
 const r = themPhamVi([{id: 's', platform: 'shopee', title: '[PINKFLASH Official Store]-Giảm 42,000 VNĐ', terms: 'Chỉ áp cho shop này.', code: 'PINKNH000'}, lz('Voucher Lazada giảm 12% tối đa 100K đơn từ 400K')]);
 assert.equal(r.items.find(i => i.id === 's').scope, 'shop');
 assert.equal(r.items.find(i => i.id === 'lazada:x').scope, 'platform_wide');
});

test('voucher Lazada theo chương trình phải lưu trong app, không ghi tự áp; nguồn ghi rõ tự áp thì giữ', () => {
 const a = {id: 'a', platform: 'lazada', kind: 'AUTO_APPLY', scope: 'platform_wide', title: 'Voucher Lazada giảm 50K đơn từ 249K mua nhiều giảm sâu', code: null};
 const [x] = themPhamVi([a]).items; assert.equal(x.loai_nhap, 'luu_trong_app'); assert.doesNotMatch(x.pham_vi_nhan, /tự áp/);
 const [y] = themPhamVi([{...a, terms: 'Tự động áp dụng khi thanh toán'}]).items; assert.equal(y.loai_nhap, 'tu_ap');
});

const T = 'https://s.shopee.vn/an_redir?origin_link=https%3A%2F%2Fshopee.vn%2Fm%2F15-sale%23123&utm_medium=affiliates&affiliate_id=999';
const trang = (ngay = '15.12') => `<h2>79+ Mã Shopee Ngày ${ngay}</h2><p>🔥 Mã ShopeeVIP lưu banner: <a href="${T}">x</a></p><p>► 9H: Mã giảm 25% tối đa 200K đơn từ 0Đ áp gần toàn sàn Shopee</p>
<p>🔥 MÃ 50% SHOPEE: <a href="${T}">x</a></p><p>► 9H,12H: Mã giảm 50% tối đa 1,2 triệu đơn từ 500K áp <b>gần toàn sàn</b> Shopee (mã back lượt)</p>
<p>🔴 MÃ HÀNG VIỆT: <a href="${T}">x</a></p><p>► 9H: Mã giảm 28% tối đa 50k đơn từ 100k</p><p>► Mã giảm 30% đơn từ 100k</p>
<p>🔴 MÃ NHẬP TAY:</p><p>► Mã <a href="https://s.shopee.vn/an_redir?affiliate_id=1">AFFDMA</a> giảm 49k đơn từ 239k. List áp dụng: <a href="https://s.shopee.vn/an_redir?origin_link=https%3A%2F%2Fshopee.vn%2Fsearch%3FpromotionId%3D15%26signature%3Dab%26mmp_pid%3Dan_1">y</a></p><p>Danh mục</p><p>► Mã giảm 90% tối đa 90k đơn từ 90k</p>`;

test('mã ngày: đủ số mới lấy, bỏ ShopeeVIP, hạn cuối ngày, phạm vi đúng như nguồn, link chỉ của JayT', () => {
 const r = docMaNgay(trang(), {now: NOW});
 assert.deepEqual(r.offers.map(o => o.item.title), ['Voucher Shopee giảm 50% tối đa 1.200.000đ đơn từ 500.000đ', 'Voucher Shopee giảm 28% tối đa 50.000đ đơn từ 100.000đ', 'Mã Shopee AFFDMA giảm 49.000đ đơn từ 239.000đ']);
 assert.equal(r.bo.SHOPEE_VIP, 1); assert.equal(r.bo.THIEU_SO, 1);
 const [gan, , ma] = r.offers;
 assert.equal(gan.item.expiresAt, '2026-12-15T16:59:59.000Z');
 const [pv] = themPhamVi([gan.item]).items;
 assert.equal(pv.pham_vi, 'chuong_trinh'); assert.match(pv.pham_vi_nhan, /gần toàn sàn/); assert.doesNotMatch(JSON.stringify(pv), /dùng mọi shop/i); assert.equal(pv.loai_nhap, 'luu_trong_app'); assert.equal(pv.gan_toan_san, true);
 assert.equal(ma.item.code, 'AFFDMA'); assert.equal(ma.route.destination_url, 'https://shopee.vn/search?promotionId=15&signature=ab');
 for (const o of r.offers) { assert.ok(o.route.aff_link.startsWith('https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=')); assert.doesNotMatch(decodeURIComponent(o.route.aff_link), /affiliate_id|utm_|mmp_pid/); }
});
test('mã ngày: mục của ngày khác hoặc trang đổi cấu trúc thì không lấy gì', () => {
 assert.equal(docMaNgay(trang('14.12'), {now: NOW}).ly_do, 'MUC_KHONG_PHAI_HOM_NAY');
 assert.equal(docMaNgay('<p>x</p>', {now: NOW}).ly_do, 'KHONG_THAY_MUC_NGAY');
});
test('đọc tiền và trang đích', () => {
 assert.equal(tien('1', 'tr', '2'), 1200000); assert.equal(tien('1,2', 'triệu'), 1200000); assert.equal(tien('0', 'Đ'), 0); assert.equal(tien('500', 'K'), 500000);
 assert.equal(trangShopee('https://evil.vn/?origin_link=https://shopee.vn/a'), null); assert.equal(trangShopee('https://s.shopee.vn/an_redir?origin_link=http%3A%2F%2Fevil.vn'), null);
});

test('ghi ma:shopee: thêm mã ngày kèm link và bảng tra /go; nguồn lỗi thì giữ mã ngày cũ còn hạn', async () => {
 const shop = {...lz('[A]-Giảm 10,000'), id: 'shopee:1', platform: 'shopee', code: 'A1'}, bundle = {snapshot: {shelves: [{id: 'vouchers-shopee', items: [shop]}]}, routes: [{goPath: shop.goPath, aff_link: 'x'}]};
 let luu = null; const query = async (sql, p) => { if (/^INSERT INTO jayt_kv/.test(sql)) luu = {key: p[0], payload: p[1]}; return {results: /FROM jayt_kv WHERE key IN/.test(sql) && luu ? [luu] : []}; };
 const go = []; const ghiGo = async (q, rows) => { go.push(...rows); return rows.length; };
 await publishMaKv(bundle, {query, now: NOW, only: ['shopee'], maNgay: docMaNgay(trang(), {now: NOW}), ghiGo});
 let p = JSON.parse(luu.payload); assert.equal(p.count, 4); assert.equal(go.length, 3, 'mỗi link một dòng'); assert.ok(p.items.every(i => p.routes.some(r => r.goPath === i.goPath)));
 await publishMaKv(bundle, {query, now: NOW + 3600000, only: ['shopee'], maNgay: {offers: [], loi: true}, ghiGo});
 assert.equal(JSON.parse(luu.payload).count, 4);
 await publishMaKv(bundle, {query, now: NOW + 15 * 3600000, only: ['shopee'], maNgay: {offers: [], loi: true}, ghiGo});
 assert.equal(JSON.parse(luu.payload)?.count, 4, 'rơi quá nửa thì cổng cũ giữ dòng, trang tự bỏ mã quá hạn');
});