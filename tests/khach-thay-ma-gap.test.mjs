// 12/12 M3 (TĐH P0): /ma mới gập mã theo sàn; máy đo cũ chỉ đọc chip nên ra 2/2/2/1/1 trong khi khách thấy 153/11/37/26/25.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cham, chonDemMa, docDongMa, moDongMa, SAN} from '../scripts/khach-thay.mjs';

// Trang giả theo đúng DOM /ma mới: mỗi sàn một section.jt-mg__nhom > button.jt-mg__hang[data-jt-ma-plat] + lưới vé.
// Mở một dòng thì dòng khác đóng (vé biến khỏi DOM); mỗi dòng hiện 12 vé, nút "Xem N mã" hiện thêm 30 vé mỗi lần.
function trangGap(soTheoSan, {buoc = 12, them = 30, tren = {}} = {}) {
  const san = Object.keys(soTheoSan), hien = Object.fromEntries(san.map(p => [p, 0]));
  let dangMo = null;
  const mo = p => { dangMo = p; hien[p] = Math.max(hien[p], Math.min(buoc, soTheoSan[p])); };
  const section = p => ({
    querySelectorAll(sel) {
      const n = dangMo === p ? hien[p] : 0;
      if (sel === '[data-jt-copy]') return Array.from({length: n}, () => ({}));
      if (sel === 'article.jt-mg__ve') return Array.from({length: n}, () => ({}));
      if (sel === 'button') {
        const con = soTheoSan[p] - n;
        return dangMo === p && con > 0 ? [{innerText: 'Xem ' + con + ' mã', click() { hien[p] = Math.min(soTheoSan[p], hien[p] + them); }}] : [];
      }
      return [];
    }
  });
  const nut = p => ({
    get innerText() { return p + '\n' + soTheoSan[p] + ' mã · bớt tới 90.000đ'; },
    getAttribute(a) { return a === 'data-jt-ma-plat' ? p : a === 'aria-expanded' ? String(dangMo === p) : null; },
    click() { if (dangMo === p) dangMo = null; else mo(p); },
    closest() { return section(p); }
  });
  return {
    querySelector(sel) { const m = sel.match(/data-jt-ma-plat="([^"]+)"/); return m && soTheoSan[m[1]] != null ? nut(m[1]) : null; },
    querySelectorAll(sel) {
      const m = sel.match(/luoi--top.*data-plat="([^"]+)"/);
      return m ? Array.from({length: tren[m[1]] || 0}, () => ({})) : san.map(nut);
    }
  };
}

test('/ma mới gập theo sàn: mở từng dòng, bấm hết "Xem N mã", đếm đủ vé (dương)', async () => {
  const doc = trangGap({shopee: 153, tiktok: 11, lazada: 37, tiki: 26, cellphones: 25});
  const dong = await moDongMa(doc);
  assert.deepEqual(dong.map(r => [r.san, r.ve, r.nhan]), [['shopee', 153, 153], ['tiktok', 11, 11], ['lazada', 37, 37], ['tiki', 26, 26], ['cellphones', 25, 25]]);
  const c = chonDemMa([], dong);
  assert.equal(c.nguon, 'dòng /ma'); assert.equal(c.tong, 252);
  assert.deepEqual(c.by, {Shopee: 153, TikTok: 11, Lazada: 37, Tiki: 26, CellphoneS: 25});
});

test('dòng đang mở sẵn không bị bấm đóng; sàn dưới 10 vé vẫn ra đúng số để chấm hụt (biên)', async () => {
  const doc = trangGap({shopee: 12, tiki: 9});
  doc.querySelector('button.jt-mg__hang[data-jt-ma-plat="tiki"]').click(); // tiki đang mở
  const c = chonDemMa([], await moDongMa(doc));
  assert.deepEqual(c.by, {Shopee: 12, Tiki: 9});
  const m = {deal: Object.fromEntries(SAN.map(s => [s, 150])), ma: Object.fromEntries(SAN.map(s => [s, c.by[s] || 0])), maNguon: c.nguon, nutChepMa: 40,
    goiLuc: new Date().toISOString(), go: SAN.map(s => ({san: s, status: 302})), quan: 30, live: []};
  const ma = cham(m, null).find(x => x.ten === 'ma-moi-san-10');
  assert.equal(ma.ok, false); assert.match(ma.chiTiet, /Tiki=9/);
});

