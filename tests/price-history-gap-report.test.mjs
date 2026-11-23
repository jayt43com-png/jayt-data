import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {analyzeSkuHistory, buildHistoryGapReport, HISTORY_GAP_SCHEMA} from '../lib/history-gap-core.mjs';
import {runPriceHistoryGapReport, summarizeHistoryGapReport} from '../scripts/price-history-gap-report.mjs';

const now = Date.parse('2026-11-19T05:00:00.000Z'); // 2026-11-19T12:00:00+07:00
const DAY = 86400000;
const script = fileURLToPath(new URL('../scripts/price-history-gap-report.mjs', import.meta.url));
const cli = args => spawnSync(process.execPath, [script, ...args], {encoding: 'utf8', timeout: 10000});

const vnIso = (dayOffsetFromNow, time = '09:00:00') => {
 const base = new Date(Date.parse('2026-11-19T00:00:00Z') + dayOffsetFromNow * DAY).toISOString().slice(0, 10);
 return `${base}T${time}+07:00`;
};

const obs = (observed_at, extra = {}) => ({
 item_id: 'fixture:sku-1',
 platform: 'shopee',
 source: 'fixture',
 observed_at,
 ...extra
});

async function temporary(t) {
 const directory = await mkdtemp(join(tmpdir(), 'price-history-gap-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const historyDir = join(directory, 'history');
 const outputFile = join(directory, 'gap-report.json');
 return {directory, historyDir, outputFile};
}

test('kho lịch sử: liên tục 7 ngày -> 0 ngày thiếu, khoảng thủng 0, nhóm continuous', () => {
 const points = [-6, -5, -4, -3, -2, -1, 0].map(offset => obs(vnIso(offset)));
 const result = analyzeSkuHistory(points, {now});
 assert.equal(result.observed_days, 7);
 assert.equal(result.missing_days, 0);
 assert.equal(result.max_gap_days, 0);
 assert.equal(result.first_day, '2026-11-13');
 assert.equal(result.last_day, '2026-11-19');
 assert.equal(result.bucket, 'continuous');
});

test('kho lịch sử: thủng 1 ngày -> missing_days=1, max_gap_days=1, nhóm gap_1_2', () => {
 const points = [-5, -4, -2, -1].map(offset => obs(vnIso(offset)));
 const result = analyzeSkuHistory(points, {now});
 assert.equal(result.observed_days, 4);
 assert.equal(result.missing_days, 1);
 assert.equal(result.max_gap_days, 1);
 assert.equal(result.first_day, '2026-11-14');
 assert.equal(result.last_day, '2026-11-18');
 assert.equal(result.bucket, 'gap_1_2');
});

test('kho lịch sử: thủng 5 ngày -> missing_days=5, max_gap_days=5, nhóm gap_3_plus', () => {
 const points = [-6, 0].map(offset => obs(vnIso(offset)));
 const result = analyzeSkuHistory(points, {now});
 assert.equal(result.observed_days, 2);
 assert.equal(result.missing_days, 5);
 assert.equal(result.max_gap_days, 5);
 assert.equal(result.first_day, '2026-11-13');
 assert.equal(result.last_day, '2026-11-19');
 assert.equal(result.bucket, 'gap_3_plus');
});

test('kho lịch sử: chỉ 1 quan sát -> observed_days=1, 0 ngày thiếu, nhóm continuous', () => {
 const result = analyzeSkuHistory([obs(vnIso(-3))], {now});
 assert.equal(result.observed_days, 1);
 assert.equal(result.missing_days, 0);
 assert.equal(result.max_gap_days, 0);
 assert.equal(result.first_day, '2026-11-16');
 assert.equal(result.last_day, '2026-11-16');
 assert.equal(result.bucket, 'continuous');
});

test('kho lịch sử: nhiều quan sát cùng ngày VN -> chỉ tính 1 ngày có dữ liệu', () => {
 const points = ['00:01:00', '06:30:00', '12:00:00', '18:45:00', '23:59:59'].map(t => obs(vnIso(-1, t)));
 const result = analyzeSkuHistory(points, {now});
 assert.equal(result.observed_days, 1);
 assert.equal(result.missing_days, 0);
 assert.equal(result.max_gap_days, 0);
 assert.equal(result.first_day, '2026-11-18');
 assert.equal(result.last_day, '2026-11-18');
});

test('kho lịch sử: qua nửa đêm giờ VN -> tách đúng ngày VN, không lệch theo UTC', () => {
 // Same UTC day (2026-11-17), but crosses Vietnam midnight (23:59:59+07 vs 00:00:00+07).
 const acrossVnMidnight = analyzeSkuHistory([
  obs('2026-11-17T16:59:59Z'),
  obs('2026-11-17T17:00:00Z')
 ], {now});
 assert.equal(acrossVnMidnight.observed_days, 2);
 assert.equal(acrossVnMidnight.missing_days, 0);
 assert.equal(acrossVnMidnight.first_day, '2026-11-17');
 assert.equal(acrossVnMidnight.last_day, '2026-11-18');

 // Different UTC days (2026-11-17 and 2026-11-18), but same Vietnam day (2026-11-18).
 const sameVnDay = analyzeSkuHistory([
  obs('2026-11-17T17:00:00Z'),
  obs('2026-11-18T16:59:59Z')
 ], {now});
 assert.equal(sameVnDay.observed_days, 1);
 assert.equal(sameVnDay.missing_days, 0);
 assert.equal(sameVnDay.first_day, '2026-11-18');
 assert.equal(sameVnDay.last_day, '2026-11-18');
});

test('kho lịch sử: SKU rỗng -> 0 ngày quan sát, bucket empty, không tính vào nhóm liên tục', () => {
 const sku = analyzeSkuHistory([], {now});
 assert.equal(sku.observed_days, 0);
 assert.equal(sku.missing_days, 0);
 assert.equal(sku.max_gap_days, 0);
 assert.equal(sku.first_day, null);
 assert.equal(sku.last_day, null);
 assert.equal(sku.bucket, 'empty');

 const report = buildHistoryGapReport([{item_id: 'fixture:empty', platform: 'shopee', observations: []}], {now});
 assert.equal(report.platforms.length, 1);
 assert.equal(report.platforms[0].empty_skus, 1);
 assert.equal(report.platforms[0].continuous, 0);
 assert.equal(report.platforms[0].active_skus, 0);
 assert.equal(report.platforms[0].total_skus, 1);
});

test('kho lịch sử: ngoài cửa sổ 30 ngày -> loại bỏ hoàn toàn, không tạo lỗ thủng giả', () => {
 // Window for 2026-11-19 is 2026-10-21 .. 2026-11-19 (30 VN days).
 const onlyOld = analyzeSkuHistory([
  obs('2026-10-20T23:59:59+07:00'),
  obs('2026-10-01T10:00:00+07:00')
 ], {now});
 assert.equal(onlyOld.observed_days, 0);
 assert.equal(onlyOld.bucket, 'empty');
 assert.equal(onlyOld.skipped.outside_window, 2);

 const boundaryAndRecent = analyzeSkuHistory([
  obs('2026-10-20T23:59:59+07:00'),
  obs('2026-10-21T00:00:00+07:00'),
  obs('2026-10-22T09:00:00+07:00')
 ], {now});
 assert.equal(boundaryAndRecent.observed_days, 2);
 assert.equal(boundaryAndRecent.missing_days, 0);
 assert.equal(boundaryAndRecent.first_day, '2026-10-21');
 assert.equal(boundaryAndRecent.last_day, '2026-10-22');
 assert.equal(boundaryAndRecent.skipped.outside_window, 1);
});

test('hợp đồng dữ liệu: thiếu nguồn, giờ sai/tương lai, xung đột, fixtureOnly -> bị loại đúng lý do', () => {
 const points = [
  obs(vnIso(-2), {source: '', source_url: undefined}),
  obs(vnIso(-1), {source: undefined, source_url: undefined}),
  obs('2026-02-30T10:00:00Z'),
  obs('2026-11-19T12:00:01+07:00'), // 1 second in the future
  obs(vnIso(-3), {conflicted: true}),
  obs(vnIso(-4), {fixtureOnly: true}),
  obs(vnIso(0), {source: undefined, source_url: 'https://example.com/item'})
 ];
 const result = analyzeSkuHistory(points, {now});
 assert.equal(result.observed_days, 1);
 assert.equal(result.skipped.missing_source, 2);
 assert.equal(result.skipped.invalid_time, 2);
 assert.equal(result.skipped.conflicted, 1);
 assert.equal(result.skipped.fixture_only, 1);
});

test('gom theo sàn: đủ 3 nhóm, thủng rải rác và bí danh sàn -> đúng quan hệ số đếm, không sửa đầu vào', () => {
 const input = [
  // shopee sku-cont: continuous 3 days
  ...[-2, -1, 0].map(d => obs(vnIso(d), {item_id: 'shopee:1', platform: 'shopee'})),
  // shopee sku-gap2: missing 2 days (gap of 2)
  ...[-4, -1, 0].map(d => obs(vnIso(d), {item_id: 'shopee:2', platform: 'shopee'})),
  // shopee sku-split: missing 3 days total (gap 1 + gap 2), max_gap_days=2, bucket=gap_3_plus
  ...[-6, -4, -1].map(d => obs(vnIso(d), {item_id: 'shopee:3', platform: 'shopee'})),
  // tiktok alias -> tiktokshop: missing 4 days contiguous
  ...[-5, 0].map(d => obs(vnIso(d), {item_id: 'tt:1', platform: 'tiktok'})),
  // tiki: 1 observation only (continuous)
  obs(vnIso(-1), {item_id: 'tiki:1', platform: 'tiki'}),
  // invalid identity & fixture-only live row -> skipped
  obs(vnIso(0), {item_id: '', platform: 'tiki'}),
  obs(vnIso(0), {item_id: 'tiki:fixture', platform: 'tiki', fixtureOnly: true})
 ];
 const snapshotBefore = structuredClone(input);
 const report = buildHistoryGapReport(input, {now, source: 'fixture'});

 assert.deepEqual(input, snapshotBefore);
 assert.equal(report.schema, HISTORY_GAP_SCHEMA);
 assert.equal(report.window_days, 30);
 assert.equal(report.window_start_day, '2026-10-21');
 assert.equal(report.window_end_day, '2026-11-19');
 assert.equal(report.skipped.invalid_identity, 1);
 assert.equal(report.skipped.fixture_only, 1);

 const byPlatform = new Map(report.platforms.map(row => [row.platform, row]));
 assert.deepEqual([...byPlatform.keys()], ['shopee', 'tiki', 'tiktokshop']);

 const shopee = byPlatform.get('shopee');
 assert.equal(shopee.continuous, 1);
 assert.equal(shopee.gap_1_2, 1);
 assert.equal(shopee.gap_3_plus, 1);
 assert.equal(shopee.max_gap_days, 2);

 const tiktok = byPlatform.get('tiktokshop');
 assert.equal(tiktok.gap_3_plus, 1);
 assert.equal(tiktok.max_gap_days, 4);

 const tiki = byPlatform.get('tiki');
 assert.equal(tiki.continuous, 1);
 assert.equal(tiki.max_gap_days, 0);

 for (const row of report.platforms) {
  assert.equal(row.active_skus, row.continuous + row.gap_1_2 + row.gap_3_plus);
  assert.equal(row.total_skus, row.active_skus + row.empty_skus);
 }
 assert.equal(report.totals.active_skus, report.totals.continuous + report.totals.gap_1_2 + report.totals.gap_3_plus);
 assert.equal(report.totals.max_gap_days, 4);
});

test('CLI và chỉ đọc: ghi báo cáo, giữ nguyên kho giá và chặn ghi đè/tham số sai', async t => {
 const {historyDir, outputFile} = await temporary(t);
 await mkdir(historyDir, {recursive: true});

 const shopeeLines = [
  obs(vnIso(-3), {item_id: 'shopee:a', platform: 'shopee'}),
  obs(vnIso(-2), {item_id: 'shopee:a', platform: 'shopee'}),
  obs(vnIso(0), {item_id: 'shopee:a', platform: 'shopee'})
 ].map(row => JSON.stringify(row)).join('\n') + '\n';
 const historyFile = join(historyDir, 'shopee.jsonl');
 await writeFile(historyFile, shopeeLines, 'utf8');

 // --dry-run does not create output file
 const dry = cli(['--history-dir', historyDir, '--output', outputFile, '--now', new Date(now).toISOString(), '--dry-run']);
 assert.equal(dry.status, 0, dry.stderr);
 assert.match(dry.stdout, /shopee: continuous=0 gap_1_2=1 gap_3_plus=0 empty=0 max_gap_days=1/);
 await assert.rejects(readFile(outputFile), {code: 'ENOENT'});

 // Real run writes report and leaves history directory untouched
 const run = cli(['--history-dir', historyDir, '--output', outputFile, '--now', new Date(now).toISOString()]);
 assert.equal(run.status, 0, run.stderr);
 const saved = JSON.parse(await readFile(outputFile, 'utf8'));
 assert.equal(saved.schema, HISTORY_GAP_SCHEMA);
 assert.equal(run.stdout.trim(), summarizeHistoryGapReport(saved));
 assert.equal(await readFile(historyFile, 'utf8'), shopeeLines);
 assert.deepEqual(await readdir(historyDir), ['shopee.jsonl']);

 // Guard against overwriting history directory or unrelated output file
 await assert.rejects(runPriceHistoryGapReport({historyDir, outputFile: join(historyDir, 'out.json'), now}), /OVERWRITES_SOURCE/);
 await writeFile(outputFile, '{"schema":"unrelated-v1"}\n', 'utf8');
 await assert.rejects(runPriceHistoryGapReport({historyDir, outputFile, now}), /OUTPUT_CONFLICT/);

 // Invalid CLI args fail before writing
 for (const args of [['--unknown'], ['--history-dir'], ['--now', '2026-02-30T00:00:00Z'], ['--window-days', '0'], ['--dry-run', '--dry-run']]) {
  const bad = cli(args);
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '');
 }
});

test('chạy thật trên state/price-history (chỉ đọc): báo theo sàn 3 nhóm và khoảng thủng dài nhất', async t => {
 const realHistoryDir = fileURLToPath(new URL('../state/price-history', import.meta.url));
 const filesBefore = (await readdir(realHistoryDir)).sort();
 const report = await runPriceHistoryGapReport({historyDir: realHistoryDir, dryRun: true});
 const filesAfter = (await readdir(realHistoryDir)).sort();

 assert.deepEqual(filesAfter, filesBefore);
 assert.equal(report.schema, HISTORY_GAP_SCHEMA);
 assert.equal(report.window_days, 30);
 assert.ok(typeof report.source === 'string' && report.source.length > 0);
 assert.ok(typeof report.observed_at === 'string' && report.observed_at.length > 0);
 assert.ok(Array.isArray(report.platforms));

 for (const row of report.platforms) {
  assert.equal(row.active_skus, row.continuous + row.gap_1_2 + row.gap_3_plus);
  assert.equal(row.total_skus, row.active_skus + row.empty_skus);
  assert.ok(row.max_gap_days >= 0);
 }
 assert.equal(report.totals.active_skus, report.totals.continuous + report.totals.gap_1_2 + report.totals.gap_3_plus);
 assert.equal(report.totals.total_skus, report.totals.active_skus + report.totals.empty_skus);
 t.diagnostic(summarizeHistoryGapReport(report));
});
