import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile, writeFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildVenueGeoIndex, readVenueGeoIndex, runVenueGeoIndex} from '../scripts/venue-geo-index.mjs';
import {runDanangJob} from '../scripts/danang-live-job.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/venue-geo-index.schema.json' with {type: 'json'};

const fixture = JSON.parse(await readFile(new URL('fixtures/v2-339/venues.json', import.meta.url), 'utf8'));
const good = () => structuredClone(fixture.venues[0]);
const build = rows => buildVenueGeoIndex([{file: 'fixture.json', rows}]);
async function workspace(t) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-geo-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 return root;
}
async function save(root, file, value) {
 await mkdir(join(root, file, '..'), {recursive: true});
 await writeFile(join(root, file), JSON.stringify(value));
}

test('geo: đủ nguồn -> giữ đúng tọa độ, quận, giờ quan sát và khóa nguồn', () => {
 const result = build(fixture.venues);
 assert.deepEqual(result.venues, [{id: 'cafe-fixture', name: 'Cà phê, thử nghiệm', district: 'hai-chau', lat: 16.05, lng: 108.2,
  source: 'fixture.json:venues[0]', observed_at: fixture.venues[0].observed_at}]);
 assert.equal(result.missing.length, fixture.venues.filter(row => !('lat' in row) || !('lng' in row)).length);
 assert.ok(result.missing.every(row => !('lat' in row) && !('lng' in row)));
 assert.deepEqual(schemaErrors(result, schema), []);
});

for (const field of ['lat', 'lng', 'district', 'source', 'observed_at', 'id']) {
 test(`geo: thiếu ${field} -> loại khỏi danh sách định vị, không điền mặc định`, () => {
  const row = good(); delete row[field];
  const result = build([row]);
  assert.deepEqual(result.venues, []);
  assert.deepEqual(result.missing.map(item => item.source), ['fixture.json:venues[0]']);
  assert.ok(result.missing.every(item => !('lat' in item) && !('district' in item)));
 });
}

test('geo: khung Đà Nẵng -> nhận biên, loại ngoài biên và số không hợp lệ', () => {
 for (const [lat, lng] of [[15.8, 107.8], [16.3, 108.4]]) {
  assert.deepEqual(build([{...good(), lat, lng}]).venues.map(row => [row.lat, row.lng]), [[lat, lng]]);
 }
 for (const [lat, lng] of [[15.799, 108.2], [16.301, 108.2], [16, 107.799], [16, 108.401], [0, 0], ['16', 108], [null, 108], [NaN, Infinity]]) {
  assert.deepEqual(build([{...good(), lat, lng}]).venues, []);
 }
});

test('geo: trùng khóa -> chỉ giữ bản đủ bằng chứng đầu tiên', () => {
 const result = build([fixture.venues[1], good(), {...good(), lat: 16.1}]);
 assert.deepEqual(result.venues.map(row => row.lat), [16.05]);
 assert.ok(result.missing.some(row => row.reason === 'DUPLICATE_ID'));
});

test('geo: giờ quan sát lỗi và chuỗi trống -> không cấp bằng chứng', () => {
 for (const patch of [{observed_at: 'yesterday'}, {observed_at: null}, {observed_at: '2026-11-10'}, {observed_at: '2026-11-10T08:00:00'}, {source: ' '}, {district: ' '}, {id: 5}]) {
  assert.deepEqual(build([{...good(), ...patch}]).venues, []);
 }
});

test('geo: ngày quan sát thật -> giữ nguyên múi giờ và giây lẻ từ nguồn', () => {
 for (const observed_at of ['2026-11-10T08:00:00+07:00', '2026-11-10T01:00:00.125Z', '2026-11-10T23:00:00-07:00']) {
  assert.deepEqual(build([{...good(), observed_at}]).venues.map(row => row.observed_at), [observed_at]);
 }
});

test('geo: ngày quan sát không tồn tại -> loại bằng chứng thay vì chuẩn hóa ngày', () => {
 for (const observed_at of ['2026-02-29T08:00:00+07:00', '2026-02-30T08:00:00Z', '2026-04-31T08:00:00Z']) {
  const result = build([{...good(), observed_at}]);
  assert.deepEqual(result.venues, []);
  assert.deepEqual(result.missing.map(row => row.reason), ['EVIDENCE_MISSING']);
 }
});

test('geo: biên năm nhuận và cuối tháng -> nhận đúng ngày có thật', () => {
 for (const observed_at of ['2024-02-29T00:00:00Z', '2026-02-28T23:59:59+07:00', '2026-04-30T23:59:59Z']) {
  const result = build([{...good(), observed_at}]);
  assert.deepEqual(result.venues.map(row => row.observed_at), [observed_at]);
  assert.deepEqual(schemaErrors(result, schema), []);
 }
});

test('geo: tải lớn ngày sai -> báo đủ dòng thiếu và giữ dòng tốt cuối', () => {
 const rows = Array.from({length: 2000}, (_, i) => ({...good(), id: `bad-date-${i}`, observed_at: '2026-02-30T08:00:00Z'}));
 const result = build([...rows, good()]);
 assert.equal(result.missing.length, rows.length);
 assert.ok(result.missing.every(row => row.reason === 'EVIDENCE_MISSING' && !('lat' in row) && !('lng' in row)));
 assert.deepEqual(result.venues.map(row => row.observed_at), [good().observed_at]);
});

