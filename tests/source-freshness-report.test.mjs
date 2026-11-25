import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {
 DEAD_HOURS,
 SCHEMA,
 STALE_HOURS,
 buildSourceFreshnessReport,
 classifySourceFreshness,
 runSourceFreshnessReport
} from '../scripts/source-freshness-report.mjs';

const NOW = '2026-11-24T12:00:00.000Z';
const FIXTURE_DIR = resolve('tests/fixtures/V2-11426');
const MIXED_SOURCES = join(FIXTURE_DIR, 'sources-mixed.json');
const HEALTHY_SOURCES = join(FIXTURE_DIR, 'sources-healthy.json');
const SNAPSHOT_FIXTURE = join(FIXTURE_DIR, 'snapshot.json');
const SCRIPT = resolve('scripts/source-freshness-report.mjs');

test('fixture 1 nguồn chết, 1 nguồn cũ, 1 nguồn tươi: xếp hạng đúng và giữ lỗi cuối', async () => {
 const rawSources = JSON.parse(await readFile(MIXED_SOURCES, 'utf8'));
 const snapshot = JSON.parse(await readFile(SNAPSHOT_FIXTURE, 'utf8'));
 const report = buildSourceFreshnessReport(rawSources, {snapshot, snapshotSource: SNAPSHOT_FIXTURE, now: NOW});

 assert.equal(report.schema, SCHEMA);
 assert.equal(report.thresholds.staleHours, STALE_HOURS);
 assert.equal(report.thresholds.deadHours, DEAD_HOURS);
 assert.equal(report.sources.length, rawSources.sources.length);
 assert.equal(report.summary.total, rawSources.sources.length);
 assert.equal(report.summary.dead, 1);
 assert.equal(report.summary.stale, 1);
 assert.equal(report.summary.fresh, 1);
 assert.equal(report.summary.over3h, 2);
 assert.equal(report.summary.worstSource, 'deal-cellphones');
 assert.equal(report.summary.status, 'DEAD');

 // Thứ tự xếp hạng: DEAD (rank 1) -> STALE (rank 2) -> FRESH (rank 3)
 assert.deepEqual(report.sources.map(row => [row.rank, row.id, row.status, row.ageHours, row.lastError]), [
  [1, 'deal-cellphones', 'DEAD', 8, 'HTTP 403 Forbidden'],
  [2, 'coupon-shopee', 'STALE', 4.5, 'TIMEOUT_UPSTREAM'],
  [3, 'deal-tiki', 'FRESH', 1.5, null]
 ]);
 assert.equal(report.sources.every(row => typeof row.source === 'string' && row.source.length > 0 && typeof row.observed_at === 'string'), true);

 // Snapshot generatedAt cách NOW 3.5 giờ -> STALE, kéo quá 3 giờ
 assert.equal(report.snapshot.generatedAt, '2026-11-24T08:30:00.000Z');
 assert.equal(report.snapshot.ageHours, 3.5);
 assert.equal(report.snapshot.status, 'STALE');
 assert.equal(report.snapshot.over3h, true);
});

test('ranh giới 3 giờ và 6 giờ: đúng 3h là FRESH, quá 3h là STALE, đúng 6h là STALE, quá 6h là DEAD', () => {
 const base = Date.parse(NOW);
 const cases = [
  [base - 3 * 3600000, 'FRESH', false],
  [base - 3 * 3600000 - 1, 'STALE', true],
  [base - 6 * 3600000, 'STALE', true],
  [base - 6 * 3600000 - 1, 'DEAD', true]
 ];
 for (const [ts, expectedStatus, expectedOver3h] of cases) {
  const row = classifySourceFreshness({
   id: 'boundary-source',
   lastSuccessAt: new Date(ts).toISOString(),
   lastError: null,
   source: 'fixture:boundary',
   observed_at: NOW
  }, {now: base});
  assert.equal(row.status, expectedStatus);
  assert.equal(row.over3h, expectedOver3h);
 }
});

