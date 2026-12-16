import test from 'node:test';
import assert from 'node:assert/strict';
import {chonMon, hetMua, SHOP_DUYET, chonDeuShop, KHOANG, ghiKhoaGo, docTrang, CHO_429} from '../scripts/shopee-shop-ma-deals.mjs';

const now = Date.parse('2026-12-12T03:00:00Z');
const row = (o = {}) => ({shop_id: '199282415', product_id: '322_1234567', name: 'Bao Lì Xì Tết 2027 cao cấp hình Ông Thần Tài', price: 40000, discount: 45,
  url: 'https://shopee.vn/product/199282415/1234567', image: 'https://down-vn.img.susercontent.com/file/abc', update_time: '12-12-2026T09:00:00', cate: 'Nhà cửa', ...o});

test('429: chờ không sớm hơn Retry-After, đọc lại đúng trang; quá số lần, chờ quá lâu hoặc lỗi khác thì dừng', async () => {
  const loi = (ms, st = 429) => Object.assign(Error('x'), {http_status: st, retryAfterMs: ms}), chay = async ds => { const ngu = []; let n = 0; const so = {cho: 0, ms: 0};
    const kq = await docTrang(async () => { const e = ds[n++]; if (e) throw e; return 'ok'; }, {ngu: async ms => { ngu.push(ms); }, so}).catch(e => 'loi' + e.http_status); return {kq, ngu, n, so}; };
  assert.deepEqual(await chay([loi(60000), undefined]), {kq: 'ok', ngu: [60250], n: 2, so: {cho: 1, ms: 60250}});
  assert.deepEqual((await chay([loi(1000), loi(undefined), undefined])).ngu, [5000, 10000]);
  const het = await chay(Array(9).fill(loi(1000))); assert.equal(het.kq, 'loi429'); assert.equal(het.n, CHO_429.lan + 1);
  assert.deepEqual((await chay([loi(600000)])).ngu, []); assert.deepEqual((await chay([loi(80000), loi(80000)])).ngu, [80250]); assert.deepEqual((await chay([loi(0, 500)])).n, 1);
});
test('chỉ shop được duyệt (Lá Tre); Vũ Gia bị loại', () => {
  assert.deepEqual(Object.keys(SHOP_DUYET), ['199282415']);
  assert.ok(chonMon(row(), now));
  assert.equal(chonMon(row({shop_id: '125656249', url: 'https://shopee.vn/product/125656249/1234567'}), now), null);
});
test('giảm dưới 30% hoặc trên 59% bị loại (cùng luật gom-deal)', () => {
  assert.equal(chonMon(row({discount: 20}), now), null);
  assert.equal(chonMon(row({discount: 70}), now), null);
});
test('shop lấy từ url khi feed để trống shop_id', () => {
  assert.equal(chonMon(row({shop_id: ''}), now)?.shop_id, '199282415');
});
test('hạn mùa: Noel rút sau 25/12, còn lại sau Tết', () => {
  assert.equal(hetMua('Decal Trang Trí Noel 2025'), '2026-12-25T16:59:59.000Z');
  assert.equal(hetMua('Bao Lì Xì Tết 2027'), '2027-02-11T16:59:59.000Z');
  assert.equal(chonMon(row({name: 'Decal Trang Trí Noel dán kính'}), Date.parse('2026-12-26T00:00:00Z')), null);
});
test('món ghi het_mua và shop_name', () => {
  const d = chonMon(row(), now);
  assert.equal(d.het_mua, '2027-02-11T16:59:59.000Z');
  assert.equal(d.shop_name, 'Lá Tre Shop 2018');
  assert.equal(d.priceVnd, 40000);
});

