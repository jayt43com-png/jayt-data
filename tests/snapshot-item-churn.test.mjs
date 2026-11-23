import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import fixture from './fixtures/V2-10786/snapshots.json' with {type: 'json'};
import {buildSnapshotItemChurn as build, runSnapshotItemChurn as run} from '../scripts/snapshot-item-churn.mjs';

const item = (id, priceVnd = 100000, platform = 'shopee') => ({id, priceVnd, platform,
 source: 'fixture', observed_at: '2026-11-20T00:00:00Z'});
const snapshot = (items, current = false, id = 'deals') => ({generatedAt: fixture[current ? 'current' : 'previous'].generatedAt,
 shelves: [{id, items}]});
const rows = (before, after) => build(snapshot(before), snapshot(after, true)).theo_khoi_san;
const cli = args => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/snapshot-item-churn.mjs', import.meta.url)), ...args], {encoding: 'utf8'});
async function files(t) {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-churn-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const previousFile = join(dir, 'previous.json'), snapshotFile = join(dir, 'current.json'), outputFile = join(dir, 'out', 'churn.json');
 await writeFile(previousFile, '\uFEFF' + JSON.stringify(fixture.previous));
 await writeFile(snapshotFile, JSON.stringify(fixture.current));
 return {previousFile, snapshotFile, outputFile};
}

test('vào ra và giá: hai snapshot có nguồn -> đếm riêng từng sàn', () => {
 assert.deepEqual(build(fixture.previous, fixture.current), {
  snapshot_truoc: fixture.previous.generatedAt, snapshot_sau: fixture.current.generatedAt,
  theo_khoi_san: [
   {khoi: 'deals', san: 'lazada', item_truoc: 1, item_sau: 0, item_vao: 0, item_ra: 1, doi_gia_tren_30_pct: 0, gia_khong_so_sanh_duoc: 0},
   {khoi: 'deals', san: 'shopee', item_truoc: 1, item_sau: 1, item_vao: 0, item_ra: 0, doi_gia_tren_30_pct: 1, gia_khong_so_sanh_duoc: 0},
   {khoi: 'deals', san: 'tiktokshop', item_truoc: 0, item_sau: 1, item_vao: 1, item_ra: 0, doi_gia_tren_30_pct: 0, gia_khong_so_sanh_duoc: 0}
  ]
 });
});

test('ngưỡng giá: tăng giảm đúng 30%, dưới và trên một đồng -> chỉ đếm trên 30%', () => {
 for (const [price, expected] of [[130000, 0], [70000, 0], [129999, 0], [70001, 0], [130001, 1], [69999, 1], [100000, 0]]) {
  assert.equal(rows([item('a')], [item('a', price)])[0].doi_gia_tren_30_pct, expected, String(price));
 }
});

test('giá không hợp lệ: thiếu, null, 0, âm, chuỗi và vô hạn -> giữ danh tính, không tính đổi giá', () => {
 for (const value of [undefined, null, 0, -1, '100000', NaN, Infinity]) {
  for (const before of [true, false]) {
   const bad = item('a', value); bad.priceVnd = value;
   const [row] = rows([before ? bad : item('a')], [before ? item('a', 50000) : bad]);
   assert.equal(row.doi_gia_tren_30_pct, 0);
   assert.equal(row.gia_khong_so_sanh_duoc, 1);
   assert.equal(row.item_vao + row.item_ra, 0);
  }
 }
});

test('nguồn giá: thiếu nguồn hoặc giờ ở một phía -> báo không so sánh được', () => {
 for (const field of ['source', 'observed_at']) for (const before of [true, false]) {
  const bad = item('a'); delete bad[field];
  const [row] = rows([before ? bad : item('a')], [before ? item('a', 50000) : bad]);
  assert.equal(row.gia_khong_so_sanh_duoc, 1);
  assert.equal(row.doi_gia_tren_30_pct, 0);
 }
});

