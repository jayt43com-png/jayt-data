import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {summarizeHistory, runPriceHistoryHealth} from '../scripts/price-history-health.mjs';

const now = Date.parse('2026-11-14T05:00:00Z'), DAY = 86400000;
const pt = (item, daysAgo, extra = {}) => ({item_id: item, platform: 'tiki', price_vnd: 1000, observed_at: new Date(now - daysAgo * DAY).toISOString(), ...extra});
test('phân bố số ngày thật: 7 ngày liên tiếp -> sẵn sàng; hai điểm cùng ngày chỉ tính một', () => {
 const points = [...[1, 2, 3, 4, 5, 6, 7].map(d => pt('a', d)), pt('a', 1), pt('b', 1), pt('b', 2)];
 const s = summarizeHistory(points, {now});
 assert.equal(s.items, 2); assert.equal(s.items_ready, 1); assert.deepEqual(s.distinct_days_distribution, {'>=7': 1, '2': 1});
 assert.equal(s.ok, true);
});
test('thiếu điểm một ngày trong 3 ngày gần nhất -> cờ missing_days, ok=false', () => {
 const s = summarizeHistory([pt('a', 1), pt('a', 3)], {now});
 assert.equal(s.ok, false); assert.equal(s.missing_days.length, 1);
});
test('điểm giả, tương lai, thiếu item_id hoặc giờ hỏng -> không tính', () => {
 const s = summarizeHistory([pt('a', 1, {fixtureOnly: true}), pt('a', -1), {price_vnd: 1, observed_at: new Date(now - DAY).toISOString()}, pt('b', 1, {observed_at: 'bad'})], {now});
 assert.equal(s.items, 0); assert.equal(s.points, 0);
});
test('đột biến: ngưỡng 7 ngày -> 6 ngày không ready', () => {
 const s = summarizeHistory([1, 2, 3, 4, 5, 6].map(d => pt('a', d)), {now});
 assert.equal(s.items_ready, 0); assert.ok(s.earliest_next_ready_day);
});
test('runPriceHistoryHealth đọc tệp jsonl cục bộ, bỏ .fixture, ghi báo cáo', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'phh-'));
 try {
  await writeFile(join(dir, 'tiki.jsonl'), [1, 2, 3].map(d => JSON.stringify(pt('a', d))).join('\n') + '\n{torn');
  await writeFile(join(dir, 'tiki.fixture.jsonl'), JSON.stringify(pt('zz', 1)) + '\n');
  const out = join(dir, 'out', 'h.json');
  const report = await runPriceHistoryHealth({directory: dir, outFile: out, now});
  assert.equal(report.items, 1); assert.equal(JSON.parse(await readFile(out, 'utf8')).schema, 'jayt-price-history-health-v1');
 } finally { await rm(dir, {recursive: true, force: true}); }
});