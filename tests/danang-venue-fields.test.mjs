import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {venueFields} from '../lib/danang-venue-fields.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import {venue, now} from './fixtures/V2-10616/venue.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import audit from '../qa/img-audit.cjs';
import {sourceResultsFromSnapshot} from '../scripts/source-health-job.mjs';

const fields = (v = venue(), time = now) => venueFields(v, time);
const snapshot = v => buildSnapshot({fixtureOnly: true, danangOsm: {fixtureOnly: true, venues: [v]}}, {now, allowFixtures: true});
const item = s => s.shelves.find(s => s.id === 'danang-coffee').items[0];

test('name_vi: tag có dấu -> sao chép nguyên tên nguồn', () => {
 assert.equal(fields().name_vi, 'Cà phê Đà Nẵng');
});
test('name_vi: thiếu tag hoặc tên không dấu -> không tự thêm dấu', () => {
 for (const name of [undefined, '', 'Ca phe Da Nang', '<b>Cà phê</b>', 'https://example.org/Đà']) {
  const v = venue(); v.tags['name:vi'] = name;
  assert.equal(Object.hasOwn(fields(v), 'name_vi'), false);
 }
});
test('name_vi: dấu tổ hợp và chữ Đ -> giữ đúng chuỗi nguồn', () => {
 for (const name of ['Đ', 'Cà phê'.normalize('NFD'), 'ĐÀ NẴNG']) {
  const v = venue(); v.tags['name:vi'] = name;
  assert.equal(fields(v).name_vi, name);
 }
});
test('name_vi: nhiều tên nguồn sai -> không lấy tên chung thay thế', () => {
 for (let i = 0; i < 1000; i++) {
  const v = venue(); v.tags = null; v.name = 'Cà phê nguồn khác';
  assert.equal(Object.hasOwn(fields(v), 'name_vi'), false);
 }
});
test('price_ref: một món có nguồn và giờ kiểm -> đúng giá nguyên đồng', () => {
 assert.deepEqual(fields().price_ref, {item: 'Cà phê sữa', price_vnd: 25000, source_url: 'https://example.org/menu'});
 const v = venue(); delete v.price_ref.observed_at;
 assert.equal(fields(v).price_ref.price_vnd, 25000);
});
test('price_ref: thiếu món, giá, nguồn hoặc giờ kiểm -> bỏ trường', () => {
 for (const key of ['item', 'price_vnd', 'source_url', 'observed_at']) {
  const v = venue(); delete v.price_ref[key]; if (key === 'observed_at') delete v.observed_at;
  assert.equal(Object.hasOwn(fields(v), 'price_ref'), false, key);
 }
});
test('price_ref: giá 0, âm, lẻ, URL không an toàn hoặc hết hạn -> bỏ trường', () => {
 for (const patch of [{price_vnd: 0}, {price_vnd: -1}, {price_vnd: 1.5}, {price_vnd: '25000'},
  {source_url: 'http://example.org/menu'}, {source_url: 'https://user:pass@example.org/menu'}, {source_url: 'https://example.org/<menu>'},
  {observed_at: new Date(now + 1).toISOString()}, {observed_at: new Date(now - 72 * 3600000).toISOString()},
  {expires_at: new Date(now).toISOString()}]) {
  const v = venue(); Object.assign(v.price_ref, patch);
  assert.equal(Object.hasOwn(fields(v), 'price_ref'), false, JSON.stringify(patch));
 }
 const v = venue(); v.price_ref.price_vnd = 1;
 assert.equal(fields(v).price_ref.price_vnd, 1);
});
test('price_ref: nhiều khoảng giá theo người -> không bịa giá một món', () => {
 const v = venue(); delete v.price_ref;
 v.dishes = Array.from({length: 1000}, (_, i) => ({id: String(i), name: 'Cà phê', price_per_person: {min: 20000, max: 50000}}));
 assert.equal(Object.hasOwn(fields(v), 'price_ref'), false);
 assert.equal(fields(v).open_now, true);
});
test('giờ: thứ Ba Việt Nam -> mở và đóng đúng ISO', () => {
 const v = venue('Tu 08:00-22:00');
 assert.equal(fields(v).open_now, true);
 assert.equal(fields(v).open_until, '2026-11-17T15:00:00.000Z');
 assert.deepEqual(fields(v, new Date(now)), fields(v, new Date(now).toISOString()));
});
test('giờ: thiếu nguồn, giờ kiểm, lịch hoặc lịch không hiểu -> không đoán đóng', () => {
 for (const key of ['source_url', 'observed_at']) {
  const v = venue(); delete v.hours[key];
  assert.equal(Object.hasOwn(fields(v), 'open_now'), false);
 }
 for (const schedule of ['by appointment', 'PH off']) {
  const v = venue(schedule); delete v.hours.intervals;
  assert.equal(Object.hasOwn(fields(v), 'open_now'), false);
 }
 const v = venue(); v.hours.intervals = [];
 assert.equal(Object.hasOwn(fields(v), 'open_now'), false);
});
test('giờ: đúng mốc mở, trước và đúng mốc đóng -> biên nửa mở', () => {
 const v = venue('Tu 10:00-11:00');
 assert.equal(fields(v, now - 1).open_now, false);
 assert.equal(fields(v, now).open_now, true);
 assert.equal(fields(v, now + 3600000 - 1).open_now, true);
 assert.deepEqual(fields(v, now + 3600000).open_now, false);
 assert.equal(Object.hasOwn(fields(v, now + 3600000), 'open_until'), false);
});
test('giờ: rạng sáng hôm sau -> xét lịch hôm trước theo Việt Nam', () => {
 const v = venue('Mo 18:00-02:00');
 v.hours.observed_at = '2026-11-16T02:00:00Z';
 assert.equal(fields(v, '2026-11-16T18:00:00Z').open_now, true);
 assert.equal(fields(v, '2026-11-16T18:00:00Z').open_until, '2026-11-16T19:00:00.000Z');
 assert.equal(fields(v, '2026-11-16T19:00:00Z').open_now, false);
});
test('giờ: Chủ nhật qua thứ Hai -> tuần cuộn đúng', () => {
 const v = venue('Su 18:00-02:00'); v.hours.observed_at = '2026-11-15T02:00:00Z';
 assert.equal(fields(v, '2026-11-15T18:00:00Z').open_until, '2026-11-15T19:00:00.000Z');
});
test('giờ: 24/7 ở phút 23:59 -> vẫn mở, không bịa thời điểm đóng', () => {
 const result = fields(venue('24/7'), '2026-11-17T16:59:59Z');
 assert.equal(result.open_now, true); assert.equal(Object.hasOwn(result, 'open_until'), false);
});
test('giờ: đóng 24:00 -> mở hết phút cuối và đóng đúng nửa đêm', () => {
 const v = venue('Tu 08:00-24:00');
 assert.equal(fields(v, '2026-11-17T16:59:59Z').open_until, '2026-11-17T17:00:00.000Z');
 assert.equal(fields(v, '2026-11-17T17:00:00Z').open_now, false);
});
test('giờ: khoảng giao hoặc liền nhau -> đóng lúc cuối chuỗi', () => {
 for (const schedule of ['Tu 08:00-12:00,11:00-22:00', 'Tu 08:00-12:00,12:00-22:00'])
  assert.equal(fields(venue(schedule)).open_until, '2026-11-17T15:00:00.000Z');
 assert.equal(fields(venue('Tu 08:00-09:00,11:00-22:00')).open_now, false);
});
test('giờ: lịch hết hạn hoặc đồng hồ sai -> bỏ trường giờ', () => {
 for (const time of [NaN, Infinity, 'bad', new Date(NaN)]) assert.deepEqual(fields(venue(), time), {});
 const v = venue(); v.hours.expires_at = new Date(now).toISOString();
 assert.equal(Object.hasOwn(fields(v), 'open_now'), false);
 assert.equal(fields(v).price_ref.price_vnd, 25000);
});
test('giờ: nhiều interval sai -> không trả giờ hợp lệ một phần', () => {
 const v = venue(); v.hours.intervals.push(...Array.from({length: 1000}, () => ({open: '25:00', close: '22:00', days: [2], closes_next_day: false})));
 assert.equal(Object.hasOwn(fields(v), 'open_now'), false);
});
test('giờ: interval 24 giờ và chuỗi dài dưới một tuần -> giữ hạn đóng hữu hạn', () => {
 const v = venue(); v.hours.intervals = [{open: '08:00', close: '08:00', days: [2], closes_next_day: true}];
 assert.equal(fields(v).open_until, '2026-11-18T01:00:00.000Z');
 const long = venue('Tu 08:00-24:00; We-Mo 00:00-24:00; Tu 00:00-07:00');
 assert.equal(fields(long).open_until, '2026-11-24T00:00:00.000Z');
});
test('giờ: fallback parser và đóng quán có nguồn -> giờ đúng', () => {
 const v = venue(); delete v.hours.intervals;
 assert.equal(fields(v).open_now, true);
 v.closed = true;
 assert.equal(fields(v).open_now, false); assert.equal(Object.hasOwn(fields(v), 'open_until'), false);
});
test('snapshot: build gọi hàm trên nguồn OSM -> trường mới qua schema và cổng ảnh', () => {
 const v = venue(), before = structuredClone(v), s = snapshot(v), row = item(s);
 for (const [key, value] of Object.entries(fields(v))) assert.deepEqual(row[key], value);
 assert.deepEqual(v, before);
 assert.equal(row.goPath, null); assert.equal(row.status, 'NEEDS_AFFILIATE');
 assert.equal(validateSnapshot(s, schema, {now, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(audit.auditSnapshot(s), []);
 assert.deepEqual(sourceResultsFromSnapshot(s, {}), {});
});
test('schema: trường tùy chọn thiếu vẫn đúng, sai kiểu hoặc thiếu giá nguồn bị bắt', () => {
 const s = snapshot(venue()), row = item(s);
 for (const [key, value] of [['name_vi', 'Ca phe'], ['price_ref', {item: 'Cà phê', price_vnd: 0}], ['open_now', 'true'], ['open_until', 'bad']]) {
  const broken = structuredClone(s); item(broken)[key] = value;
  assert.ok(schemaErrors(broken, schema).length, key);
 }
 for (const key of Object.keys(fields())) delete row[key];
 assert.deepEqual(schemaErrors(s, schema), []);
});
test('schema: URL có chữ s và URL có khoảng trắng -> chỉ nhận URL nguồn đúng', () => {
 const v = venue(); v.price_ref.source_url = 'https://sources.example.org/menu';
 const s = snapshot(v);
 assert.equal(item(s).price_ref.source_url, v.price_ref.source_url);
 item(s).price_ref.source_url = 'https://example.org/menu with space';
 assert.ok(schemaErrors(s, schema).length);
});
test('snapshot thật: đo trước sau offline -> in số có trường, không sửa snapshot', () => {
 const old = JSON.parse(readFileSync(new URL('../src/site-snapshot.json', import.meta.url), 'utf8'));
 const osm = JSON.parse(readFileSync(new URL('../state/out/danang-osm-venues.json', import.meta.url), 'utf8'));
 assert.equal(osm.fixtureOnly, false);
 const observed = Math.max(...osm.venues.map(v => Date.parse(v.hours.observed_at)));
 const after = buildSnapshot({danangOsm: osm}, {now: observed});
 const count = s => {
  const rows = s.shelves.filter(s => ['danang-coffee', 'danang-places'].includes(s.id)).flatMap(s => s.items);
  return {venues: rows.length, ...Object.fromEntries(['name_vi', 'price_ref', 'open_now'].map(key => [key, rows.filter(v => Object.hasOwn(v, key)).length]))};
 };
 const previous = structuredClone(after);
 for (const s of previous.shelves) for (const row of s.items) for (const key of ['name_vi', 'price_ref', 'open_now', 'open_until']) delete row[key];
 console.log('V2-10616_REAL_COUNTS', JSON.stringify({at: new Date(observed).toISOString(), published: count(old), before: count(previous), after: count(after)}));
 assert.deepEqual(schemaErrors(after, schema), []);
 const rows = after.shelves.flatMap(s => s.items);
 assert.ok(rows.some(row => Object.hasOwn(row, 'open_now')));
 assert.deepEqual(audit.auditSnapshot(after), []);
 assert.deepEqual(sourceResultsFromSnapshot(after, {}), {});
});
