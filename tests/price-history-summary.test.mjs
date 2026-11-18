import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dedupePriceObservations} from '../lib/price-observation-dedupe.mjs';
import {readFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {priceHistorySummary, formatPriceHistorySummaryText} from '../lib/price-history-summary.mjs';

const iso = (dayOffset, hourUtc = 5, minuteUtc = 0) =>
 new Date(Date.UTC(2026, 10, 1 + dayOffset, hourUtc, minuteUtc, 0)).toISOString();

const makeObs = (dayOffset, amount, extra = {}) => ({
 item_id: 'fixture-item',
 platform: 'shopee',
 price_vnd: amount,
 observed_at: typeof dayOffset === 'number' ? iso(dayOffset) : dayOffset,
 source: 'fixture',
 ...extra
});

const buildSeries = (days, priceAt = () => 100000) =>
 Array.from({length: days}, (_, index) => makeObs(index, priceAt(index)));

test('ngưỡng ngày: 6 ngày -> vắng mặt (null)', () => {
 const rows = buildSeries(6, index => 100000 + index * 10000);
 assert.equal(priceHistorySummary(rows, {current_vnd: 90000}), null);
});

test('ngưỡng ngày: đúng 7 ngày và đủ current -> có đầy đủ price_history_summary', () => {
 const prices = [120000, 100000, 150000, 180000, 200000, 140000, 160000];
 const rows = prices.map((amount, index) => makeObs(index, amount));
 const summary = priceHistorySummary(rows, {current_vnd: 150000});
 assert.deepEqual(summary, {
  days_observed: 7,
  first_seen: iso(0),
  low_vnd: 100000,
  low_seen_at: iso(1),
  high_vnd: 200000,
  current_vnd: 150000,
  position: 'giua',
  text_code: null,
  text_vars: null
 });
 assert.equal(formatPriceHistorySummaryText(summary), null);
});

test('vị trí giá: current = low -> thap_nhat và có text_code low_in_days', () => {
 const prices = [120000, 100000, 150000, 180000, 200000, 140000, 160000];
 const rows = prices.map((amount, index) => makeObs(index, amount));
 const summary = priceHistorySummary(rows, {current_vnd: 100000});
 assert.equal(summary.position, 'thap_nhat');
 assert.equal(summary.text_code, 'low_in_days');
 assert.deepEqual(summary.text_vars, {days_observed: 7});
 assert.equal(formatPriceHistorySummaryText(summary), 'Thấp nhất trong 7 ngày JayT ghi');
});

test('vị trí giá: current = high -> cao và không phát text_code low_in_days', () => {
 const prices = [120000, 100000, 150000, 180000, 200000, 140000, 160000];
 const rows = prices.map((amount, index) => makeObs(index, amount));
 const summary = priceHistorySummary(rows, {current_vnd: 200000});
 assert.equal(summary.position, 'cao');
 assert.equal(summary.text_code, null);
 assert.equal(summary.text_vars, null);
 assert.equal(formatPriceHistorySummaryText(summary), null);
});

test('vị trí giá: các ngưỡng biên 10% (thap_nhat, gan_thap, giua, cao) và giá phẳng', () => {
 const prices = [100000, 120000, 150000, 180000, 200000, 140000, 160000];
 const rows = prices.map((amount, index) => makeObs(index, amount));
 for (const [current, expected] of [
  [90000, 'thap_nhat'],
  [100000, 'thap_nhat'],
  [100001, 'gan_thap'],
  [110000, 'gan_thap'],
  [110001, 'giua'],
  [189999, 'giua'],
  [190000, 'cao'],
  [200000, 'cao'],
  [250000, 'cao']
 ]) {
  const summary = priceHistorySummary(rows, {current_vnd: current});
  assert.equal(summary.position, expected, `current=${current}`);
  assert.equal(summary.text_code, expected === 'thap_nhat' ? 'low_in_days' : null);
 }
 const flat = buildSeries(7, () => 100000);
 assert.equal(priceHistorySummary(flat, {current_vnd: 100000}).position, 'thap_nhat');
 assert.equal(priceHistorySummary(flat, {current_vnd: 120000}).position, 'cao');
});

test('ngày Việt Nam: 2 quan sát cùng ngày VN chỉ tính 1 ngày (gồm ranh giới 17:00Z)', () => {
 // 2026-11-01T18:00:00Z = 01:00+07 ngày 02/11; 2026-11-02T01:00:00Z = 08:00+07 ngày 02/11
 const sameVnDay = [
  makeObs('2026-11-01T18:00:00Z', 110000),
  makeObs('2026-11-02T01:00:00Z', 100000),
  makeObs('2026-11-03T05:00:00Z', 120000),
  makeObs('2026-11-04T05:00:00Z', 130000),
  makeObs('2026-11-05T05:00:00Z', 140000),
  makeObs('2026-11-06T05:00:00Z', 150000),
  makeObs('2026-11-07T05:00:00Z', 160000)
 ];
 // 7 bản ghi nhưng chỉ 6 ngày VN -> vắng
 assert.equal(priceHistorySummary(sameVnDay, {current_vnd: 100000}), null);

 // 2026-11-01T16:59:59Z = 23:59:59+07 ngày 01/11 -> thêm thành 7 ngày VN
 const sevenVnDays = [...sameVnDay, makeObs('2026-11-01T16:59:59Z', 125000)];
 const summary = priceHistorySummary(sevenVnDays, {current_vnd: 100000});
 assert.equal(summary.days_observed, 7);
 assert.equal(summary.first_seen, '2026-11-01T16:59:59Z');
 assert.equal(summary.low_vnd, 100000);
});

test('nhãn 30 ngày: 29 ngày không có chữ "30 ngày", đủ 30 ngày mới có "30 ngày"', () => {
 const rows29 = buildSeries(29, index => 100000 + index * 1000);
 const summary29 = priceHistorySummary(rows29, {current_vnd: 100000});
 assert.equal(summary29.days_observed, 29);
 assert.equal(summary29.text_code, 'low_in_days');
 assert.deepEqual(summary29.text_vars, {days_observed: 29});
 const text29 = formatPriceHistorySummaryText(summary29);
 assert.equal(text29, 'Thấp nhất trong 29 ngày JayT ghi');
 assert.equal(text29.includes('30 ngày'), false);

 const rows30 = buildSeries(30, index => 100000 + index * 1000);
 const summary30 = priceHistorySummary(rows30, {current_vnd: 100000});
 assert.equal(summary30.days_observed, 30);
 assert.deepEqual(summary30.text_vars, {days_observed: 30});
 assert.equal(formatPriceHistorySummaryText(summary30), 'Thấp nhất trong 30 ngày JayT ghi');
});

test('thiếu current hoặc current không hợp lệ -> vắng mặt (null)', () => {
 const rows = buildSeries(7, index => 100000 + index * 5000);
 assert.equal(priceHistorySummary(rows), null);
 for (const bad of [undefined, null, 0, -10000, NaN, Infinity, '100000', 100000.5]) {
  assert.equal(priceHistorySummary(rows, {current_vnd: bad}), null);
 }
});

test('hợp đồng nguồn & cửa sổ thời gian: loại điểm thiếu nguồn, giờ lỗi, xung đột hoặc tương lai', () => {
 const rejectMutators = [
  row => { delete row.source; },
  row => { row.source = '   '; },
  row => { delete row.observed_at; },
  row => { row.observed_at = '2026-11-01'; },
  row => { row.observed_at = '2026-02-30T05:00:00Z'; },
  row => { row.conflicted = true; },
  row => { row.price_vnd = 0; }
 ];
 for (const mutate of rejectMutators) {
  const rows = buildSeries(7, () => 100000);
  mutate(rows[0]);
  assert.equal(priceHistorySummary(rows, {current_vnd: 100000}), null);
 }
 // Tương lai so với now hoặc ngoài windowDays -> loại điểm đó, chỉ còn 6 ngày -> null
 const rows = buildSeries(7, () => 100000);
 assert.equal(priceHistorySummary(rows, {current_vnd: 100000, now: iso(5)}), null);
 assert.equal(priceHistorySummary(rows, {current_vnd: 100000, now: iso(6), windowDays: 6}), null);
 assert.equal(priceHistorySummary(rows, {current_vnd: 100000, source: ''}), null);
});

test('tích hợp dedupe và bất biến đầu vào không thứ tự', () => {
 const makeDedupeObs = (dayOffset, amount) => makeObs(dayOffset, amount, {sku: 'sku-1', price: amount});
 const raw = [
  makeDedupeObs(6, 160000),
  makeDedupeObs(0, 120000),
  makeDedupeObs(0, 120000),
  makeDedupeObs(1, 95000),
  makeDedupeObs(2, 130000),
  makeDedupeObs(3, 140000),
  makeDedupeObs(4, 150000),
  makeDedupeObs(5, 110000)
 ];
 const deduped = dedupePriceObservations(raw);
 const frozen = Object.freeze(deduped.rows.map(row => Object.freeze({...row})));
 const summary = priceHistorySummary(frozen, {current_vnd: 95000});
 assert.equal(summary.days_observed, 7);
 assert.equal(summary.first_seen, iso(0));
 assert.equal(summary.low_vnd, 95000);
 assert.equal(summary.low_seen_at, iso(1));
 assert.equal(summary.high_vnd, 160000);
 assert.equal(summary.position, 'thap_nhat');
});

test('hồi quy đột biến: hạ ngưỡng MIN_DAYS hoặc đổi múi giờ VN -> test bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/price-history-summary.mjs', import.meta.url), 'utf8');
 const dataWindowUrl = JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href);

 const mutantDays = source.replace("'./data-window.mjs'", dataWindowUrl).replace('MIN_DAYS = 7', 'MIN_DAYS = 6');
 assert.notEqual(mutantDays, source);
 const modDays = await import('data:text/javascript;base64,' + Buffer.from(mutantDays).toString('base64'));
 assert.throws(() => assert.equal(modDays.priceHistorySummary(buildSeries(6), {current_vnd: 100000}), null),
  {code: 'ERR_ASSERTION'});

 const mutantTz = source.replace("'./data-window.mjs'", dataWindowUrl).replace('VN_OFFSET = 7 * 3600000', 'VN_OFFSET = 0');
 assert.notEqual(mutantTz, source);
 const modTz = await import('data:text/javascript;base64,' + Buffer.from(mutantTz).toString('base64'));
 // 01T18:00Z và 02T01:00Z cùng ngày VN (02/11) nhưng khác ngày UTC -> theo VN chỉ có 6 ngày (vắng), theo UTC thành 7 ngày.
 const vnSameUtcDiff = [
  makeObs('2026-11-01T18:00:00Z', 100000),
  makeObs('2026-11-02T01:00:00Z', 110000),
  makeObs('2026-11-03T05:00:00Z', 120000),
  makeObs('2026-11-04T05:00:00Z', 130000),
  makeObs('2026-11-05T05:00:00Z', 140000),
  makeObs('2026-11-06T05:00:00Z', 150000),
  makeObs('2026-11-07T05:00:00Z', 160000)
 ];
 assert.throws(() => assert.equal(modTz.priceHistorySummary(vnSameUtcDiff, {current_vnd: 100000}), null),
  {code: 'ERR_ASSERTION'});
});

