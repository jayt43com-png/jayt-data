import test from 'node:test';
import assert from 'node:assert/strict';
import {doAnh, lyDoAnh, giaCuJayT, giaCu, tenGon, chonBanner} from '../lib/banner-ba-mon.mjs';
import {histKey} from '../lib/chon-mon-trang-chu.mjs';

const NOW = Date.parse('2026-12-12T09:00:00Z'), D = 86400e3, iso = (ms) => new Date(ms).toISOString();
// Ảnh giả 100x100: nền màu `nen`, các ô chữ nhật [x0,y0,x1,y1] màu tối.
const anh = (o, nen = 255, canh = 800) => {
  const data = Buffer.alloc(100 * 100 * 4, 255);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    const v = o.some(([a, b, c, d]) => x >= a && x < c && y >= b && y < d) ? 40 : nen, i = (y * 100 + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v;
  }
  return {width: 100, height: 100, originalWidth: canh, originalHeight: canh, data};
};
const ly = (...a) => lyDoAnh(doAnh(anh(...a)));

test('anh: nen trang, hang 45-95% khung, tu 600 px, khong chu quang cao roi', () => {
  assert.equal(ly([[20, 10, 80, 90]]), null);
  assert.equal(ly([[40, 8, 60, 92]]), null); // món mảnh dọc: tính theo cạnh dài
  assert.equal(ly([[20, 10, 80, 90]], 235), null);
  assert.equal(ly([[20, 10, 80, 90]], 234), 'nen-khong-trang');
  assert.equal(ly([[20, 10, 80, 90]], 255, 599), 'anh-nho');
  assert.equal(ly([[40, 40, 80, 80]]), 'hang-nho');
  assert.equal(ly([[2, 45, 98, 55]]), 'hang-sat-vien');
  assert.equal(ly([[0, 0, 100, 100]]), 'nen-khong-trang');
  assert.equal(ly([[20, 30, 80, 90], [20, 8, 80, 22]]), 'nhieu-khoi-roi'); // dải chữ phía trên món
  assert.equal(lyDoAnh(null), 'khong-doc-duoc');
});

test('gia cu JayT: chi gia da giu >= 3 ngay trong 30 ngay, so it nhat 7 ngay', () => {
  const ds = (a) => a.map(([n, v]) => ({observed_at: iso(NOW - n * D), price_vnd: v}));
  assert.deepEqual(giaCuJayT(ds([[20, 150000], [2, 100000]]), 100000, NOW).gia, 150000);
  assert.equal(giaCuJayT(ds([[6, 150000], [2, 100000]]), 100000, NOW), null);
  assert.equal(giaCuJayT(ds([[20, 100000], [5, 200000], [3, 100000]]), 100000, NOW), null); // giá vọt 2 ngày không tính
  assert.equal(giaCuJayT(ds([[60, 200000], [40, 100000]]), 100000, NOW), null); // quá 30 ngày
});

test('gia san cong bo: lich su JayT du 7 ngay khong thay thi khong dung', () => {
  const x = {priceVnd: 100000, listingPriceVnd: 200000};
  assert.equal(giaCu(x, undefined, NOW).gia_cu_can_cu, 'san-cong-bo');
  assert.equal(giaCu(x, [{observed_at: iso(NOW - 9 * D), price_vnd: 100000}], NOW), null);
  assert.equal(giaCu({...x, gach_co_trong_lich_su: false}, undefined, NOW), null);
  assert.equal(giaCu({priceVnd: 100000, discountRate: 40}, undefined, NOW), null); // chỉ có % thì không suy ra giá gốc
});

let n = 0;
const mk = (loai, platform, o = {}) => ({id: 'm' + (++n), domain: platform + '.vn', platform, loai, name: 'Món thử số ' + n, priceVnd: 100000, listingPriceVnd: 150000, image: 'https://x/' + n, goPath: '/go/' + n, ...o});
const dep = doAnh(anh([[20, 10, 80, 90]]));
const ls = (...xs) => new Map(xs.map((x) => [histKey(x.domain, x.id), [{observed_at: iso(NOW - 20 * D), price_vnd: 150000}, {observed_at: iso(NOW - 2 * D), price_vnd: 100000}]]));

