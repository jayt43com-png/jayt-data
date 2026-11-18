import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dedupePriceObservations} from '../lib/price-observation-dedupe.mjs';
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
 assert.equal(formatPriceHistorySummaryText({...summary29, text_vars: summary30.text_vars}), null);
 assert.equal(formatPriceHistorySummaryText({...summary30, text_vars: summary29.text_vars}), null);
 assert.equal(formatPriceHistorySummaryText({...summary30, text_vars: {}}), null);
 assert.equal(formatPriceHistorySummaryText({...summary30, days_observed: undefined}), null);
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

test('nguồn thử: điểm đánh dấu thử chỉ được tính trong snapshot thử', () => {
 const rows = buildSeries(7, index => 100000 + index * 1000)
  .map(row => ({...row, source: 'Shopee API'}));
 const live = {current_vnd: 100000, allowFixtures: false};
 assert.equal(priceHistorySummary(rows, live).days_observed, 7);
 for (const fixture of [{source: 'fixture'}, {source_kind: 'FIXTURE_API'}, {fixtureOnly: true}]) {
  const mixed = [{...rows[0], ...fixture}, ...rows.slice(1)];
  assert.equal(priceHistorySummary(mixed, live), null);
  assert.equal(priceHistorySummary(mixed, {...live, allowFixtures: true}).days_observed, 7);
 }
 const noisy = [...Array.from({length: 40}, (_, i) => makeObs(i + 10, 1)), ...rows];
 const summary = priceHistorySummary(noisy, live);
 assert.equal(summary.days_observed, 7);
 assert.equal(summary.low_vnd, 100000);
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

function dealCoverage(snapshot) {
 const deals = snapshot.shelves?.find(shelf => shelf.id === 'deals')?.items ?? [];
 const details = new Map((snapshot.productDetails ?? []).map(row => [row.itemId, row]));
 const byPlatform = new Map();
 for (const deal of deals) {
  const platform = deal.platform ?? 'unknown';
  if (!byPlatform.has(platform)) byPlatform.set(platform, {total: 0, with_summary: 0, thap_nhat: 0});
  const counts = byPlatform.get(platform);
  counts.total++;
  const summary = details.get(deal.id)?.price_history_summary;
  if (!summary) continue;
  assert.ok(summary.days_observed >= 7);
  assert.ok(summary.low_vnd <= summary.high_vnd);
  assert.equal(summary.current_vnd, deal.priceVnd);
  counts.with_summary++;
  if (summary.position === 'thap_nhat') counts.thap_nhat++;
 }
 return Object.fromEntries(byPlatform);
}

test('độ phủ snapshot: chỉ đếm trường xuất cho deal đúng mã món và sàn', () => {
 const rows = buildSeries(7, i => 100000 + i * 1000);
 const shopee = {id: 'shopee:1', platform: 'shopee', priceVnd: 100000};
 const tiki = {id: 'tiki:1', platform: 'tiki', priceVnd: 106000};
 const snapshot = {
  shelves: [{id: 'deals', items: [shopee, {...shopee, id: 'shopee:2'}, tiki]}],
  productDetails: [shopee, tiki, {...shopee, id: 'shopee:books'}].map(deal => ({
   itemId: deal.id, price_history_summary: priceHistorySummary(rows, {current_vnd: deal.priceVnd})
  }))
 };
 assert.deepEqual(dealCoverage(snapshot), {
  shopee: {total: 2, with_summary: 1, thap_nhat: 1},
  tiki: {total: 1, with_summary: 1, thap_nhat: 0}
 });
});

test('dữ liệu thật: đo độ phủ theo sàn trên snapshot đã xuất', async t => {
 for (const path of ['state/cloud/site-snapshot.json', 'state/site-snapshot.json']) {
  let snapshot;
  try {
   snapshot = JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'));
  } catch (error) {
   if (error.code !== 'ENOENT') throw error;
   continue;
  }
  if (snapshot.fixtureOnly !== false) continue;
  const byPlatform = dealCoverage(snapshot);
  t.diagnostic(JSON.stringify({path, generatedAt: snapshot.generatedAt, by_platform: byPlatform}));
  if (!Object.keys(byPlatform).length) t.skip('Snapshot cục bộ có 0 deal. Đo lại ở kỳ sản xuất.');
  return;
 }
 t.skip('Thiếu snapshot thật để đếm deal.');
});

test('copy-gate: câu hiển thị low_in_days (7, 29, 30 ngày) đạt cổng copyGate', async () => {
 const {copyGate} = await import('../lib/copy-gate.mjs');
 for (const days of [7, 29, 30]) {
  const summary = priceHistorySummary(buildSeries(days, index => 100000 + index * 1000), {current_vnd: 100000});
  const text = formatPriceHistorySummaryText(summary);
  assert.equal(copyGate(text), true);
 }
});
