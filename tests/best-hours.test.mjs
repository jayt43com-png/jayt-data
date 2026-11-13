import test from 'node:test';
import assert from 'node:assert/strict';
import {bestHours, BEST_HOURS_RULES} from '../lib/best-hours.mjs';

const DAY = 86400000, now = Date.parse('2026-12-20T05:00:00Z');
// Vietnam hour h on day d (counted back from now) as an ISO instant.
const at = (daysAgo, hour) => new Date(Date.UTC(2026, 11, 20 - daysAgo, hour - 7, 0, 0)).toISOString();
const point = (item, daysAgo, hour, price, extra = {}) => ({item_id: item, platform: 'shopee', category: 'phụ kiện', price_vnd: price, observed_at: at(daysAgo, hour), ...extra});
// A long, ordinary history: 3 observations a day at 100000 for two items.
function history(days) {
 const rows = [];
 for (let d = 1; d <= days; d++) for (const item of ['a', 'b']) for (const hour of [9, 13, 21]) rows.push(point(item, d, hour, 100000));
 return rows;
}
// `count` observations at Vietnam hour 0 (two items alternate, one observation per item per day), at `price`.
function night(count, price, extra) {
 const rows = [];
 for (let i = 0; i < count; i++) rows.push(point(i % 2 ? 'b' : 'a', 1 + Math.floor(i / 2), 0, price, extra));
 return rows;
}

test('20 observations and a 5% gap -> best_hours exists with the real hour', () => {
 const observations = night(20, 95000);
 const out = bestHours([...history(40), ...observations], {now});
 assert.deepEqual(Object.keys(out.best_hours), ['phụ kiện']);
 const row = out.best_hours['phụ kiện'].shopee;
 assert.deepEqual(row.hours, [0]);
 assert.equal(row.n, observations.length);
 assert.equal(row.median_gap_pct, 5);
 assert.equal(out.subsections, 1);
});

test('19 observations -> nothing, even with a large gap', () => {
 assert.deepEqual(bestHours([...history(40), ...night(19, 80000)], {now}).best_hours, {});
});

test('a 4.9% gap -> nothing', () => {
 assert.deepEqual(bestHours([...history(40), ...night(20, 95100)], {now}).best_hours, {});
});

test('history shorter than 30 days -> empty, with the date it can first speak', () => {
 const out = bestHours([...history(29), ...night(20, 80000)], {now});
 assert.deepEqual(out.best_hours, {});
 assert.equal(out.subsections, 0);
 assert.ok(out.history_days < BEST_HOURS_RULES.minDays);
 assert.equal(Date.parse(out.eligible_from), Date.parse(at(29, 9)) + 30 * DAY);
 assert.deepEqual(bestHours([], {now}), {best_hours: {}, history_days: 0, eligible_from: null, subsections: 0});
});

test('fixture rows, future rows, invalid prices and unsafe categories never count', () => {
 const bad = [...night(20, 80000, {fixtureOnly: true}), ...night(20, 80000, {observed_at: new Date(now + DAY).toISOString()}),
  ...night(20, 0), ...night(20, 80000, {price_vnd: 1.5}), ...night(20, 80000, {category: '<b>x</b>'}), ...night(20, 80000, {category: ' '})];
 assert.deepEqual(bestHours([...history(40), ...bad], {now}).best_hours, {});
});

test('every claimed hour is one that has real observations (no invented hours)', () => {
 const rows = [...history(40), ...night(30, 90000)];
 const out = bestHours(rows, {now}).best_hours['phụ kiện'].shopee;
 const seen = new Set(rows.map(row => (new Date(Date.parse(row.observed_at) + 7 * 3600000)).getUTCHours()));
 for (const hour of out.hours) assert.ok(seen.has(hour));
 assert.ok(out.n >= BEST_HOURS_RULES.minObservations);
});

test('platforms and categories stay separate', () => {
 const other = history(40).map(row => ({...row, platform: 'tiki', category: 'sách'}));
 const out = bestHours([...history(40), ...night(20, 95000), ...other], {now}).best_hours;
 assert.deepEqual(Object.keys(out), ['phụ kiện']);
 assert.deepEqual(Object.keys(out['phụ kiện']), ['shopee']);
});

