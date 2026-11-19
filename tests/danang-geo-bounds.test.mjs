import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {
 DANANG_BOUNDS,
 classifyDanangCoords,
 checkDanangGeoBounds,
 auditDanangGeoBounds,
} from '../lib/danang-geo-bounds.mjs';

const makeVenue = (id, lat, lon, extra = {}) => ({
 id,
 name: 'Địa điểm fixture',
 category: 'cafe',
 lat,
 lon,
 source: 'fixture',
 observed_at: '2026-11-18T00:00:00Z',
 ...extra,
});

test('trong ranh: tọa độ trong khung và ngay biên Đà Nẵng -> vào hop_le, không gắn out_of_bounds', () => {
 const rows = [
  makeVenue('dn-center', 16.0678, 108.2208),
  makeVenue('dn-sw', DANANG_BOUNDS.latMin, DANANG_BOUNDS.lonMin),
  makeVenue('dn-ne', DANANG_BOUNDS.latMax, DANANG_BOUNDS.lonMax),
 ];
 const result = checkDanangGeoBounds(rows);
 assert.equal(result.tong, rows.length);
 assert.equal(result.hop_le.length, rows.length);
 assert.equal(result.ngoai_ranh.length, 0);
 assert.equal(result.thieu_toa_do.length, 0);
 assert.equal(result.nghi_dao_lat_lon.length, 0);
 assert.equal(result.records.length, rows.length);
 for (const item of result.hop_le) {
  assert.equal(Object.hasOwn(item, 'out_of_bounds'), false);
 }
});

test('ngoài ranh: tọa độ ngoài khung Đà Nẵng -> vào ngoai_ranh và đánh dấu out_of_bounds, không xóa khỏi danh sách', () => {
 const rows = [
  makeVenue('hanoi', 21.0285, 105.8542),
  makeVenue('hcm', 10.7769, 106.7009),
  makeVenue('hue', 16.4637, 107.5909),
  makeVenue('just-south', DANANG_BOUNDS.latMin - 0.0001, 108.20),
  makeVenue('just-east', 16.06, DANANG_BOUNDS.lonMax + 0.0001),
 ];
 const result = checkDanangGeoBounds(rows);
 assert.equal(result.tong, rows.length);
 assert.equal(result.hop_le.length, 0);
 assert.equal(result.ngoai_ranh.length, rows.length);
 assert.equal(result.thieu_toa_do.length, 0);
 assert.equal(result.nghi_dao_lat_lon.length, 0);
 assert.equal(result.records.length, rows.length);
 for (const item of result.ngoai_ranh) {
  assert.equal(item.out_of_bounds, true);
 }
});

test('thiếu tọa độ: undefined, null hoặc thiếu trường lat/lon -> đếm vào thieu_toa_do', () => {
 const rows = [
  makeVenue('no-lat', undefined, 108.22),
  makeVenue('no-lon', 16.06, undefined),
  makeVenue('both-null', null, null),
  {id: 'empty-coords', name: 'Quán thiếu tọa độ', source: 'fixture', observed_at: '2026-11-18T00:00:00Z'},
 ];
 const result = checkDanangGeoBounds(rows);
 assert.equal(result.tong, rows.length);
 assert.equal(result.thieu_toa_do.length, rows.length);
 assert.equal(result.hop_le.length, 0);
 assert.equal(result.ngoai_ranh.length, 0);
 assert.equal(result.nghi_dao_lat_lon.length, 0);
 assert.equal(result.records.length, rows.length);
});

test('chuỗi thay vì số: lat/lon dạng chuỗi không được ép kiểu -> vào thieu_toa_do', () => {
 const rows = [
  makeVenue('str-lat', '16.0678', 108.2208),
  makeVenue('str-lon', 16.0678, '108.2208'),
  makeVenue('str-both', '16.0678', '108.2208'),
  makeVenue('str-empty', '', ''),
 ];
 const result = checkDanangGeoBounds(rows);
 assert.equal(result.tong, rows.length);
 assert.equal(result.thieu_toa_do.length, rows.length);
 assert.equal(result.hop_le.length, 0);
 assert.equal(result.ngoai_ranh.length, 0);
 assert.equal(result.nghi_dao_lat_lon.length, 0);
});

test('NaN và vô hạn: không phải số hữu hạn -> vào thieu_toa_do', () => {
 const rows = [
  makeVenue('nan-lat', NaN, 108.22),
  makeVenue('nan-lon', 16.06, NaN),
  makeVenue('inf-lat', Infinity, 108.22),
  makeVenue('neginf-lon', 16.06, -Infinity),
 ];
 const result = checkDanangGeoBounds(rows);
 assert.equal(result.tong, rows.length);
 assert.equal(result.thieu_toa_do.length, rows.length);
 assert.equal(result.hop_le.length, 0);
 assert.equal(result.ngoai_ranh.length, 0);
 assert.equal(result.nghi_dao_lat_lon.length, 0);
});

test('lat/lon đảo ngược: kinh độ đặt vào lat và vĩ độ đặt vào lon -> vào nghi_dao_lat_lon và gắn out_of_bounds', () => {
 const swapped = makeVenue('swapped-1', 108.2231394, 16.0482352);
 const swappedEdge = makeVenue('swapped-2', DANANG_BOUNDS.lonMin, DANANG_BOUNDS.latMin);
 assert.equal(classifyDanangCoords(swapped), 'nghi_dao_lat_lon');
 const result = checkDanangGeoBounds([swapped, swappedEdge]);
 assert.equal(result.tong, 2);
 assert.equal(result.nghi_dao_lat_lon.length, 2);
 assert.equal(result.hop_le.length, 0);
 assert.equal(result.ngoai_ranh.length, 0);
 assert.equal(result.thieu_toa_do.length, 0);
 for (const item of result.nghi_dao_lat_lon) {
  assert.equal(item.out_of_bounds, true);
 }
});

