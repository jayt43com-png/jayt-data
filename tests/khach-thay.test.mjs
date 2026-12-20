import test from 'node:test';
import assert from 'node:assert/strict';
import {cham, mauGoTrong, docChip, demTheoSan, sanChuan, SAN} from '../scripts/khach-thay.mjs';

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

// 12/12 M3: live đếm theo liveFeed.counts.live (nguồn /san), lịch UPCOMING là dòng riêng.
test('demLive: dương - counts.live 5 -> 5 phiên, tuổi theo observed_at, lịch riêng', async () => {
 const {demLive} = await import('../scripts/khach-thay.mjs');
 const now = Date.parse('2026-12-11T19:20:00Z');
 const lf = {observed_at: '2026-12-11T19:15:00Z', stale: false, counts: {live: 5, upcoming: 12},
  sessions: [{platform: 'shopee', is_live: true}, {platform: 'tiktok', is_live: true}, {platform: 'lazada', is_live: false}]};
 const r = demLive(lf, [{status: 'UPCOMING'}], now);
 assert.equal(r.live.length, 5); assert.equal(r.liveSo, 5); assert.equal(r.liveLich, 12); assert.equal(r.liveNguon, 'liveFeed');
 assert.equal(r.live[0].san, 'Shopee'); assert.equal(r.live[0].tuoiPhut, 5);
});
test('demLive: âm - không có liveFeed thì 0 live, nguồn không đọc được, lịch đếm từ snapshot; không đoán live từ lịch', async () => {
 const {demLive} = await import('../scripts/khach-thay.mjs');
 const r = demLive(null, [{status: 'UPCOMING'}, {status: 'UPCOMING'}, {status: 'LIVE'}]);
 assert.equal(r.live.length, 0); assert.equal(r.liveNguon, 'khong-doc-duoc'); assert.equal(r.liveLich, 2);
 const m = tot(); Object.assign(m, r);
 assert.equal(cham(m, null).find(x => x.ten === 'live-20-phut').ok, false);
});
test('demLive: biên - counts thiếu thì đếm is_live; counts.live 0 đạt; feed cũ 21 phút là hụt, 20 phút đạt', async () => {
 const {demLive} = await import('../scripts/khach-thay.mjs');
 const now = Date.parse('2026-12-11T19:20:00Z');
 const sess = [{platform: 'shopee', is_live: true}, {platform: 'tiki', is_live: 'true'}];
 assert.equal(demLive({observed_at: '2026-12-11T19:19:00Z', sessions: sess}, [], now).live.length, 1);
 const zero = demLive({observed_at: '2026-12-11T19:19:00Z', counts: {live: 0}, sessions: sess}, [], now);
 assert.equal(zero.live.length, 0);
 const m = tot(); Object.assign(m, zero); assert.equal(cham(m, null).find(x => x.ten === 'live-20-phut').ok, true);
 Object.assign(m, demLive({observed_at: '2026-12-11T18:59:00Z', counts: {live: 2}, sessions: sess}, [], now));
 assert.equal(cham(m, null).find(x => x.ten === 'live-20-phut').ok, false);
 Object.assign(m, demLive({observed_at: '2026-12-11T19:00:00Z', counts: {live: 2}, sessions: sess}, [], now));
 assert.equal(cham(m, null).find(x => x.ten === 'live-20-phut').ok, true);
});

// 15/12 M3 (TĐH P0): dấu vết nguồn kệ khi kệ rơi.
import {dauVetKe as _dv} from '../scripts/khach-thay.mjs';
test('dauVetKe: ghi asOf, dự phòng, giữ nguồn, đầu x-jayt và giờ quan sát mới nhất theo sàn', () => {
  const ke = {asOf: '2026-12-15T00:18:04Z', report: {commerceFallback: {reason: 'D1_UNAVAILABLE'}, sourcesHeld: [{reason: 'D1_UNAVAILABLE'}], freshness: {deals: {hidden: 5, remaining: 24}}},
    liveDeals: [{platform: 'tiki', observedAt: '2026-12-14T20:00:00Z'}, {platform: 'tiki', observedAt: '2026-12-14T22:00:00Z'}, {platform: 'cellphones', checked_at: 'x'}]};
  const h = new Headers({'x-jayt-nguon': 'quet=chung', age: '40', 'cf-cache-status': 'HIT', 'set-cookie': 'bi-mat'});
  const v = _dv(ke, h);
  assert.equal(v.asOf, '2026-12-15T00:18:04Z');
  assert.deepEqual(v.giuNguon, ['D1_UNAVAILABLE']);
  assert.equal(v.duPhong.reason, 'D1_UNAVAILABLE');
  assert.equal(v.doTuoi.remaining, 24);
  assert.equal(v.dauTraVe['x-jayt-nguon'], 'quet=chung');
  assert.equal(v.dauTraVe['set-cookie'], undefined);
  assert.equal(v.quanSatMoiNhat.Tiki, '2026-12-14T22:00:00.000Z');
  assert.equal(v.quanSatMoiNhat.CellphoneS, undefined);
});
test('dauVetKe: kệ rỗng / không đầu trả về vẫn trả khung, không ném lỗi', () => {
  const v = _dv(null, null);
  assert.deepEqual(v.giuNguon, []); assert.equal(v.duPhong, null); assert.deepEqual(v.quanSatMoiNhat, {});
});

