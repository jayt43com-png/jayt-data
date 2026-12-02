import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {venueFields, formatOpeningHours, OPENING_HOURS_PATTERN} from '../lib/danang-venue-fields.mjs';
import {parseOsmHours} from '../lib/osm-hours.mjs';
import {isBlockedUnaccentedVenueName} from '../lib/danang-name-vi-restore.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import {checkSnapshotContract} from '../lib/snapshot-contract-check.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const NOW = Date.parse('2026-11-17T03:00:00Z'); // Thứ Ba 10:00 giờ Việt Nam (UTC+7)

function makeVenue(schedule = 'Mo-Su 08:00-21:30', extra = {}) {
 const intervals = parseOsmHours(schedule);
 return {
  id: 'osm-node-11592',
  name: 'Mì Quảng Quê Hương',
  category: 'food',
  address: '123 Lê Duẩn, Hải Châu, Đà Nẵng',
  type_label: 'Quán ăn',
  tags: {'name:vi': 'Mì Quảng Quê Hương', opening_hours: schedule},
  source: 'fixture',
  observed_at: '2026-11-17T02:00:00Z',
  expires_at: '2026-11-20T02:00:00Z',
  source_url: 'https://www.openstreetmap.org/node/11592',
  dishes: [],
  hours: {
   source: 'fixture',
   observed_at: '2026-11-17T02:00:00Z',
   expires_at: '2026-11-20T02:00:00Z',
   source_url: 'https://www.openstreetmap.org/node/11592',
   intervals
  },
  ...extra
 };
}

test('formatOpeningHours: chuẩn hóa khung giờ đơn, tách ca, qua đêm, 24/7 và lịch tuần', () => {
 assert.equal(formatOpeningHours(parseOsmHours('Mo-Su 08:00-21:30'), NOW), '08:00-21:30');
 assert.equal(formatOpeningHours(parseOsmHours('09:00-15:00,17:00-21:00'), NOW), '09:00-15:00, 17:00-21:00');
 assert.equal(formatOpeningHours(parseOsmHours('Mo-Su 20:00-03:00'), NOW), '20:00-03:00');
 assert.equal(formatOpeningHours(parseOsmHours('24/7'), NOW), '00:00-23:59');
 assert.equal(formatOpeningHours(parseOsmHours('We-Su 07:00-22:00'), NOW), '07:00-22:00');
 assert.equal(
  formatOpeningHours({week: {0: [['07:00', '22:00']], 1: [['07:00', '22:00']], 2: [['06:30', '21:00']], 3: [], 4: [], 5: [], 6: []}}, NOW),
  '06:30-21:00'
 );
});

test('formatOpeningHours: thiếu hoặc sai định dạng -> trả null, không bịa giờ', () => {
 for (const bad of [null, undefined, [], {}, {week: {}}, [{open: '25:00', close: '22:00', days: [2], closes_next_day: false}], [{open: '22:00', close: '08:00', days: [2], closes_next_day: false}]]) {
  assert.equal(formatOpeningHours(bad, NOW), null);
 }
 assert.equal(formatOpeningHours(parseOsmHours('Mo-Su 08:00-21:30'), 'invalid-clock'), null);
});

test('buildSnapshot danang-places: đủ dữ liệu nguồn -> có opening_hours đúng định dạng HH:MM-HH:MM', () => {
 const venues = [
  makeVenue('Mo-Su 08:00-21:30', {id: 'osm-node-1', name: 'Quán Mì Quảng A'}),
  makeVenue('09:00-15:00,17:00-21:00', {id: 'osm-node-2', name: 'Bếp Hên Đà Nẵng'}),
  makeVenue('Mo-Su 20:00-03:00', {id: 'osm-node-3', name: 'Quán Đêm Sông Hàn'})
 ];
 const snap = buildSnapshot({fixtureOnly: true, danangOsm: {fixtureOnly: true, venues}}, {now: NOW, allowFixtures: true});
 const places = snap.shelves.find(s => s.id === 'danang-places');
 assert.equal(places.items.length, venues.length);
 const byVenue = new Map(places.items.map(item => [item.venueId, item]));
 assert.equal(byVenue.get('osm-node-1').opening_hours, '08:00-21:30');
 assert.equal(byVenue.get('osm-node-2').opening_hours, '09:00-15:00, 17:00-21:00');
 assert.equal(byVenue.get('osm-node-3').opening_hours, '20:00-03:00');
 for (const item of places.items) {
  assert.match(item.opening_hours, OPENING_HOURS_PATTERN);
  assert.equal(typeof item.open_label, 'string');
  assert.equal(typeof item.open_now, 'boolean');
 }
 assert.equal(validateSnapshot(snap, schema, {now: NOW, allowFixtures: true}).status, 'PASS');
 assert.equal(checkSnapshotContract(snap).total, 0);
});

