import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildSnapshotBlockFreshness as build, runSnapshotBlockFreshness as run} from '../scripts/snapshot-block-freshness.mjs';

const now = Date.parse('2026-11-19T12:00:00Z'), HOUR = 3600000;
const at = age => new Date(now - age * HOUR).toISOString();
const item = (age, extra = {}) => ({id: 'fixture-item', source: 'fixture', observed_at: at(age), ...extra});
const snapshot = items => ({shelves: [{id: 'deals', items}]});
const row = items => build(snapshot(items), {now}).find(block => block.khoi === 'deals');
const script = fileURLToPath(new URL('../scripts/snapshot-block-freshness.mjs', import.meta.url));
const cli = args => spawnSync(process.execPath, [script, ...args], {encoding: 'utf8', timeout: 10000});
async function temporary(t) {
 const directory = await mkdtemp(join(tmpdir(), 'snapshot-block-freshness-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 return {input: join(directory, 'snapshot.json'), output: join(directory, 'nested', 'report.json')};
}

test('item mới: nhiều mốc hợp lệ -> đúng tổng và mốc mới nhất', () => {
 assert.deepEqual(row([item(12), item(1), item(6)]), {khoi: 'deals', tong_item: 3, item_cu_72h: 0,
  item_thieu_moc: 0, moc_moi_nhat: at(1), tuoi_gio_moc_moi_nhat: 1});
});

test('item cũ: tất cả quá 72 giờ -> đếm từng item và tuổi mốc mới nhất', () => {
 assert.deepEqual(row([item(100), item(73)]), {khoi: 'deals', tong_item: 2, item_cu_72h: 2,
  item_thieu_moc: 0, moc_moi_nhat: at(73), tuoi_gio_moc_moi_nhat: 73});
});

test('ranh 72 giờ: đúng ngưỡng và lệch một mili giây -> chỉ đếm item vượt ngưỡng', () => {
 const result = row([item(72), item(72 + 1 / HOUR)]);
 assert.equal(result.item_cu_72h, 1);
 assert.equal(result.tuoi_gio_moc_moi_nhat, 72);
 assert.equal(row([item(72 + 1 / HOUR)]).tuoi_gio_moc_moi_nhat, 72 + 1 / HOUR);
 assert.equal(row([item(0)]).tuoi_gio_moc_moi_nhat, 0);
});

test('thiếu mốc: chỉ có giờ build, hạn hoặc ngày sự kiện -> không mượn mốc', () => {
 const result = build({...snapshot([{source: 'fixture', expires_at: at(-24), refresh_by: at(-72),
  starts_at: at(-1), updatedAt: at(0)}, null]), generatedAt: at(0)}, {now})[0];
 assert.equal(result.tong_item, 2);
 assert.equal(result.item_thieu_moc, 2);
 assert.equal(result.item_cu_72h, 0);
 assert.equal(result.moc_moi_nhat, null);
 assert.equal(result.tuoi_gio_moc_moi_nhat, null);
});

test('mốc tương lai: trộn với item cũ -> thiếu mốc hợp lệ, không che khối cũ', () => {
 const result = row([item(-1), item(80)]);
 assert.equal(result.item_thieu_moc, 1);
 assert.equal(result.item_cu_72h, 1);
 assert.equal(result.moc_moi_nhat, at(80));
 assert.equal(result.tuoi_gio_moc_moi_nhat, 80);
 assert.equal(row([item(-1 / HOUR)]).tuoi_gio_moc_moi_nhat, null);
});

test('khối rỗng: không có kệ hoặc item -> số đếm 0, mốc và tuổi null', () => {
 for (const result of [build({shelves: []}, {now}), build(snapshot([]), {now})]) {
  assert.ok(result.some(block => block.khoi === 'danang-events'));
  for (const block of result) assert.deepEqual(block, {khoi: block.khoi, tong_item: 0, item_cu_72h: 0,
   item_thieu_moc: 0, moc_moi_nhat: null, tuoi_gio_moc_moi_nhat: null});
 }
});

test('định dạng ngày lạ: chuỗi sai, ngày không tồn tại, thiếu múi giờ -> thiếu mốc', () => {
 const invalid = ['bad', '', 0, '2026-11-19', '11/19/2026', '2026-11-19T10:00:00',
  '2026-02-29T12:00:00Z', '1900-02-29T12:00:00Z', '2026-04-31T12:00:00Z',
  '2026-13-01T12:00:00Z', '2026-11-19T24:00:00Z', '2026-11-19T10:00:00+07:60'];
 const result = row(invalid.map(observed_at => item(0, {observed_at})));
 assert.equal(result.item_thieu_moc, invalid.length);
 assert.equal(result.item_cu_72h, 0);
 assert.equal(result.moc_moi_nhat, null);
});

test('lịch hợp lệ: ngày nhuận, giây lẻ và lệch múi giờ -> tuổi chính xác', () => {
 for (const observed_at of ['2024-02-29T12:00:00Z', '2000-02-29T12:00:00Z',
  '2026-11-19T11:59:59.999Z', '2026-11-19T18:00:00+07:00']) {
  const result = row([item(0, {observed_at})]);
  assert.equal(result.item_thieu_moc, 0);
  assert.equal(result.tuoi_gio_moc_moi_nhat, (now - Date.parse(observed_at)) / HOUR);
 }
});

test('chọn mốc: observed_at rồi fetched_at rồi updated_at rồi source.checkedAt -> không che quan sát cũ', () => {
 const items = [item(90, {fetched_at: at(0), updated_at: at(0)}),
  {source: 'fixture', fetched_at: at(80), updated_at: at(0)},
  {source: 'fixture', updated_at: at(75)}, {source: {label: 'fixture', checkedAt: at(74)}}];
 const result = row(items);
 assert.equal(result.tong_item, items.length);
 assert.equal(result.item_cu_72h, items.length);
 assert.equal(result.item_thieu_moc, 0);
 assert.equal(result.tuoi_gio_moc_moi_nhat, 74);
 for (const observed_at of ['bad', at(-1)]) {
  assert.equal(row([item(0, {observed_at, fetched_at: at(0), source: {checkedAt: at(0)}})]).item_thieu_moc, 1);
 }
});

test('phạm vi: năm nhóm, mã từng sàn và quán cà phê -> đo riêng kệ, bỏ nhóm ngoài mục', () => {
 const ids = ['deals', 'vouchers-shopee', 'vouchers-tiktokshop', 'vouchers-lazada', 'vouchers-tiki',
  'vouchers-cellphones', 'danang-places', 'danang-coffee', 'danang-cinemas', 'danang-events'];
 const input = {shelves: [...ids.map(id => ({id, items: [item(id === 'deals' ? 1 : 80)]})),
  {id: 'books', items: [item(200)]}]};
 const before = JSON.stringify(input), result = build(input, {now});
 assert.deepEqual(result.map(block => block.khoi).sort(), ids.sort());
 assert.equal(result[0].tuoi_gio_moc_moi_nhat, 1);
 assert.ok(result.slice(1).every(block => block.tuoi_gio_moc_moi_nhat === 80));
 assert.equal(JSON.stringify(input), before);
});

test('biên tải: nhiều item sai và id trùng -> giữ từng item, vẫn tìm đúng mốc mới', () => {
 const invalid = Array.from({length: 20000}, () => item(0, {observed_at: 'bad'}));
 const result = row([...invalid, item(73), item(2)]);
 assert.equal(result.tong_item, invalid.length + 2);
 assert.equal(result.item_thieu_moc, invalid.length);
 assert.equal(result.item_cu_72h, 1);
 assert.equal(result.tuoi_gio_moc_moi_nhat, 2);
});

test('đầu vào lỗi: cấu trúc hoặc đồng hồ sai -> báo lỗi trước khi đo', () => {
 for (const input of [null, {}, {shelves: {}}, {shelves: [{id: 'deals', items: null}]}])
  assert.throws(() => build(input, {now}), /INPUT_INVALID|ITEMS_INVALID/);
 for (const clock of [NaN, Infinity, 'now', 9e15])
  assert.throws(() => build(snapshot([]), {now: clock}), /CLOCK_INVALID/);
});

test('chạy lần hai: cố định giờ, đầu vào có BOM và thư mục mới -> đầu ra giống từng byte', async t => {
 const {input, output} = await temporary(t), content = '\uFEFF' + JSON.stringify(snapshot([item(1), item(100)]));
 await writeFile(input, content);
 const options = {snapshotFile: input, outputFile: output, now};
 const first = await run(options), bytes = await readFile(output, 'utf8');
 assert.deepEqual(JSON.parse(bytes), first);
 assert.deepEqual(await run(options), first);
 assert.equal(await readFile(output, 'utf8'), bytes);
 assert.equal(await readFile(input, 'utf8'), content);
});

test('bảo vệ đầu vào: output trùng snapshot -> báo lỗi, không ghi đè', async t => {
 const {input} = await temporary(t), content = JSON.stringify(snapshot([item(1)]));
 await writeFile(input, content);
 await assert.rejects(run({snapshotFile: input, outputFile: input, now}), /OVERWRITES_SOURCE/);
 assert.equal(await readFile(input, 'utf8'), content);
});

test('cổng độc lập: mới, cũ, đúng 72 giờ, quá một mili giây và rỗng -> mã thoát đúng', async t => {
 const {input, output} = await temporary(t);
 for (const [items, status] of [[[item(1)], 0], [[item(73)], 1], [[item(72)], 0],
  [[item(72 + 1 / HOUR)], 1], [[], 0], [[item(-1)], 0],
  [[item(90), item(1)], 0], [[item(90), item(-1)], 1]]) {
  await writeFile(input, JSON.stringify(snapshot(items)));
  const result = cli(['--snapshot', input, '--output', output, '--now', at(0)]);
  assert.equal(result.error, undefined);
  assert.equal(result.status, status, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), build(snapshot(items), {now}));
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), JSON.parse(result.stdout));
 }
});

test('tham số lỗi: cờ lạ, thiếu, trùng hoặc giờ sai -> mã 1 và giữ báo cáo trước', async t => {
 const {input, output} = await temporary(t);
 await writeFile(input, JSON.stringify(snapshot([item(1)])));
 await run({snapshotFile: input, outputFile: output, now});
 const before = await readFile(output, 'utf8');
 for (const extra of [['--unknown', 'x'], ['--now'], ['--snapshot', input],
  ['--now', '2026-02-30T12:00:00Z'], ['--now', '2026-11-19']]) {
  const result = cli(['--snapshot', input, '--output', output, ...extra]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /ARGUMENT_INVALID|CLOCK_INVALID/);
  assert.equal(await readFile(output, 'utf8'), before);
 }
});
