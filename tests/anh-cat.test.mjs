// tests/anh-cat.test.mjs (14/12 M2, TĐH F-3): hợp đồng cat() của studio chạy trên node + lọc kho, kế hoạch, trần ghi D1 của job anh-cat.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cat, nho, coKhach, khoBanner, keHoach, keUuTien, xoaVong, bangRong, docBang, ghiKetQua, xoaKhoi, bangGon, sha1, khoaAnh, LUAT, TOI_DA} from '../lib/anh-cat.mjs';
import {readFileSync} from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';
import {chay, docUuTien} from '../scripts/anh-cat.mjs';

// Ảnh RGBA nền trắng; ve(x, y) trả [r,g,b] hoặc null (nền).
function anh(w, h, ve) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = ve(x, y) || [255, 255, 255], i = (y * w + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255; }
  return px;
}
const tron = (cx, cy, r, mau) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r ? mau : null;

test('cat dương: món tròn đỏ trên nền trắng -> ok, cắt sát món, nền trong suốt, sang trong 0..1', () => {
  const k = cat(anh(100, 100, tron(50, 50, 30, [200, 30, 30])), 100, 100, {});
  assert.equal(k.ok, true);
  assert.ok(k.w >= 59 && k.w <= 62 && k.h >= 59 && k.h <= 62, `${k.w}x${k.h}`);
  assert.equal(k.px.length, k.w * k.h * 4);
  assert.equal(k.px[3], 0, 'góc ngoài món trong suốt');
  const g = ((k.h >> 1) * k.w + (k.w >> 1)) * 4; assert.equal(k.px[g + 3], 255); assert.equal(k.px[g], 200);
  assert.ok(k.sang > 0 && k.sang < 1);
});

test('cat âm: nền rối (mép không sáng đều) -> loại "nen"; có bia mà ảnh ngang -> vẫn "nen"', () => {
  const ron = anh(80, 80, (x, y) => ((x * 7 + y * 13) % 5 ? [90, 140, 60] : [20, 20, 20]));
  assert.deepEqual(cat(ron, 80, 80, {}), {ok: false, ly: 'nen'});
  assert.equal(cat(anh(120, 60, () => [40, 60, 160]), 120, 60, {bia: true}).ly, 'nen');
});

test('cat âm: nhiều mảng chữ nhỏ quanh món -> "chu"; món tràn mép -> "mep"; món quá nhỏ -> "nho"', () => {
  const chu = anh(100, 100, (x, y) => tron(50, 50, 25, [20, 120, 40])(x, y) || ((x % 10 < 3 && y % 10 < 3 && y > 5 && y < 95 && ((x > 5 && x < 16) || (x > 84 && x < 95))) ? [0, 0, 0] : null));
  assert.equal(cat(chu, 100, 100, {}).ly, 'chu');
  assert.equal(cat(anh(100, 100, (x, y) => (y >= 40 && y < 62 && x < 70 ?[30, 30, 200] : null)), 100, 100, {}).ly, 'mep');
  assert.equal(cat(anh(100, 100, tron(50, 50, 8, [30, 30, 200])), 100, 100, {}).ly, 'nho');
});

test('cat biên: bìa sách kín khung đứng -> chỉ nhận khi bia=true, ly "bia", giữ nguyên khung', () => {
  const bia = anh(60, 90, (x, y) => [180 - (x % 30), 40 + (y % 50), 90]);
  assert.equal(cat(bia, 60, 90, {}).ly, 'nen');
  const k = cat(bia, 60, 90, {bia: true});
  assert.equal(k.ok, true); assert.equal(k.ly, 'bia'); assert.equal(k.w, 60); assert.equal(k.h, 90);
});

test('nho 320 đúng như máy khách; coKhach chỉ thu nhỏ, cạnh dài <= 380', () => {
  assert.equal(nho('https://down-vn.img.susercontent.com/file/abc-123', 320), 'https://down-vn.img.susercontent.com/file/abc-123@resize_w320_nl.webp');
  assert.equal(nho('https://salt.tikicdn.com/ts/product/a.jpg', 320), 'https://salt.tikicdn.com/cache/280x280/ts/product/a.jpg');
  assert.deepEqual(coKhach(320, 320), {w: 320, h: 320});
  assert.deepEqual(coKhach(800, 400), {w: 380, h: 190});
});

