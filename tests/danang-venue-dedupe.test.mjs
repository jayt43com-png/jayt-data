import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm, mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {findDuplicateVenues, haversineMeters, auditVenueDuplicates} from '../scripts/danang-venue-dedupe.mjs';
import {runSourceHealthReport} from '../scripts/source-health-report.mjs';

const venue = (id, extra = {}) => ({id, name: 'Cà phê Đà Nẵng', lat: 16, lon: 108, source: 'fixture', observed_at: '2026-11-18T00:00:00Z', ...extra});
const pair = (a = {}, b = {}, ledger) => findDuplicateVenues([venue('a', a), venue('b', b)], ledger);
const photo = (venue_id, status = 'ACTIVE') => ({venue_id, status, source: 'fixture', observed_at: '2026-11-18T00:00:00Z'});

test('trùng tên gần: cách 11 m -> một cặp đủ tên, mã, khoảng cách và đề xuất giữ', () => {
 const report = pair({}, {lat: 16.0001});
 assert.equal(report.duplicate_pairs, 1);
 assert.equal(report.total_venues, 2);
 assert.equal(report.checked_venues, report.total_venues);
 assert.deepEqual(report.pairs[0].venues, [{venue_id: 'a', name: 'Cà phê Đà Nẵng'}, {venue_id: 'b', name: 'Cà phê Đà Nẵng'}]);
 assert.ok(Math.abs(report.pairs[0].distance_m - 11.119) < 0.001);
 assert.equal(report.pairs[0].keep_venue_id, 'a');
});

test('trùng tên xa: cách hơn 100 m -> không có cặp', () => {
 assert.equal(pair({}, {lat: 16.001}).duplicate_pairs, 0);
});

test('khác tên gần: cùng tọa độ -> không có cặp', () => {
 assert.equal(pair({}, {name: 'Rạp Lê Độ'}).duplicate_pairs, 0);
});

test('chuẩn hóa: dấu tiếng Việt, Đ, chữ hoa, Unicode tổ hợp và khoảng trắng -> cùng tên', () => {
 for (const name of ['CA PHE DA NANG', 'Cà phê Đà Nẵng'.normalize('NFD'), '  cà   phê ĐÀ NẴNG  '])
  assert.equal(pair({}, {name}).duplicate_pairs, 1);
});

test('tên chứa nhau: tiền tố hoặc hậu tố ở cả hai chiều -> một cặp', () => {
 for (const [a, b] of [['CGV', 'CGV Vĩnh Trung'], ['Cà phê Đà Nẵng', 'Đà Nẵng'], ['CGV Vĩnh Trung', 'CGV']])
  assert.equal(pair({name: a}, {name: b}).duplicate_pairs, 1);
});

test('tọa độ thiếu hoặc sai: không ép null, chuỗi, NaN hay ngoài miền -> bỏ dòng và nêu lý do', () => {
 for (const patch of [{lat: undefined}, {lon: undefined}, {lat: null}, {lon: ''}, {lat: '16'}, {lat: NaN}, {lon: Infinity}, {lat: 91}, {lon: -181}]) {
  const report = pair({}, patch);
  assert.equal(report.duplicate_pairs, 0);
  assert.equal(report.checked_venues, 1);
  assert.deepEqual(report.skipped, [{index: 1, venue_id: 'b', reason: 'INVALID_COORDINATES'}]);
 }
});

test('đầu vào rỗng: không có quán -> tổng và cặp bằng 0', () => {
 assert.deepEqual(findDuplicateVenues([]), {total_venues: 0, checked_venues: 0, duplicate_pairs: 0, pairs: [], skipped: []});
});

test('ranh giới 60 m: dưới ngưỡng và trùng tọa độ -> giữ; đúng hoặc trên ngưỡng -> loại', () => {
 for (const [meters, expected] of [[0, 1], [59.999, 1], [60, 0], [60.001, 0]]) {
  const a = {lat: 0, lon: 0}, b = {lat: meters / 6371000 * 180 / Math.PI, lon: 0};
  assert.ok(Math.abs(haversineMeters(a, b) - meters) < 1e-10);
  assert.equal(pair(a, b).duplicate_pairs, expected, String(meters));
 }
 // East/west separation must also use latitude in the Haversine formula.
 assert.equal(pair({}, {lon: 108.001}).duplicate_pairs, 0);
 assert.equal(pair({lat: 0, lon: 0}, {lat: 0, lon: 0.0001}).duplicate_pairs, 1);
});

