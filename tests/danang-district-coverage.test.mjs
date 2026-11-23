import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DISTRICTS, assignDistrict, buildDistrictCoverage, auditDistrictCoverage} from '../scripts/danang-district-coverage.mjs';

const row = (extra = {}) => ({id: 'fixture', category: 'food', source: 'fixture', observed_at: '2026-11-20T00:00:00Z', ...extra});

test('trường quận: đủ tên -> ưu tiên hơn tọa độ, đếm đúng cả bốn loại', () => {
 const report = buildDistrictCoverage([row({district: 'Hải Châu', lat: 21, lon: 105}), row({district: 'Hải Châu', category: 'cafe'})],
  [row({district: 'Hải Châu'})], [row({district: 'Hải Châu'})]);
 assert.deepEqual(report.counts['Hải Châu'], {food: 1, cafe: 1, cinema: 1, event: 1, total: 4});
 assert.deepEqual(report.methods, {field: 4, approximate_bounds: 0});
 assert.equal(report.unassigned_count, 0);
});

test('tên quận: có dấu, không dấu, tiền tố và khoảng trắng -> đủ bảy tên chuẩn', () => {
 const names = ['  Quận HẢI CHÂU ', 'Thanh Khe', 'Q. Son Tra', 'Ngu Hanh Son', 'Liên Chiểu', 'Cam Le', 'Huyện Hòa Vang'];
 names.forEach((district, index) => assert.equal(assignDistrict(row({district})).district, DISTRICTS[index].name));
 for (const extra of [{district_name: 'Hai Chau'}, {quan: 'Hai Chau'}, {location: {district: 'Hai Chau'}},
  {address: {district: 'Hai Chau'}}, {tags: {'addr:district': 'Hai Chau'}}]) {
  assert.equal(assignDistrict(row(extra)).district, 'Hải Châu');
 }
});

test('chỉ tọa độ: bảy điểm trong hộp -> mỗi bản ghi vào đúng một quận', () => {
 const points = [[16.06, 108.22], [16.065, 108.19], [16.10, 108.27], [16.01, 108.26],
  [16.12, 108.13], [16.01, 108.20], [16.00, 108.05]];
 const report = buildDistrictCoverage(points.map(([lat, lon]) => row({lat, lon})), []);
 DISTRICTS.forEach(({name}) => assert.equal(report.counts[name].food, 1));
 assert.equal(report.assigned, points.length);
 assert.equal(report.methods.approximate_bounds, points.length);
 assert.equal(assignDistrict(row({lat: 16.06, lng: 108.22})).district, 'Hải Châu');
});

test('ngoài Đà Nẵng: ngoài hộp và ngay ngoài biên -> không gán, có lý do', () => {
 const venues = [[21.0285, 105.8542], [10.7769, 106.7009], [15.849999, 107.75], [16.22, 107.749999], [0, 0]]
  .map(([lat, lon]) => row({lat, lon}));
 const report = buildDistrictCoverage(venues, []);
 assert.equal(report.assigned, 0);
 assert.equal(report.unassigned_count, venues.length);
 assert.ok(report.unassigned.every(item => item.reason === 'OUTSIDE_APPROXIMATE_BOUNDS'));
});

test('thiếu quận và tọa độ: thiếu cả hai hoặc một trục -> báo thiếu, không tự điền', () => {
 const venues = [row(), row({lat: 16.06}), row({lon: 108.22}), row({lat: null, lon: null}), null];
 const report = buildDistrictCoverage(venues, []);
 assert.equal(report.unassigned_count, venues.length);
 assert.equal(report.unassigned.filter(item => item.reason === 'MISSING_DISTRICT_AND_COORDINATES').length, venues.length - 1);
 assert.equal(report.unassigned.at(-1).reason, 'UNKNOWN_TYPE');
});

test('quận sai hoặc tọa độ sai: không mượn tọa độ cho tên lạ, không ép chuỗi thành số', () => {
 assert.equal(assignDistrict(row({district: 'Hội An', lat: 16.06, lon: 108.22})).reason, 'UNKNOWN_DISTRICT');
 for (const extra of [{lat: '16.06', lon: 108.22}, {lat: NaN, lon: 108.22}, {lat: Infinity, lon: 108.22},
  {lat: 91, lon: 108.22}, {lat: 16.06, lon: 181}, {lat: '', lon: ''}]) {
  assert.equal(assignDistrict(row(extra)).reason, 'INVALID_COORDINATES');
 }
 assert.equal(assignDistrict(row({district: 'Hai Chau, Cam Le'})).reason, 'UNKNOWN_DISTRICT');
});