test('nguồn snapshot v1: label và checkedAt -> so giá; thiếu label hoặc giờ tương lai -> bỏ so giá', () => {
 const old = {...item('a'), source: {label: 'fixture', checkedAt: '2026-11-20T01:00:00Z'}};
 assert.equal(rows([old], [item('a', 50000)])[0].doi_gia_tren_30_pct, 1);
 for (const source of [{checkedAt: old.source.checkedAt}, {label: 'fixture'},
  {label: 'fixture', checkedAt: '2026-11-21T00:00:00Z'}, {label: 'fixture', checkedAt: 'bad'}]) {
  const row = rows([{...old, source}], [item('a', 50000)])[0];
  assert.equal(row.gia_khong_so_sanh_duoc, 1);
  assert.equal(row.doi_gia_tren_30_pct, 0);
 }
});

test('danh tính: cùng id khác sàn hoặc khối -> đếm ra vào, không so chéo giá', () => {
 const [removed, added] = rows([item('a')], [item('a', 50000, 'tiki')]);
 assert.equal(removed.item_ra, 1); assert.equal(added.item_vao, 1);
 assert.equal(removed.doi_gia_tren_30_pct + added.doi_gia_tren_30_pct, 0);
 const report = build(snapshot([item('a')]), snapshot([item('a', 50000)], true, 'books'));
 assert.equal(report.theo_khoi_san.find(row => row.khoi === 'deals').item_ra, 1);
 assert.equal(report.theo_khoi_san.find(row => row.khoi === 'books').item_vao, 1);
});

test('danh tính: thiếu id hoặc sàn -> từ chối, không gộp món lạ', () => {
 for (const field of ['id', 'platform']) for (const value of [undefined, '', ' ', null, 0]) {
  const bad = {...item('a'), [field]: value};
  assert.throws(() => rows([bad], []), /IDENTITY_MISSING/);
  assert.throws(() => rows([], [bad]), /IDENTITY_MISSING/);
 }
});

test('danh tính: khóa trùng trong cùng nhóm -> từ chối thay vì tùy chọn một giá', () => {
 for (const duplicate of [[item('a'), item('a')], [item('a'), item('a', 50000)]]) {
  assert.throws(() => rows(duplicate, []), /DUPLICATE_ITEM/);
  assert.throws(() => rows([], duplicate), /DUPLICATE_ITEM/);
 }
 const duplicateShelves = snapshot([]); duplicateShelves.shelves.push({id: 'deals', items: []});
 assert.throws(() => build(duplicateShelves, snapshot([], true)), /DUPLICATE_SHELF/);
});

test('khóa nhóm: dấu phẩy và tiếng Việt -> không va chạm, đầu vào không đổi', () => {
 const before = snapshot([item('món,á', 100000, 'c')], false, 'a,b');
 before.shelves.push({id: 'a', items: [item('món,á', 100000, 'b,c')]});
 const after = structuredClone(before); after.generatedAt = fixture.current.generatedAt;
 after.shelves[0].items[0].priceVnd = 50000;
 const bytes = JSON.stringify([before, after]), report = build(before, after);
 assert.equal(report.theo_khoi_san.find(row => row.khoi === 'a,b').doi_gia_tren_30_pct, 1);
 assert.equal(report.theo_khoi_san.find(row => row.khoi === 'a').doi_gia_tren_30_pct, 0);
 assert.equal(JSON.stringify([before, after]), bytes);
});

test('khối rỗng: cả hai rỗng hoặc mất cả khối -> không bịa sàn, đếm hết món ra', () => {
 assert.deepEqual(rows([], []), []);
 const after = snapshot([], true); after.shelves = [];
 assert.equal(build(snapshot([item('a')]), after).theo_khoi_san[0].item_ra, 1);
 assert.equal(rows([], [item('a')])[0].item_vao, 1);
});

