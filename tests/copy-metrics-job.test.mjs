import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {aggregateCopyMetrics, rankCopyVariants, metricId, readCopyMetrics, refreshCopyMetrics, runCopyMetrics, copyMetricsReport} from '../scripts/copy-metrics.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {prepareCopyVariants} from '../scripts/copy-engine.mjs';
import {templateBank} from '../lib/copy-bank.mjs';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const fixture = JSON.parse(await readFile('tests/fixtures/V2-351/events.json', 'utf8'));
const now = Date.parse(fixture.observed_at);
const row = (kind, total, change = {}) => ({day: '2026-11-09', kind, total, copy_id: 'tip:fixture', tone: 'neutral', context: 'home', ...change});
const metric = (copy_id, views = 200, taps = 20, go = 10) => ({copy_id, tone: 'neutral', views, taps, go, rate: go / taps});
async function temp(t) {
 const dir = await mkdtemp(join(tmpdir(), 'copy-metrics-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 return join(dir, 'metrics.json');
}

test('aggregation: kinds, duplicate keys and contexts -> exact anonymous totals', () => {
 assert.deepEqual(aggregateCopyMetrics(fixture.rows, {now}), [{copy_id: 'tip:fixture', tone: 'neutral', views: 200, taps: 20, go: 5, rate: 0.25}]);
 assert.equal(aggregateCopyMetrics([row('copy_view', 100), row('copy_view', 100, {context: 'saved'})], {now})[0].views, 200);
});
test('aggregation: missing fields or invalid kind, tone, context, date and totals -> held', () => {
 for (const key of Object.keys(row('copy_view', 1))) {
  const invalid = row('copy_view', 1); delete invalid[key];
  assert.throws(() => aggregateCopyMetrics([invalid], {now}), /INVALID/);
 }
 for (const change of [{total: 0}, {total: -1}, {total: 1.2}, {kind: 'click'}, {tone: 'hot'},
  {context: 'https://private.test'}, {copy_id: 'user@example.com'}, {copy_id: 'https://private.test'}, {day: '2026-02-30'}])
  assert.throws(() => aggregateCopyMetrics([row('copy_view', 1, change)], {now}), /INVALID/);
});
test('aggregation: completed VN week boundaries, empty and zero taps -> no invented rate', () => {
 assert.deepEqual(aggregateCopyMetrics([], {now}), []);
 assert.equal(aggregateCopyMetrics([row('copy_view', 1, {day: '2026-11-04'})], {now})[0].rate, null);
 for (const day of ['2026-11-03', '2026-11-11']) assert.throws(() => aggregateCopyMetrics([row('go', 1, {day})], {now}));
});
test('aggregation: many valid rows and overflowing counters -> process or hold', () => {
 assert.equal(aggregateCopyMetrics(Array.from({length: 10000}, () => row('copy_view', 1)), {now})[0].views, 10000);
 assert.throws(() => aggregateCopyMetrics([row('go', Number.MAX_SAFE_INTEGER), row('go', 1)], {now}), /OVERFLOW/);
});
test('privacy: extra identities -> only six aggregate fields exported', () => {
 const output = aggregateCopyMetrics([row('copy_view', 200, {ip: '203.0.113.1', email: 'private@example.com', session: 'PRIVATE', url: 'https://private.test'})], {now});
 assert.deepEqual(Object.keys(output[0]), ['copy_id', 'tone', 'views', 'taps', 'go', 'rate']);
 assert.doesNotMatch(JSON.stringify(output), /203\.0|PRIVATE|private|https:|@/);
});
test('ranking: every alternative at 200 -> descending go per tap, stable ties', () => {
 assert.deepEqual(rankCopyVariants(['a', 'b', 'c'], [metric('a'), metric('b', 200, 20, 15), metric('c')]), ['b', 'a', 'c']);
});
test('ranking: one alternative at 199 or absent -> exact original order', () => {
 for (const metrics of [[metric('a', 199), metric('b', 200, 20, 19)], [metric('a')], [], undefined])
  assert.deepEqual(rankCopyVariants(['a', 'b'], metrics), ['a', 'b']);
});
test('mutation: lower 200-view gate to 199 -> threshold assertion catches regression', async () => {
 let source = await readFile('scripts/copy-metrics.mjs', 'utf8');
 assert.ok(source.includes('row.views < 200'));
 source = source.replace('row.views < 200', 'row.views < 199');
 for (const file of ['./price-feed-job.mjs', '../lib/traffic.mjs'])
  source = source.replace(`from '${file}'`, `from '${new URL(file, pathToFileURL(join(process.cwd(), 'scripts/copy-metrics.mjs'))).href}'`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 assert.throws(() => assert.deepEqual(mutant.rankCopyVariants(['a', 'b'], [metric('a', 199), metric('b', 200, 20, 19)]), ['a', 'b']), assert.AssertionError);
});
test('ranking: zero taps, duplicate, mismatched tone or impossible funnel -> original order', () => {
 for (const metrics of [[metric('a'), metric('a'), metric('b')], [metric('a'), {...metric('b'), tone: 'friendly'}],
  [metric('a'), metric('b', 200, 0, 0)], [metric('a'), metric('b', 200, 20, 21)],
  [metric('a'), metric('b', 200, 201, 20)], [metric('a'), {...metric('b'), rate: 1}]])
  assert.deepEqual(rankCopyVariants(['a', 'b'], metrics), ['a', 'b']);
 assert.deepEqual(rankCopyVariants([], []), []);
});
test('ranking: many alternatives -> highest rate first, inputs unchanged', () => {
 const ids = Array.from({length: 1000}, (_, i) => String(i)), metrics = ids.map((id, i) => metric(id, 1000, 1000, i));
 assert.equal(rankCopyVariants(ids, metrics)[0], '999'); assert.equal(ids[0], '0');
});
test('job: SQLite source -> SELECT only, paginated totals and report exported', async t => {
 const db = new DatabaseSync(':memory:'); t.after(() => db.close());
 db.exec(await readFile('migrations/v2-352-copy-metrics.sql', 'utf8'));
 const insert = db.prepare('INSERT INTO copy_daily VALUES (?, ?, ?, ?, ?, ?)');
 for (let i = 0; i < 2100; i++) insert.run('2026-11-09', 'copy_view', 'tip:' + i, 'neutral', 'home', 200);
 const calls = [], query = async (sql, params = []) => { calls.push(sql); assert.match(sql, /^SELECT/); return {results: db.prepare(sql).all(...params)}; };
 const outputFile = await temp(t), reportFile = outputFile + '.md';
 const data = await runCopyMetrics({query, now, execute: true, outputFile, reportFile});
 assert.equal(data.metrics.reduce((n, row) => n + row.views, 0), 2100 * 200);
 assert.equal(calls.length, 3);
 assert.deepEqual(readCopyMetrics(outputFile, now), data.metrics);
 assert.match(await readFile(reportFile, 'utf8'), /Giọng theo giờ: thiếu sự kiện có giờ/);
});
test('job: dry run -> no query and no output', async () => {
 assert.deepEqual(await runCopyMetrics({query() { throw Error('QUERY_FORBIDDEN'); }}), {status: 'DRY_RUN'});
});
test('job: missing table or empty source -> explicit missing events report, no fabricated counts', async t => {
 for (const present of [false, true]) {
  const outputFile = await temp(t);
  const data = await runCopyMetrics({query: async sql => ({results: sql.includes('sqlite_master') && present ? [{name: 'copy_daily'}] : []}), now, execute: true, outputFile});
  assert.equal(data.status, 'EMPTY'); assert.deepEqual(data.metrics, []);
  assert.match(copyMetricsReport(data), /NEEDS_DATA/);
 }
});
test('job: read or validation failure -> previous accepted file preserved', async t => {
 const outputFile = await temp(t); await writeFile(outputFile, 'previous');
 for (const query of [async () => { throw Error('PRIVATE'); }, async sql => ({results: sql.includes('sqlite_master') ? [{name: 'copy_daily'}] : [row('go', -1)]})])
  await assert.rejects(runCopyMetrics({query, now, execute: true, outputFile}));
 assert.equal(await readFile(outputFile, 'utf8'), 'previous');
});
test('reader: stale, future, malformed or wrong source -> daily fallback', async t => {
 const file = await temp(t);
 for (const change of [{observed_at: new Date(now - 8 * 86400000).toISOString()}, {observed_at: new Date(now + 1).toISOString()}, {source: 'fixture'}, {status: 'EMPTY'}]) {
  await writeFile(file, JSON.stringify({source: 'D1:copy_daily', observed_at: fixture.observed_at, status: 'READY', metrics: [metric('a')], ...change}));
  assert.deepEqual(readCopyMetrics(file, now), []);
 }
 await writeFile(file, '{'); assert.deepEqual(readCopyMetrics(file, now), []);
 assert.deepEqual(readCopyMetrics(file + '-missing', now), []);
});
test('engine: measured alternatives -> chosen bank sentence emitted with matching event ID', async () => {
 const input = await snapshotSample();
 input.copyMetricsEnabled = true;
 const initial = buildSnapshot(input, {now: sampleNow, allowFixtures: true});
 const tip = initial.copy.tips.find(entry => templateBank(entry.template).length > 1);
 assert.ok(tip);
 const base = tip.id.split(':m:')[0], bank = templateBank(tip.template), winner = (tip.variant + 1) % bank.length;
 input.copyMetrics = bank.map((_, variant) => metric(metricId(base, tip.template, variant), 200, 20, variant === winner ? 19 : 1));
 const ranked = buildSnapshot(input, {now: sampleNow, allowFixtures: true}).copy.tips.find(entry => entry.id.startsWith(base + ':m:'));
 assert.equal(ranked.variant, winner); assert.equal(ranked.id, metricId(base, tip.template, winner));
 input.copyMetrics[0].views = 199;
 const unchanged = buildSnapshot(input, {now: sampleNow, allowFixtures: true});
 assert.equal(unchanged.copy.tips.find(entry => entry.id.startsWith(base + ':m:')).variant, tip.variant);
 assert.deepEqual(await prepareCopyVariants(input, unchanged.copy, {apiKey: 'fixture', rewrite() { throw Error('MUST_NOT_REWRITE'); }}), input);
});
test('automation: weekly execute, summary, cache and live engine -> connected', async () => {
 const weekly = await readFile('.github/workflows/copy-metrics-weekly.yml', 'utf8');
 const feed = await readFile('.github/workflows/feed-jobs.yml', 'utf8');
 assert.match(weekly, /cron: '10 2 \* \* 1'/); assert.match(weekly, /node scripts\/copy-metrics.mjs --execute/);
 assert.match(weekly, /node scripts\/test-offline.mjs/); assert.match(weekly, /state\/copy-metrics.json/);
 assert.match(feed, /restore-keys: jayt-copy-metrics-/); assert.match(feed, /COPY_METRICS_ENABLED: '1'/);
 const live = await readFile('scripts/cloud-feed-jobs.mjs', 'utf8');
 assert.match(live, /if \(env.COPY_METRICS_ENABLED === '1'\) merged = refreshCopyMetrics\(merged, \{now\}\)/);
 assert.ok(live.indexOf('merged = refreshCopyMetrics(') < live.indexOf('const input = lightMode ? merged'));
});

test('refresh: new weekly winner -> snapshot uses cache instead of retained metrics or rewrites', async t => {
 const file = await temp(t), input = await snapshotSample();
 input.copyMetricsEnabled = true;
 const baseline = buildSnapshot(input, {now: sampleNow, allowFixtures: true});
 const tip = baseline.copy.tips.find(entry => templateBank(entry.template).length > 1);
 const base = tip.id.split(':m:')[0], winner = (tip.variant + 1) % templateBank(tip.template).length;
 const metrics = templateBank(tip.template).map((_, variant) => metric(metricId(base, tip.template, variant), 200, 20, variant === winner ? 19 : 1));
 input.copyVariants = {[base]: tip.variant}; input.copyRewrites = {[base]: 'old'};
 const original = structuredClone(input);
 await writeFile(file, JSON.stringify({source: 'D1:copy_daily', status: 'READY', observed_at: new Date(sampleNow).toISOString(), metrics}));
 const refreshed = refreshCopyMetrics(input, {file, now: sampleNow});
 assert.equal(buildSnapshot(refreshed, {now: sampleNow, allowFixtures: true}).copy.tips.find(entry => entry.id.startsWith(base + ':m:')).variant, winner);
 assert.deepEqual(input, original);
 assert.equal(Object.hasOwn(refreshed, 'copyRewrites'), false);
});

test('refresh: missing weekly cache -> discard retained conclusions and overrides', async t => {
 const file = await temp(t);
 const refreshed = refreshCopyMetrics({copyMetrics: [metric('a')], copyVariants: {a: 1}, copyRewrites: {a: 'old'}}, {file, now});
 assert.deepEqual(refreshed, {copyMetricsEnabled: true, copyMetrics: []});
});

test('refresh: exact eight-day boundary or future cache -> empty daily fallback', async t => {
 const file = await temp(t);
 for (const time of [now - 8 * 86400000, now + 1]) {
  await writeFile(file, JSON.stringify({source: 'D1:copy_daily', status: 'READY', observed_at: new Date(time).toISOString(), metrics: [metric('a')]}));
  assert.deepEqual(refreshCopyMetrics({copyMetrics: [metric('b')]}, {file, now}).copyMetrics, []);
 }
});

test('refresh: large weekly cache -> every metric retained without mutating previous input', async t => {
 const file = await temp(t), metrics = Array.from({length: 10000}, (_, i) => metric(String(i)));
 await writeFile(file, JSON.stringify({source: 'D1:copy_daily', status: 'READY', observed_at: fixture.observed_at, metrics}));
 assert.deepEqual(refreshCopyMetrics({}, {file, now}).copyMetrics, metrics);
});
