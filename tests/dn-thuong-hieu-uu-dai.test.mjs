// 14/12: kiểm thử ngoại tuyến cho lib/dn-thuong-hieu-uu-dai.mjs và dữ liệu thật trong kho (không gọi mạng).
import {copyGate, viGate, toneGate, lengthGate} from '../lib/copy-gate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chuanChu, gopTrangThai, homNay, hopLe, kiemMot, thuVN} from '../lib/dn-thuong-hieu-uu-dai.mjs';

const docJson = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const DATA = docJson('../data/danang/thuong-hieu-uu-dai.json');
const SO = docJson('../config/chuoi-go.json');

const timMuc = (id) => DATA.items.find((x) => x.id === id);

test('du lieu that trong kho: 4 muc deu hopLe voi so chuoi-go that', () => {
 assert.equal(Array.isArray(DATA.items), true);
 assert.equal(DATA.items.length, 6);
 for (const item of DATA.items) {
  assert.deepEqual(hopLe(item, SO), [], `Mục ${item.id} phải hợp lệ`);
 }
});

test('thuVN va homNay: Popeyes, Pizza Company, ngay_tru va bien gio VN (UTC+7)', () => {
 const popeyes = timMuc('popeyes-mua-1-tang-1');
 const pizzaCo = timMuc('pizza-company-mua-1-tang-1');
 const phucLong = timMuc('phuc-long-bua-sang');

 // Thứ 2 2026-12-14 và Chủ nhật 2026-12-13 (giờ VN)
 const t2 = Date.parse('2026-12-14T05:00:00Z');
 const cn = Date.parse('2026-12-13T05:00:00Z');
 assert.equal(thuVN(t2), 2);
 assert.equal(thuVN(cn), 1);
 assert.equal(homNay(popeyes, t2), true);
 assert.equal(homNay(popeyes, cn), false);

 // Pizza Company: thứ 3 2026-12-15 đúng; 2026-12-24 (thứ 5) sai; ngay_tru trùng thứ 3/4 giả lập sai
 const t3 = Date.parse('2026-12-15T05:00:00Z');
 const t4 = Date.parse('2026-12-16T05:00:00Z');
 const t5Le = Date.parse('2026-12-24T05:00:00Z');
 assert.equal(thuVN(t3), 3);
 assert.equal(thuVN(t5Le), 5);
 assert.equal(homNay(pizzaCo, t3), true);
 assert.equal(homNay(pizzaCo, t5Le), false);
 assert.equal(homNay({...pizzaCo, lich: {...pizzaCo.lich, ngay_tru: ['2026-12-15']}}, t3), false);
 assert.equal(homNay({...pizzaCo, lich: {...pizzaCo.lich, ngay_tru: ['2026-12-16']}}, t4), false);

 // Biên giờ VN: 16:59:59Z vẫn thứ 2 (23:59:59 VN 14/12), 17:00:00Z là thứ 3 (00:00:00 VN 15/12)
 const cuoiT2 = Date.parse('2026-12-14T16:59:59Z');
 const dauT3 = Date.parse('2026-12-14T17:00:00Z');
 assert.equal(thuVN(cuoiT2), 2);
 assert.equal(thuVN(dauT3), 3);
 assert.equal(homNay(popeyes, cuoiT2), true);
 assert.equal(homNay(popeyes, dauT3), false);
 assert.equal(homNay(pizzaCo, cuoiT2), false);
 assert.equal(homNay(pizzaCo, dauT3), true);

 // tu_ngay, den_ngay và không xét truoc_gio
 assert.equal(homNay(phucLong, Date.parse('2026-12-14T08:00:00Z')), true); // 15:00 VN vẫn true
 assert.equal(homNay(phucLong, Date.parse('2026-11-30T16:59:59Z')), false); // trước tu_ngay 2026-12-01
 const coHan = {...phucLong, den_ngay: '2026-12-14'};
 assert.equal(homNay(coHan, cuoiT2), true);
 assert.equal(homNay(coHan, dauT3), false);
});

test('chuanChu: bo the HTML, giai ma thuc the co ban, gop khoang trang, chu thuong NFC', () => {
 assert.equal(
  chuanChu('  <div>GIẢM <b>70%</b> &amp;&nbsp;Pizza&#160;Thứ 2 &#273;&#x1B0;&#7907;c</div>  '),
  'giảm 70% & pizza thứ 2 được'
 );
 assert.equal(chuanChu('Thu\u031B\u0301 4'), 'thứ 4');
});

