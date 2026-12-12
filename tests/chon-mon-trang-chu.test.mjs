import test from 'node:test';
import assert from 'node:assert/strict';
import {chonTrangChu, duDieuKien, ngayChot, nhuCau, histKey, KHOA_KV} from '../lib/chon-mon-trang-chu.mjs';
import {chay} from '../scripts/chon-mon-trang-chu.mjs';

const NOW = Date.parse('2026-12-12T03:00:00Z'), D = 86400e3;
const iso = (ms) => new Date(ms).toISOString();
let n = 0;
const mk = (o = {}) => ({id: 'tiki:tiki:' + (++n), domain: 'tiki.vn', platform: 'Tiki', name: 'Sách Chí Phèo', category: 'Sách',
  image: 'https://salt.tikicdn.com/a.jpg', goPath: '/go/snapshot-' + n, affiliateUrl: 'https://go.isclix.com/x', priceVnd: 40000,
  listingPriceVnd: 80000, discountRate: 50, observed_at: iso(NOW - 3600e3), ...o});
// Lịch sử 20 ngày: 150.000 -> 120.000 (3 ngày trước) -> giá hiện tại thấp hơn = thấp nhất 30 ngày, giá có đổi.
const ls = () => [{price_vnd: 150000, observed_at: iso(NOW - 20 * D)}, {price_vnd: 120000, observed_at: iso(NOW - 3 * D)}];
const hist = (...xs) => new Map(xs.map((x) => [histKey(x.domain, x.id), ls()]));

test('dieu kien: anh that, link JayT, gia doc trong 6 gio, giam da kiem >= 15%, khong co gia gach gia', () => {
  assert.equal(duDieuKien(mk(), NOW), true);
  assert.equal(duDieuKien(mk({discountRate: 15}), NOW), true);
  for (const bad of [{discountRate: 14}, {unverifiedDiscount: true}, {observed_at: iso(NOW - 6 * 3600e3 - 1000)}, {image: 'http://a.jpg'},
    {goPath: 'https://shopee.vn/x'}, {gach_co_trong_lich_su: false}, {list_over_history: true}, {gia_dung_yen_ngay: 7}, {het_mua: true},
    {stock_left: 0}, {priceVnd: 500001}, {priceVnd: 9999}]) assert.equal(duDieuKien(mk(bad), NOW), false, JSON.stringify(bad));
});

test('chinh ta: ten sai dau hoac dinh chu bi loai, ten dung va chu viet tat giu nguyen', async () => {
  const {chuSaiChinhTa} = await import('../lib/chinh-ta-viet.mjs');
  for (const ten of ['Thơt tre tư nhiên Sunhouse', 'rang xay sạch 1 cưc', 'quần short măc đi chơi', 'làm sạchPhụ Kiện', 'Đèn BậtTắt']) assert.ok(chuSaiChinhTa(ten).length, ten);
  for (const ten of ['Thớt tre tự nhiên Sunhouse KS-CH3020B', 'Sách Chí Phèo', 'Hộp cơm giữ nhiệt', 'Cáp sạc nhanh USB-C', 'Túi đeo chéo ĐHT', 'Robot cat toy', 'Bánh tráng trộn Đà Nẵng']) assert.deepEqual(chuSaiChinhTa(ten), [], ten);
  const sai = mk({name: 'Thơt tre tư nhiên Sunhouse', category: 'Gia dụng', priceVnd: 92000}), dung = mk({name: 'Thớt tre tự nhiên Sunhouse', category: 'Gia dụng', priceVnd: 92000});
  assert.equal(duDieuKien(sai, NOW), false);
  assert.equal(duDieuKien(dung, NOW), true);
  const r = chonTrangChu([sai], hist(sai), null, NOW);
  assert.equal(r.mon_lon[100000], null);
});

test('mon lon: bat buoc co can cu lich su JayT, dung muc tien', () => {
  const coLs = mk({priceVnd: 90000}), khongLs = mk({priceVnd: 95000, discountRate: 70});
  const r = chonTrangChu([coLs, khongLs], hist(coLs), null, NOW);
  assert.equal(r.mon_lon[50000], null);
  assert.ok(r.thieu.includes('mon_lon_50000'));
  assert.equal(r.mon_lon[100000].id, coLs.id);
  assert.equal(r.mon_lon[100000].can_cu.loai, 'thap-nhat-30n');
  assert.equal(r.mon_lon[100000].can_cu.gia_min_30n, 90000);
  for (const [muc, m] of Object.entries(r.mon_lon)) if (m) assert.ok(m.priceVnd <= Number(muc));
  // Món không có lịch sử không bao giờ làm món lớn, kể cả giảm 70%.
  assert.ok(Object.values(r.mon_lon).every((m) => !m || m.id !== khongLs.id));
});