test('ảnh ACTIVE: ưu tiên ảnh trước website -> giữ mã có ảnh ở cả hai thứ tự', () => {
 for (const id of ['a', 'b']) {
  const report = pair({website: 'https://fixture.example'}, {website: 'https://fixture.example'}, {records: [photo(id)]});
  assert.equal(report.pairs[0].keep_venue_id, id);
  assert.equal(report.pairs[0].keep_reason, 'ACTIVE_PHOTO');
 }
 assert.equal(pair({website: 'https://fixture.example'}, {}, {records: [photo('b')]}).pairs[0].keep_venue_id, 'b');
});

test('ảnh không ACTIVE hoặc thiếu mã: không được ưu tiên -> chọn website thật', () => {
 for (const records of [[photo('b', 'MISSING')], [photo('b', 'active')], [{status: 'ACTIVE'}], [photo('other')], [null], []]) {
  const result = pair({website: 'https://fixture.example'}, {}, {records}).pairs[0];
  assert.equal(result.keep_venue_id, 'a');
  assert.equal(result.keep_reason, 'WEBSITE');
 }
});

test('website: website trực tiếp, OSM hoặc contact khi ảnh ngang nhau -> ưu tiên website', () => {
 for (const patch of [{website: 'https://fixture.example'}, {tags: {website: 'http://fixture.example'}}, {tags: {'contact:website': 'https://fixture.example'}}]) {
  for (const records of [[], [photo('a'), photo('b')]]) {
   const result = pair({}, patch, {records}).pairs[0];
   assert.equal(result.keep_venue_id, 'b');
   assert.equal(result.keep_reason, 'WEBSITE');
  }
 }
});

test('website thiếu hoặc sai: không ưu tiên -> hòa chọn mã ổn định, không phụ thuộc thứ tự', () => {
 for (const website of [undefined, null, '', '  ', 'javascript:alert(1)', 'broken']) {
  const a = venue('a'), b = venue('b', {website});
  for (const rows of [[a, b], [b, a]]) {
   const result = findDuplicateVenues(rows).pairs[0];
   assert.equal(result.keep_venue_id, 'a');
   assert.equal(result.keep_reason, 'STABLE_ID');
  }
 }
});

test('danh tính: thiếu tên, thiếu mã hoặc trùng mã -> không ghép sai, hỗ trợ venue_id', () => {
 for (const patch of [{name: undefined}, {name: ''}, {name: '  '}, {name: null}, {id: undefined}])
  assert.equal(pair({}, patch).duplicate_pairs, 0);
 assert.equal(pair({}, {id: 'a'}).duplicate_pairs, 0);
 assert.equal(pair({}, {id: undefined, venue_id: 'b'}).duplicate_pairs, 1);
});

test('biên tải: 5000 dòng lỗi trước ba quán trùng -> đủ ba cặp không lặp, không sửa đầu vào', () => {
 const rows = [...Array.from({length: 5000}, (_, i) => venue('bad-' + i, {lat: null})), venue('a'), venue('b'), venue('c')];
 const ledger = {records: [photo('c')]}, before = structuredClone({rows, ledger});
 const report = findDuplicateVenues(rows, ledger);
 assert.equal(report.skipped.length, rows.length - 3);
 assert.equal(report.duplicate_pairs, 3);
 assert.deepEqual(report.pairs.map(p => p.venues.map(v => v.venue_id)), [['a', 'b'], ['a', 'c'], ['b', 'c']]);
 assert.deepEqual({rows, ledger}, before);
 assert.equal(findDuplicateVenues(rows.slice(0, -3)).checked_venues, 0);
});

test('đầu vào sai kiểu: không giả thành dữ liệu rỗng -> báo lỗi rõ ràng', () => {
 for (const rows of [undefined, null, {}, 'venues']) assert.throws(() => findDuplicateVenues(rows), /VENUES_INPUT_INVALID/);
 for (const ledger of [null, {}, {records: null}]) assert.throws(() => pair({}, {}, ledger), /PHOTO_LEDGER_INVALID/);
});