test('/ma cũ có chip sàn (vé hiện sẵn) vẫn đọc chip, không cần mở dòng', () => {
  const c = chonDemMa(['Tất cả (182)', 'Shopee (143)', 'Lazada (12)', 'TikTok (7)', 'Tiki (2)', 'CellphoneS (18)'], []);
  assert.equal(c.nguon, 'chip /ma'); assert.equal(c.tong, 182); assert.equal(c.by.Shopee, 143);
});

test('không có chip và không có dòng: nguồn không đọc được, cham hụt (âm)', () => {
  const c = chonDemMa([], []);
  assert.equal(c.nguon, 'không đọc được'); assert.equal(c.tong, null);
  assert.deepEqual(docDongMa([{san: 'lạ', ve: 5}]), {by: {}, nhan: {}, tong: null});
  const m = {deal: Object.fromEntries(SAN.map(s => [s, 150])), ma: Object.fromEntries(SAN.map(s => [s, 50])), maNguon: c.nguon, nutChepMa: 40,
    goiLuc: new Date().toISOString(), go: SAN.map(s => ({san: s, status: 302})), quan: 30, live: []};
  assert.equal(cham(m, null).find(x => x.ten === 'ma-moi-san-10').ok, false);
});

test('đủ 10 mã mỗi sàn từ dòng gập thì đạt', () => {
  const m = {deal: Object.fromEntries(SAN.map(s => [s, 150])), ma: {Shopee: 153, Lazada: 37, TikTok: 11, Tiki: 26, CellphoneS: 25}, maNguon: 'dòng /ma', nutChepMa: 40,
    goiLuc: new Date().toISOString(), go: SAN.map(s => ({san: s, status: 302})), quan: 30, live: []};
  assert.equal(cham(m, null).find(x => x.ten === 'ma-moi-san-10').ok, true);
});

test('bản thử còn sót khối chip cũ ẩn ghi "Shopee (2)": có dòng gập thì đếm dòng, không đọc chip (gốc lỗi 2/2/2/1/1)', () => {
  const c = chonDemMa(['Tất cả (8)', 'Shopee (2)', 'Lazada (2)', 'TikTok (2)', 'Tiki (1)', 'CellphoneS (1)'],
    [{san: 'shopee', nhan: 153, ve: 153}, {san: 'tiktok', nhan: 11, ve: 10}, {san: 'lazada', nhan: 37, ve: 35}, {san: 'tiki', nhan: 26, ve: 26}, {san: 'cellphones', nhan: 25, ve: 25}]);
  assert.equal(c.nguon, 'dòng /ma');
  assert.deepEqual(c.by, {Shopee: 153, TikTok: 10, Lazada: 35, Tiki: 26, CellphoneS: 25});
  assert.deepEqual(c.nhan, {Shopee: 153, TikTok: 11, Lazada: 37, Tiki: 26, CellphoneS: 25});
});
test('vé đã hiện ở khối "3 mã nên dùng" vẫn tính cho sàn (TikTok 10 trong dòng + 1 ở trên = 11 như dòng ghi)', async () => {
  // trang thật: dòng bỏ vé đã ở khối trên, nên dòng TikTok ghi 11 mã nhưng chỉ có 10 vé trong dòng
  const doc = trangGap({tiktok: 10, lazada: 35}, {tren: {tiktok: 1, lazada: 2}});
  const dong = await moDongMa(doc);
  assert.deepEqual(dong.map(r => [r.san, r.trongDong, r.tren, r.ve]), [['tiktok', 10, 1, 11], ['lazada', 35, 2, 37]]);
  assert.deepEqual(chonDemMa([], dong).by, {TikTok: 11, Lazada: 37});
});

test('nút chép mã đếm khi từng dòng đang mở, không mất nút của dòng đã đóng', async () => {
  const dong = await moDongMa(trangGap({shopee: 153, tiki: 26}));
  assert.deepEqual(dong.map(r => r.chep), [153, 26]);
});
test('nút chép mã: chỉ so với mốc đếm cùng cách, ngưỡng 50% giữ nguyên', () => {
  const m = (n, cach) => ({deal: {}, ma: {}, go: [], live: [], goiLuc: new Date().toISOString(), nutChepMa: n, nutCach: cach});
  const ok = (a, b) => cham(a, b).find(x => x.ten === 'nut-chep-ma-va-mua').ok;
  assert.equal(ok(m(11, 'sau-khi-mo-dong'), m(40)), true);
  assert.equal(ok(m(19, 'sau-khi-mo-dong'), m(40, 'sau-khi-mo-dong')), false);
  assert.equal(ok(m(20, 'sau-khi-mo-dong'), m(40, 'sau-khi-mo-dong')), true);
  assert.equal(ok(m(0, 'sau-khi-mo-dong'), m(40)), false);
});