test('buildSnapshot danang-places: thiếu nguồn, hết hạn, quá 72 giờ hoặc đóng cửa -> loại bản ghi hoặc bỏ opening_hours', () => {
 const valid = makeVenue('Mo-Su 07:00-21:00', {id: 'osm-node-ok', name: 'Quán Hợp Lệ'});
 const noSource = makeVenue('Mo-Su 07:00-21:00', {id: 'osm-node-nosrc', name: 'Quán Thiếu Nguồn'});
 delete noSource.hours.source_url;
 const noObserved = makeVenue('Mo-Su 07:00-21:00', {id: 'osm-node-noobs', name: 'Quán Thiếu Giờ Kiểm'});
 delete noObserved.hours.observed_at;
 const expired = makeVenue('Mo-Su 07:00-21:00', {id: 'osm-node-exp', name: 'Quán Hết Hạn'});
 expired.hours.expires_at = new Date(NOW - 1000).toISOString();
 const stale = makeVenue('Mo-Su 07:00-21:00', {id: 'osm-node-stale', name: 'Quán Quá 72 Giờ'});
 stale.hours.observed_at = new Date(NOW - 73 * 3600000).toISOString();
 const closed = makeVenue('Mo-Su 07:00-21:00', {id: 'osm-node-closed', name: 'Quán Đóng Cửa', closed: true});

 assert.equal(Object.hasOwn(venueFields(noSource, NOW), 'opening_hours'), false);
 assert.equal(Object.hasOwn(venueFields(noObserved, NOW), 'opening_hours'), false);
 assert.equal(Object.hasOwn(venueFields(expired, NOW), 'opening_hours'), false);
 assert.equal(Object.hasOwn(venueFields(stale, NOW), 'opening_hours'), false);
 assert.equal(Object.hasOwn(venueFields(closed, NOW), 'opening_hours'), false);

 const snap = buildSnapshot(
  {fixtureOnly: true, danangOsm: {fixtureOnly: true, venues: [valid, noSource, noObserved, expired, stale, closed]}},
  {now: NOW, allowFixtures: true}
 );
 const places = snap.shelves.find(s => s.id === 'danang-places');
 assert.deepEqual(places.items.map(item => item.venueId), ['osm-node-ok']);
 assert.equal(places.items[0].opening_hours, '07:00-21:00');
});

test('schema: opening_hours hợp lệ qua kiểm, sai định dạng bị chặn', () => {
 const snap = buildSnapshot({fixtureOnly: true, danangOsm: {fixtureOnly: true, venues: [makeVenue()]}}, {now: NOW, allowFixtures: true});
 assert.deepEqual(schemaErrors(snap, schema), []);
 for (const bad of ['', '8h-22h', '25:00-26:00', 'Mở đến 22:00', '08:00 - 22:00', 123]) {
  const broken = structuredClone(snap);
  broken.shelves.find(s => s.id === 'danang-places').items[0].opening_hours = bad;
  assert.ok(schemaErrors(broken, schema).length > 0, `expected schema error for ${JSON.stringify(bad)}`);
 }
});

test('dữ liệu thật offline: 24/24 quán danang-places (và 8/8 top đầu) có opening_hours chuẩn, không lỗi tên quán', () => {
 const osm = JSON.parse(readFileSync(new URL('../state/out/danang-osm-venues.json', import.meta.url), 'utf8'));
 assert.equal(osm.fixtureOnly, false);
 const observed = Math.max(...osm.venues.map(v => Date.parse(v.hours.observed_at)));
 const snap = buildSnapshot({danangOsm: osm}, {now: observed});
 const places = snap.shelves.find(s => s.id === 'danang-places');
 assert.ok(places.items.length >= 8);
 const withOpeningHours = places.items.filter(item => typeof item.opening_hours === 'string' && OPENING_HOURS_PATTERN.test(item.opening_hours));
 const top8 = places.items.slice(0, 8);
 const top8WithOpeningHours = top8.filter(item => typeof item.opening_hours === 'string' && OPENING_HOURS_PATTERN.test(item.opening_hours));
 const badNames = places.items.filter(item => !item.title?.trim() || isBlockedUnaccentedVenueName(item.title) || /[<>]|https?:\/\//i.test(item.title));
 assert.equal(withOpeningHours.length, places.items.length);
 assert.equal(top8WithOpeningHours.length, top8.length);
 assert.equal(badNames.length, 0);
 for (const item of places.items) {
  assert.ok(typeof item.open_label === 'string' && item.open_label.trim().length > 0);
  assert.equal(typeof item.open_now, 'boolean');
  assert.ok(typeof item.source?.checkedAt === 'string');
 }
 assert.equal(validateSnapshot(snap, schema, {now: observed}).status, 'PASS');
 assert.equal(checkSnapshotContract(snap).total, 0);
 console.log('V2-11592_OFFLINE_COUNTS', JSON.stringify({
  danang_places_total: places.items.length,
  danang_places_with_opening_hours: withOpeningHours.length,
  top8_with_opening_hours: top8WithOpeningHours.length,
  bad_names: badNames.length
 }));
});