test('thiếu hoặc sai định dạng lastSuccessAt và snapshot generatedAt: đánh dấu DEAD/UNKNOWN, không đoán', () => {
 const report = buildSourceFreshnessReport([
  {id: 'missing-ts', lastSuccessAt: null, lastError: 'NEVER_RAN', source: 'fixture:missing', observed_at: NOW},
  {id: 'invalid-ts', lastSuccessAt: '2026-02-30T00:00:00Z', lastError: null, source: 'fixture:invalid', observed_at: NOW},
  {id: 'future-ts', lastSuccessAt: '2026-11-25T00:00:00Z', lastError: null, source: 'fixture:future', observed_at: NOW},
  {id: 'old-dead', lastSuccessAt: '2026-11-24T00:00:00Z', lastError: 'OLD', source: 'fixture:old', observed_at: NOW}
 ], {snapshot: {generatedAt: 'not-a-date'}, now: NOW});

 assert.equal(report.summary.dead, 4);
 assert.equal(report.snapshot.status, 'UNKNOWN');
 assert.equal(report.snapshot.ageHours, null);
 // Các nguồn thiếu/sai giờ xếp trước nguồn có tuổi hữu hạn
 assert.equal(report.sources[3].id, 'old-dead');
 assert.equal(report.sources[3].ageHours, 12);
 for (const row of report.sources.slice(0, 3)) {
  assert.equal(row.status, 'DEAD');
  assert.equal(row.ageHours, null);
 }
});