const it = (n, o = {}) => ({image: `https://salt.tikicdn.com/ts/p/${n}.jpg`, goPath: '/go/x' + n, priceVnd: 99000, name: 'Món ' + n, ...o});

test('khoBanner: cùng bộ lọc mountBtV3 (ảnh https, /go/, 0 < giá <= 200.000) + bỏ trùng ảnh', () => {
  const k = khoBanner([it(1), it(2, {priceVnd: 200000}), it(3, {priceVnd: 200001}), it(4, {priceVnd: 0}), it(5, {goPath: 'https://x'}), it(6, {image: 'http://a/b.jpg'}), it(1), it(7, {name: 'Sách tô màu'})]);
  assert.deepEqual(k.map((x) => x.url.match(/(\d+)\.jpg/)[1]), ['1', '2', '7']);
  assert.equal(k.find((x) => x.url.endsWith('7.jpg')).bia, true);
  assert.equal(k[0].bia, false);
});

const NOW = Date.parse('2026-12-14T10:00:00Z');
test('keHoach: chỉ ảnh MỚI đúng CDN, tối đa 300; ảnh rời kho > 48 giờ thì xóa, <= 48 giờ thì giữ', () => {
  const kho = khoBanner(Array.from({length: 350}, (_, i) => it(i)).concat([it(999, {image: 'https://evil.example/a.jpg'})]));
  const b = bangRong(NOW);
  b.anh[sha1(kho[0].url)] = {t: 'dat', thay: '2026-12-13T00:00:00Z'};
  b.anh['a'.repeat(40)] = {t: 'dat', thay: '2026-12-12T09:59:00Z'}; // 48 giờ 1 phút
  b.anh['b'.repeat(40)] = {t: 'loai', ly: 'nen', thay: '2026-12-12T09:00:00Z'};
  b.anh['c'.repeat(40)] = {t: 'dat', thay: '2026-12-12T10:30:00Z'}; // 47,5 giờ
  const k = keHoach(kho, b, NOW, {daGhi: 1000});
  assert.equal(k.moi.length, TOI_DA); assert.equal(k.ngoai, 1); assert.equal(k.cho, 349);
  assert.ok(!k.moi.some((x) => x.url === kho[0].url), 'ảnh đã có không làm lại');
  assert.deepEqual(k.xoa.map((x) => [x.h[0], x.dong]).sort(), [['a', true], ['b', false]]);
  assert.equal(k.bang.anh[sha1(kho[0].url)].thay, new Date(NOW).toISOString(), 'còn trong kho thì cập nhật lúc thấy');
  assert.equal(k.ly, 'TOI_DA_LUOT');
});

test('keHoach trần ghi 85.000/ngày: gần trần thì làm ít lại; hết trần hoặc không đọc được số thì không làm', () => {
  const kho = khoBanner(Array.from({length: 50}, (_, i) => it(i)));
  assert.equal(keHoach(kho, bangRong(NOW), NOW, {daGhi: 84990}).moi.length, 4); // (85000 - 84990) / 2 dòng mỗi lần ghi - 1 dòng bảng
  assert.equal(keHoach(kho, bangRong(NOW), NOW, {daGhi: 84990}).ly, 'CHAM_TRAN_GHI');
  assert.equal(keHoach(kho, bangRong(NOW), NOW, {daGhi: 85000}).ly, 'HET_TRAN_GHI');
  assert.equal(keHoach(kho, bangRong(NOW), NOW, {daGhi: 84999}).ly, 'HET_TRAN_GHI');
  const k = keHoach(kho, bangRong(NOW), NOW, {daGhi: null});
  assert.equal(k.moi.length, 0); assert.equal(k.ly, 'KHONG_DOC_DUOC_SO_GHI');
});

test('bảng: khác LUAT thì làm lại; ghi đạt/loại; xóa; đếm', () => {
  assert.deepEqual(docBang({luat: LUAT - 1, anh: {x: {}}}, NOW).anh, {});
  const b = bangRong(NOW);
  ghiKetQua(b, 'u1', {ok: true, sang: 0.4, w: 10, h: 12, byte: 2048}, NOW); ghiKetQua(b, 'u2', {ok: false, ly: 'chu'}, NOW);
  assert.deepEqual(bangGon(b, NOW).so, {dat: 1, loai: 1});
  assert.equal(b.anh[sha1('u1')].kb, 2);
  xoaKhoi(b, [{h: sha1('u2')}]); assert.deepEqual(bangGon(b, NOW).so, {dat: 1, loai: 0});
  assert.equal(khoaAnh('u1'), 'anh-cat:' + sha1('u1'));
});

