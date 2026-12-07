import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {osmVenues} from '../scripts/danang-osm-job.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {venueFields} from '../lib/danang-venue-fields.mjs';
import {validateSnapshot, SNAPSHOT_MIN_REMAINING_MS} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

// Pin the source sample and its clock: scheduled state/out refreshes must not alter this regression.
const original = JSON.parse(readFileSync(new URL('./fixtures/V2-11065/venue.json', import.meta.url), 'utf8'));
const now = Date.parse(original.observed_at);
const [, type, id] = original.hours.source_url.match(/\/(node|way)\/(\d+)$/);
// Reconstruct the OSM envelope from a captured venue fixture; vary only the tags under test.
function feed(schedule, name = original.name) {
 return JSON.parse(JSON.stringify({...osmVenues({elements: [{type, id: Number(id), lat: original.lat, lon: original.lon,
  center: {lat: original.lat, lon: original.lon}, tags: {amenity: 'restaurant', name: original.name,
   'name:vi': name, opening_hours: schedule}}]}, {now}), fixtureOnly: true}));
}
const fields = (schedule, time) => venueFields(feed(schedule).venues[0], time);

for (const [label, elapsed, missing, published] of [
 ['fresh evidence', 0, false, true],
 ['missing source', 0, true, false],
 // 07/12 TĐH 0c37f8df: snapshot không nhận món còn dưới 90 phút là đủ 72 giờ (cổng lên web chạy sau lúc dựng).
 ['last fresh millisecond', 72 * 3600000 - SNAPSHOT_MIN_REMAINING_MS - 1, false, true],
 ['inside 90-minute margin', 72 * 3600000 - SNAPSHOT_MIN_REMAINING_MS, false, false],
 ['exact expiry', 72 * 3600000, false, false],
]) test(`publication clock: ${label} -> venue ${published ? 'published' : 'excluded'}`, () => {
 const input = feed('24/7');
 if (missing) delete input.venues[0].hours.source_url;
 const before = structuredClone(input), time = now + elapsed;
 const snapshot = buildSnapshot({fixtureOnly: true, danangOsm: input}, {now: time, allowFixtures: true});
 const row = snapshot.shelves.flatMap(s => s.items).find(v => v.venueId === original.id);
 assert.equal(Boolean(row), published);
 if (published) {
  assert.equal(row.open_now, true);
  assert.equal(Object.hasOwn(row, 'open_until'), false);
 }
 assert.equal(validateSnapshot(snapshot, schema, {now: time, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(input, before);
});

test('publication clock: invalid rows before valid evidence -> valid venue survives', () => {
 const input = feed('24/7'), valid = structuredClone(input.venues[0]);
 input.venues = Array.from({length: 30}, (_, index) => {
  const row = structuredClone(valid);
  row.id = `${valid.id}-missing-source-${index}`;
  delete row.hours.source_url;
  return row;
 });
 const rejectedIds = new Set(input.venues.map(row => row.id));
 input.venues.push(valid);
 const snapshot = buildSnapshot({fixtureOnly: true, danangOsm: input}, {now, allowFixtures: true});
 const rows = snapshot.shelves.flatMap(s => s.items);
 assert.equal(rows.find(row => row.venueId === valid.id)?.open_now, true);
 assert.equal(rows.some(row => rejectedIds.has(row.venueId)), false);
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
});

test('feed clock: fixed observation -> serialized evidence uses the test clock', () => {
 const venue = feed('24/7').venues[0];
 assert.equal(venue.hours.observed_at, '2026-11-17T03:00:00.000Z');
 assert.equal(venue.hours.expires_at, '2026-11-20T03:00:00.000Z');
 assert.equal(venueFields(venue, now).open_now, true);
});

for (const [label, time, expected] of [
 ['before observation', now - 1, undefined],
 ['last fresh millisecond', now + 72 * 3600000 - 1, true],
 ['exact expiry', now + 72 * 3600000, undefined],
]) test(`feed clock: ${label} -> open_now ${expected}`, () => {
 const result = fields('24/7', time);
 assert.equal(result.open_now, expected);
 assert.equal(Object.hasOwn(result, 'open_now'), expected !== undefined);
});

test('OSM job -> serialized feed -> snapshot retains accented name:vi', () => {
 const input = feed('00:00-23:59');
 const snapshot = buildSnapshot({fixtureOnly: true, danangOsm: input}, {now, allowFixtures: true});
 const row = snapshot.shelves.flatMap(s => s.items).find(v => v.venueId === original.id);
 assert.equal(snapshot.fixtureOnly, true);
 assert.ok(row);
 assert.equal(input.venues[0].tags['name:vi'], original.name);
 assert.equal(row.name_vi, original.name);
 assert.equal(Object.hasOwn(row, 'tags'), false);
});

for (const name of [undefined, 'Ca phe Da Nang']) test(`OSM source name:vi ${name} is not invented`, () => {
 const input = feed('00:00-23:59', name);
 if (name === undefined) delete input.venues[0].tags['name:vi'];
 assert.equal(Object.hasOwn(venueFields(input.venues[0], now), 'name_vi'), false);
});

test('23:59 source: just before closing keeps the exact closing time', () => {
 const result = fields('00:00-23:59', '2026-11-17T16:58:59.999Z');
 assert.equal(result.open_now, true);
 assert.equal(result.open_until, '2026-11-17T16:59:00.000Z');
});

// Exercise the same boundary through publication, with no dependency on refreshed state/out data.
for (const [label, time, open, until] of [
 ['before closing', '2026-11-17T16:58:59.999Z', true, '2026-11-17T16:59:00.000Z'],
 ['exact closing', '2026-11-17T16:59:00.000Z', false, undefined],
 ['last millisecond of day', '2026-11-17T16:59:59.999Z', false, undefined],
 ['next midnight', '2026-11-17T17:00:00.000Z', true, '2026-11-18T16:59:00.000Z'],
]) test(`23:59 snapshot: ${label} -> open_now ${open}`, () => {
 const input = feed('00:00-23:59');
 const snapshot = buildSnapshot({fixtureOnly: true, danangOsm: input}, {now: Date.parse(time), allowFixtures: true});
 const row = snapshot.shelves.flatMap(s => s.items).find(v => v.venueId === original.id);
 assert.ok(row);
 assert.equal(row.open_now, open);
 assert.equal(row.open_until, until);
 assert.equal(Object.hasOwn(row, 'open_until'), until !== undefined);
});

for (const time of ['2026-11-17T16:59:00Z', '2026-11-17T16:59:59.999Z']) test(`23:59 source: closed at ${time}`, () => {
 const result = fields('00:00-23:59', time);
 assert.equal(result.open_now, false);
 assert.equal(Object.hasOwn(result, 'open_until'), false);
});

test('24:00 source survives serialization and remains open through the last minute', () => {
 const result = fields('Tu 08:00-24:00', '2026-11-17T16:59:59.999Z');
 assert.equal(result.open_now, true);
 assert.equal(result.open_until, '2026-11-17T17:00:00.000Z');
 assert.equal(fields('Tu 08:00-24:00', '2026-11-17T17:00:00Z').open_now, false);
});

test('24/7 source remains continuously open at 23:59', () => {
 const result = fields(' 24/7 ', '2026-11-17T16:59:59.999Z');
 assert.equal(result.open_now, true);
 assert.equal(Object.hasOwn(result, 'open_until'), false);
});

test('mixed 23:59 and 24:00 source rules preserve each closing boundary', () => {
 const schedule = 'Tu 08:00-23:59; We 08:00-24:00; PH off';
 assert.equal(fields(schedule, '2026-11-17T16:58:00Z').open_until, '2026-11-17T16:59:00.000Z');
 assert.equal(fields(schedule, '2026-11-17T16:59:00Z').open_now, false);
 assert.equal(fields(schedule, '2026-11-18T16:59:00Z').open_until, '2026-11-18T17:00:00.000Z');
});

for (const [label, time, open, until] of [
 ['Tuesday before closing', '2026-11-17T16:58:59.999Z', true, '2026-11-17T16:59:00.000Z'],
 ['Tuesday exact closing', '2026-11-17T16:59:00.000Z', false, undefined],
 ['Tuesday last millisecond', '2026-11-17T16:59:59.999Z', false, undefined],
 ['Wednesday last millisecond', '2026-11-18T16:59:59.999Z', true, '2026-11-18T17:00:00.000Z'],
 ['Wednesday exact closing', '2026-11-18T17:00:00.000Z', false, undefined],
]) test(`mixed snapshot: ${label} -> open_now ${open}`, () => {
 const input = feed('Tu 08:00-23:59; We 08:00-24:00; PH off');
 const snapshot = buildSnapshot({fixtureOnly: true, danangOsm: input}, {now: Date.parse(time), allowFixtures: true});
 const row = snapshot.shelves.flatMap(s => s.items).find(v => v.venueId === original.id);
 assert.ok(row);
 assert.equal(row.open_now, open);
 assert.equal(row.open_until, until);
 assert.equal(Object.hasOwn(row, 'open_until'), until !== undefined);
});

test('interval-only evidence does not invent a midnight closing time', () => {
 const venue = feed('00:00-23:59').venues[0];
 delete venue.tags.opening_hours;
 assert.equal(venueFields(venue, '2026-11-17T16:58:00Z').open_until, '2026-11-17T16:59:00.000Z');
 assert.equal(venueFields(venue, '2026-11-17T16:59:00Z').open_now, false);
});

for (const [label, source, time, open, until] of [
 ['matching source before closing', 'Tu 08:00-24:00', '2026-11-17T16:59:59.999Z', true, '2026-11-17T17:00:00.000Z'],
 ['different day at 23:59', 'We 08:00-24:00', '2026-11-17T16:59:00.000Z', false, undefined],
 ['different opening at 23:59', 'Tu 09:00-24:00', '2026-11-17T16:59:00.000Z', false, undefined],
 ['missing source at 23:59', undefined, '2026-11-17T16:59:00.000Z', false, undefined],
 ['mismatched source before closing', 'We 08:00-24:00', '2026-11-17T16:58:59.999Z', true, '2026-11-17T16:59:00.000Z'],
]) test(`midnight evidence: ${label} -> open_now ${open}`, () => {
 const input = feed('Tu 08:00-23:59');
 input.venues[0].tags.opening_hours = source;
 const snapshot = buildSnapshot({fixtureOnly: true, danangOsm: input}, {now: Date.parse(time), allowFixtures: true});
 const row = snapshot.shelves.flatMap(s => s.items).find(v => v.venueId === original.id);
 assert.ok(row);
 assert.equal(row.open_now, open);
 assert.equal(row.open_until, until);
 assert.equal(Object.hasOwn(row, 'open_until'), until !== undefined);
});

test('midnight evidence: many stale source tags -> every interval keeps its own boundary', () => {
 for (let i = 0; i < 1000; i++) {
  const venue = feed('Tu 08:00-23:59').venues[0];
  venue.tags.opening_hours = 'We 08:00-24:00';
  assert.equal(venueFields(venue, '2026-11-17T16:59:00Z').open_now, false);
 }
});