test('chạy lần 2 không đổi (idempotent) và không sửa đầu vào gốc', () => {
 const input = {
  source: 'fixture',
  observed_at: '2026-11-18T00:00:00Z',
  venues: [
   makeVenue('ok', 16.06, 108.22),
   makeVenue('out', 21.02, 105.85),
   makeVenue('missing', null, 108.22),
   makeVenue('swapped', 108.22, 16.06),
  ],
  cinemas: [
   makeVenue('cinema-ok', 16.0711, 108.2238, {category: 'cinema'}),
   makeVenue('cinema-out', 10.77, 106.70, {category: 'cinema'}),
  ],
 };
 const before = structuredClone(input);
 const first = checkDanangGeoBounds(input);
 const second = checkDanangGeoBounds(input);
 const onMarked = checkDanangGeoBounds(first.records);

 assert.deepEqual(input, before);
 assert.deepEqual(second, first);
 assert.deepEqual(onMarked, first);
 assert.equal(first.hop_le.length + first.ngoai_ranh.length + first.thieu_toa_do.length + first.nghi_dao_lat_lon.length, first.tong);
});

test('auditDanangGeoBounds: đọc tệp nguồn, không xóa bản ghi ngoài ranh và không sửa tệp', async t => {
 await mkdir(join('tests', 'fixtures'), {recursive: true});
 const dir = await mkdtemp(join('tests', 'fixtures', 'V2-10747-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const file = join(dir, 'danang-osm-venues.json');
 const payload = {
  schema: 'jayt-dn-venues-v1',
  source: 'fixture',
  observed_at: '2026-11-18T00:00:00Z',
  venues: [makeVenue('v-ok', 16.05, 108.22), makeVenue('v-out', 21.02, 105.85)],
  cinemas: [makeVenue('c-swap', 108.21, 16.06, {category: 'cinema'})],
 };
 const rawBefore = JSON.stringify(payload, null, 1) + '\n';
 await writeFile(file, rawBefore);

 const first = await auditDanangGeoBounds({input: file});
 const second = await auditDanangGeoBounds({input: file});
 const rawAfter = await readFile(file, 'utf8');

 assert.equal(rawAfter, rawBefore);
 assert.deepEqual(second, first);
 assert.equal(first.hop_le.length, 1);
 assert.equal(first.ngoai_ranh.length, 1);
 assert.equal(first.nghi_dao_lat_lon.length, 1);
 assert.equal(first.thieu_toa_do.length, 0);
 assert.equal(first.records.length, first.tong);
});

test('đầu vào hoặc khung tọa độ sai kiểu -> ném lỗi rõ ràng', () => {
 for (const invalid of [null, undefined, {}, {venues: 'bad'}, {venues: [], cinemas: null}]) {
  assert.throws(() => checkDanangGeoBounds(invalid), /DANANG_GEO_INPUT_INVALID/);
 }
 for (const badBounds of [null, {latMin: 17, latMax: 16, lonMin: 108, lonMax: 109}, {latMin: NaN, latMax: 16, lonMin: 108, lonMax: 109}]) {
  assert.throws(() => checkDanangGeoBounds([], {bounds: badBounds}), /DANANG_GEO_BOUNDS_INVALID/);
 }
});

test('chạy thật trên state/out/danang-osm-venues.json: bảo toàn tổng và không sửa tệp nguồn', async () => {
 const sourcePath = 'state/out/danang-osm-venues.json';
 const rawBefore = await readFile(sourcePath, 'utf8');
 const first = await auditDanangGeoBounds({input: sourcePath});
 const second = await auditDanangGeoBounds({input: sourcePath});
 const rawAfter = await readFile(sourcePath, 'utf8');

 assert.equal(rawAfter, rawBefore);
 assert.deepEqual(second, first);
 assert.ok(first.tong > 0);
 assert.equal(
  first.hop_le.length + first.ngoai_ranh.length + first.thieu_toa_do.length + first.nghi_dao_lat_lon.length,
  first.tong
 );
 assert.equal(first.records.length, first.tong);
 for (const item of first.hop_le) {
  assert.equal(Object.hasOwn(item, 'out_of_bounds'), false);
 }
 for (const item of [...first.ngoai_ranh, ...first.nghi_dao_lat_lon]) {
  assert.equal(item.out_of_bounds, true);
 }
});


test('chạy thật trên state/out/danang-osm-venues.json: báo cáo số quán hợp lệ / tổng', async t => {
 const result = await auditDanangGeoBounds({input: 'state/out/danang-osm-venues.json'});
 assert.ok(result.tong > 0);
 assert.equal(
  result.hop_le.length + result.ngoai_ranh.length + result.thieu_toa_do.length + result.nghi_dao_lat_lon.length,
  result.tong
 );
 t.diagnostic(
  `danang-geo-bounds thật: hop_le=${result.hop_le.length}/${result.tong}, ngoai_ranh=${result.ngoai_ranh.length}, thieu_toa_do=${result.thieu_toa_do.length}, nghi_dao_lat_lon=${result.nghi_dao_lat_lon.length}`
 );
});