test('M1 chonDeuShop: mỗi shop tối đa 25 món, giảm sâu trước; Vũ Gia và Lá Tre (đường riêng) không vào; trên 500K, trùng mã, dưới 30% thì bỏ', () => {
  const mon = (shop, i, o = {}) => row({shop_id: shop, product_id: '322_' + shop + i, url: 'https://shopee.vn/product/' + shop + '/' + (1000000 + i), name: 'Áo thun nam cổ tròn ' + i, discount: 30 + i % 30, ...o});
  const nhieu = Array.from({length: 60}, (_, i) => mon('43806869', i));
  const r = chonDeuShop([...nhieu, mon('45267870', 1), mon('45267870', 1), mon('45267870', 2, {price: 600000}), mon('45267870', 3, {discount: 20}), mon('125656249', 1), mon('199282415', 1)], now);
  const dem = {}; for (const d of r) dem[d.shop_id] = (dem[d.shop_id] || 0) + 1;
  assert.deepEqual(dem, {43806869: 25, 45267870: 1});
  assert.equal(r[0].discountRate, 59);
  assert.deepEqual(chonDeuShop([...nhieu].reverse(), now).map(d => d.ids[0]), chonDeuShop(nhieu, now).map(d => d.ids[0]), 'lượt sau chọn lại đúng món cũ');
});

test('M1 khoảng 15-29%: shop ngoài nhóm giảm sâu được vào, ghi đúng % sàn khai; món sinh viên, văn phòng chọn trước; mỗi shop tối đa 8', () => {
  const mon = (shop, i, o = {}) => row({shop_id: shop, product_id: '322_' + shop + i, url: 'https://shopee.vn/product/' + shop + '/' + (1000000 + i), name: 'Áo thun nam cổ tròn ' + i, discount: 30 + i % 30, ...o});
  const [sau, vua] = KHOANG; assert.deepEqual([sau.tu, vua.tu], [30, 15]); assert.match(vua.q, /discount_from=15&discount_to=29/);
  const ds = Array.from({length: 12}, (_, i) => mon('777', 100 + i, {discount: 20, name: 'Món trang trí nhà cửa ' + i})); ds.push(mon('777', 200, {discount: 16, name: 'Balo laptop chống sốc'}), mon('777', 201, {discount: 14}));
  const r = chonDeuShop(ds, now, vua);
  assert.equal(r.length, 8); assert.match(r[0].name, /Balo laptop/); assert.equal(r[0].discountRate, 16); assert.ok(r.every(d => d.discountRate >= 15));
  assert.equal(chonDeuShop(ds, now, sau).length, 0, 'khoảng giảm sâu không hạ cổng');
});
test('mỗi món ghi vào bảng deal có khóa go: trong resolver_links; thiếu link mua thì không ghi; không dọn khóa', async () => {
  const goi = [], query = async (sql, p) => { goi.push([sql, p]); return {results: []}; };
  const n = await ghiKhoaGo(query, [
    {id: 'a', platform: 'Shopee', name: 'A', goPath: '/go/snapshot-a1', route: {aff_link: 'https://vd.test/a', destination_url: 'https://shopee.vn/a'}},
    {id: 'b', platform: 'Shopee', name: 'B', goPath: '/go/snapshot-b1'}], '2026-12-13T10:00:00.000Z');
  assert.equal(n, 1);
  assert.equal(goi.length, 1);
  assert.match(goi[0][0], /INSERT INTO resolver_links/);
  assert.equal(goi[0][1][0], 'go:/go/snapshot-a1');
  assert.equal(goi[0][1][1], '2026-12-20T10:00:00.000Z');
});

test('M1 S66 chonNhomRieng: an vat, tieu dung lay du khong chiu tran moi shop; van bo duoi nguong giam, shop loai, mon sai loai, qua 300K', async () => {
  const {chonNhomRieng} = await import('../scripts/shopee-shop-ma-deals.mjs');
  const mon = (shop, i, o = {}) => row({shop_id: shop, product_id: '322_' + shop + i, url: 'https://shopee.vn/product/' + shop + '/' + (1000000 + i), name: 'Bánh quy bơ hộp ' + i, cate: 'Thực phẩm', discount: 35, ...o});
  const ds = Array.from({length: 40}, (_, i) => mon('777', 100 + i)); ds.push(mon('777', 300, {discount: 20}), mon('777', 301, {price: 400000}), mon('777', 302, {name: 'Áo thun nam cổ tròn', cate: 'Thời trang'}), mon('125656249', 303), mon('778', 304, {name: 'Nước giặt 3kg hương hoa', cate: 'Nhà cửa'}));
  const r = chonNhomRieng(ds, now);
  assert.equal(r.filter(d => d.nhom_rieng === 'an').length, 40); assert.equal(r.filter(d => d.nhom_rieng === 'tieu-dung').length, 1); assert.equal(r.length, 41);
});