test('chay: đọc 5 deals + bảng, ghi ảnh đạt trước rồi bảng; 403 ngừng máy chủ đó; kho rỗng là lỗi', async () => {
  const goi = [];
  const deals = {items: [it(1), it(2), it(3)]};
  const query = async (sql, p) => { goi.push([sql.split(' ')[0], p?.[0]]); return sql.startsWith('SELECT') ? {results: [{key: 'deals:tiki', payload: JSON.stringify(deals)}]} : {meta: {rows_written: 1}}; };
  const lam = async (u) => { if (u.endsWith('3.jpg')) { const e = Error('CHAN_403'); e.chan = true; throw e; } return u.endsWith('1.jpg') ? {ok: true, buf: Buffer.from('RIFF'), byte: 4000, w: 5, h: 5, sang: 0.5} : {ok: false, ly: 'nen'}; };
  const r = await chay(query, {now: NOW, daGhi: 0, lam, song: 1});
  assert.equal(r.ok, true); assert.equal(r.dat, 1); assert.equal(r.loai, 1); assert.equal(r.chan, 1); assert.deepEqual(r.chan_host, ['salt.tikicdn.com']);
  assert.equal(r.ghi_d1, 2); assert.equal(r.kb_tb, 3.9);
  const ghi = goi.filter((g) => g[0] === 'INSERT').map((g) => g[1]);
  assert.deepEqual(ghi, [khoaAnh(it(1).image), 'anh-cat:bang']);
  const r0 = await chay(async () => ({results: []}), {now: NOW, daGhi: 0, lam});
  assert.equal(r0.ok, false); assert.equal(r0.ly, 'KHONG_CO_DEALS');
  const goi2 = []; await chay(async (s, p) => { goi2.push(s.split(' ')[0]); return s.startsWith('SELECT') ? {results: [{key: 'deals:tiki', payload: JSON.stringify(deals)}]} : {}; }, {now: NOW, daGhi: null, lam});
  assert.deepEqual(goi2, ['SELECT'], 'không đọc được số ghi thì không ghi dòng nào');
});

test('keUuTien: kệ deals bản lite trang chủ, giữ thứ tự kệ, món có bớt có căn cứ lên trước; kệ khác bỏ qua', () => {
  const T = 'https://salt.tikicdn.com/ts/product/';
  const lite = {shelves: [
    {id: 'vouchers-shopee', items: [{image: T + 'v.jpg', priceVnd: 1, goPath: '/go/v'}]},
    {id: 'deals', items: [
      {image: T + 'a.jpg', priceVnd: 90000, goPath: '/go/snapshot-a', platform: 'tiki'},
      {image: T + 'b.jpg', priceVnd: 90000, listingPriceVnd: 150000, goPath: '/go/snapshot-b', platform: 'tiki'},
      {image: T + 'c.jpg', priceVnd: 90000, discountEvidence: {kind: 'listing'}, goPath: '/go/c', platform: 'cellphones'},
      {image: T + 'd.jpg', priceVnd: 250000, listingPriceVnd: 400000, goPath: '/go/d'}]}]};
  const l = keUuTien(lite);
  assert.deepEqual(l.map((x) => x.image.slice(-5)), ['b.jpg', 'd.jpg', 'c.jpg', 'a.jpg']);
  assert.ok(l.every((x) => x.__uu));
  assert.equal(l[2].__san, 'cellphones');
  const s = keUuTien({shelves: [{id: 'deals', items: [{name: 'Sách Cấu tạo từ tiếng Việt', priceVnd: 50000, listingPriceVnd: 100000}, {name: 'Bàn ủi', priceVnd: 71000, listingPriceVnd: 100000}, {name: 'Cáp sạc', priceVnd: 70000, listingPriceVnd: 100000}]}]});
  assert.deepEqual(s.map((x) => x.name), ['Cáp sạc', 'Bàn ủi', 'Sách Cấu tạo từ tiếng Việt']); // biên 30%; sách cuối dù bớt 50%
  const k = khoBanner(l); // trần 200.000 vẫn áp
  assert.deepEqual(k.map((x) => x.url.slice(-5)), ['b.jpg', 'c.jpg', 'a.jpg']);
  assert.deepEqual(keUuTien({shelves: {deals: {items: [{image: T + 'e.jpg'}]}}}).length, 1);
  assert.deepEqual(keUuTien(null), []);
  assert.deepEqual(keUuTien({shelves: [{id: 'deals', items: 'x'}]}), []);
});

