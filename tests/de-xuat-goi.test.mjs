// 16/12 M1 (luật 24): lời đề xuất vào gói khách; món ghim luôn có trong kệ khi sàn còn bán, không mất món nào.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ghimMon, docShop, ganVaoKe, docDeXuat, docDongGhim} from '../lib/de-xuat-goi.mjs';
import {idsGhim} from '../lib/de-xuat.mjs';
import {giuSanHut} from '../lib/snapshot-write-gate.mjs';
import {keHoachTiktok, tenGhimTiktok, chon} from '../scripts/cau-noi-lazada-tiktok.mjs';

const NOW = Date.parse('2026-12-16T09:00:00Z'), gio = h => new Date(NOW - h * 3600e3).toISOString();
const A = 'tiktokshop:tiktok.com:1', B = 'tiki:tiki.vn:62_2';
const doc = {de_xuat: [{nhu_cau: 'Dầu gội', cho_ai: 'x', vi_sao: 'y', chon: {id: A, platform: 'tiktokshop', title: 'Dầu gội A', gia_luc_soan: 79000}, so_voi: [{id: B, platform: 'tiki', title: 'B', khac: 'z'}]}]};
const dong = (id, platform, them = {}) => ({id, platform, domain: 'x.vn', name: 'Món ' + id, priceVnd: 79000, image: 'https://a/b.jpg', goPath: '/go/snapshot-' + id.length, sourceUrl: 'https://tiki.vn/abc-p55.html?spid=2', giaLuc: gio(3), affiliateUrl: 'https://go.isclix.com/x', route: {aff_link: 'https://go.isclix.com/x'}, ...them});
const snap = () => ({shelves: [{id: 'deals', items: [{id: 'k1', platform: 'shopee', priceVnd: 1, status: 'AVAILABLE'}]}, {id: 'books', items: [{id: 'b'}]}]});

test('món chọn và món so thiếu trong kệ thì được ghim, gắn lời đề xuất và tên shop; kệ không mất món', async () => {
 const s = snap(), rows = [dong(A, 'TikTok', {shop_name: 'Thorakao'}), dong(B, 'Tiki')];
 const g = ghimMon(s, {doc, rows, now: NOW});
 assert.equal(g.them, 2);
 const ke = s.shelves[0].items; assert.equal(ke.length, 3); assert.equal(ke[0].id, 'k1');
 const a = ke.find(x => x.id === A); assert.equal(a.platform, 'tiktokshop'); assert.equal(a.affiliateUrl, undefined); assert.equal(a.source.checkedAt, gio(3));
 const b = ganVaoKe(s, {doc, now: NOW, shop: await docShop({doc, snap: s, rows})});
 assert.equal(b.hien, 1); assert.deepEqual(s.shelves[0].items.find(x => x.id === A).de_xuat.shop, {ten: 'Thorakao', loai: 'shop', nguon: 'shop.tiktok.com'});
 assert.equal(s.shelves[0].items.find(x => x.id === A).de_xuat.so_voi[0].id, B);
});
test('giá quá 24 giờ, món ẩn, món máy kiểm bỏ, món không có ở kho: không ghim, ghi lý do', () => {
 for (const [rows, bo, vi] of [[[dong(A, 'TikTok', {giaLuc: gio(26)})], {}, 'gia_qua_24_gio'], [[dong(A, 'TikTok', {hiddenReason: 'het-hang'})], {}, 'san_het_hoac_tang_gia'], [[dong(A, 'TikTok')], {[A]: 'gia-tang'}, 'san_het_hoac_tang_gia'], [[], {}, 'khong_co_o_kho']]) {
  const s = snap(), g = ghimMon(s, {doc, rows, bo, now: NOW}); assert.equal(g.them, 0); assert.equal(g.loai[A], vi); assert.equal(s.shelves[0].items.length, 1);
 }
});
test('món đang có sẵn và còn hạn thì giữ nguyên', () => {
 const s = snap(), co = {id: A, platform: 'tiktokshop', status: 'AVAILABLE', priceVnd: 70000, goPath: '/go/a', source: {checkedAt: gio(1)}}; s.shelves[0].items.push(co);
 ghimMon(s, {doc, rows: [dong(A, 'TikTok')], now: NOW}); assert.equal(s.shelves[0].items[1], co);
});
test('sàn hụt giữ món cũ thì không mang lời đề xuất cũ', () => {
 const ke = items => ({shelves: [{id: 'deals', items}]}), n = ke([]), cu = ke([{id: A, platform: 'tiktokshop', title: 'Dầu gội', observedAt: gio(2), de_xuat: {vi_sao: 'cũ'}}]);
 giuSanHut(n, cu, {now: NOW}); assert.equal(n.shelves[0].items.length, 1); assert.equal(n.shelves[0].items[0].de_xuat, undefined);
});
test('cầu nối TikTok tìm món ghim trước; món ghim được ghi cả khi sàn đã đủ, kèm tên shop', async () => {
 const ten = tenGhimTiktok(); assert.ok(ten.length >= 5);
 assert.ok(keHoachTiktok({now: NOW, ghim: ['Dầu Gội Hoa Bưởi Thorakao'], dangBay: [{name: 'Món khác cũ hơn', observed_at: gio(9)}]})[0].tk.startsWith('Dầu Gội Hoa Bưởi'));
 const d = id => ({ids: [id], platform: 'TikTok', domain: 'tiktok.com', name: 'Dầu gội hoa bưởi 500ml', category: null, priceVnd: 79000, listingPriceVnd: null, discountRate: null, sourceUrl: 'https://shop.tiktok.com/view/product/1?region=VN&local=en', image: 'https://a/b.jpg', sourceUpdatedAt: gio(0), docLuc: gio(0), shop: 'Thorakao', ban: 1, extra: {}});
 const r = await chon([d(A)], new Map(), {now: NOW, target: 0, ghim: new Set([A])}); assert.equal(r.dong.length, 1); assert.equal(JSON.parse(r.dong[0].payload).shop_name, 'Thorakao');
});
test('tệp đã duyệt: 20 nhu cầu đủ 5 sàn; đọc D1 đúng các món đó theo khóa chính', async () => {
 const t = await docDeXuat(); assert.equal(t.de_xuat.length, 20); assert.equal(new Set(t.de_xuat.map(m => m.chon.platform)).size, 5);
 const sql = []; await docDongGhim(async (s, p) => { sql.push([s, p.length]); return {results: []}; }, idsGhim(t));
 assert.equal(sql.length, 1); assert.match(sql[0][0], /WHERE id IN/); assert.ok(sql[0][1] <= 90);
});
test('bộ dò: đếm nhu cầu khách thấy, thiếu thì nêu tên và lý do', async () => {
 const {soatDeXuat} = await import('../scripts/de-xuat-do.mjs');
 const g = x => ({snapshot: {generatedAt: gio(0), shelves: [{id: 'deals', items: [x]}]}});
 assert.equal(soatDeXuat(g({id: A, de_xuat: {nhu_cau: 'Dầu gội', vi_sao: 'y'}}), doc, [], NOW).hien, 1);
 const r = soatDeXuat(g({id: 'k'}), doc, [{id: A, giaLuc: gio(26)}], NOW); assert.equal(r.hien, 0); assert.match(r.thieu[0].vi, /26 giờ trước; món so không có ở kho/);
});
