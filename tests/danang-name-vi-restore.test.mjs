import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {restoreDanangNames, restoreDanangNameFile} from '../lib/danang-name-vi-restore.mjs';

const venue = (extra = {}) => ({id: 'plain', name: 'Ca phe Da Nang', lat: 16, lon: 108,
 source: 'fixture', observed_at: '2026-11-19T00:00:00Z', ...extra});
const donor = (extra = {}) => venue({id: 'accented', name: 'Cà phê Đà Nẵng', ...extra});
const sourceFile = new URL('../lib/danang-name-vi-restore.mjs', import.meta.url);
const restoreOne = extra => restoreDanangNames([venue(extra)]);
const assertRestored = (result, expected = 'Cà phê Đà Nẵng') => {
 assert.equal(result.venues[0].name, expected);
 assert.equal(result.venues[0].name_source, 'osm:name:vi');
 assert.equal(result.stats.restored, 1);
 assert.equal(result.stats.missing_source, 0);
};

test('name:vi: tên khớp bỏ dấu -> phục hồi nguyên văn và ghi nguồn', () => {
 const result = restoreOne({tags: {'name:vi': 'Cà phê Đà Nẵng'}});
 assertRestored(result);
 assert.equal(result.stats.from_tag, 1);
 assert.equal(result.stats.unaccented, 1);
 assert.equal(result.venues[0].source, 'fixture');
 assert.equal(result.venues[0].observed_at, '2026-11-19T00:00:00Z');
});

for (const [label, tags] of [['thiếu tag', undefined], ['rỗng', {'name:vi': ''}],
 ['sai kiểu', {'name:vi': 42}], ['không có dấu', {'name:vi': 'Ca phe Da Nang'}],
 ['khác nghĩa', {'name:vi': 'Rạp phim Sông Hàn'}], ['chỉ khớp một phần', {'name:vi': 'Cà phê Đà Nẵng mới'}]]) {
 test(`name:vi: ${label} -> giữ nguyên và đếm thiếu nguồn`, () => {
  const row = venue({tags}), result = restoreDanangNames([row]);
  assert.deepEqual(result.venues, [row]);
  assert.equal(result.stats.missing_source, 1);
  assert.equal(result.stats.restored, 0);
  assert.equal(Object.hasOwn(result.venues[0], 'name_source'), false);
 });
}

test('tên có dấu: nguồn khác và Unicode tổ hợp -> giữ nguyên cả chuỗi lẫn nguồn cũ', () => {
 for (const name of ['Cà phê Đà Nẵng', 'ĐN', 'Cà phê'.normalize('NFD')]) {
  const row = venue({name, name_source: 'original', tags: {'name:vi': 'Tên khác'}});
  const result = restoreDanangNames([row]);
  assert.deepEqual(result.venues, [row]);
  assert.equal(result.stats.already_accented, 1);
  assert.equal(result.stats.unaccented, 0);
 }
});

test('ký tự đặc biệt: hoa thường, khoảng trắng và dấu câu khớp -> giữ chính tả nguồn', () => {
 assertRestored(restoreOne({name: 'CA  PHE "DA NANG" & #1!',
  tags: {'name:vi': 'Cà phê "Đà Nẵng" & #1!'.normalize('NFD')}}), 'Cà phê "Đà Nẵng" & #1!');
 const result = restoreOne({name: 'Ca phe A&B', tags: {'name:vi': 'Cà phê AB'}});
 assert.equal(result.stats.missing_source, 1);
 assert.deepEqual(restoreDanangNames(result.venues).venues, result.venues);
});

test('tên rỗng: null, số, ký hiệu và mảng rỗng -> không phục hồi hoặc tự thêm nguồn', () => {
 const rows = [null, {}, ...['', '  ', null, 42, '#123'].map(name => venue({name}))];
 const result = restoreDanangNames(rows);
 assert.deepEqual(result.venues, rows);
 assert.equal(result.stats.skipped, rows.length);
 assert.equal(result.stats.unaccented, 0);
 assert.equal(restoreDanangNames([]).stats.total, 0);
});