test('chay + uuTien: món trang chủ làm TRƯỚC kho D1; nguồn lỗi thì vẫn chạy kho D1 và ghi lý do', async () => {
  const T = 'https://salt.tikicdn.com/ts/product/';
  const d1 = {items: Array.from({length: 3}, (_, i) => ({image: T + 'd1-' + i + '.jpg', priceVnd: 50000, goPath: '/go/x' + i}))};
  const lite = {shelves: [{id: 'deals', items: [{image: T + 'tc.jpg', priceVnd: 80000, listingPriceVnd: 100000, goPath: '/go/snapshot-1', platform: 'tiki'}]}]};
  const query = async (sql) => /^SELECT/.test(sql) ? {results: [{key: 'deals:tiki', payload: JSON.stringify(d1)}], meta: {rows_read: 1}} : {meta: {rows_written: 1}};
  const fetchImpl = async (u) => u.includes('loi') ? {ok: false, status: 503} : {ok: true, json: async () => lite};
  const thu = [];
  const lam = async (u) => { thu.push(u); return {ok: false, ly: 'nen'}; };
  const r = await chay(query, {dry: true, daGhi: 0, fetchImpl, lam, song: 1, uuTien: ['https://a/lite', 'https://loi/lite']});
  assert.equal(thu[0], T + 'tc.jpg');
  assert.equal(thu.length, 4);
  assert.deepEqual(r.uu_tien.nguon, [{u: 'https://a/lite', mon: 1, sach: 0}, {u: 'https://loi/lite', loi: 'HTTP_503'}]);
  assert.equal(r.uu_tien.mon, 1); assert.equal(r.uu_tien.loai, 1); assert.equal(r.uu_tien.dat, 0);
  assert.equal(r.uu_tien.sach.canh_bao, 'NGUON_KHONG_CO_KE_BOOKS', 'lượt 04:20 15/12: nguồn đọc được nhưng không có kệ books phải ra cảnh báo');
  const r2 = await chay(query, {dry: true, daGhi: 0, fetchImpl: async () => { throw new Error('mat mang'); }, lam, song: 1, uuTien: ['https://a/lite']});
  assert.equal(r2.ok, true); assert.equal(r2.uu_tien.mon, 0); assert.ok(r2.uu_tien.nguon[0].loi);
  assert.deepEqual((await docUuTien([])).items, []);
});
test('xoaVong: món trang chủ trước, còn lại xoay vòng theo sàn; sàn cuối kho (tiktok) vào ngay vòng đầu, không mất món', () => {
  const T = 'https://salt.tikicdn.com/ts/product/';
  const mk = (san, n) => Array.from({length: n}, (_, i) => ({image: T + san + i + '.jpg', priceVnd: 1000, goPath: '/go/' + san + i, __san: san}));
  const kho = khoBanner([...mk('shopee', 3), ...mk('tiktok', 2), {...mk('tiki', 1)[0], __uu: true}]);
  const l = xoaVong(kho);
  assert.deepEqual(l.map((k) => k.san), ['tiki', 'shopee', 'tiktok', 'shopee', 'tiktok', 'shopee']);
  assert.equal(new Set(l.map((k) => k.url)).size, kho.length);
  const kh = keHoach(khoBanner([...mk('shopee', 400), ...mk('tiktok', 50)]), bangRong(Date.now()), Date.now(), {daGhi: 0});
  assert.equal(kh.moi.length, 300);
  assert.equal(kh.moi.filter((k) => k.san === 'tiktok').length, 50);
  assert.deepEqual(xoaVong([]), []);
});
test('S54 keUuTien: kệ books của bản lite vào ngay sau món giảm từ 30%, giữ thứ tự lượt bán, luôn tách theo kiểu bìa; trần 200.000đ vẫn áp', () => {
  const T = 'https://salt.tikicdn.com/ts/product/';
  const lite = {shelves: [
    {id: 'deals', items: [{title: 'Nồi', image: T + 'n.jpg', priceVnd: 50000, listingPriceVnd: 100000, goPath: '/go/n'}, {title: 'Ly', image: T + 'l.jpg', priceVnd: 90000, goPath: '/go/l'}]},
    {id: 'books', items: [{title: 'Sách Cây Cam Ngọt', image: T + 'c.jpg', priceVnd: 93750, goPath: '/go/c', platform: 'tiki', popularity: {sold: 77556}},
      {title: 'Nhà Giả Kim', image: T + 'g.jpg', priceVnd: 61750, goPath: '/go/g', platform: 'tiki'}, {title: 'Bộ Sách Đắt', image: T + 'd.jpg', priceVnd: 450000, goPath: '/go/d'}]}]};
  const l = keUuTien(lite);
  assert.deepEqual(l.map((x) => x.image.slice(-5)), ['n.jpg', 'c.jpg', 'g.jpg', 'd.jpg', 'l.jpg']);
  const k = khoBanner(l);
  assert.deepEqual(k.map((x) => [x.url.slice(-5), x.bia, x.uu, x.san]), [['n.jpg', false, true, ''], ['c.jpg', true, true, 'tiki'], ['g.jpg', true, true, 'tiki'], ['l.jpg', false, true, '']]);
  assert.deepEqual(keUuTien({shelves: [{id: 'books', items: [{title: 'Sách A', image: T + 'a.jpg'}]}]}).map((x) => x.__bia), [true]);
  assert.equal(khoBanner([{title: 'Sách Tiệm Tạp Hóa', image: T + 't.jpg', priceVnd: 1, goPath: '/go/t'}])[0].bia, true, 'title cũng nhận ra sách');
});