test('mon lon: mon doi thuong thang sach khi ca hai co lich su; chi sach thi van chon sach', () => {
  const sach = mk({priceVnd: 90000, discountRate: 59}), coc = mk({name: 'Cốc nước thủy tinh cầm tay', category: 'Gia dụng', priceVnd: 80000, discountRate: 40});
  assert.equal(chonTrangChu([sach, coc], hist(sach, coc), null, NOW).mon_lon[100000].id, coc.id);
  assert.equal(chonTrangChu([sach], hist(sach), null, NOW).mon_lon[100000].id, sach.id);
});

test('mon lon: doi thuong giam that > doi thuong khong tang > sach giam that (Dieu 0)', () => {
  const coc = (o) => mk({name: 'Cốc nước thủy tinh cầm tay', category: 'Gia dụng', ...o});
  const manh = coc({priceVnd: 90000, discountRate: 20}), yeu = coc({priceVnd: 80000, discountRate: 60}), sach = mk({priceVnd: 85000, discountRate: 70});
  const h = hist(manh, sach);
  h.set(histKey(yeu.domain, yeu.id), [{price_vnd: 80000, observed_at: iso(NOW - 20 * D)}]);
  assert.equal(chonTrangChu([manh, yeu, sach], h, null, NOW).mon_lon[100000].id, manh.id);
  const r = chonTrangChu([yeu, sach], h, null, NOW).mon_lon[100000];
  assert.equal(r.id, yeu.id, 'mon doi thuong co can cu thang sach');
  assert.equal(r.can_cu.loai, 'khong-tang-7n');
  assert.equal(chonTrangChu([sach], h, null, NOW).mon_lon[100000].id, sach.id, 'chi con sach thi van chon sach');
});

test('mon vua mot doi may khong len trang chu', () => {
  assert.equal(duDieuKien(mk({name: 'Ốp lưng Samsung Galaxy M55 dẻo trong', category: 'Phụ kiện'}), NOW), false);
  assert.equal(duDieuKien(mk({name: 'Kính cường lực iPhone 15', category: 'Phụ kiện'}), NOW), false);
  assert.equal(duDieuKien(mk({name: 'Cáp sạc nhanh USB-C 60W', category: 'Phụ kiện'}), NOW), true);
});

test('lam lai: bo bo da chot trong ngay, giu bo hom qua', () => {
  const a = mk({priceVnd: 90000}), b = mk({name: 'Cốc nước thủy tinh cầm tay', category: 'Gia dụng', priceVnd: 80000});
  const r1 = chonTrangChu([a], hist(a), {ngay: '2026-12-11', mon_lon: {}, nam_mon: [{nhu_cau: 'hoc', ...a}]}, NOW);
  assert.equal(chonTrangChu([a, b], hist(a, b), r1, NOW + 3600e3).mon_lon[100000].id, a.id);
  const r2 = chonTrangChu([a, b], hist(a, b), r1, NOW + 3600e3, {lamLai: true});
  assert.equal(r2.mon_lon[100000].id, b.id);
  assert.equal(r2.hom_qua.ngay, '2026-12-11');
});

test('trong ngay: giu mon da chot, chi thay khi tang gia hoac mat khoi nguon', () => {
  const a = mk({priceVnd: 90000}), b = mk({priceVnd: 85000});
  const r1 = chonTrangChu([a], hist(a), null, NOW);
  assert.equal(r1.mon_lon[100000].id, a.id);
  const r2 = chonTrangChu([a, b], hist(a, b), r1, NOW + 3600e3);
  assert.equal(r2.mon_lon[100000].id, a.id, 'mon tot hon xuat hien van khong nhay mon');
  const r3 = chonTrangChu([{...a, priceVnd: 91000}, b], hist(a, b), r2, NOW + 2 * 3600e3);
  assert.equal(r3.mon_lon[100000].id, b.id, 'tang gia thi thay');
  const r4 = chonTrangChu([b], hist(b), r1, NOW + 3600e3);
  assert.equal(r4.mon_lon[100000].id, b.id, 'mat khoi nguon thi thay');
});

