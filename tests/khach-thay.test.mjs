import test from 'node:test';
import assert from 'node:assert/strict';
import {cham, docChip, demTheoSan, sanChuan, SAN} from '../scripts/khach-thay.mjs';

const du = n => Object.fromEntries(SAN.map(s => [s, n]));
const tot = () => ({deal: du(150), ma: du(20), maNguon: 'chip /ma', nutChepMa: 40, goiLuc: new Date(Date.now() - 3600e3).toISOString(),
  go: SAN.map(s => ({san: s, status: 302})), quan: 30, live: []});

test('đủ chuẩn thì mọi điều kiện đạt', () => {
  assert.ok(cham(tot(), null).every(x => x.ok));
});

test('sàn dưới 100 deal, dưới 10 mã, gói cũ 4 giờ, /go 404 đều hụt', () => {
  const m = tot(); m.deal.TikTok = 37; m.ma.Tiki = 2; m.goiLuc = new Date(Date.now() - 4 * 3600e3).toISOString(); m.go[0].status = 404;
  const hut = cham(m, null).filter(x => !x.ok).map(x => x.ten);
  assert.deepEqual(hut.sort(), ['deal-moi-san-100', 'go-302', 'ma-moi-san-10', 'tuoi-goi-3-gio'].sort());
});

test('rớt hơn 10% so lượt trước là hụt kể cả khi vẫn trên 100; biên 10% đúng thì đạt', () => {
  const prev = tot(); prev.deal.Shopee = 300;
  const m = tot(); m.deal.Shopee = 269;
  assert.equal(cham(m, prev).find(x => x.ten === 'deal-khong-rot-10').ok, false);
  m.deal.Shopee = 270;
  assert.equal(cham(m, prev).find(x => x.ten === 'deal-khong-rot-10').ok, true);
});

test('phiên live đang phát mà observed_at cũ hơn 20 phút là hụt; không có phiên thì đạt', () => {
  const m = tot(); m.live = [{san: 'Shopee', tuoiPhut: 25}];
  assert.equal(cham(m, null).find(x => x.ten === 'live-20-phut').ok, false);
  m.live = [{san: 'Shopee', tuoiPhut: 20}];
  assert.equal(cham(m, null).find(x => x.ten === 'live-20-phut').ok, true);
});

test('không đọc được chip /ma là hụt, không coi là 0 đạt', () => {
  const m = tot(); m.maNguon = 'không đọc được';
  assert.equal(cham(m, null).find(x => x.ten === 'ma-moi-san-10').ok, false);
});

test('đọc chip và chuẩn hoá tên sàn', () => {
  const c = docChip(['Tất cả (182)', 'Shopee (143)', 'Lazada (12)', 'TikTok (7)', 'Tiki (2)', 'CellphoneS (18)']);
  assert.equal(c.tong, 182); assert.equal(c.by.TikTok, 7); assert.equal(c.by.CellphoneS, 18);
  assert.equal(sanChuan('tiktok_shop'), 'TikTok'); assert.equal(sanChuan('Tiki'), 'Tiki'); assert.equal(sanChuan('cellphones'), 'CellphoneS');
  assert.deepEqual(demTheoSan([{platform: 'shopee'}, {merchant: 'Lazada'}, {platform: 'x'}]), {Shopee: 1, Lazada: 1, TikTok: 0, Tiki: 0, CellphoneS: 0});
});

// 11/12 M3: trạm xa rơi về dự phòng 24 món -> bộ đo hỏng, không phải số khách thấy.
test('keRoi: trạm Mỹ 24 món (3 sàn = 0) là rơi; trạm SIN thấp vẫn là số khách thấy; đủ 5 sàn không rơi', async () => {
 const {keRoi} = await import('../scripts/khach-thay.mjs');
 const mk = by => ({liveDeals: Object.entries(by).flatMap(([s, n]) => Array.from({length: n}, () => ({platform: s})))});
 assert.match(keRoi(mk({Tiki: 12, CellphoneS: 12}), 'IAD'), /trạm IAD kệ 24 món/);
 assert.equal(keRoi(mk({Tiki: 12, CellphoneS: 12}), 'SIN'), null);
 assert.equal(keRoi(mk({Shopee: 200, Lazada: 160, TikTok: 40, Tiki: 200, CellphoneS: 200}), 'PRG'), null);
 assert.match(keRoi({...mk({Shopee: 200, Lazada: 160, TikTok: 40, Tiki: 200, CellphoneS: 200}), report: {commerceFallback: true}}, 'ORD'), /dự phòng/);
});

// 11/12 M3: /go 403 do tường lửa (không dấu Worker) là bộ đo hỏng, không phải khách hụt.
test('cham: /go bị tường lửa chặn -> BO_DO_HONG; /go Worker 500 -> hụt go-302', () => {
 const m = tot();
 assert.throws(() => cham({...m, go: [{san: 'Shopee', status: 403, waf: true}]}, null), /BO_DO_HONG/);
 const r = cham({...m, go: [{san: 'Shopee', status: 500, waf: false}]}, null);
 assert.equal(r.find(x => x.ten === 'go-302').ok, false);
});