test('kiemMot: 200 du chu, HTML xen giua, thieu chu, 404/410, 429 va loi mang', async () => {
 const dominos = timMuc('dominos-pizza-thu-2-bot-70');
 const popeyes = timMuc('popeyes-mua-1-tang-1');

 // 200 đủ chữ và kiểm đúng kiem_url
 let urlDaGoi = '';
 const kqOk = await kiemMot(popeyes, async (url) => {
  urlDaGoi = url;
  return {status: 200, text: '{"body":"Combo 110,000 áp dụng thứ 2 và thứ 4"}'};
 });
 assert.equal(urlDaGoi, popeyes.kiem_url);
 assert.deepEqual(kqOk, {id: popeyes.id, trang_thai: 'hien', ly_do: ''});

 // 200 chữ in hoa khác và thẻ HTML xen giữa -> vẫn hien
 const kqHtml = await kiemMot(dominos, async () => ({
  status: 200,
  text: '<section><h2>GIẢM <strong>70%</strong></h2><p>Cho <span>PIZZA</span>&nbsp;<em>THỨ 2</em></p></section>',
 }));
 assert.equal(kqHtml.trang_thai, 'hien');

 // 200 thiếu chữ -> an
 const kqThieu = await kiemMot(dominos, async () => ({
  status: 200,
  text: '<p>Chương trình giảm 70% đồ uống</p>',
 }));
 assert.equal(kqThieu.trang_thai, 'an');
 assert.equal(kqThieu.ly_do, 'trang đổi nội dung: thiếu Pizza thứ 2');

 // 404 và 410 -> an, trang mất
 const kq404 = await kiemMot(dominos, async () => ({status: 404, text: 'Not Found'}));
 assert.deepEqual(kq404, {id: dominos.id, trang_thai: 'an', ly_do: 'trang mất'});
 const kq410 = await kiemMot(dominos, async () => ({status: 410, text: 'Gone'}));
 assert.deepEqual(kq410, {id: dominos.id, trang_thai: 'an', ly_do: 'trang mất'});

 // 429, 403, 503 -> giu, LOI <status>
 const kq429 = await kiemMot(dominos, async () => ({status: 429, text: 'Too Many Requests'}));
 assert.deepEqual(kq429, {id: dominos.id, trang_thai: 'giu', ly_do: 'LOI 429'});
 const kq403 = await kiemMot(dominos, async () => ({status: 403, text: 'Forbidden'}));
 assert.deepEqual(kq403, {id: dominos.id, trang_thai: 'giu', ly_do: 'LOI 403'});
 const kq503 = await kiemMot(dominos, async () => ({status: 503, text: 'Unavailable'}));
 assert.deepEqual(kq503, {id: dominos.id, trang_thai: 'giu', ly_do: 'LOI 503'});

 // Lỗi mạng và hết giờ -> giu, LOI ...
 const kqMang = await kiemMot(dominos, async () => {
  throw new Error('fetch failed');
 });
 assert.equal(kqMang.trang_thai, 'giu');
 assert.match(kqMang.ly_do, /^LOI /);

 const kqTimeout = await kiemMot(dominos, async () => {
  const e = new Error('The operation was aborted due to timeout');
  e.name = 'TimeoutError';
  throw e;
 });
 assert.deepEqual(kqTimeout, {id: dominos.id, trang_thai: 'giu', ly_do: 'LOI TIMEOUT'});
});

test('gopTrangThai: giu + cu hien -> hien; giu + khong co cu -> an', () => {
 const cu = [{id: 'a', trang_thai: 'hien'}, {id: 'c', trang_thai: 'an'}];
 const moi = [
  {id: 'a', trang_thai: 'giu', ly_do: 'LOI 429'},
  {id: 'b', trang_thai: 'giu', ly_do: 'LOI MANG'},
  {id: 'c', trang_thai: 'hien', ly_do: ''},
 ];
 const kq = gopTrangThai(cu, moi);
 assert.deepEqual(kq, [
  {id: 'a', trang_thai: 'hien', ly_do: 'LOI 429'},
  {id: 'b', trang_thai: 'an', ly_do: 'LOI MANG'},
  {id: 'c', trang_thai: 'hien', ly_do: ''},
 ]);

 // Dạng chuỗi đơn cũng nhất quán
 assert.equal(gopTrangThai('hien', 'giu'), 'hien');
 assert.equal(gopTrangThai(null, 'giu'), 'an');
 assert.equal(gopTrangThai('hien', 'an'), 'an');
});