test('dữ liệu thật (read-only): đo số deal có trường / tổng theo sàn và số deal thap_nhat', async t => {
 let snapshot = null;
 try {
  snapshot = JSON.parse(await readFile(new URL('../state/site-snapshot.json', import.meta.url), 'utf8'));
 } catch (error) {
  if (error.code !== 'ENOENT') throw error;
 }
 const now = snapshot?.generatedAt ? Date.parse(snapshot.generatedAt) : Date.now();
 const historyDir = fileURLToPath(new URL('../state/price-history', import.meta.url));
 const points = await readFeedPriceHistory({directory: historyDir, now, minimumDays: 0});
 const bySku = new Map();
 const byPlatformSku = new Map();
 for (const point of points) {
  if (!bySku.has(point.item_id)) bySku.set(point.item_id, []);
  bySku.get(point.item_id).push(point);
  const fullKey = point.platform + ':' + point.item_id;
  if (!byPlatformSku.has(fullKey)) byPlatformSku.set(fullKey, []);
  byPlatformSku.get(fullKey).push(point);
 }

 const deals = snapshot?.shelves?.find(shelf => shelf.id === 'deals')?.items ?? [];
 const dealStats = Object.create(null);
 for (const deal of deals) {
  const platform = deal.platform ?? 'unknown';
  dealStats[platform] ??= {total: 0, with_summary: 0, thap_nhat: 0};
  dealStats[platform].total++;
  const obs = byPlatformSku.get(deal.id) ?? bySku.get(deal.id) ?? [];
  const summary = priceHistorySummary(obs, {current_vnd: deal.priceVnd, now});
  if (summary) {
   dealStats[platform].with_summary++;
   if (summary.position === 'thap_nhat') dealStats[platform].thap_nhat++;
   assert.ok(summary.days_observed >= 7);
   assert.ok(summary.low_vnd <= summary.high_vnd);
  }
 }

 const storeStats = Object.create(null);
 for (const [key, obs] of byPlatformSku.entries()) {
  const platform = obs[0]?.platform ?? key.split(':')[0];
  storeStats[platform] ??= {skus: 0, with_summary: 0, thap_nhat: 0};
  storeStats[platform].skus++;
  const latest = obs.reduce((best, cur) => Date.parse(cur.observed_at) > Date.parse(best.observed_at) ? cur : best, obs[0]);
  const summary = priceHistorySummary(obs, {current_vnd: latest?.price_vnd, now});
  if (summary) {
   storeStats[platform].with_summary++;
   if (summary.position === 'thap_nhat') storeStats[platform].thap_nhat++;
   assert.ok(summary.days_observed >= 7);
   assert.ok(summary.low_vnd <= summary.high_vnd);
   assert.equal(summary.text_code, summary.position === 'thap_nhat' ? 'low_in_days' : null);
  }
 }

 t.diagnostic(JSON.stringify({
  snapshot_deals: deals.length > 0 ? dealStats : 'chua do duoc (0 deal trong state/site-snapshot.json)',
  price_history_skus: bySku.size > 0 ? storeStats : 'chua do duoc (0 ban ghi trong state/price-history)'
 }));
});

test('copy-gate: câu hiển thị low_in_days (7, 29, 30 ngày) đạt cổng copyGate', async () => {
 const {copyGate} = await import('../lib/copy-gate.mjs');
 for (const days of [7, 29, 30]) {
  const summary = priceHistorySummary(buildSeries(days, index => 100000 + index * 1000), {current_vnd: 100000});
  const text = formatPriceHistorySummaryText(summary);
  assert.equal(copyGate(text), true);
 }
});
