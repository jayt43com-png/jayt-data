// S70 (15/12 M2): radar mã khung giờ. Mẫu HTML thật: t.me/s/magiamgiashopee (TĐH lưu 14:05 15/12), t.me/s/hoisanma1 bài 287694, lịch bloggiamgia.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {docTelegram, bocBai, gopMa, docLich, bocLich, soCuaDong, gioDauDong, phamViCua, hanKhung, thanhMa, trangDich, AFF} from '../lib/radar-ma.mjs';
import {ghepPayload, chayRadar} from '../scripts/radar-ma.mjs';

const fx = f => readFileSync(new URL('./fixtures/radar/' + f, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-15T07:40:00Z'); // 14:40 VN
const tatCa = () => {
 const tho = [];
 for (const b of docTelegram(fx('magiamgiashopee-1512.html'))) tho.push(...bocBai(b, {id: 'tg-magiamgiashopee', label: 't.me/magiamgiashopee', san: 'shopee'}).ma);
 for (const b of docTelegram(fx('hoisanma1-1512.html'))) tho.push(...bocBai(b, {id: 'tg-hoisanma1', label: 't.me/hoisanma1', san: 'shopee'}).ma);
 return tho;
};
const tim = (ds, san, kind, value, max, min) => ds.filter(c => c.san === san && c.kind === kind && c.value === value && c.max === max && c.min === min);

test('mỗi dòng giữ số của chính nó; một dòng nhiều bộ số tách ra', () => {
 assert.deepEqual(soCuaDong('9h, 12h: Giảm 50% max 1,2tr/500k'), [{kind: 'PERCENT', value: 50, max: 1200000, min: 500000}]);
 assert.deepEqual(soCuaDong('Giảm 25% max 2tr áp đơn từ 2tr'), [{kind: 'PERCENT', value: 25, max: 2000000, min: 2000000}]);
 assert.deepEqual(soCuaDong('Mã 30% max 500/500, 150K/0đ, 50K/0đ').map(x => [x.max, x.min]), [[500000, 500000], [150000, 0], [50000, 0]]);
 assert.deepEqual(soCuaDong('AFFDTAY giảm 70k đơn từ 350k'), [{kind: 'AMOUNT', value: 70000, max: 70000, min: 350000}]);
 assert.deepEqual(soCuaDong('Mã Live 30%, max 70k'), [], 'thiếu đơn tối thiểu -> không nhận');
 assert.deepEqual(soCuaDong('Hoàn 5%'), []);
 assert.deepEqual(gioDauDong('9h, 12h, 15h, 18h, 21h: Giảm 25%'), [9, 12, 15, 18, 21]);
 assert.deepEqual(gioDauDong('15H: Back mã SVIP'), [15]);
});

test('phạm vi nói thật: VIP, Xtra, lọc tài khoản, shop mới không bao giờ là toàn sàn', () => {
 assert.equal(phamViCua('2. Shopee VIP:', 'Giảm 25% max 200k/0đ').loai, 'vip');
 assert.equal(phamViCua('4. Voucher Xtra:', 'Giảm 25% max 100k/100k').loai, 'xtra');
 assert.equal(phamViCua('7. Mã Áp Toàn Sàn (back, lọc acc)', '12h: Giảm 50% max 500k từ 200k').loai, 'loc_tai_khoan');
 assert.equal(phamViCua('8. Shop Mới:', 'Giảm 30% max 200k/200k').loai, 'shop_moi');
 assert.equal(phamViCua('1. Mã Áp Toàn Sàn:', 'Giảm 25% max 50k/99k').loai, 'toan_san');
 assert.equal(phamViCua('', 'Mã 30% max 500/500').loai, 'chuong_trinh', 'không nói phạm vi -> không gắn toàn sàn');
 assert.equal(phamViCua('', 'Mã Live 50%, max 70k'), null);
 const vip = phamViCua('2. Shopee VIP:', 'Giảm 50% max 500k/0đ (chỉ áp thời trang, đời sống, tiêu dùng)');
 assert.match(vip.ghi, /ShopeeVIP.*chỉ áp thời trang/);
});

test('mẫu thật: mã toàn sàn 30% tối đa 100.000đ đơn 0đ có mã chữ, 2 kênh cùng ghi, còn hạn lúc 14:40', () => {
 const g = gopMa(tatCa(), {now: NOW});
 const c = tim(g, 'shopee', 'PERCENT', 30, 100000, 0);
 assert.equal(c.length, 1);
 assert.equal(c[0].pham_vi, 'toan_san');
 assert.equal(c[0].code, 'SHOPEESALE1512');
 assert.equal(c[0].so_nguon, 2);
 assert.ok(c[0].het > NOW);
 const big = tim(g, 'shopee', 'PERCENT', 50, 1200000, 500000)[0];
 assert.equal(big.pham_vi, 'toan_san');
 assert.deepEqual(big.gio, [9, 12, 15, 18, 21]);
 for (const x of g.filter(x => /ShopeeVIP|Xtra|lọc tài khoản|shop mới/.test(x.pham_vi_ghi || ''))) assert.notEqual(x.pham_vi, 'toan_san');
 assert.equal(tim(g, 'shopee', 'PERCENT', 25, 200000, 0)[0].pham_vi, 'vip');
 assert.equal(tim(g, 'shopee', 'PERCENT', 25, 200000, 0)[0].so_nguon, 2);
 assert.ok(g.some(x => x.san === 'lazada'), 'mục Lazada trong bài hoisanma1');
});

test('mã chỉ sống trong ngày của bài: hết khung cuối thì ẩn, mã đợt cũ không vào', () => {
 const tho = tatCa();
 assert.ok(tho.some(x => x.ngay === '2026-12-15'));
 const toi = gopMa(tho, {now: Date.parse('2026-12-15T14:30:00Z')}); // 21:30 VN
 assert.equal(tim(toi, 'shopee', 'PERCENT', 30, 300000, 0).length, 0, 'mã 17h hết lúc 18h');
 assert.equal(tim(toi, 'shopee', 'PERCENT', 50, 1200000, 500000).length, 1, 'mã khung 21h còn');
 assert.equal(gopMa(tho, {now: Date.parse('2026-12-16T03:00:00Z')}).length, 0, 'sang ngày sau không còn mã của bài 15/12');
 const n = {y: 2026, m: 12, d: 15};
 assert.equal(new Date(hanKhung(n, [12, 15])).toISOString(), '2026-12-15T11:00:00.000Z');
 assert.equal(new Date(hanKhung(n, [21])).toISOString(), '2026-12-15T16:59:59.000Z');
});

test('lịch săn sale: đọc JSON nhúng, mã VIP giữ là VIP, giờ theo startAt', () => {
 const ev = docLich(fx('lich-bloggiamgia-1512.txt'));
 assert.ok(ev.length >= 5);
 const r = bocLich(ev, {id: 'lich-bloggiamgia'});
 assert.ok(r.ma.length >= 1);
 assert.ok(r.ma.every(x => x.pham_vi === 'vip' || x.pham_vi !== 'toan_san'));
});

test('link: không dùng link rút gọn của họ; trang đích bọc link JayT', () => {
 assert.deepEqual(trangDich('https://shopee.vn/m/ma-giam-gia?evcode=ABC&utm_source=an_1&mmp_pid=an_99'), {san: 'shopee', url: 'https://shopee.vn/m/ma-giam-gia?evcode=ABC'});
 assert.equal(trangDich('https://tuicheck.co/91aw4l'), null);
 const g = gopMa(tatCa(), {now: NOW});
 const c = tim(g, 'shopee', 'PERCENT', 30, 100000, 0)[0];
 const {item, route} = thanhMa(c, {dich: {san: 'shopee', url: 'https://shopee.vn/search?keyword=x'}, now: NOW});
 assert.ok(route.aff_link.startsWith(AFF.shopee));
 assert.ok(!/s\.shopee\.vn|tuicheck/.test(route.aff_link + route.destination_url));
 assert.equal(item.scope, 'platform_wide');
 assert.equal(item.so_nguon, 2);
 assert.ok(item.doc_luc && item.radar && item.ma_ngay);
 const c25 = tim(g, 'shopee', 'PERCENT', 25, 100000, 150000)[0];
 assert.equal(thanhMa(c25, {dich: {san: 'shopee', url: 'https://shopee.vn/search?keyword=SHOPEESSSN01'}, now: NOW}).item.code, 'SHOPEESSSN01', 'mã trong ô tìm kiếm');
 assert.equal(thanhMa(c25, {dich: {san: 'shopee', url: 'https://shopee.vn/search?keyword=ao%20khoac'}, now: NOW}).item.code, null);
 const lz = thanhMa(g.find(x => x.san === 'lazada'), {dich: null, now: NOW});
 assert.ok(lz.route.aff_link.startsWith(AFF.lazada));
});

test('ghép payload: chỉ thay mã radar, giữ mã khác; magiamgia "gần toàn sàn" hạ phạm vi, không nâng', () => {
 const g = gopMa(tatCa(), {now: NOW});
 const moi = g.filter(x => x.san === 'shopee').map(c => thanhMa(c, {now: NOW}));
 const giu = {id: 'shopee:shop-1', platform: 'shopee', code: 'SHOPX', scope: 'shop', kind: 'AMOUNT', value: 10000, min_spend: 0, goPath: '/go/a', status: 'AVAILABLE'};
 const cuRadar = {id: 'shopee:radar-old', platform: 'shopee', radar: true, ma_ngay: true, kind: 'PERCENT', value: 10, max_discount: 10000, min_spend: 0, goPath: '/go/b', status: 'AVAILABLE', expiresAt: '2026-12-15T16:00:00Z'};
 const ngay = {id: 'shopee:ngay-1', platform: 'shopee', ma_ngay: true, kind: 'PERCENT', value: 50, max_discount: 1200000, min_spend: 500000, gan_toan_san: true, pham_vi_ghi: 'gần toàn sàn Shopee, một số món không áp', scope: 'chuong_trinh', goPath: '/go/c', status: 'AVAILABLE', expiresAt: '2026-12-15T16:59:59Z'};
 const {payload, radar, nhap_magiamgia} = ghepPayload({items: [giu, cuRadar, ngay], routes: [{goPath: '/go/a'}, {goPath: '/go/b'}, {goPath: '/go/c'}]}, moi, {now: NOW});
 assert.ok(payload.items.some(i => i.id === 'shopee:shop-1'));
 assert.ok(!payload.items.some(i => i.id === 'shopee:radar-old'), 'mã radar lượt trước được thay');
 assert.equal(nhap_magiamgia, 1);
 const big = radar.find(i => i.value === 50 && i.max_discount === 1200000);
 assert.equal(big.gan_toan_san, true);
 assert.equal(big.scope, 'chuong_trinh');
 assert.equal(big.so_nguon, 2);
 assert.ok(payload.routes.every(r => payload.items.some(i => i.goPath === r.goPath)));
 assert.ok(radar.length > 20);
 // magiamgia đọc trực tiếp (không nằm trong khóa) cũng hạ phạm vi
 const tt = ghepPayload({items: [giu], routes: []}, moi, {now: NOW, ngay: [ngay]});
 assert.equal(tt.radar.find(i => i.value === 50 && i.max_discount === 1200000).gan_toan_san, true);
 assert.equal(tt.nhap_magiamgia, 1);
 // nguồn lỗi -> giữ mã radar cũ còn hạn
 const lo = ghepPayload({items: [giu, cuRadar], routes: []}, [], {now: NOW, giuCu: true});
 assert.ok(lo.payload.items.some(i => i.id === 'shopee:radar-old'));
});

test('chayRadar: nguồn cũ 48 giờ hoặc HTTP lỗi -> báo lỗi; vẫn ghi phần đọc được; D1 1 câu đọc', async () => {
 const pages = {'https://t.me/s/a': fx('magiamgiashopee-1512.html'), 'https://t.me/s/b': null};
 const fetchImpl = async (u, o) => {
  if (o?.redirect === 'manual' && /s\.shopee\.vn/.test(u)) return {status: 302, headers: {get: () => 'https://shopee.vn/m/ma-giam-gia?evcode=Z&mmp_pid=an_1'}, body: null};
  const h = pages[u];
  return h ? {status: 200, text: async () => h} : {status: 404, text: async () => ''};
 };
 const sql = [];
 const query = async (q, a) => { sql.push(q); if (/^SELECT/.test(q)) return {results: [{key: 'ma:shopee', payload: JSON.stringify({items: [], routes: []})}]}; return {results: []}; };
 const r = await chayRadar({sources: [{id: 'a', url: 'https://t.me/s/a', san: 'shopee'}, {id: 'b', url: 'https://t.me/s/b', san: 'shopee'}], query, now: NOW, fetchImpl});
 assert.equal(r.nguon.b.loi, 'HTTP_404');
 assert.equal(r.nguon.a.ok, true);
 assert.ok(r.ghi['ma:shopee'].radar > 10);
 assert.ok(r.ghi['ma:shopee'].toan_san >= 3);
 assert.equal(sql.filter(q => /^SELECT/.test(q)).length, 1);
 const cu = await chayRadar({sources: [{id: 'a', url: 'https://t.me/s/a', san: 'shopee'}], query, now: Date.parse('2026-12-18T07:00:00Z'), fetchImpl});
 assert.equal(cu.nguon.a.loi, 'KHONG_BAI_MOI_48H');
});

test('TĐH 15/12: "Áp list" -> không dùng mọi shop; mã toàn sàn một nguồn một bài thì ẩn', () => {
 const g = gopMa(tatCa(), {now: NOW});
 for (const v of [25, 22]) { const c = tim(g, 'shopee', 'PERCENT', v, 50000, 99000)[0]; assert.equal(c.pham_vi, 'danh_sach'); assert.match(c.pham_vi_ghi, /danh sách/); }
 assert.equal(tim(g, 'shopee', 'PERCENT', 30, 300000, 0).length, 0, '30% tối đa 300k 17h: 1 nguồn, 1 bài');
 assert.equal(tim(g, 'shopee', 'PERCENT', 30, 100000, 0)[0].pham_vi, 'toan_san', 'mã VIP cùng % cùng giờ không làm ẩn mã toàn sàn');
});

test('TĐH 15/12: mã TikTok phạm vi chương trình/Flash Sale không giữ scope platform_wide', async () => {
 const {themPhamVi} = await import('../lib/ma-pham-vi.mjs');
 const [it] = themPhamVi([{id: 'tiktokshop:1', platform: 'tiktokshop', title: 'Flash Sale giảm 10% tối đa 50K', scope: 'platform_wide', kind: 'PERCENT', value: 10, max_discount: 50000, min_spend: 0}]).items;
 if (it.pham_vi === 'chuong_trinh') assert.equal(it.scope, 'chuong_trinh');
 else assert.equal(it.pham_vi, 'toan_san');
});

test('Chủ tịch 15/12: bài nhắc lại không ghi giờ theo hạn khung của bài trước (mã 17h ẩn lúc 18h)', () => {
 const bai = (id, at, dong) => bocBai({id, at, dong: [dong], text: dong}, {id: 'k', san: 'shopee'}).ma;
 const D = '2026-12-15T', L1 = '🔥 17h: Mã mới giảm 30% max 300k/0đ áp toàn sàn.', L2 = '🔥 Bào lẹ mã mới 30% max 300k/0đ áp toàn sàn.';
 const b1 = bai('k/1', D + '09:29:25.000Z', L1), b2 = bai('k/2', D + '10:00:09.000Z', L2);
 const han = (ds, now) => tim(gopMa(ds, {now: Date.parse(D + now)}), 'shopee', 'PERCENT', 30, 300000, 0)[0]?.het;
 assert.equal(han([...b1, ...b2], '10:30:00Z'), Date.parse(D + '11:00:00Z'));
 assert.equal(han([...b2, ...b1], '10:30:00Z'), Date.parse(D + '11:00:00Z'), 'không phụ thuộc thứ tự đọc');
 assert.equal(han([...b1, ...b2], '11:00:01Z'), undefined, 'sau 18h phải ẩn');
 assert.equal(han([...b1, ...bai('k/3', D + '12:10:00.000Z', L2)], '12:20:00Z'), Date.parse(D + '14:00:00Z'), 'nhắc lại lúc 19:10 -> hết khung 21h');
 assert.equal(han([...b2, ...bai('k/4', D + '10:05:00.000Z', L2)], '10:30:00Z'), Date.parse(D + '16:59:59Z'), 'không bài nào ghi giờ -> hết ngày');
});