test('S54 chay: tóm tắt đếm riêng bìa sách trang chủ đã tách', async () => {
  const T = 'https://salt.tikicdn.com/ts/product/', lite = {shelves: [{id: 'books', items: [{title: 'Sách X', image: T + 'x.jpg', priceVnd: 60000, goPath: '/go/x'}, {title: 'Sách Y', image: T + 'y.jpg', priceVnd: 70000, goPath: '/go/y'}]}]};
  const fetchImpl = async () => ({ok: true, json: async () => lite}), bia = [];
  const query = async (sql) => /^SELECT/.test(sql) ? {results: [{key: 'deals:tiki', payload: JSON.stringify({items: [{image: T + 'z.jpg', priceVnd: 10000, goPath: '/go/z'}]})}], meta: {rows_read: 2}} : {meta: {rows_written: 2}};
  const lam = async (url, o) => { bia.push(o.bia); return /x\.jpg/.test(url) ? {ok: true, buf: Buffer.from('RIFF'), byte: 4, w: 10, h: 14, sang: 0.5, bia: true, nho: url} : {ok: false, ly: 'nen'}; };
  const r = await chay(query, {daGhi: 0, fetchImpl, lam, uuTien: ['https://v2.example/lite'], song: 1});
  assert.deepEqual(r.uu_tien.sach, {mon: 2, dat: 1, loai: 1}); assert.deepEqual(bia.slice(0, 2), [true, true]); assert.equal(r.doc_d1, 2);
  assert.deepEqual(r.uu_tien.nguon, [{u: 'https://v2.example/lite', mon: 2, sach: 2}]);
  const r2 = await chay(query, {dry: true, daGhi: 0, fetchImpl: async () => ({ok: true, json: async () => ({generatedAt: '2026-12-15T03:31:28.805Z', ...lite})}), lam, uuTien: ['https://v2.example/lite'], song: 1});
  assert.equal(r2.uu_tien.nguon[0].goi, '2026-12-15T03:31:28.805Z'); assert.equal(r2.uu_tien.sach.canh_bao, undefined);
});

// 18/12 (TĐH P0 banner go-live-3): ảnh ghép nhiều món tách ra thành nhiều mảng, banner hiện món bẩn. Bốn ảnh gốc thật của tấm "Đồ sinh viên",
// bản 300x300 job đã tải; lưu 3 mặt màu R, G, B dạng hiệu với điểm bên trái, nén brotli (không cần ImageMagick khi test).
function gocThat(k) {
  const b = brotliDecompressSync(readFileSync(new URL('./fixtures/anh-cat/' + k + '.rgb.br', import.meta.url))), n = b.length / 3, px = new Uint8ClampedArray(n * 4).fill(255);
  for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) px[i * 4 + c] = (b[c * n + i] + (i % 300 ? px[i * 4 + c - 4] : 0)) & 255;
  return px;
}
test('cat ảnh thật: túi + mũ, hộp + chuột -> "nhieu"; tai nghe, 2 bình chồng nhau (1 mảng) vẫn đạt', () => {
  for (const k of ['8af04bdb1d98', '7906d0903f9c']) assert.equal(cat(gocThat(k), 300, 300, {}).ly, 'nhieu', k);
  for (const k of ['3811a71d911f', '7d27a8a94d92']) assert.equal(cat(gocThat(k), 300, 300, {}).ok, true, k);
});