test('cấu trúc và thứ tự: snapshot thiếu hoặc đảo thời gian -> từ chối', () => {
 for (const bad of [null, {}, {shelves: []}, {...snapshot([]), generatedAt: 'bad'},
  {...snapshot([]), shelves: {}}, {...snapshot([]), shelves: [null]}, {...snapshot([]), shelves: [{id: 'deals', items: null}]}]) {
  assert.throws(() => build(bad, fixture.current), /INPUT_INVALID|SHELF_INVALID/);
  assert.throws(() => build(fixture.previous, bad), /INPUT_INVALID|SHELF_INVALID/);
 }
 assert.throws(() => build(fixture.current, fixture.previous), /ORDER_INVALID/);
 assert.throws(() => build(fixture.previous, fixture.previous), /ORDER_INVALID/);
});

test('biên tải: nhiều giá lỗi ở đầu -> vẫn đếm món đổi giá cuối và ra vào chính xác', () => {
 const invalid = Array.from({length: 20000}, (_, i) => ({...item(`bad-${i}`), priceVnd: null}));
 const [row] = rows([...invalid, item('change'), item('out')], [...invalid, item('change', 50000), item('in')]);
 assert.equal(row.gia_khong_so_sanh_duoc, invalid.length);
 assert.equal(row.doi_gia_tren_30_pct, 1);
 assert.equal(row.item_vao, 1); assert.equal(row.item_ra, 1);
 assert.equal(row.item_sau, row.item_truoc - row.item_ra + row.item_vao);
});

test('chạy offline: hai tệp có BOM -> đầu ra ổn định và giữ nguyên nguồn', async t => {
 const options = await files(t), original = await readFile(options.previousFile, 'utf8');
 assert.deepEqual(await run(options), build(fixture.previous, fixture.current));
 const first = await readFile(options.outputFile, 'utf8');
 await run(options);
 assert.equal(await readFile(options.outputFile, 'utf8'), first);
 assert.equal(await readFile(options.previousFile, 'utf8'), original);
});

test('bảo vệ nguồn: output trùng một snapshot hoặc thiếu đường dẫn -> không ghi đè', async t => {
 const options = await files(t);
 for (const key of ['previousFile', 'snapshotFile']) {
  const original = await readFile(options[key], 'utf8');
  await assert.rejects(run({...options, outputFile: options[key]}), /OVERWRITES_SOURCE/);
  assert.equal(await readFile(options[key], 'utf8'), original);
  await assert.rejects(run({...options, [key]: undefined}), /PATH_REQUIRED/);
 }
});

test('tệp lỗi: JSON hỏng hoặc không có bản trước -> giữ báo cáo cũ', async t => {
 const options = await files(t); await run(options);
 const original = await readFile(options.outputFile, 'utf8');
 await writeFile(options.snapshotFile, '{bad');
 await assert.rejects(run(options), SyntaxError);
 await assert.rejects(run({...options, previousFile: options.previousFile + '.missing'}), /ENOENT/);
 assert.equal(await readFile(options.outputFile, 'utf8'), original);
});

test('lệnh độc lập: đúng cờ -> mã 0, stdout và tệp khớp đầu ra hàm', async t => {
 const options = await files(t);
 const result = cli(['--previous', options.previousFile, '--snapshot', options.snapshotFile, '--output', options.outputFile]);
 assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout), build(fixture.previous, fixture.current));
 assert.equal(await readFile(options.outputFile, 'utf8'), result.stdout);
});

test('tham số: cờ lạ, thiếu, trùng hoặc tên thuộc prototype -> mã 1, giữ đầu ra', async t => {
 const options = await files(t); await run(options);
 const original = await readFile(options.outputFile, 'utf8');
 const args = ['--previous', options.previousFile, '--snapshot', options.snapshotFile, '--output', options.outputFile];
 for (const extra of [['--unknown', 'x'], ['--previous'], ['--snapshot', 'x'], ['toString', 'x']]) {
  const result = cli([...args, ...extra]);
  assert.equal(result.status, 1); assert.match(result.stderr, /ARGUMENT_INVALID/);
  assert.equal(await readFile(options.outputFile, 'utf8'), original);
 }
 assert.equal(cli([]).status, 1);
});
