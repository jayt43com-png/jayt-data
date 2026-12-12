// 13/12 M1: tách nền ảnh món banner. Ảnh dựng bằng số, không cần ImageMagick hay mạng.
import test from 'node:test';
import assert from 'node:assert/strict';
import {tachNen} from '../lib/tach-nen.mjs';
import {chonCoAnh, khoAnhGithub, laWebp, tenAnhMon} from '../lib/anh-mon.mjs';

const W = 300, H = 300;
const ve = (f) => { const data = Buffer.alloc(W * H * 4, 255); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = f(x, y); if (c) { const i = (y * W + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; } } return {width: W, height: H, data}; };
const trong = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1, DEN = [40, 40, 44];
const alpha = (t, x, y) => t.data[(y * t.width + x) * 4 + 3];

test('hang toi tren nen trang: cat sat, nen trong suot, than dac', () => {
  const t = tachNen(ve((x, y) => trong(x, y, 60, 40, 240, 260) && DEN));
  assert.equal(t.loi, undefined); assert.ok(Math.abs(t.width - 180) <= 4 && Math.abs(t.height - 220) <= 4); assert.equal(alpha(t, 90, 110), 255);
});
test('long quai trang thanh trong suot, nhan trang nho giua than giu nguyen', () => {
  const t = tachNen(ve((x, y) => trong(x, y, 60, 30, 240, 270) && !trong(x, y, 80, 50, 220, 110) && (trong(x, y, 135, 185, 160, 200) ? [255, 255, 255] : DEN)));
  assert.equal(t.loi, undefined); assert.equal(alpha(t, 90, 50), 0); assert.equal(alpha(t, 87, 162), 255);
});
test('bong do mo dan duoi day bi bo', () => {
  const t = tachNen(ve((x, y) => trong(x, y, 60, 40, 240, 220) ? DEN : y >= 220 && y < 270 && trong(x, y, 60, 0, 240, 300) ? Array(3).fill(Math.min(255, 200 + y - 220)) : null));
  assert.equal(t.loi, undefined); assert.ok(t.height < 190, 'cao ' + t.height);
});
test('tach hong thi tra ly do, khong tra anh: qua nho, hang trang lan nen', () => {
  assert.equal(tachNen(ve(() => null), {canhGoc: 200}).loi, 'qua-nho');
  const t = tachNen(ve((x, y) => trong(x, y, 60, 40, 240, 260) && (trong(x, y, 100, 80, 200, 120) ? DEN : [243, 243, 243]))); assert.ok(t.loi === 'con-nen-trang' || t.height < 60);
});
test('bia sach chua chac kin: mang trang trong bia giu nguyen; bia trang lan nen hoac bo hai cuon thi loai', () => {
  const t = tachNen(ve((x, y) => trong(x, y, 60, 40, 240, 260) && !trong(x, y, 70, 60, 230, 120) && DEN), {bia: true});
  assert.equal(t.loi, undefined); assert.equal(alpha(t, 90, 50), 255);
  assert.equal(tachNen(ve((x, y) => (trong(x, y, 60, 40, 150, 260) || trong(x, y, 150, 100, 240, 260)) && DEN), {bia: true}).loi, 'bia-lan-nen');
});
test('anh con nguyen nen nhat quanh hang thi loai', () => {
  const t = tachNen(ve((x, y) => trong(x, y, 20, 20, 280, 280) && (trong(x, y, 100, 100, 200, 200) ? DEN : [238, 244, 247])));
  assert.ok(t.loi, JSON.stringify(t.do));
});
test('bia sach chi cat khung, khong loang vao bia trang', () => {
  const t = tachNen(ve((x, y) => trong(x, y, 5, 5, 295, 295) && (trong(x, y, 60, 60, 240, 120) ? [200, 30, 30] : [230, 228, 220])), {sach: true});
  assert.equal(t.loi, undefined); assert.ok(t.width >= 280 && t.height >= 280); assert.equal(alpha(t, 140, 200), 255);
});

const tam = (hong) => { const c = ['a', 'b', 'c'].find((x) => !hong.has(x)); return {t: {tam: c ? [{mon: [{id: c, san: 'S', ten: c, chinh: true}, {id: 'p', chinh: false}]}] : [], du_phong: []}}; };
test('mon tach hong thi dung lai voi mon khac, chi tach mon chinh', async () => {
  const goi = [], r = await chonCoAnh(tam, async (m) => { goi.push(m.id); return m.id === 'c' ? {ten: 'x'} : {loi: 'con-nen-trang'}; });
  assert.deepEqual(goi, ['a', 'b', 'c']); assert.ok(r.du); assert.equal(r.k.t.tam[0].mon[0].id, 'c'); assert.equal(r.ly.length, 2);
});
test('hong het thi dung lai, khong lap vo han, khong tam nao thieu anh', async () => {
  const r = await chonCoAnh(tam, async () => ({loi: 'HTTP_403'})); assert.equal(r.k.t.tam.length, 0);
});
test('kho anh GitHub: chua co nhanh thi tao, luu dung nhanh, loi thi nem', async () => {
  const goi = [], tra = (status, j = {}) => ({ok: status < 400, status, json: async () => j});
  const k = khoAnhGithub({repo: 'a/b', token: 't', fetchImpl: async (u, o) => { goi.push((o.method || 'GET') + ' ' + u.split('/a/b/')[1]); return u.includes('git/trees/anh-mon') ? tra(404) : tra(201, {sha: 's'}); }});
  assert.equal((await k.co()).size, 0); await k.luu('0123456789', Buffer.from('x'));
  assert.deepEqual(goi, ['GET git/trees/anh-mon?recursive=1', 'POST git/trees', 'POST git/commits', 'POST git/refs', 'PUT contents/img/0123456789.webp']);
  await assert.rejects(khoAnhGithub({repo: 'a/b', token: 't', fetchImpl: async () => tra(403)}).co(), /GITHUB_DOC_403/);
});
test('ten anh 10 hex theo dia chi, webp nhan dung dau tep', () => { assert.match(tenAnhMon('https://a/b.jpg'), /^[0-9a-f]{10}$/); assert.ok(!laWebp(Buffer.from('<html>'.repeat(40)))); });