test('weekday is claimed only when that day alone has 20 observations and a 5% gap', () => {
 const plain = bestHours([...history(40), ...night(20, 95000)], {now}).best_hours['phụ kiện'].shopee;
 assert.equal(plain.day_of_week, null, 'night deals spread over many weekdays do not name a day');
});

test('mutation check: lowering the minimum observations would let 19 through', () => {
 const loose = bestHours([...history(40), ...night(19, 80000)], {now, rules: {...BEST_HOURS_RULES, minObservations: 10}});
 assert.deepEqual(Object.keys(loose.best_hours), ['phụ kiện']);
});

// --- snapshot slice (currentBestHours) and build wiring ---
import {currentBestHours} from '../lib/best-hours.mjs';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schemaJson from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const report = (extra = {}) => ({schema: 'jayt-best-hours-v1', as_of: new Date(now - 3600000).toISOString(), points: 900, history_days: 31,
 eligible_from: new Date(now - 40 * DAY).toISOString(), subsections: 1,
 best_hours: {'phụ kiện': {shopee: {hours: [0, 1], day_of_week: null, median_gap_pct: 6.5, n: 24}}}, ...extra});
test('currentBestHours: đủ 30 ngày -> có tuyên bố và trạng thái ready kèm ngày đủ', () => {
 const out = currentBestHours(report(), {now});
 assert.equal(out.best_hours_status.ready, true);
 assert.deepEqual(out.best_hours['phụ kiện'].shopee.hours, [0, 1]);
});
test('currentBestHours: chưa đủ 30 ngày -> không tuyên bố, ghi rõ ngày đủ', () => {
 const out = currentBestHours(report({history_days: 12, eligible_from: new Date(now + 18 * DAY).toISOString()}), {now});
 assert.equal(out.best_hours_status.ready, false);
 assert.equal(out.best_hours_status.eligible_from, new Date(now + 18 * DAY).toISOString());
 assert.equal(Object.hasOwn(out, 'best_hours'), false);
});
test('currentBestHours: báo cáo cũ > 8 ngày, sai schema, tuyên bố dưới ngưỡng -> bỏ', () => {
 assert.deepEqual(currentBestHours(report({as_of: new Date(now - 9 * DAY).toISOString()}), {now}), {});
 assert.deepEqual(currentBestHours({...report(), schema: 'x'}, {now}), {});
 assert.deepEqual(currentBestHours(null, {now}), {});
 const weak = report({best_hours: {'phụ kiện': {shopee: {hours: [0], day_of_week: null, median_gap_pct: 4.9, n: 24},
  lazada: {hours: [0], day_of_week: null, median_gap_pct: 8, n: 19}, tiki: {hours: [24], day_of_week: null, median_gap_pct: 8, n: 30}}}});
 assert.equal(Object.hasOwn(currentBestHours(weak, {now}), 'best_hours'), false);
});
test('build-snapshot nối best_hours: đủ lịch sử -> snapshot có khối, đúng schema; thiếu -> chỉ có trạng thái', async () => {
 const input = await snapshotSample();
 input.bestHours = report({as_of: new Date(sampleNow - 3600000).toISOString(), eligible_from: new Date(sampleNow - 40 * DAY).toISOString()});
 const ready = buildSnapshot(input, {now: sampleNow, allowFixtures: true});
 assert.equal(ready.best_hours_status.ready, true);
 assert.ok(ready.best_hours['phụ kiện'].shopee);
 assert.deepEqual(schemaErrors(ready, schemaJson), []);
 input.bestHours = report({as_of: new Date(sampleNow - 3600000).toISOString(), history_days: 3, eligible_from: new Date(sampleNow + 27 * DAY).toISOString()});
 const early = buildSnapshot(input, {now: sampleNow, allowFixtures: true});
 assert.equal(early.best_hours_status.ready, false);
 assert.equal(Object.hasOwn(early, 'best_hours'), false);
 delete input.bestHours;
 assert.equal(Object.hasOwn(buildSnapshot(input, {now: sampleNow, allowFixtures: true}), 'best_hours_status'), false);
});
