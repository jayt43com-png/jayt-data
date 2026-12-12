// 12/12 M3 (TĐH, luật 19): ba ca mua hàng lấy từ lỗi M7 tìm ở go-live-3.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chayCaMua, laDinh, loiNut} from '../scripts/ca-mua.mjs';
import {cham, SAN} from '../scripts/khach-thay.mjs';

test('laDinh: bắt class dính liền, không bắt nhầm class đúng', () => {
  for (const c of ['sn-nutsn-nut--chinh', 'sn-nutsn-nut--vien', 'jt-btnjt-btn--line', 'sn-nutjt-btn']) assert.equal(laDinh(c), true, c);
  for (const c of ['sn-nut--chinh', 'jt-mg__nhom', 'jt-v3-vgrid', 'is-jt-x', 'jt-detail__button', 'wrap', 'jt-mg__luoi--top', 'gb']) assert.equal(laDinh(c), false, c);
});

const nut = o => ({t: 'Mua 41.580đ', bg: 'rgb(194, 65, 12)', anhNen: false, h: 40, trai: 10, phai: 200, tren: 640, duoi: 680, ...o});
test('loiNut: đủ nền, cao 40, trong hộp thì đạt (biên)', () => {
  assert.deepEqual(loiNut(nut(), {w: 375, h: 691, dinh: 29}, true), []);
  assert.deepEqual(loiNut(nut({bg: 'rgba(0, 0, 0, 0)', anhNen: true}), {w: 375, h: 691}, true), []);
});
test('loiNut: mất kiểu, thấp, bị cắt, khuất dưới mép hộp đều hụt (âm)', () => {
  const k = {w: 1280, h: 691, dinh: 29};
  assert.match(loiNut(nut({bg: 'rgba(0, 0, 0, 0)', h: 24}), k, false).join(), /không có nền,cao 24px/);
  assert.match(loiNut(nut({h: 39.5}), k, false).join(), /cao/);
  assert.match(loiNut(nut({phai: 1300}), k, false).join(), /cắt ngang/);
  // số thật bản thử 6d6a7a99, Lazada ở 1280x720: hộp hết ở 691, nút 820..860
  assert.match(loiNut(nut({tren: 820, duoi: 860}), k, true).join(), /khuất dọc/);
  assert.deepEqual(loiNut(nut({tren: 820, duoi: 860}), k, false), []);
});

// trang giả: trả lời theo dấu hiệu trong chuỗi JS máy gửi vào trang
function trang({goSauTai, san, lop = ['wrap']}) {
  let o = '';
  return {load: async p => { o = p; }, sleep: async () => {}, ev: async s => {
    if (s.includes('b.click()')) return [{go: '/go/a', ten: 'A'}, {go: '/go/b', ten: 'B'}];
    if (s.includes('data-jt-detail')) return 'mon:1';
    if (s.includes('flatMap')) return lop;
    if (s.includes('g.includes')) return goSauTai;
    if (s.includes('jt-detail[open]')) return {n: nut(), k: {w: 1280, h: 691, dinh: 29}};
    if (s.includes('sn-pane-live')) return san;
    if (s.includes('404')) return !san;
    if (s.includes('a.className')) return {k: {w: 1280, h: 720}, l: [nut()]};
    return true;
  }};
}
const hong = ra => ra.filter(x => !x.ok).map(x => x.ca);
test('trang tốt: cả ba ca đạt', async () => {
  const ra = await chayCaMua(trang({goSauTai: 2, san: true}));
  assert.deepEqual(hong(ra), []); assert.equal(ra.filter(x => x.ca === 'gio').length, 2); assert.equal(ra.some(x => x.boQua), false);
});
test('giỏ mất nút sau khi tải lại và class dính thì hụt đúng ca', async () => {
  assert.deepEqual([...new Set(hong(await chayCaMua(trang({goSauTai: 0, san: true, lop: ['sn-nutsn-nut--chinh']}))))], ['gio', 'dinh']);
});
test('bản chưa có /san: ghi rõ chưa đo, không tính là đạt thật', async () => {
  const x = (await chayCaMua(trang({goSauTai: 1, san: false}))).find(x => x.boQua);
  assert.match(x.chiTiet, /chưa đo/);
});

test('cham: ba điều kiện mới theo kết quả từng khổ', () => {
  const du = n => Object.fromEntries(SAN.map(s => [s, n]));
  const m = caMua => ({deal: du(150), ma: du(20), maNguon: 'chip /ma', nutChepMa: 40, goiLuc: new Date().toISOString(), go: SAN.map(s => ({san: s, status: 302})), quan: 30, live: [], caMua});
  const lay = (caMua, ten) => cham(m(caMua), null).find(x => x.ten === ten);
  const tot = [{ca: 'gio', ok: true, chiTiet: ''}, {ca: 'nut', ok: true, chiTiet: ''}, {ca: 'dinh', ok: true, chiTiet: ''}];
  for (const t of ['gio-con-nut-mua', 'nut-mua-ra-nut', 'khong-class-dinh']) assert.equal(lay({375: tot, 1280: tot}, t).ok, true, t);
  const x = lay({375: tot, 1280: [{ca: 'nut', ok: false, chiTiet: 'khuất dọc'}]}, 'nut-mua-ra-nut');
  assert.equal(x.ok, false); assert.match(x.chiTiet, /1280px khuất dọc/);
  assert.equal(lay({375: [{ca: 'chay', ok: false, chiTiet: 'máy dừng'}]}, 'gio-con-nut-mua').ok, false);
});