test('cat biên "nhieu": mảng thứ hai từ 12% mảng lớn mới tính là món; dính liền là một món; bìa sách giữ như cũ', () => {
  const hai = (r, cx = 78) => anh(100, 100, (x, y) => tron(35, 50, 28, [200, 30, 30])(x, y) || tron(cx, 50, r, [20, 60, 160])(x, y));
  assert.equal(cat(hai(12), 100, 100, {}).ly, 'nhieu'); // 18%
  assert.equal(cat(hai(7), 100, 100, {}).ok, true); // 6%: mảnh nhỏ, bỏ khỏi ảnh như cũ
  assert.equal(cat(hai(14, 70), 100, 100, {}).ok, true, 'hai món chạm nhau = 1 mảng');
  const bo = anh(100, 130, (x, y) => (y > 5 && y < 125 && ((x > 8 && x < 48) || (x > 51 && x < 91)) ? [180, 40 + (y % 40), 60] : null));
  assert.equal(cat(bo, 100, 130, {}).ly, 'nhieu');
  assert.equal(cat(bo, 100, 130, {bia: true}).ok, true);
});

test('docBang từ luật 1: ảnh loại giữ nguyên trừ "dai", ảnh đạt còn hiện trong lúc chờ làm lại (banner không trống)', () => {
  const b = docBang({luat: 1, anh: {a: {t: 'dat', w: 5, h: 5}, b: {t: 'loai', ly: 'nen'}, c: {}, d: {t: 'loai', ly: 'dai'}}}, NOW);
  assert.equal(b.luat, LUAT); assert.deepEqual(b.anh, {a: {t: 'dat', w: 5, h: 5, cu: true}, b: {t: 'loai', ly: 'nen'}});
  assert.deepEqual(docBang(b, NOW).anh, b.anh, 'lượt sau vẫn nhớ món chưa làm lại');
  const kho = khoBanner([it(1), it(2), it(3), it(4, {__uu: true})]), c = docBang({luat: 1, anh: {[sha1(kho[0].url)]: {t: 'dat'}, [sha1(kho[1].url)]: {t: 'loai', ly: 'nen'}, [sha1(kho[3].url)]: {t: 'dat'}}}, NOW);
  assert.deepEqual(keHoach(kho, c, NOW, {daGhi: 0}).moi.map((k) => k.url.match(/(\d+)\.jpg/)[1]), ['4', '1', '3'], 'món trang chủ làm lại trước, ảnh đã loại không tải lại');
});

test('cat "dai" (LUAT 3): bàn phím ngang tới 3 lần cao là món thật (ảnh gốc Dareu LK185) -> đạt; dài hơn 3 lần vẫn loại', () => {
  const k = cat(gocThat('3e7dfb280cdd'), 300, 300, {}); assert.equal(k.ok, true, k.ly); assert.ok(k.w / k.h > 2.4 && k.w / k.h <= 3);
  const thanh = (w, h) => anh(200, 100, (x, y) => (x >= 10 && x < 10 + w && y >= 10 && y < 10 + h && !(x < 20 && y < 10 + h / 2 && h > 20) ? [30, 30, 30] : null));
  assert.notEqual(cat(thanh(150, 50), 200, 100, {}).ly, 'dai'); // đúng 3,0
  assert.equal(cat(thanh(160, 50), 200, 100, {}).ly, 'dai'); // 3,2
});

test('docBang từ luật 2: chỉ nới "dai" nên ảnh đạt không làm lại, ảnh loại "dai" được làm lại', () => {
  assert.deepEqual(docBang({luat: 2, anh: {a: {t: 'dat', w: 1}, b: {t: 'dat', w: 2, cu: true}, c: {t: 'loai', ly: 'dai'}, d: {t: 'loai', ly: 'nhieu'}}}, NOW).anh, {a: {t: 'dat', w: 1}, b: {t: 'dat', w: 2, cu: true}, d: {t: 'loai', ly: 'nhieu'}});
});