test('trùng tọa độ: tên nguồn có dấu và mã khác -> phục hồi ở cả hai thứ tự', () => {
 for (const rows of [[venue(), donor()], [donor(), venue()]]) {
  const result = restoreDanangNames(rows);
  assert.equal(result.venues.find(row => row.id === 'plain').name, 'Cà phê Đà Nẵng');
  assert.equal(result.stats.from_nearby, 1);
  assert.equal(result.stats.restored, 1);
 }
});

test('trùng tọa độ: ranh giới dưới, đúng và trên 30 m -> chỉ nhận dưới 30 m', () => {
 for (const [meters, expected] of [[0, 1], [29.999, 1], [30, 0], [30.001, 0]]) {
  const rows = [venue({lat: 0, lon: 0}), donor({lat: meters / 6371000 * 180 / Math.PI, lon: 0})];
  assert.equal(restoreDanangNames(rows).stats.restored, expected, String(meters));
 }
 assert.equal(restoreDanangNames([venue(), donor({lon: 108.001})]).stats.restored, 0);
});

test('trùng tọa độ: thiếu hoặc sai tọa độ -> không ép thành số và không dùng làm nguồn', () => {
 for (const extra of [{lat: undefined}, {lon: undefined}, {lat: null}, {lat: '16'}, {lat: NaN},
  {lon: Infinity}, {lat: 91}, {lon: -181}]) {
  for (const rows of [[venue(extra), donor()], [venue(), donor(extra)]]) {
   const result = restoreDanangNames(rows);
   assert.equal(result.stats.restored, 0);
   assert.equal(result.stats.missing_source, 1);
  }
  assertRestored(restoreOne({...extra, tags: {'name:vi': 'Cà phê Đà Nẵng'}}));
 }
});

test('trùng tọa độ: trùng mã, cùng bản ghi hoặc tên khác -> không lấy làm bằng chứng', () => {
 for (const rows of [[venue()], [venue(), donor({id: 'plain'})],
  [venue(), donor({name: 'Rạp phim Sông Hàn'})]]) {
  assert.equal(restoreDanangNames(rows).stats.restored, 0);
 }
});

test('nguồn mâu thuẫn: hai cách đặt dấu ở gần -> giữ tên gốc; tag khớp được ưu tiên', () => {
 const rows = [venue(), donor(), donor({id: 'other', name: 'Cá phê Đà Nẵng'})];
 assert.equal(restoreDanangNames(rows).stats.missing_source, 1);
 assertRestored(restoreDanangNames([{...rows[0], tags: {'name:vi': 'Cà phê Đà Nẵng'}}, ...rows.slice(1)]));
 assertRestored(restoreDanangNames([venue(), donor(), donor({id: 'same-spelling'})]));
});

test('nguồn gốc: không truyền dấu qua chuỗi bản ghi vừa phục hồi -> chỉ dùng nguồn đầu vào', () => {
 const rows = [venue({id: 'a', lat: 0, lon: 0, tags: {'name:vi': 'Cà phê Đà Nẵng'}}),
  venue({id: 'b', lat: 0, lon: 0})];
 const result = restoreDanangNames(rows);
 assert.equal(result.stats.restored, 1);
 assert.equal(result.venues[1].name, rows[1].name);
 assert.equal(result.stats.missing_source, 1);
 assert.deepEqual(restoreDanangNames(result.venues).venues, result.venues);
});

test('chạy lần hai: tên và nguồn đầu ra không đổi, đầu vào không bị sửa -> idempotent', () => {
 const rows = [venue({tags: {'name:vi': 'Cà phê Đà Nẵng'}}), donor(), venue({id: 'missing', name: 'Quan X'})];
 const original = structuredClone(rows), first = restoreDanangNames(rows);
 const second = restoreDanangNames(first.venues);
 assert.deepEqual(rows, original);
 assert.deepEqual(second.venues, first.venues);
 assert.equal(second.stats.restored, 0);
 assert.equal(second.stats.missing_source, 1);
});

