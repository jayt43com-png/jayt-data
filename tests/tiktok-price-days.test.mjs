// 11/12 M4 (TĐH duyệt, M1 đồng ý): deal TikTok theo lịch sử giá TỰ QUAN SÁT. Giảm >= 30% so TRUNG VỊ 30 ngày,
// cần >= 7 ngày giá trước hôm nay; không đủ thì không xếp hạng (không giá gốc giả). Test viết trước mã.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeDays, medianDeals, toChunks, fromChunks, seedFromHistoryRows, MIN_DAYS, CHUNKS} from '../lib/tiktok-price-days.mjs';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 11, 5, 0, 0); // 12:00 VN
const obs = (pid, price, over = {}) => ({product_id: pid, price_vnd: price, observed_at: new Date(NOW).toISOString(), name: 'Món ' + pid, image: 'https://p16.ibyteimg.com/x.jpg', url: 'https://shop.tiktok.com/view/product/' + pid, aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/6648523843406889655?url=x', ...over});
const stateWith = (pid, prices) => {
  let s = {v: 1, items: {}};
  prices.forEach((p, i) => { s = mergeDays(s, [{product_id: pid, price_vnd: p, observed_at: new Date(NOW - (prices.length - i) * DAY).toISOString()}], NOW); });
  return s;
};

test('mergeDays giữ giá THẤP nhất mỗi ngày VN, bỏ ngày quá 35 ngày', () => {
  let s = mergeDays({v: 1, items: {}}, [obs('1000001', 200000), obs('1000001', 180000)], NOW);
  assert.deepEqual(Object.values(s.items['1000001'].d), [180000]);
  s = mergeDays(s, [{product_id: '1000001', price_vnd: 150000, observed_at: new Date(NOW - 40 * DAY).toISOString()}], NOW);
  assert.equal(Object.keys(s.items['1000001'].d).length, 1);
});

test('đủ 7 ngày, giá hôm nay thấp hơn trung vị >= 30% thì đưa lên, kèm bằng chứng trung vị/số điểm/khoảng ngày', () => {
  const s = stateWith('1000002', [200000, 210000, 200000, 190000, 200000, 205000, 200000]);
  const d = medianDeals([obs('1000002', 130000)], s, NOW);
  assert.equal(d.length, 1);
  assert.equal(d[0].price_original, 200000);
  assert.equal(d[0].pct, 35);
  assert.equal(d[0].evidence_basis, 'MEDIAN_30D_SELF_OBSERVED');
  assert.equal(d[0].discount_evidence.median_vnd, 200000);
  assert.equal(d[0].discount_evidence.points, 7);
  assert.match(d[0].discount_evidence.from, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(d[0].discount_evidence.below_usual_days, 7);
});

test('chưa đủ 7 ngày thì KHÔNG xếp hạng, dù giảm sâu', () => {
  assert.equal(MIN_DAYS, 7);
  const s = stateWith('1000003', [200000, 200000, 200000, 200000, 200000, 200000]);
  assert.equal(medianDeals([obs('1000003', 100000)], s, NOW).length, 0);
});

test('một ngày giá vọt (đỉnh giả) không kéo trung vị: giảm so đỉnh nhưng < 30% so trung vị thì bỏ', () => {
  const s = stateWith('1000004', [150000, 150000, 150000, 900000, 150000, 150000, 150000]);
  assert.equal(medianDeals([obs('1000004', 120000)], s, NOW).length, 0);
});

test('giá hôm nay không tính vào trung vị; giảm > 90% (nghi lỗi) bị bỏ; ảnh không https bị bỏ', () => {
  let s = stateWith('1000005', [200000, 200000, 200000, 200000, 200000, 200000, 200000]);
  s = mergeDays(s, [obs('1000005', 50000)], NOW);
  assert.equal(medianDeals([obs('1000005', 15000)], s, NOW).length, 0);
  assert.equal(medianDeals([obs('1000005', 100000, {image: 'http://x/y.jpg'})], s, NOW).length, 0);
  assert.equal(medianDeals([obs('1000005', 100000)], s, NOW).length, 1);
});

test('chia 16 khóa jayt_kv và ghép lại không mất dữ liệu; mỗi khóa < 1 MB', () => {
  let s = {v: 1, items: {}};
  const many = Array.from({length: 3000}, (_, i) => obs(String(2000000 + i), 100000 + i));
  s = mergeDays(s, many, NOW);
  const ch = toChunks(s);
  assert.equal(ch.length, CHUNKS);
  assert.ok(ch.every(c => /^tiktok-price:\d{2}$/.test(c.key) && c.payload.length < 1_000_000));
  const back = fromChunks(ch.map(c => ({key: c.key, payload: c.payload})));
  assert.equal(Object.keys(back.items).length, 3000);
});

test('gieo từ lịch sử jsonl cũ (tiktok:<id>, price_vnd, observed_at)', () => {
  const s = seedFromHistoryRows({v: 1, items: {}}, [{item_id: 'tiktok:1000006', price_vnd: 99000, observed_at: new Date(NOW - 2 * DAY).toISOString(), source_kind: 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED'}], NOW);
  assert.equal(Object.values(s.items['1000006'].d)[0], 99000);
});

// 12/12 M1 B3
import {gopDealTrungVi} from '../lib/tiktok-price-days.mjs';
import {KEYWORD_GROUPS, nhomKeTiep} from '../scripts/tiktok-deep-deals-cloud.mjs';
test('gopDealTrungVi: chỉ nhận trung vị, giữ lượt trước tới 24 giờ, vừa đọc lại mà hết giảm thì gỡ', () => {
  const now = Date.parse('2026-12-20T10:00:00Z'), at = h => new Date(now - h * 3600000).toISOString();
  const x = (id, basis = 'MEDIAN_30D_SELF_OBSERVED', t = at(0)) => ({product_id: id, name: 'món ' + id, price_vnd: 60000, update_time: t, evidence_basis: basis, discount_evidence: {median_vnd: 100000, points: 8, from: '2026-12-12', to: '2026-12-19'}});
  const cu = {items: {a: {at: at(5)}, b: {at: at(25)}, c: {at: at(5)}}};
  const r = gopDealTrungVi(cu, {at: at(0), items: [x('1'), x('2', 'KHAC'), x('3', undefined, at(30))], da_doc: ['c', '1']}, now);
  assert.deepEqual(Object.keys(r.items).sort(), ['1', 'a']); assert.equal(r.items['1'].median_vnd, 100000);
  assert.deepEqual(gopDealTrungVi(null, null, now).items, {});
});
test('nhóm từ khóa xoay theo lượt trước, không trùng từ, cỡ bằng nhau để không tăng lượt gọi', () => {
  assert.equal(nhomKeTiep(null), 0); assert.equal(nhomKeTiep({diagnostics: {keyword_group: 0}}), 1); assert.equal(nhomKeTiep({diagnostics: {keyword_group: KEYWORD_GROUPS.length - 1}}), 0);
  const all = KEYWORD_GROUPS.flat(); assert.equal(new Set(all).size, all.length); for (const g of KEYWORD_GROUPS) assert.ok(g.length <= 41 && g.length >= 38, String(g.length));
});