test('biên và chồng hộp: gồm cả biên, ưu tiên hộp trước -> không đếm hai lần', () => {
 for (const [lat, lon, district] of [[15.85, 107.75, 'Hòa Vang'], [16.22, 108.10, 'Liên Chiểu'],
  [16.055, 108.235, 'Hải Châu'], [16.06, 108.215, 'Hải Châu']]) {
  const report = buildDistrictCoverage([row({lat, lon})], []);
  assert.equal(report.counts[district].total, 1);
  assert.equal(Object.values(report.counts).reduce((sum, count) => sum + count.total, 0), 1);
 }
});

test('dữ liệu rỗng: mảng rỗng -> đủ bảy quận và 28 ô bằng không; sai kiểu -> lỗi', () => {
 const report = buildDistrictCoverage([], []);
 assert.equal(report.total, 0);
 assert.equal(report.assigned, 0);
 assert.deepEqual(report.unassigned, []);
 assert.deepEqual(report.zero_districts, DISTRICTS.map(item => item.name));
 assert.equal(report.zero_cells.length, DISTRICTS.length * 4);
 assert.ok(Object.values(report.counts).every(count => Object.values(count).every(value => value === 0)));
 for (const input of [null, {}, '']) assert.throws(() => buildDistrictCoverage(input, []), /COVERAGE_INPUT_INVALID/);
 assert.throws(() => buildDistrictCoverage([], null), /COVERAGE_INPUT_INVALID/);
 assert.throws(() => buildDistrictCoverage([], [], {}), /COVERAGE_INPUT_INVALID/);
});

test('biên tải và khóa trùng: nhiều hàng lỗi rồi hàng đúng -> đếm đủ, giữ nguyên đầu vào', () => {
 const venues = [...Array.from({length: 2000}, () => row()), row({district: 'Cam Le'}), row({district: 'Cam Le'})];
 const before = structuredClone(venues), report = buildDistrictCoverage(venues, []);
 assert.equal(report.unassigned_count, venues.length - 2);
 assert.equal(report.counts['Cẩm Lệ'].food, 2);
 assert.equal(report.total, report.assigned + report.unassigned_count);
 assert.deepEqual(venues, before);
 assert.equal(report.zero_cells.some(cell => cell.district === 'Cẩm Lệ' && cell.type === 'food'), false);
 assert.equal(report.zero_districts.includes('Cẩm Lệ'), false);
 assert.equal(buildDistrictCoverage([row({category: 'unknown', district: 'Cam Le'})], []).unassigned[0].reason, 'UNKNOWN_TYPE');
});

test('đọc tệp và lệnh độc lập: snapshot, mảng sự kiện, lỗi -> đếm thật, chỉ đọc, thoát đúng mã', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-coverage-'));
 try {
  const input = join(dir, 'venues.json'), snapshot = join(dir, 'snapshot.json');
  const venues = JSON.stringify({venues: [row({district: 'Hai Chau'})], cinemas: [row({district: 'Thanh Khe'})]});
  const events = [row({district: 'Hoa Vang'}), row()];
  await writeFile(input, venues);
  for (const data of [{shelves: [{id: 'other', items: [row()]}, {id: 'danang-events', items: events}]}, {events}, events]) {
   const content = JSON.stringify(data);
   await writeFile(snapshot, content);
   const report = await auditDistrictCoverage({input, snapshot});
   assert.equal(report.total, 4);
   assert.equal(report.counts['Hòa Vang'].event, 1);
   assert.equal(report.counts['Thanh Khê'].cinema, 1);
   assert.equal(report.unassigned_count, 1);
   const run = spawnSync(process.execPath, ['scripts/danang-district-coverage.mjs', '--input', input, '--snapshot', snapshot], {encoding: 'utf8'});
   assert.equal(run.status, 0, run.stderr);
   for (const text of ['Tổng: 4; đã gán: 3', 'không gán được: 1', 'Ô = 0:', 'Quận/huyện = 0:', 'MISSING_DISTRICT_AND_COORDINATES', ...DISTRICTS.map(item => item.name)])
    assert.ok(run.stdout.includes(text), text);
   assert.equal(await readFile(input, 'utf8'), venues);
   assert.equal(await readFile(snapshot, 'utf8'), content);
  }
  await writeFile(snapshot, '{}');
  await assert.rejects(auditDistrictCoverage({input, snapshot}), /COVERAGE_INPUT_INVALID/);
  await writeFile(snapshot, '{');
  await assert.rejects(auditDistrictCoverage({input, snapshot}), SyntaxError);
  await assert.rejects(auditDistrictCoverage({input: join(dir, 'missing'), snapshot}), /ENOENT/);
  for (const args of [['--wrong', input], ['--input'], ['--input', '--snapshot'], ['--input', input, '--snapshot', snapshot]]) {
   const run = spawnSync(process.execPath, ['scripts/danang-district-coverage.mjs', ...args], {encoding: 'utf8'});
   assert.equal(run.status, 1);
   assert.ok(run.stderr.length > 0);
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});