test('bo ba: mon chinh co gia JayT ghi, ba loai khac nhau, uu tien khac san, khong trung 5 mon', () => {
  const a = mk('tai', 'Tiki'), cam = mk('tai', 'Tiki'), b = mk('tai', 'Lazada'), c = mk('bep', 'Tiki'), d = mk('bep', 'Lazada'), e = mk('tui', 'CellphoneS');
  const r = chonBanner([cam, a, b, c, d, e], {hist: ls(a, cam), histKey, doCua: () => dep, cam: new Set([cam.id]), now: NOW});
  assert.equal(r.bo.chinh.id, a.id);
  assert.equal(new Set([r.bo.chinh, ...r.bo.phu].map((m) => m.loai)).size, 3);
  assert.equal(new Set([r.bo.chinh, ...r.bo.phu].map((m) => m.san)).size, 3);
  assert.equal(r.bo.chinh.bot, 50000); assert.equal(r.bo.chinh.anhNenTrang, true);
  assert.equal(r.du_phong.length, 0); // không đủ món chính thật thì không bịa bộ dự phòng
});

test('mon du lam chinh de danh cho bo du phong, khong dung lam phu khi con mon khac', () => {
  const a = mk('tai', 'CellphoneS', {priceVnd: 90000}), b = mk('sach', 'Tiki'), c = mk('bep', 'Lazada'), d = mk('tui', 'Lazada'), e = mk('da', 'CellphoneS'), f = mk('may', 'CellphoneS');
  const r = chonBanner([a, b, c, d, e, f], {hist: ls(a, b), histKey, doCua: () => dep, now: NOW});
  assert.equal(r.bo.chinh.id, a.id); assert.equal(r.du_phong.length, 1); assert.equal(r.du_phong[0].chinh.id, b.id);
});

test('khong co mon chinh co gia JayT ghi: khong ra bo nao', () => {
  assert.equal(chonBanner([mk('tai', 'Lazada'), mk('bep', 'Tiki'), mk('tui', 'CellphoneS')], {hist: new Map(), histKey, doCua: () => dep, now: NOW}).bo, null);
});

test('banner_mon (ten truong M7): mon chinh dung dau, gia cu la gia co can cu, du truong ve anh', () => {
  const a = mk('tai', 'CellphoneS', {listingPriceVnd: 635000}), b = mk('bep', 'Lazada'), c = mk('tui', 'Tiki');
  const r = chonBanner([b, c, a], {hist: ls(a), histKey, doCua: () => dep, now: NOW}), m = r.banner_mon;
  assert.deepEqual(m.map((x) => x.id), [r.bo.chinh, ...r.bo.phu].map((x) => x.id));
  assert.equal(m[0].id, a.id); assert.equal(m[0].listingPriceVnd, 150000); // không phải 635.000 sàn ghi
  assert.equal(m[0].can_cu.loai, 'jayt-ghi'); assert.equal(m[0].nen_sang, 255); assert.equal(m[0].chan_trong, .1); assert.equal(m[0].nhom, 'tai');
  assert.deepEqual(chonBanner([b, c], {hist: new Map(), histKey, doCua: () => dep, now: NOW}).banner_mon, []);
});

test('trong ngay giu bo cu; mon tang gia hoac anh hong thi dung lai', () => {
  const x = ['tai', 'bep', 'tui', 'da', 'hoc', 'mac'].map((l, i) => mk(l, ['Tiki', 'Lazada', 'CellphoneS'][i % 3]));
  const opt = {hist: ls(...x), histKey, doCua: () => dep, now: NOW}, truoc = chonBanner([x[3], x[4], x[5]], opt).bo;
  const ids = (b) => [b.chinh, ...b.phu].map((m) => m.id);
  assert.deepEqual(ids(chonBanner(x, {...opt, truoc}).bo), ids(truoc));
  assert.equal(chonBanner(x, {...opt, truoc}).du_phong.length, 1);
  const tang = structuredClone(truoc); tang.chinh.gia = 90000;
  assert.notDeepEqual(ids(chonBanner(x, {...opt, truoc: tang}).bo), ids(truoc));
});

test('ten gon: bo ngoac, duoi phu, khong cat giua tu', () => {
  assert.equal(tenGon('[HCM] Chảo chiên trứng 4 ngăn phù hợp mọi loại bếp, Chảo'), 'Chảo chiên trứng 4 ngăn');
  assert.equal(tenGon('Đắc Nhân Tâm &amp; Quẳng Gánh'), 'Đắc Nhân Tâm & Quẳng Gánh');
  assert.ok(tenGon('Sách Perfect English Vocabulary Tất Tần Tật Về Từ Vựng').length <= 40);
});