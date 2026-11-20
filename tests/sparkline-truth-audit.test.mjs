import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {auditSparklineTruth, runSparklineTruthAudit} from '../scripts/sparkline-truth-audit.mjs';

const HOUR = 3600000, DAY = 24 * HOUR, now = Date.parse('2026-11-20T10:00:00Z');
const moduleUrl = new URL('../scripts/sparkline-truth-audit.mjs', import.meta.url);
function sample(count = 7) {
 const history = Array.from({length: count}, (_, i) => ({platform: 'shopee', item_id: 'sku',
  variant_key: 'red', seller_key: 'shop', source: 'fixture', source_kind: 'TEST_API',
  source_url: 'https://example.test/product', price_vnd: 100000 + i,
  observed_at: new Date(now - (i + 1) * DAY).toISOString()}));
 const item = {id: 'shopee:sku', platform: 'shopee', goPath: '/go/snapshot-fixture',
  source: {label: 'fixture', checkedAt: new Date(now).toISOString()},
  sparkline: [...history].reverse().map(p => ({price_vnd: p.price_vnd, observed_at: p.observed_at,
   source: p.source_kind, goPath: '/go/snapshot-fixture'}))};
 const snapshot = {generatedAt: new Date(now).toISOString(), shelves: [{id: 'deals', items: [item]}]};
 return {history, item, snapshot};
}
const audit = ({snapshot, history}) => auditSparklineTruth(snapshot, history);
const violation = (s, code) => assert.equal(audit(s).errorCounts[code], 1);