test('loại tay: ảnh trong config bị loại dù cat() đạt, xóa dòng ảnh một lần; lượt sau không xóa lại; mọi mục đúng 12 hex và có lý do', async () => {
  const h = sha1(it(1).image), e = {t: 'dat', sang: 0.5, w: 5, h: 5, thay: new Date(NOW).toISOString()}; let bang = {luat: LUAT, anh: {[h]: e, [sha1(it(2).image)]: e}}; const goi = [];
  const query = async (sql, p) => { if (sql.startsWith('SELECT')) return {results: [{key: 'deals:tiki', payload: JSON.stringify({items: [it(1), it(2), it(3)]})}, {key: 'anh-cat:bang', payload: JSON.stringify(bang)}]}; goi.push([sql.split(' ')[0], p[0]]); if (p[0] === 'anh-cat:bang') bang = JSON.parse(p[1]); return {meta: {rows_written: 2}}; };
  const tai = [], lam = async (u) => { tai.push(u); return {ok: false, ly: 'nen'}; }, loaiTay = {[h.slice(0, 12)]: 'hình minh họa đè lên món', [sha1(it(3).image).slice(0, 12)]: 'x'};
  const r = await chay(query, {now: NOW, daGhi: 0, lam, song: 1, loaiTay});
  assert.deepEqual(goi, [['DELETE', khoaAnh(it(1).image)], ['INSERT', 'anh-cat:bang']]); assert.deepEqual(tai, [], 'ảnh mới nằm trong danh sách thì không tải');
  assert.equal(bang.anh[h].ly, 'tay'); assert.equal(bang.anh[sha1(it(2).image)].t, 'dat'); assert.equal(r.loai_tay, 1);
  goi.length = 0; await chay(query, {now: NOW, daGhi: 0, lam, song: 1, loaiTay}); assert.deepEqual(goi, [['INSERT', 'anh-cat:bang']]);
  goi.length = 0; bang.anh[h] = e; await chay(query, {now: NOW, daGhi: null, lam, song: 1, loaiTay}); assert.deepEqual(goi, [], 'không đọc được số ghi thì không ghi');
  const cfg = JSON.parse(readFileSync(new URL('../config/anh-cat.json', import.meta.url), 'utf8'));
  for (const [k, ly] of Object.entries(cfg.loai_tay)) { assert.match(k, /^[0-9a-f]{12}$/); assert.ok(ly.length > 10); }
});

test('chay đổi luật: đạt lại y như cũ thì không ghi dòng ảnh; đạt cũ nay loại thì xóa dòng; lỗi mạng giữ bản cũ để lượt sau làm', async () => {
  const e = {t: 'dat', sang: 0.5, w: 5, h: 5, thay: new Date(NOW).toISOString()}, goi = [];
  const bang = {luat: 1, anh: Object.fromEntries([1, 2, 3, 4].map((i) => [sha1(it(i).image), {...e}]))};
  const query = async (sql, p) => { if (sql.startsWith('SELECT')) return {results: [{key: 'deals:tiki', payload: JSON.stringify({items: [it(1), it(2), it(3), it(4)]})}, {key: 'anh-cat:bang', payload: JSON.stringify(bang)}]}; goi.push([sql.split(' ')[0], ...p]); return {meta: {rows_written: 2}}; };
  const ok = {ok: true, buf: Buffer.from('RIFF'), byte: 4000, w: 5, h: 5, sang: 0.5};
  const lam = async (u) => { if (u.endsWith('3.jpg')) throw Error('mang'); return u.endsWith('2.jpg') ? {ok: false, ly: 'nhieu'} : u.endsWith('4.jpg') ? {...ok, w: 9} : ok; };
  const r = await chay(query, {now: NOW, daGhi: 0, lam, song: 1});
  assert.deepEqual(goi.map((g) => [g[0], g[1]]), [['INSERT', khoaAnh(it(4).image)], ['DELETE', khoaAnh(it(2).image)], ['INSERT', 'anh-cat:bang']]);
  const b = JSON.parse(goi[2][2]);
  assert.equal(b.luat, LUAT); assert.equal(b.anh[sha1(it(2).image)].ly, 'nhieu'); assert.equal(b.anh[sha1(it(1).image)].cu, undefined); assert.equal(b.anh[sha1(it(3).image)].cu, true);
  assert.equal(r.lam_lai, 4); assert.equal(r.con_cu, 1); assert.equal(r.bo_cu, 1);
});