// 16/12 M3: run 49662166474 Lazada 0 món bị ghi "go-302 Lazada:0" trong khi /go các sàn khác đều 302.
test('cham: sàn 0 món -> go-khong-co-mau hụt, go-302 vẫn đạt', () => {
  const m = tot(); m.deal.Lazada = 0; m.go = m.go.map(g => g.san === 'Lazada' ? mauGoTrong('Lazada', []) : g);
  const hut = cham(m, null).filter(x => !x.ok);
  assert.deepEqual(hut.map(x => x.ten).sort(), ['deal-moi-san-100', 'go-khong-co-mau']);
  assert.match(hut.find(x => x.ten === 'go-khong-co-mau').chiTiet, /Lazada/);
});
test('cham: có món nhưng không món nào có link /go -> vẫn hụt go-302', () => {
  const m = tot(); m.go = m.go.map(g => g.san === 'Lazada' ? mauGoTrong('Lazada', [{platform: 'Lazada'}]) : g);
  const r = cham(m, null); assert.equal(r.find(x => x.ten === 'go-302').ok, false); assert.ok(!r.some(x => x.ten === 'go-khong-co-mau'));
});
test('cham: sàn 0 món không che /go hỏng ở sàn khác; cả 5 sàn 0 món thì go-302 không được đạt', () => {
  const m = tot(); m.go = m.go.map(g => g.san === 'Lazada' ? mauGoTrong('Lazada', []) : g.san === 'Shopee' ? {...g, status: 404} : g);
  assert.equal(cham(m, null).find(x => x.ten === 'go-302').ok, false);
  assert.equal(cham({...tot(), go: SAN.map(s => mauGoTrong(s, []))}, null).find(x => x.ten === 'go-302').ok, false);
});

// 20/12 TĐH: Bản 17 chuyển sang liveDealsCot (liveDeals rỗng) -> moCotDeals / keRoi / dauVetKe phải đọc đủ 5 sàn, không báo đỏ giả.
test('moCotDeals + keRoi + dauVetKe đọc chuẩn liveDealsCot khi liveDeals rỗng', async () => {
  const {moCotDeals, keRoi, dauVetKe} = await import('../scripts/khach-thay.mjs');
  const plats = ['shopee', 'lazada', 'tiktok', 'tiki', 'cellphones'];
  const n = 150;
  const colP = Array.from({length: n}, (_, i) => plats[i % 5]);
  const colT = Array.from({length: n}, (_, i) => i % 2 === 0 ? '2026-12-20T08:00:00Z' : '2026-12-20T09:15:00Z');
  const colG = Array.from({length: n}, (_, i) => '/go/snapshot-' + String(i).padStart(24, '0'));
  const ke = {asOf: '2026-12-20T09:20:00Z', liveDeals: [], liveDealsCot: {n, k: ['platform', 'observedAt', 'goPath'], c: [colP, colT, colG]}};
  const deals = moCotDeals(ke);
  assert.equal(deals.length, 150);
  assert.equal(deals[0].goPath, '/go/snapshot-' + '0'.repeat(24));
  assert.deepEqual(demTheoSan(deals), {Shopee: 30, Lazada: 30, TikTok: 30, Tiki: 30, CellphoneS: 30});
  assert.equal(keRoi(ke, 'MSP'), null, 'trạm MSP đủ 150 món/5 sàn không được báo kệ rơi');
  const dv = dauVetKe(ke, new Headers({'x-jayt-nguon': 'ke=dung-san-tram'}));
  assert.equal(dv.quanSatMoiNhat.Shopee, '2026-12-20T09:15:00.000Z');
});