test('geo: rỗng và tải lớn toàn bộ lỗi -> không xuất tọa độ hoặc giá/giờ', () => {
 assert.deepEqual(build([]).venues, []);
 const rows = Array.from({length: 2000}, (_, i) => ({...good(), id: `bad-${i}`, lng: null}));
 const result = build(rows);
 assert.deepEqual(result.venues, []);
 assert.equal(result.missing.length, rows.length);
 assert.ok(result.missing.every(row => !('price' in row) && !('open_hour' in row)));
});

test('geo: tải lớn có dòng tốt cuối -> không dừng ở dòng lỗi', () => {
 const rows = Array.from({length: 2000}, (_, i) => ({id: `bad-${i}`}));
 const result = build([...rows, good()]);
 assert.equal(result.missing.length, rows.length);
 assert.deepEqual(result.venues.map(row => row.id), [good().id]);
});

test('geo: đầu ra bị làm hỏng -> schema bắt tọa độ ngoài khung và giá ngoài hợp đồng', () => {
 const result = build([good()]);
 result.venues[0].lat = 0;
 assert.ok(schemaErrors(result, schema).length > 0);
 result.venues[0].lat = good().lat;
 result.venues[0].price = 25000;
 assert.ok(schemaErrors(result, schema).length > 0);
});

test('geo: sổ thật -> mọi bản định vị truy được tệp/khóa, không giờ hay giá', async () => {
 const result = await readVenueGeoIndex();
 assert.deepEqual(schemaErrors(result, schema), []);
 for (const row of result.venues) {
  const [file, key] = row.source.split(':');
  const original = key.replace(/\[(\d+)\]/g, '.$1').split('.').reduce((value, part) => value[part], JSON.parse(await readFile(file, 'utf8')));
  assert.equal(row.lat, original.lat);
  assert.equal(row.lng, original.lng);
  assert.equal(row.district, original.district);
  assert.equal(row.observed_at, original.observed_at);
  assert.ok(!('price' in row) && !('hours' in row));
 }
});

test('geo: sổ thay đổi -> job tự ghi lại đầu ra, không tái dùng tọa độ đã mất', async t => {
 const root = await workspace(t);
 await save(root, 'state/editorial/dn-venues.json', fixture);
 await runVenueGeoIndex({root});
 assert.deepEqual(JSON.parse(await readFile(join(root, 'data/venues/geo-index.json'), 'utf8')), buildVenueGeoIndex([{file: 'state/editorial/dn-venues.json', rows: fixture.venues}]));
 await save(root, 'state/editorial/dn-venues.json', {venues: [fixture.venues[1]]});
 assert.deepEqual((await runVenueGeoIndex({root})).venues, []);
});

test('geo: đầu vào fixture hoặc hỏng -> bỏ fixture và giữ đầu ra trước khi lỗi', async t => {
 const root = await workspace(t);
 await save(root, 'state/editorial/dn-venues.json', {...fixture, fixtureOnly: true});
 assert.deepEqual((await runVenueGeoIndex({root})).venues, []);
 const file = join(root, 'data/venues/geo-index.json'), previous = await readFile(file, 'utf8');
 await save(root, 'state/editorial/dn-venues.json', {venues: null});
 await assert.rejects(runVenueGeoIndex({root}), /GEO_SOURCE_INVALID/);
 assert.equal(await readFile(file, 'utf8'), previous);
});

test('geo: kỳ Đà Nẵng thật -> gọi job và ghi data/venues/geo-index.json', async t => {
 const root = await workspace(t);
 await save(root, 'state/editorial/dn-venues.json', fixture);
 await runDanangJob({root, now: Date.parse(good().observed_at)});
 const result = JSON.parse(await readFile(join(root, 'data/venues/geo-index.json'), 'utf8'));
 assert.deepEqual(result.venues.map(row => row.lat), [good().lat]);
});

test('geo: sổ hợp nhất và nguồn rạp -> khóa nguồn trỏ đúng nhánh, không nhận fixture lồng', async t => {
 const root = await workspace(t);
 const cinema = {...good(), id: 'cinema-fixture'};
 await save(root, 'state/inbox/danang-input.json', {preview: fixture, sources: {sources: [cinema]}});
 let result = await readVenueGeoIndex({root});
 for (const row of result.venues) {
  const [file, key] = row.source.split(':');
  const data = JSON.parse(await readFile(join(root, file), 'utf8'));
  const original = key.replace(/\[(\d+)\]/g, '.$1').split('.').reduce((value, part) => value[part], data);
  assert.equal(row.lat, original.lat);
  assert.equal(row.id, original.id);
 }
 assert.deepEqual(result.venues.map(row => row.id), [good().id, cinema.id]);
 await save(root, 'state/inbox/danang-input.json', {preview: {...fixture, fixtureOnly: true}, sources: {sources: [cinema]}});
 result = await readVenueGeoIndex({root});
 assert.deepEqual(result.venues.map(row => row.id), [cinema.id]);
});