test('sparkline: đủ 7 ngày thật -> không vi phạm, không đổi đầu vào', () => {
 const s = sample(), before = structuredClone(s), result = audit(s);
 assert.equal(result.total, 1);
 assert.equal(result.valid, 1);
 assert.equal(result.invalid, 0);
 assert.equal(result.sparklineItems, 1);
 assert.equal(result.expiryItems, 0);
 assert.deepEqual(result.errors, []);
 assert.deepEqual(s, before);
});
test('sparkline: 6 điểm -> phải vắng mặt', () => {
 const s = sample(6);
 violation(s, 'SPARKLINE_TOO_SHORT');
 delete s.item.sparkline;
 assert.equal(audit(s).invalid, 0);
});
test('sparkline: 31 điểm -> vượt giới hạn; đúng 30 điểm -> đạt', () => {
 const s = sample(30);
 s.history.at(-1).observed_at = new Date(now - 30 * DAY + 1).toISOString();
 s.item.sparkline[0].observed_at = s.history.at(-1).observed_at;
 assert.equal(audit(s).invalid, 0);
 s.item.sparkline.push({...s.item.sparkline.at(-1)});
 violation(s, 'SPARKLINE_TOO_LONG');
});
test('sparkline: lấp ngày thiếu bằng giá cũ -> đếm món vi phạm một lần', () => {
 const s = sample();
 s.item.sparkline[0].observed_at = new Date(now - 8 * DAY).toISOString();
 s.item.sparkline[1].observed_at = new Date(now - 9 * DAY).toISOString();
 violation(s, 'SPARKLINE_MISSING_DAY');
});
test('sparkline: lệch hai giá so với kho -> một món lệch giá', () => {
 const s = sample();
 s.item.sparkline[0].price_vnd++;
 s.item.sparkline[1].price_vnd++;
 violation(s, 'SPARKLINE_PRICE_MISMATCH');
});
test('sparkline: nhiều lần quan sát cùng ngày -> chỉ lần cuối theo giờ Việt Nam', () => {
 const s = sample();
 // 16:30Z and 17:30Z belong to different Vietnamese days, despite the same UTC date.
 const first = s.history[0];
 first.observed_at = '2026-11-19T16:30:00Z';
 s.history.push({...first, observed_at: '2026-11-19T17:30:00Z', price_vnd: 90000});
 s.item.sparkline.at(-1).observed_at = first.observed_at;
 s.item.sparkline.push({price_vnd: 90000, observed_at: '2026-11-19T17:30:00Z',
  source: first.source_kind, goPath: s.item.goPath});
 s.history.push({...first, observed_at: '2026-11-19T16:45:00Z', price_vnd: 80000});
 violation(s, 'SPARKLINE_NOT_LAST_DAILY');
 Object.assign(s.item.sparkline.at(-2), {observed_at: '2026-11-19T16:45:00Z', price_vnd: 80000});
 assert.equal(audit(s).invalid, 0);
});
test('sparkline: trùng ngày không đủ 7 ngày hoặc mảng rỗng -> vi phạm', () => {
 const s = sample();
 s.item.sparkline[0] = {...s.item.sparkline[1]};
 violation(s, 'SPARKLINE_DUPLICATE_DAY');
 s.item.sparkline = [];
 violation(s, 'SPARKLINE_TOO_SHORT');
});
for (const field of ['source_kind', 'source_url', 'variant_key', 'observed_at']) {
 test(`sparkline: kho thiếu ${field} -> không chứng minh đủ bảy ngày`, () => {
  const s = sample(); delete s.history[0][field];
  violation(s, 'SPARKLINE_TOO_SHORT');
 });
}
test('sparkline: trộn biến thể, sàn hoặc fixture vào kho thật -> không chứng minh giá', () => {
 const s = sample();
 s.history.push({...s.history[0], variant_key: 'blue'});
 violation(s, 'SPARKLINE_HISTORY_AMBIGUOUS');
 s.item.variant_key = 'red';
 assert.equal(audit(s).invalid, 0);
 s.history[0].platform = 'tiki';
 violation(s, 'SPARKLINE_TOO_SHORT');
 s.history[0].platform = 'shopee'; s.history[0].fixtureOnly = true;
 violation(s, 'SPARKLINE_TOO_SHORT');
});
test('sparkline: mốc 30 ngày, tương lai, xung đột và sau giờ kiểm -> không dùng', () => {
 for (const change of [p => {p.observed_at = new Date(now - 30 * DAY).toISOString();},
  p => {p.observed_at = new Date(now + 1).toISOString();}, p => {p.conflicted = true;},
  p => {p.price_vnd = 0;}]) {
  const s = sample(); change(s.history[0]); violation(s, 'SPARKLINE_TOO_SHORT');
 }
 const s = sample(); s.item.source.checkedAt = new Date(now - DAY - 1).toISOString();
 violation(s, 'SPARKLINE_TOO_SHORT');
});
test('sparkline: mã nguồn hoặc đường mua thiếu/sai -> vi phạm', () => {
 for (const value of [null, {}, [{price_vnd: 0}], 'invalid']) {
  const s = sample(); s.item.sparkline = value; violation(s, 'SPARKLINE_INVALID_POINT');
 }
 const s = sample(); s.item.sparkline[0].goPath = 'https://example.test/raw';
 violation(s, 'SPARKLINE_INVALID_POINT');
});
test('sparkline: tiền tố sàn hoặc tên miền Tiki/CellphoneS -> khớp đúng id kho', () => {
 for (const [platform, id] of [['shopee', 'shopee:sku'], ['tiki', 'tiki.vn:sku'], ['cellphones', 'cellphones.com.vn:sku']]) {
  const s = sample(); s.item.platform = platform; s.item.id = platform + ':' + id;
  s.history.forEach(p => {p.platform = platform; p.item_id = platform + ':sku';});
  assert.equal(audit(s).invalid, 0);
 }
});
for (const [delta, hours] of [[1, 1], [HOUR, 1], [HOUR + 1, 2], [24 * HOUR, 24]]) {
 test(`expiresInHours: còn ${delta}ms -> ${hours} giờ đúng`, () => {
  const s = sample(); s.item.expires_at = new Date(now + delta).toISOString(); s.item.expiresInHours = hours;
  assert.equal(audit(s).invalid, 0);
  s.item.expiresInHours = hours - 1;
  violation(s, 'EXPIRES_HOURS_MISMATCH');
 });
}
for (const delta of [0, -1, 24 * HOUR + 1, 25 * HOUR, null]) {
 test(`expiresInHours: hạn ${delta}ms -> trường phải vắng mặt`, () => {
  const s = sample(); if (delta !== null) s.item.expires_at = new Date(now + delta).toISOString();
  s.item.expiresAt = new Date(now + HOUR).toISOString(); s.item.refresh_by = s.item.expiresAt;
  s.item.expiresInHours = 1;
  violation(s, 'EXPIRES_OUTSIDE_WINDOW');
  delete s.item.expiresInHours;
  assert.equal(audit(s).invalid, 0);
 });
}
test('hợp đồng: hỏng ngưỡng 7/30 điểm, cửa sổ 24 giờ và làm tròn lên -> test bắt được', async () => {
 const original = await readFile(moduleUrl, 'utf8');
 for (const [before, after, prepare, code] of [
  ['points.length > 30', 'points.length > 31', s => {
   s.item.sparkline = Array.from({length: 31}, () => ({...s.item.sparkline[0]}));
  }, 'SPARKLINE_TOO_LONG'],
  ['points.length < 7 || !ambiguous && daily.size < 7', 'points.length < 6 || !ambiguous && daily.size < 6', s => {
   s.history.pop(); s.item.sparkline.shift();
  }, 'SPARKLINE_TOO_SHORT'],
  ['remaining <= 24 * HOUR', 'remaining <= 25 * HOUR', s => {
   s.item.expires_at = new Date(now + 25 * HOUR).toISOString(); s.item.expiresInHours = 25;
  }, 'EXPIRES_OUTSIDE_WINDOW'],
  ['Math.ceil(remaining / HOUR)', 'Math.floor(remaining / HOUR)', s => {
   s.item.expires_at = new Date(now + HOUR + 1).toISOString(); s.item.expiresInHours = 2;
  }, 'EXPIRES_HOURS_MISMATCH']
 ]) {
  const s = sample(); prepare(s);
  const changed = original.replace(before, after); assert.notEqual(changed, original);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
  const expected = audit(s).errorCounts[code];
  assert.throws(() => assert.equal(mutant.auditSparklineTruth(s.snapshot, s.history).errorCounts[code], expected), assert.AssertionError);
 }
});
test('tải lớn: mọi món sai -> đếm hết, mỗi loại một lần trên món', () => {
 const s = sample(); s.item.sparkline[0].price_vnd++;
 s.snapshot.shelves[0].items = Array.from({length: 2000}, (_, i) => ({...s.item, id: 'shopee:sku', title: 'Món ' + i}));
 const r = audit(s);
 assert.equal(r.invalid, r.total);
 assert.equal(r.errorCounts.SPARKLINE_PRICE_MISMATCH, r.total);
});
test('đầu vào: thiếu giờ sinh hoặc sai danh sách -> báo lỗi thay vì đạt giả', () => {
 for (const snapshot of [{shelves: []}, {generatedAt: 'invalid', shelves: []},
  {generatedAt: new Date(now).toISOString(), shelves: [{}]}]) assert.throws(() => auditSparklineTruth(snapshot), /INVALID/);
 const s = sample(); delete s.item.sparkline;
 assert.equal(auditSparklineTruth(s.snapshot).invalid, 0);
});
test('chạy độc lập: chỉ đọc, bỏ kho fixture, báo số lỗi và mã thoát', async t => {
 const root = await mkdtemp(fileURLToPath(new URL('../.tmp-V2-10783-', import.meta.url)));
 t.after(() => rm(root, {recursive: true, force: true}));
 const historyDir = join(root, 'history'), snapshotFile = join(root, 'snapshot.json');
 await mkdir(historyDir);
 const s = sample(), historyFile = join(historyDir, 'shopee.jsonl');
 const raw = '\uFEFF' + s.history.map(p => JSON.stringify(p)).join('\r\n') + '\r\n';
 await writeFile(historyFile, raw);
 await writeFile(join(historyDir, 'shopee.fixture.jsonl'), 'not json');
 await writeFile(snapshotFile, JSON.stringify(s.snapshot));
 const r = await runSparklineTruthAudit({snapshotFile, historyDir});
 assert.equal(r.valid, 1); assert.equal(r.historyFiles, 1); assert.equal(r.historyRecords, s.history.length);
 const args = [fileURLToPath(moduleUrl), '--snapshot', snapshotFile, '--history', historyDir];
 const run = () => spawnSync(process.execPath, args, {encoding: 'utf8'});
 assert.equal(run().status, 0);
 s.item.sparkline[0].price_vnd++;
 const snapshotRaw = JSON.stringify(s.snapshot); await writeFile(snapshotFile, snapshotRaw);
 const failed = run(); assert.equal(failed.status, 1);
 assert.equal(JSON.parse(failed.stdout).errorCounts.SPARKLINE_PRICE_MISMATCH, 1);
 assert.equal(await readFile(snapshotFile, 'utf8'), snapshotRaw);
 assert.equal(await readFile(historyFile, 'utf8'), raw);
 assert.deepEqual((await readdir(root)).sort(), ['history', 'snapshot.json']);
 assert.deepEqual((await readdir(historyDir)).sort(), ['shopee.fixture.jsonl', 'shopee.jsonl']);
 await writeFile(historyFile, '{broken');
 await assert.rejects(runSparklineTruthAudit({snapshotFile, historyDir}), /JSONL_INVALID: shopee.jsonl:1/);
 assert.equal(run().status, 1);
 assert.equal(spawnSync(process.execPath, [args[0], '--output', 'unused'], {encoding: 'utf8'}).status, 1);
});