async function fixture(t) {
 const directory = await mkdtemp(join('tests', 'fixtures', 'V2-10680-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const input = join(directory, 'venues.json'), ledger = join(directory, 'photos.json');
 await writeFile(input, JSON.stringify({source: 'fixture', observed_at: '2026-11-18T00:00:00Z', venues: [venue('a')], cinemas: [venue('b')]}));
 await writeFile(ledger, JSON.stringify({records: [photo('b')]}));
 return {input, ledger};
}

test('CLI chỉ đọc: nạp quán và rạp, ảnh ACTIVE -> xuất đúng báo cáo, giữ nguyên hai nguồn', async t => {
 const options = await fixture(t), before = await Promise.all(Object.values(options).map(file => readFile(file, 'utf8')));
 const expected = await auditVenueDuplicates(options);
 assert.equal(expected.total_venues, 2);
 assert.equal(expected.duplicate_pairs, 1);
 assert.equal(expected.pairs[0].keep_venue_id, 'b');
 assert.equal(expected.photo_ledger_status, 'READY');
 const cli = spawnSync(process.execPath, ['scripts/danang-venue-dedupe.mjs', '--input', options.input, '--ledger', options.ledger], {encoding: 'utf8'});
 assert.equal(cli.status, 0, cli.stderr);
 assert.deepEqual(JSON.parse(cli.stdout), expected);
 assert.deepEqual(await Promise.all(Object.values(options).map(file => readFile(file, 'utf8'))), before);
});

test('sổ ảnh thiếu: vẫn dò trùng và báo MISSING -> không tự nhận có ảnh', async t => {
 const options = await fixture(t);
 await rm(options.ledger);
 const report = await auditVenueDuplicates(options);
 assert.equal(report.duplicate_pairs, 1);
 assert.equal(report.photo_ledger_status, 'MISSING');
 assert.equal(report.pairs[0].keep_reason, 'STABLE_ID');
});

test('tệp lỗi: nguồn thiếu, JSON hỏng hoặc sai cấu trúc -> báo lỗi thay vì kết quả 0', async t => {
 const options = await fixture(t);
 for (const invalid of ['{', '{}', '{"venues":{}}', '{"venues":[],"cinemas":null}']) {
  await writeFile(options.input, invalid);
  await assert.rejects(auditVenueDuplicates(options));
 }
 await writeFile(options.input, '{"venues":[]}');
 for (const invalid of ['{', '{}']) {
  await writeFile(options.ledger, invalid);
  await assert.rejects(auditVenueDuplicates(options));
 }
 await rm(options.input);
 await assert.rejects(auditVenueDuplicates(options), {code: 'ENOENT'});
});

test('CLI tham số sai: tham số lạ hoặc thiếu giá trị -> thoát 1 không in báo cáo', () => {
 for (const args of [['--unknown', 'value'], ['--input'], ['--ledger']]) {
  const cli = spawnSync(process.execPath, ['scripts/danang-venue-dedupe.mjs', ...args], {encoding: 'utf8'});
  assert.equal(cli.status, 1);
  assert.equal(cli.stdout, '');
  assert.match(cli.stderr, /Usage:/);
 }
});

test('đột biến: đổi ngưỡng >=60 thành >60 -> ca đúng 60 m bắt được lỗi', async () => {
 const code = await readFile(new URL('../scripts/danang-venue-dedupe.mjs', import.meta.url), 'utf8');
 const changed = code.replace('distance >= 60', 'distance > 60');
 assert.notEqual(changed, code);
 const broken = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const rows = [venue('a', {lat: 0, lon: 0}), venue('b', {lat: 60 / 6371000 * 180 / Math.PI, lon: 0})];
 assert.throws(() => assert.equal(broken.findDuplicateVenues(rows).duplicate_pairs, 0), assert.AssertionError);
});

async function healthFixture(t) {
 const files = await fixture(t), directory = dirname(files.input), root = join(directory, 'cloud');
 const input = join(directory, 'danang-osm-venues.json'), ledger = join(root, 'images', 'danang-photo-ledger.json');
 await mkdir(dirname(ledger), {recursive: true});
 await writeFile(input, await readFile(files.input));
 await writeFile(ledger, await readFile(files.ledger));
 return {input, ledger, directory, root};
}

const runHealth = options => runSourceHealthReport({...options, now: Date.parse('2026-11-18T00:00:00Z'),
 query: async sql => { assert.match(sql, /^SELECT /); return {results: []}; }});

test('source-health: có cặp và ảnh ACTIVE -> lưu chẩn đoán trong báo cáo hiện có, không sửa nguồn', async t => {
 const options = await healthFixture(t), before = await Promise.all([options.input, options.ledger].map(file => readFile(file, 'utf8')));
 const report = await runHealth(options);
 const expected = {status: 'READY', ...await auditVenueDuplicates(options)};
 assert.deepEqual(report.danang_venue_dedupe, expected);
 assert.equal(report.danang_venue_dedupe.pairs[0].keep_venue_id, 'b');
 for (const file of ['source-health-report.json', join('source-health-report', '2026-11-18.json')]) {
  const stored = JSON.parse(await readFile(join(options.root, file), 'utf8'));
  assert.deepEqual(stored.danang_venue_dedupe, expected);
  assert.deepEqual(stored.history_candidate_audit, report.history_candidate_audit);
  assert.deepEqual(stored.alerts, report.alerts);
 }
 assert.deepEqual(await Promise.all([options.input, options.ledger].map(file => readFile(file, 'utf8'))), before);
});

test('source-health: thiếu nguồn quán -> HELD với số chưa biết, không chặn báo cáo khác', async t => {
 const options = await healthFixture(t);
 await rm(options.input);
 const report = await runHealth(options);
 assert.deepEqual(report.danang_venue_dedupe, {status: 'HELD', reason: 'ENOENT', total_venues: null, duplicate_pairs: null});
 assert.deepEqual(JSON.parse(await readFile(join(options.root, 'source-health-report.json'), 'utf8')), report);
});

test('source-health: JSON hoặc cấu trúc nguồn, sổ ảnh lỗi -> HELD, không báo giả không trùng', async t => {
 const options = await healthFixture(t), originals = await Promise.all([options.input, options.ledger].map(file => readFile(file, 'utf8')));
 for (const [file, value, reason] of [[options.input, '{', 'INVALID_JSON'], [options.input, '{}', 'VENUES_INPUT_INVALID'],
  [options.ledger, '{', 'INVALID_JSON'], [options.ledger, '{}', 'PHOTO_LEDGER_INVALID']]) {
  await writeFile(options.input, originals[0]);
  await writeFile(options.ledger, originals[1]);
  await writeFile(file, value);
  const result = (await runHealth(options)).danang_venue_dedupe;
  assert.deepEqual(result, {status: 'HELD', reason, total_venues: null, duplicate_pairs: null});
 }
});

test('source-health: nguồn rỗng hợp lệ hoặc không trùng -> READY, số cặp thật bằng 0', async t => {
 const options = await healthFixture(t);
 for (const venues of [[], [venue('a')], [venue('a'), venue('b', {lat: 17})]]) {
  await writeFile(options.input, JSON.stringify({venues}));
  const result = (await runHealth(options)).danang_venue_dedupe;
  assert.equal(result.status, 'READY');
  assert.equal(result.total_venues, venues.length);
  assert.equal(result.duplicate_pairs, 0);
 }
});

test('source-health: thiếu sổ ảnh -> giữ kết quả dò trùng, nêu MISSING và dùng website', async t => {
 const options = await healthFixture(t);
 await rm(options.ledger);
 await writeFile(options.input, JSON.stringify({venues: [venue('a'), venue('b', {website: 'https://fixture.example'})]}));
 const result = (await runHealth(options)).danang_venue_dedupe;
 assert.equal(result.status, 'READY');
 assert.equal(result.photo_ledger_status, 'MISSING');
 assert.equal(result.duplicate_pairs, 1);
 assert.equal(result.pairs[0].keep_venue_id, 'b');
 assert.equal(result.pairs[0].keep_reason, 'WEBSITE');
});

test('source-health: 5000 dòng lỗi rồi cặp hợp lệ -> lưu đủ cặp và số dòng loại', async t => {
 const options = await healthFixture(t), invalid = Array.from({length: 5000}, (_, i) => venue('bad-' + i, {lat: null}));
 await writeFile(options.input, JSON.stringify({venues: [...invalid, venue('a'), venue('b')]}));
 const result = (await runHealth(options)).danang_venue_dedupe;
 assert.equal(result.status, 'READY');
 assert.equal(result.skipped.length, invalid.length);
 assert.equal(result.checked_venues, 2);
 assert.equal(result.duplicate_pairs, 1);
});

test('nối dây: lịch feed gọi source-health -> bộ dò trùng lưu trong artifact state/cloud hiện có', async () => {
 const [health, feed, workflow] = await Promise.all(['scripts/source-health-report.mjs', 'scripts/cloud-feed-jobs.mjs',
  '.github/workflows/feed-jobs.yml'].map(file => readFile(file, 'utf8')));
 assert.match(health, /import \{auditVenueDuplicateHealth\} from '\.\/danang-venue-dedupe\.mjs'/);
 assert.match(health, /report\.danang_venue_dedupe = await auditVenueDuplicateHealth\(/);
 assert.match(feed, /await runSourceHealthReport\(/);
 assert.match(workflow, /schedule:[\s\S]*cron:/);
 assert.match(workflow, /node scripts\/cloud-feed-jobs\.mjs --live/);
 assert.match(workflow, /path: \|\s+state\/cloud/);
});
