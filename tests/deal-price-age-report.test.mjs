import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildDealPriceAgeReport as build, runDealPriceAgeReport as run, summarizeDealPriceAge} from '../scripts/deal-price-age-report.mjs';

const now = Date.parse('2026-11-18T12:00:00Z'), HOUR = 3600000;
const at = hours => new Date(now - hours * HOUR).toISOString();
const deal = (hours, extra = {}) => ({id: 'fixture-deal', platform: 'shopee', source: 'fixture', observed_at: at(hours), ...extra});
const snapshot = items => ({shelves: [{id: 'deals', items}]});
const report = items => build(snapshot(items), {now});
const stats = (platform, values = {}) => ({platform, total: 0, fresh: 0, stale: 0, missing: 0,
 le_24h: 0, h24_72: 0, gt_72h: 0, oldest_hours: null, ...values});
const script = fileURLToPath(new URL('../scripts/deal-price-age-report.mjs', import.meta.url));
const cli = args => spawnSync(process.execPath, [script, ...args], {encoding: 'utf8', timeout: 10000});
async function temporary(t) {
 const directory = await mkdtemp(join(tmpdir(), 'deal-price-age-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const input = join(directory, 'snapshot.json'), output = join(directory, 'report.json');
 return {directory, input, output};
}

test('tuổi giá: đủ mốc trên mọi sàn -> số đếm và tuổi lớn nhất chính xác', () => {
 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const result = report(platforms.flatMap(platform => [deal(2, {platform}), deal(25, {platform}), deal(73, {platform})]));
 assert.equal(result.as_of, new Date(now).toISOString());
 assert.deepEqual(result.platforms, platforms.sort().map(platform => stats(platform,
  {total: 3, fresh: 2, stale: 1, le_24h: 1, h24_72: 1, gt_72h: 1, oldest_hours: 73})));
});

test('tuổi giá: thiếu, sai hoặc mốc tương lai -> missing, không mượn giờ build hay hạn', () => {
 const items = [deal(0, {observed_at: undefined}), deal(0, {observed_at: null}), deal(0, {observed_at: ''}),
  deal(0, {observed_at: 'bad'}), deal(-1), deal(0, {observed_at: 0}), deal(0, {observed_at: '2026-11-18'}),
  deal(0, {observed_at: '2026-11-18T10:00:00'})];
 const result = build({...snapshot(items), generatedAt: at(0), expiresAt: at(-72)}, {now});
 assert.deepEqual(result.platforms, [stats('shopee', {total: items.length, missing: items.length})]);
});

test('tuổi giá: đúng 0, 24, 72 giờ và lệch một mili giây -> phân nhóm không làm tròn', () => {
 const items = [0, 24, 24 + 1 / HOUR, 72, 72 + 1 / HOUR].map(hours => deal(hours));
 assert.deepEqual(report(items).platforms, [stats('shopee', {total: 5, fresh: 4, stale: 1,
  le_24h: 2, h24_72: 2, gt_72h: 1, oldest_hours: 72 + 1 / HOUR})]);
});

test('mốc giá: mốc giá riêng cũ và giờ kiểm mới -> giữ tuổi giá riêng', () => {
 const items = [deal(0, {price_observed_at: at(100), source: {checkedAt: at(0)}}),
  deal(80, {source: {checkedAt: at(0)}}), deal(0, {observed_at: undefined, source: {label: 'fixture', checkedAt: at(12)}}),
  deal(0, {price_observed_at: 'bad', source: {checkedAt: at(0)}})];
 assert.deepEqual(report(items).platforms, [stats('shopee', {total: 4, fresh: 1, stale: 2, missing: 1,
  le_24h: 1, gt_72h: 2, oldest_hours: 100})]);
});

test('mốc giá: múi giờ có độ lệch -> cùng tuổi với UTC', () => {
 assert.deepEqual(report([deal(1, {observed_at: '2026-11-18T18:00:00+07:00'})]), report([deal(1)]));
});

test('lịch giá: ngày nhuận, phần giây và múi giờ hợp lệ -> tuổi giờ chính xác', () => {
 for (const observed_at of ['2024-02-29T12:00:00Z', '2000-02-29T12:00:00Z',
  '2026-11-18T11:59:59.999Z', '2026-11-18T18:00:00+07:00']) {
  const hours = (now - Date.parse(observed_at)) / HOUR;
  const row = report([deal(0, {observed_at})]).platforms[0];
  assert.equal(row.oldest_hours, hours);
  assert.equal(row.missing, 0);
  assert.equal(row.stale, hours > 72 ? 1 : 0);
 }
});

test('lịch giá: ngày không tồn tại hoặc giờ thiếu thành phần -> missing, không tự sửa ngày', () => {
 const invalid = ['2026-02-29T12:00:00Z', '1900-02-29T12:00:00Z', '2026-04-31T12:00:00Z',
  '2026-11-17T24:00:00Z', '2026-11-18T11:00Z', '2026-11-18T11:00:00.0000 Z'];
 assert.deepEqual(report(invalid.map(observed_at => deal(0, {observed_at}))).platforms,
  [stats('shopee', {total: invalid.length, missing: invalid.length})]);
});

test('lịch giá: mốc giá riêng sai lịch và giờ kiểm hợp lệ -> missing, không mượn giờ mới', () => {
 assert.deepEqual(report([deal(0, {price_observed_at: '2026-02-30T12:00:00Z',
  source: {label: 'fixture', checkedAt: at(0)}})]).platforms,
 [stats('shopee', {total: 1, missing: 1})]);
});

test('lịch giá: --now sai lịch -> thoát lỗi, giữ snapshot và báo cáo trước', async t => {
 const {input, output} = await temporary(t), content = JSON.stringify(snapshot([deal(1)]));
 await writeFile(input, content);
 await writeFile(output, 'previous-report');
 const result = cli(['--snapshot', input, '--output', output, '--now', '2026-02-30T12:00:00Z']);
 assert.equal(result.status, 1);
 assert.match(result.stderr, /CLOCK_INVALID/);
 assert.equal(result.stdout, '');
 assert.equal(await readFile(input, 'utf8'), content);
 assert.equal(await readFile(output, 'utf8'), 'previous-report');
});

test('phạm vi: kệ khác, trùng id, bí danh TikTok và sàn thiếu -> đếm từng deal đúng sàn', () => {
 const input = {shelves: [{id: 'books', items: [deal(200)]}, {id: 'vouchers-shopee', items: [deal(200)]},
  ...snapshot([deal(0, {platform: 'tiktok'}), deal(1, {platform: 'tiktokshop'}), deal(2, {platform: 'tiki'}),
   deal(3, {platform: undefined})]).shelves]};
 assert.deepEqual(build(input, {now}).platforms, [stats('tiki', {total: 1, fresh: 1, le_24h: 1, oldest_hours: 2}),
  stats('tiktokshop', {total: 2, fresh: 2, le_24h: 2, oldest_hours: 1}),
  stats('unknown', {total: 1, fresh: 1, le_24h: 1, oldest_hours: 3})]);
});

test('đầu vào: kệ rỗng -> không bịa số; cấu trúc hoặc đồng hồ sai -> lỗi', () => {
 assert.deepEqual(report([]).platforms, []);
 assert.deepEqual(build({shelves: []}, {now}).platforms, []);
 for (const input of [null, {}, {shelves: {}}, {shelves: [{id: 'deals', items: null}]}])
  assert.throws(() => build(input, {now}), /SNAPSHOT_INVALID/);
 for (const clock of [NaN, Infinity, 'now', 9e15])
  assert.throws(() => build(snapshot([]), {now: clock}), /CLOCK_INVALID/);
});

test('biên tải: nhiều mốc lỗi và một deal hợp lệ -> đếm hết, tổng bằng các nhóm, không sửa đầu vào', () => {
 const items = Array.from({length: 3000}, (_, i) => deal(0, {id: String(i), observed_at: 'bad'}));
 items.push(deal(80));
 const input = snapshot(items), previous = structuredClone(input), result = build(input, {now});
 const row = result.platforms[0];
 assert.equal(row.missing, items.length - 1);
 assert.equal(row.stale, 1);
 assert.equal(row.oldest_hours, 80);
 assert.equal(row.total, row.fresh + row.stale + row.missing);
 assert.equal(row.total, row.le_24h + row.h24_72 + row.gt_72h + row.missing);
 assert.deepEqual(input, previous);
 assert.equal(report(items.slice(0, -1)).platforms[0].oldest_hours, null);
});

test('báo cáo: đọc snapshot -> ghi JSON và một dòng tóm tắt; snapshot nguyên vẹn', async t => {
 const {input, output, directory} = await temporary(t);
 const content = '\uFEFF' + JSON.stringify(snapshot([deal(1), deal(80), deal(0, {observed_at: undefined})]));
 await writeFile(input, content);
 const result = cli(['--snapshot', input, '--output', output, '--now', new Date(now).toISOString()]);
 assert.equal(result.status, 0, result.stderr);
 const saved = JSON.parse(await readFile(output, 'utf8'));
 assert.deepEqual(saved, report([deal(1), deal(80), deal(0, {observed_at: undefined})]));
 assert.equal(result.stdout.trim(), summarizeDealPriceAge(saved));
 assert.equal(result.stdout.trim().split(/\r?\n/).length, 1);
 assert.match(result.stdout, /shopee: total=3 fresh=1 stale=1 missing=1/);
 assert.equal(await readFile(input, 'utf8'), content);
 assert.deepEqual((await readdir(directory)).sort(), ['report.json', 'snapshot.json']);
 assert.deepEqual(await run({snapshotFile: input, outputFile: output, now}), saved);
});

test('chạy thử: --dry-run -> có tóm tắt, không tạo artifact', async t => {
 const {input, output} = await temporary(t);
 await writeFile(input, JSON.stringify(snapshot([])));
 const result = cli(['--snapshot', input, '--output', output, '--dry-run']);
 assert.equal(result.status, 0, result.stderr);
 assert.match(result.stdout, /deals=0/);
 await assert.rejects(readFile(output), {code: 'ENOENT'});
});

test('bảo toàn: output trùng input hoặc chứa dữ liệu khác -> từ chối và giữ tệp', async t => {
 const {input, output} = await temporary(t), content = JSON.stringify(snapshot([deal(1)]));
 await writeFile(input, content);
 await assert.rejects(run({snapshotFile: input, outputFile: input, now}), /OVERWRITES_SOURCE/);
 for (const old of ['bad-json', content]) {
  await writeFile(output, old);
  await assert.rejects(run({snapshotFile: input, outputFile: output, now}), /OUTPUT_CONFLICT/);
  assert.equal(await readFile(output, 'utf8'), old);
 }
 assert.equal(await readFile(input, 'utf8'), content);
});

test('bảo toàn: snapshot thiếu, JSON sai hay cấu trúc sai -> lỗi, giữ báo cáo trước', async t => {
 const {input, output} = await temporary(t), previous = 'previous-report';
 await writeFile(output, previous);
 await assert.rejects(run({snapshotFile: input, outputFile: output, now}), {code: 'ENOENT'});
 for (const content of ['bad-json', '{}', '{"shelves":[{"id":"deals","items":null}]}']) {
  await writeFile(input, content);
  const result = cli(['--snapshot', input, '--output', output]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(await readFile(output, 'utf8'), previous);
 }
});

test('tham số: cờ lạ, lặp, thiếu giá trị và giờ sai -> thoát lỗi trước khi ghi', () => {
 for (const args of [['--unknown'], ['--snapshot'], ['--now', 'bad'], ['--dry-run', '--dry-run'],
  ['--snapshot', '--output'], ['--now', at(0), '--now', at(1)]]) {
  const result = cli(args);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
 }
});

test('hồi quy: cố ý đổi ranh 24 hoặc 72 giờ -> hợp đồng bắt được lỗi', async () => {
 const code = await readFile(new URL('../scripts/deal-price-age-report.mjs', import.meta.url), 'utf8');
 for (const [before, after, hours] of [['age > 72', 'age >= 72', 72], ['age <= 24', 'age < 24', 24]]) {
  const changed = code.replace(before, after);
  assert.notEqual(changed, code);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
  assert.throws(() => assert.deepEqual(mutant.buildDealPriceAgeReport(snapshot([deal(hours)]), {now}), report([deal(hours)])), assert.AssertionError);
 }
});