test('đọc trạng thái từ state/cloud/status.json và results/*.json theo đúng thư mục gốc', async t => {
 const dir = await mkdtemp(join(tmpdir(), 'source-freshness-cloud-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 await mkdir(join(dir, 'state/cloud/results'), {recursive: true});
 await writeFile(join(dir, 'state/cloud/site-snapshot.json'), JSON.stringify({generatedAt: '2026-11-24T11:30:00.000Z'}));
 await writeFile(join(dir, 'state/cloud/status.json'), JSON.stringify({
  schema: 'jayt-cloud-feed-jobs-v1',
  checked_at: '2026-11-24T11:30:00.000Z',
  status: 'HELD',
  jobs: {
   'deal-tiki': {status: 'PUBLISHED', failed: false, consecutiveFailures: 0},
   'coupon-shopee': {status: 'HELD', failed: true, consecutiveFailures: 2, lastSuccessAt: '2026-11-24T02:00:00.000Z'}
  }
 }));
 await writeFile(join(dir, 'state/cloud/results/coupon-shopee.json'), JSON.stringify({
  status: 'HELD',
  reason: 'HTTP_403_BLOCKED'
 }));

 const outFile = join(dir, 'state/source-freshness.json');
 const report = await runSourceFreshnessReport({root: dir, outputFile: outFile, now: NOW});
 const written = JSON.parse(await readFile(outFile, 'utf8'));
 assert.deepEqual(written, report);
 assert.equal(report.snapshot.status, 'FRESH');
 const tiki = report.sources.find(row => row.id === 'cloud:deal-tiki');
 const shopee = report.sources.find(row => row.id === 'cloud:coupon-shopee');
 assert.equal(tiki.status, 'FRESH');
 assert.equal(tiki.ageHours, 0.5);
 assert.equal(shopee.status, 'DEAD');
 assert.equal(shopee.ageHours, 10);
 assert.match(shopee.lastError, /HTTP_403_BLOCKED/);
});

test('CLI: có nguồn DEAD -> ghi state/source-freshness.json và thoát mã 1 kèm LEO_THANG', async t => {
 const dir = await mkdtemp(join(tmpdir(), 'source-freshness-cli-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const outFile = join(dir, 'source-freshness.json');

 const deadRun = spawnSync(process.execPath, [
  SCRIPT, '--sources', MIXED_SOURCES, '--snapshot', SNAPSHOT_FIXTURE, '--output', outFile, '--now', NOW
 ], {encoding: 'utf8'});
 assert.equal(deadRun.status, 1);
 assert.match(deadRun.stderr, /LEO_THANG/);
 const report = JSON.parse(await readFile(outFile, 'utf8'));
 assert.equal(report.summary.dead, 1);
 assert.equal(report.summary.stale, 1);
 assert.equal(report.summary.fresh, 1);
 assert.equal(report.sources[0].id, 'deal-cellphones');

 // Khi không có nguồn DEAD và không có lỗi 403 -> thoát mã 0
 const healthyOut = join(dir, 'healthy.json');
 const healthyRun = spawnSync(process.execPath, [
  SCRIPT, '--sources', HEALTHY_SOURCES, '--snapshot', SNAPSHOT_FIXTURE, '--output', healthyOut, '--now', NOW
 ], {encoding: 'utf8'});
 assert.equal(healthyRun.status, 0, healthyRun.stderr);
 const healthyReport = JSON.parse(await readFile(healthyOut, 'utf8'));
 assert.equal(healthyReport.summary.dead, 0);
 assert.equal(healthyReport.summary.stale, 1);
 assert.equal(healthyReport.summary.fresh, 1);
});

test('CLI: 0 nguồn, lỗi 403 trên nguồn tươi, hoặc tham số sai -> thoát mã 1 kèm LEO_THANG', async t => {
 const dir = await mkdtemp(join(tmpdir(), 'source-freshness-edge-'));
 t.after(() => rm(dir, {recursive: true, force: true}));

 const emptyFile = join(dir, 'empty.json');
 await writeFile(emptyFile, JSON.stringify({source: 'fixture:empty', observed_at: NOW, sources: []}));
 const emptyRun = spawnSync(process.execPath, [
  SCRIPT, '--sources', emptyFile, '--snapshot', SNAPSHOT_FIXTURE, '--dry-run', '--now', NOW
 ], {encoding: 'utf8'});
 assert.equal(emptyRun.status, 1);
 assert.match(emptyRun.stderr, /LEO_THANG.*ZERO_SOURCES/);

 const forbiddenFile = join(dir, 'forbidden.json');
 await writeFile(forbiddenFile, JSON.stringify({
  source: 'fixture:forbidden',
  observed_at: NOW,
  sources: [{id: 'fresh-403', lastSuccessAt: '2026-11-24T11:30:00.000Z', lastError: 'HTTP 403', source: 'fixture:forbidden', observed_at: NOW}]
 }));
 const forbiddenRun = spawnSync(process.execPath, [
  SCRIPT, '--sources', forbiddenFile, '--snapshot', SNAPSHOT_FIXTURE, '--dry-run', '--now', NOW
 ], {encoding: 'utf8'});
 assert.equal(forbiddenRun.status, 1);
 assert.match(forbiddenRun.stderr, /LEO_THANG.*HTTP_403/);

 const badArgRun = spawnSync(process.execPath, [SCRIPT, '--unknown', 'x'], {encoding: 'utf8'});
 assert.equal(badArgRun.status, 1);
 assert.match(badArgRun.stderr, /LEO_THANG/);

 await assert.rejects(
  runSourceFreshnessReport({sourcesFile: emptyFile, snapshotFile: SNAPSHOT_FIXTURE, outputFile: emptyFile, now: NOW}),
  /SOURCE_FRESHNESS_OUTPUT_OVERWRITES_INPUT/
 );
});

test('đọc thêm trạng thái giải trí state/entertainment/*.status.json và chuẩn hóa đường dẫn nguồn POSIX', async t => {
 const dir = await mkdtemp(join(tmpdir(), 'source-freshness-ent-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 await mkdir(join(dir, 'state/entertainment'), {recursive: true});
 await mkdir(join(dir, 'state/cloud'), {recursive: true});
 await writeFile(join(dir, 'state/cloud/site-snapshot.json'), JSON.stringify({generatedAt: '2026-11-24T11:00:00.000Z'}));
 await writeFile(join(dir, 'state/entertainment/events.status.json'), JSON.stringify({
  prepared_at: '2026-11-24T10:00:00.000Z',
  publication: 'READY_OFFLINE',
  fresh: 12
 }));
 await writeFile(join(dir, 'state/entertainment/films.status.json'), JSON.stringify({
  prepared_at: '2026-11-24T10:00:00.000Z',
  publication: 'READY_OFFLINE',
  fresh: 0,
  cinema_block: 'MISSING_VERIFIED_DATA'
 }));

 const report = await runSourceFreshnessReport({root: dir, dryRun: true, now: NOW});
 const events = report.sources.find(row => row.id === 'entertainment:events');
 const films = report.sources.find(row => row.id === 'entertainment:films');
 assert.equal(events.status, 'FRESH');
 assert.equal(events.ageHours, 2);
 assert.equal(events.lastError, null);
 assert.equal(events.source.includes('\\'), false);
 assert.equal(films.status, 'DEAD');
 assert.equal(films.ageHours, null);
 assert.equal(films.lastError, 'MISSING_VERIFIED_DATA');
 assert.equal(films.source.includes('\\'), false);
 assert.equal(report.snapshot.source.includes('\\'), false);
});