test('nam mon: dung 5 nhu cau, uu tien mon <= 200.000d', () => {
  const xs = [mk({name: 'Sách Chí Phèo', category: 'Sách'}), mk({name: 'Cáp Trusmi USB-C to USB-C PD 60W', category: 'Phụ kiện', priceVnd: 99000}),
    mk({name: 'Áo Sweater Nỉ Form Rộng Unisex', category: 'Thời trang', priceVnd: 58000}), mk({name: 'Bún tàu (Miến) khô vị đậu xanh', category: 'Thực phẩm & đồ uống'}),
    mk({name: 'Cốc nước thủy tinh cầm tay họa tiết hoa', category: 'Gia dụng', priceVnd: 60000}),
    mk({name: 'Nồi chiên không dầu 5L', category: 'Gia dụng', priceVnd: 450000, discountRate: 60})];
  assert.deepEqual(xs.slice(0, 5).map(nhuCau), ['hoc', 'lam', 'mac', 'an', 'tro']);
  const r = chonTrangChu(xs, hist(xs[5]), null, NOW);
  assert.deepEqual(r.nam_mon.map((m) => m.nhu_cau), ['hoc', 'lam', 'mac', 'an', 'tro']);
  assert.equal(r.nam_mon.find((m) => m.nhu_cau === 'tro').id, xs[4].id, 'mon 60.000d thang mon 450.000d co lich su');
  assert.equal(new Set(r.nam_mon.map((m) => m.id)).size, 5);
  assert.equal(r.do.nam_duoi_100k, 5);
});

test('hom qua so hom nay: chi gia doc lai trong 24 gio, ha truoc, toi da 3', () => {
  const ys = [mk({priceVnd: 50000}), mk({priceVnd: 60000}), mk({priceVnd: 70000}), mk({priceVnd: 80000}), mk({priceVnd: 30000})];
  const truoc = {ngay: '2026-12-11', mon_lon: {}, nam_mon: ys.map((y) => ({nhu_cau: 'hoc', ...y}))};
  const nay = [{...ys[0], priceVnd: 55000}, {...ys[1], priceVnd: 45000}, {...ys[2]}, {...ys[3], priceVnd: 70000, observed_at: iso(NOW - 25 * 3600e3)}];
  const r = chonTrangChu(nay, new Map(), truoc, NOW);
  assert.equal(r.hom_qua.ngay, '2026-12-11');
  assert.deepEqual(r.hom_qua.mon.map((m) => [m.id, m.trang_thai, m.gia_hom_qua, m.gia_hom_nay]),
    [[ys[1].id, 'ha', 60000, 45000], [ys[2].id, 'giu', 70000, 70000], [ys[0].id, 'tang', 50000, 55000]]);
  // Cùng ngày chạy lại: bộ hôm qua giữ nguyên gốc, không lấy bộ hôm nay làm hôm qua.
  const r2 = chonTrangChu(nay, new Map(), r, NOW + 3600e3);
  assert.equal(r2.hom_qua.ngay, '2026-12-11');
  assert.equal(r2.hom_qua.mon.length, 3);
});

test('ngay chot doi luc 06:00 gio VN', () => {
  assert.equal(ngayChot(Date.parse('2026-12-11T22:59:59Z')), '2026-12-11');
  assert.equal(ngayChot(Date.parse('2026-12-11T23:00:00Z')), '2026-12-12');
});

test('chay: khong co deals thi khong ghi; dry-run khong ghi; ban that ghi 1 dong', async () => {
  const goi = (rows) => { const sql = []; return {sql, q: async (s, p) => { sql.push(s); return /FROM jayt_kv/.test(s) ? {results: rows} : {results: []}; }}; };
  const rong = goi([]);
  assert.equal((await chay(rong.q, {now: NOW})).ok, false);
  assert.ok(!rong.sql.some((s) => /INSERT/.test(s)));
  const rows = [{key: 'deals:tiki', payload: JSON.stringify({items: [mk({priceVnd: 90000})]})}, {key: KHOA_KV, payload: '{}'}];
  const kho = goi(rows);
  const r = await chay(kho.q, {dry: true, now: NOW});
  assert.equal(r.ok, true);
  assert.equal(r.san.tiki, 1);
  assert.ok(!kho.sql.some((s) => /INSERT/.test(s)));
  const that = goi(rows);
  await chay(that.q, {now: NOW});
  assert.equal(that.sql.filter((s) => /INSERT INTO jayt_kv/.test(s)).length, 1);
});