test('biên tải: 5000 bản ghi lỗi và tên hợp lệ -> không mất dòng, tổng thống kê cân bằng', () => {
 const rows = [...Array.from({length: 5000}, () => venue({name: null})), venue(), donor()];
 const result = restoreDanangNames(rows);
 assertRestored({...result, venues: result.venues.slice(-2)});
 assert.equal(result.venues.length, rows.length);
 assert.equal(result.stats.skipped, rows.length - 2);
 assert.equal(result.stats.unaccented, result.stats.restored + result.stats.missing_source);
 assert.equal(result.stats.total, result.stats.unaccented + result.stats.already_accented + result.stats.skipped);
});

test('đầu vào sai: không phải mảng -> báo lỗi thay vì số không giả', () => {
 for (const value of [null, {}, 'venues', undefined]) assert.throws(() => restoreDanangNames(value), /VENUES_INPUT_INVALID/);
});

async function fixture(t, data) {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-V2-10764-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const input = join(directory, 'venues.json');
 await writeFile(input, '\uFEFF' + JSON.stringify(data));
 return input;
}

test('chạy độc lập: quán và rạp -> phục hồi chéo hai mảng, CLI cùng thống kê, không sửa nguồn', async t => {
 const original = {schema: 'jayt-dn-venues-v1', source: 'fixture', held: {no_hours: 3},
  venues: [venue()], cinemas: [donor()]};
 const input = await fixture(t, original), before = await readFile(input);
 const result = await restoreDanangNameFile(input);
 assert.equal(result.data.venues[0].name, 'Cà phê Đà Nẵng');
 assert.equal(result.data.venues[0].name_source, 'osm:name:vi');
 assert.equal(result.stats.total, original.venues.length + (original.cinemas?.length ?? 0));
 assert.equal(result.data.venues.length, original.venues.length);
 assert.equal(result.data.cinemas?.length, original.cinemas?.length);
 assert.deepEqual(result.data.held, original.held);
 const cli = spawnSync(process.execPath, [fileURLToPath(sourceFile), '--input', input], {encoding: 'utf8'});
 assert.equal(cli.status, 0, cli.stderr);
 assert.deepEqual(JSON.parse(cli.stdout), result.stats);
 assert.deepEqual(await readFile(input), before);
});

test('cấu trúc nguồn: thiếu mảng rạp hợp lệ -> không tự thêm mảng; nguồn sai -> báo lỗi', async t => {
 const input = await fixture(t, {venues: []});
 assert.deepEqual((await restoreDanangNameFile(input)).data, {venues: []});
 for (const data of [{}, [], {venues: null}, {venues: [], cinemas: null}, {venues: [], cinemas: {}}]) {
  const invalid = await fixture(t, data);
  await assert.rejects(restoreDanangNameFile(invalid), /VENUES_INPUT_INVALID/);
 }
 const brokenJson = await fixture(t, {});
 await writeFile(brokenJson, '{');
 await assert.rejects(restoreDanangNameFile(brokenJson), SyntaxError);
});

test('CLI sai cờ hoặc thiếu tệp: thoát lỗi -> không in số khôi phục giả', () => {
 for (const args of [['--unknown'], ['--input'], ['--input', 'tests/fixtures/V2-10764-missing.json']]) {
  const cli = spawnSync(process.execPath, [fileURLToPath(sourceFile), ...args], {encoding: 'utf8'});
  assert.equal(cli.status, 1);
  assert.equal(cli.stdout, '');
 }
});

test('đột biến: bỏ đối chiếu nghĩa và nới ngưỡng 30 m -> phép kiểm bắt được cả hai lỗi', async () => {
 const code = await readFile(sourceFile, 'utf8');
 for (const [before, after, rows] of [
  ['key(tagged) === normalized', 'true', [venue({tags: {'name:vi': 'Rạp phim Sông Hàn'}})]],
  ['distanceMeters(row, donor) < 30', 'distanceMeters(row, donor) <= 30',
   [venue({lat: 0, lon: 0}), donor({lat: 30 / 6371000 * 180 / Math.PI, lon: 0})]]
 ]) {
  const changed = code.replace(before, after);
  assert.notEqual(changed, code);
  const broken = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
  assert.equal(restoreDanangNames(rows).stats.restored, 0);
  assert.throws(() => assert.equal(broken.restoreDanangNames(rows).stats.restored, 0), assert.AssertionError);
 }
});