test('hopLe bat: loi co "soc"/"hot"/"hoa hong", url trang chu, go sai, chuoi ngoai so', () => {
 const goc = structuredClone(timMuc('phuc-long-bua-sang'));

 assert.ok(hopLe({...goc, loi: 'Giảm SỐC 49.000đ buổi sáng'}, SO).length > 0);
 assert.ok(hopLe({...goc, loi: 'Deal HOT mỗi ngày 49.000đ'}, SO).length > 0);
 assert.ok(hopLe({...goc, loi: 'Ưu đãi không tính hoa hồng'}, SO).length > 0);
 assert.ok(hopLe({...goc, loi: 'a'.repeat(71)}, SO).length > 0);
 assert.ok(hopLe({...goc, loi: '   '}, SO).length > 0);

 assert.ok(hopLe({...goc, url_cu_the: 'https://phuclong.com.vn/'}, SO).length > 0);
 assert.ok(hopLe({...goc, url_cu_the: 'https://phuclong.com.vn'}, SO).length > 0);
 assert.ok(hopLe({...goc, kiem_url: 'https://phuclong.com.vn/'}, SO).length > 0);
 assert.ok(hopLe({...goc, kiem_url: 'http://phuclong.com.vn/khuyen-mai/1'}, SO).length > 0);

 assert.ok(hopLe({...goc, go: '/go/phuc-long'}, SO).length > 0);
 assert.ok(hopLe({...goc, chuoi: 'chuoi-khong-co', go: '/go/chuoi-chuoi-khong-co'}, SO).length > 0);

 assert.ok(hopLe({...goc, id: 'Phuc_Long'}, SO).length > 0);
 assert.ok(hopLe({...goc, chu_kiem: []}, SO).length > 0);
 assert.ok(hopLe({...goc, lich: {...goc.lich, thu: [0, 8]}}, SO).length > 0);
 assert.ok(hopLe({...goc, da_nang: {ap_dung: false}}, SO).length > 0);
});

test('14/12 M5: chữ lợi cho khách qua copy-gate (copy, tiếng Việt, giọng, độ dài lead)', () => {
 const d = JSON.parse(readFileSync(new URL('../data/danang/thuong-hieu-uu-dai.json', import.meta.url), 'utf8'));
 for (const x of d.items) {
  assert.ok(copyGate(x.loi, {}) && viGate(x.loi) && toneGate(x.loi, 'deal') && lengthGate(x.loi, 'lead'), x.id);
 }
});

test('14/12 M5: thẻ thương hiệu vào gói dn-keo chỉ khi hiện + đúng hôm nay + có /go/chuoi; thay thẻ cũ', async () => {
 const { theThuongHieu, ganVaoGoi } = await import('../dao-keo/them-thuong-hieu.mjs');
 const goc = JSON.parse(readFileSync(new URL('../data/danang/thuong-hieu-uu-dai.json', import.meta.url), 'utf8')).items;
 const kq = { items: [{ id: 'dominos-pizza-thu-2-bot-70', trang_thai: 'hien', go: '/go/chuoi-dominos' }, { id: 'pizza-company-mua-1-tang-1', trang_thai: 'hien', go: '/go/chuoi-the-pizza-company' }, { id: 'popeyes-mua-1-tang-1', trang_thai: 'an', go: '/go/chuoi-popeyes' }] };
 const thu2 = Date.parse('2026-12-14T03:00:00Z'), thu3 = Date.parse('2026-12-15T03:00:00Z');
 assert.deepEqual(theThuongHieu(kq, goc, thu2).map(o => o.val), ['−70%']);
 assert.deepEqual(theThuongHieu(kq, goc, thu3).map(o => o.val).sort(), ['1+1', '−70%'].sort());
 const g = ganVaoGoi({ items: [{ id: 'th-cu' }, { id: 'x' }] }, theThuongHieu(kq, goc, thu2));
 assert.deepEqual(g.items.map(o => o.id.startsWith('th-') ? 'th' : o.id), ['x', 'th']); assert.equal(g.items[1].go, '/go/chuoi-dominos');
});

test('14/12 M5: kiem_tay chỉ cứu trang chặn máy trong 7 ngày; trang mất thì ẩn; số bớt lên thẻ', async () => {
 const { kiemMot: km } = await import('../lib/dn-thuong-hieu-uu-dai.mjs'), { theThuongHieu: the } = await import('../dao-keo/them-thuong-hieu.mjs');
 const it = DATA.items.find(x => x.id === 'popeyes-4-ga-2-nuoc-99k'), bi403 = async () => ({ status: 403, text: '' }), ngay = d => Date.parse(d + 'T05:00:00Z');
 assert.equal((await km(it, bi403, ngay('2026-12-15'))).trang_thai, 'hien');
 assert.equal((await km(it, bi403, ngay('2026-12-22'))).trang_thai, 'an');
 assert.equal((await km(it, async () => ({ status: 404, text: '' }), ngay('2026-12-15'))).trang_thai, 'an');
 assert.equal((await km({ ...it, kiem_tay: undefined }, bi403, ngay('2026-12-15'))).trang_thai, 'giu');
 const [t] = the({ checked_at: '2026-12-15T00:00:00Z', items: [{ id: it.id, trang_thai: 'hien', ly_do: 'người kiểm 2026-12-14', go: it.go }] }, DATA.items, ngay('2026-12-15'));
 assert.equal(t.val, '−87K'); assert.equal(t.kiem, '2026-12-14'); assert.doesNotMatch(t.line, /bớt/);
});
