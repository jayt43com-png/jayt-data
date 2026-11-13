import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { haversineDistanceKm, directionsUrl, isVenueOpen, buildGeoIndex, queryNearMe } from '../lib/geo-index.mjs';

const absentRoot = join(tmpdir(), 'jayt-geo-nonexistent-v2-10101');
const venue = { id: 'fixture', lat: 0, lng: 0, kind: 'cafe', open_hour: '08:00', close_hour: '22:00', price_level: 1, price_vnd: 30000, source: 'fixture', observed_at: '2026-01-01T00:00:00Z' };
const source = readFileSync(new URL('../lib/geo-index.mjs', import.meta.url), 'utf8');
async function mutant(before, after) {
  assert.ok(source.includes(before), 'mutation target exists');
  const code = source.replace(before, after);
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('distance: zero, negative and large coordinates', () => {
  assert.equal(haversineDistanceKm(0, 0, 0, 0), 0);
  assert.ok(Math.abs(haversineDistanceKm(0, 0, 0, 180) - Math.PI * 6371) < 1e-8);
  assert.ok(haversineDistanceKm(-1, 0, 1, 0) > 222);
  assert.ok(Number.isFinite(haversineDistanceKm(100000, 0, 100001, 0)));
});
test('distance: invalid inputs and coercion', () => {
  assert.ok(Number.isNaN(haversineDistanceKm('bad', 0, 0, 0)));
  assert.ok(Number.isNaN(haversineDistanceKm(undefined, 0, 0, 0)));
  assert.equal(haversineDistanceKm(null, '', 0, 0), 0);
});
test('distance: mutation is caught', async () => {
  const m = await mutant('const R = 6371;', 'const R = 1;');
  assert.throws(() => assert.ok(Math.abs(m.haversineDistanceKm(0, 0, 0, 180) - Math.PI * 6371) < 1e-8), assert.AssertionError);
});

test('directions: zero, negative and large values', () => {
  assert.equal(directionsUrl(0, 0), 'https://www.google.com/maps/dir/?api=1&destination=0,0');
  assert.match(directionsUrl(-1, 1000000), /destination=-1,1000000$/);
});
test('directions: invalid and empty inputs are interpolated', () => {
  assert.match(directionsUrl(null, ''), /destination=null,$/);
  assert.match(directionsUrl(undefined, 'bad'), /destination=undefined,bad$/);
});
test('directions: mutation is caught', async () => {
  const m = await mutant('destination=${lat},${lng}', 'destination=${lng},${lat}');
  assert.throws(() => assert.match(m.directionsUrl(1, 2), /destination=1,2$/), assert.AssertionError);
});

test('opening hours: boundaries, overnight and zero', () => {
  assert.equal(isVenueOpen('08:00', '22:00', '08:00'), true);
  assert.equal(isVenueOpen('08:00', '22:00', '22:00'), false);
  assert.equal(isVenueOpen('18:00', '02:00', 0), true);
  assert.equal(isVenueOpen('18:00', '02:00', '02:00'), false);
  assert.equal(isVenueOpen('08:00', '22:00', -1), false);
  assert.equal(isVenueOpen('08:00', '22:00', 100000), false);
});
test('opening hours: missing and malformed inputs fail open', () => {
  assert.equal(isVenueOpen(null, '22:00', 0), true);
  assert.equal(isVenueOpen('', '22:00', 0), true);
  assert.equal(isVenueOpen('bad', '22:00', '12:00'), true);
  assert.equal(isVenueOpen('08:00', '22:00', {}), true);
});
test('opening hours: mutation is caught', async () => {
  const m = await mutant('checkMinutes < closeMinutes;', 'checkMinutes <= closeMinutes;');
  assert.throws(() => assert.equal(m.isVenueOpen('08:00', '22:00', '22:00'), false), assert.AssertionError);
});

test('index: absent files preserve known fallback records', () => {
  const rows = buildGeoIndex({ root: absentRoot });
  assert.ok(rows.some(row => row.id === 'cgv' && row.lat === 16.0718));
  assert.ok(rows.some(row => row.id === 'mi-quang-1a'));
});
test('index: invalid options and missing root', () => {
  assert.throws(() => buildGeoIndex(null), TypeError);
  assert.throws(() => buildGeoIndex({ root: -1 }), TypeError);
  assert.ok(buildGeoIndex({ root: absentRoot }).every(row => row.source_ref));
});
test('index: mutation is caught', async () => {
  const m = await mutant('id: cinemaId,', "id: 'wrong',");
  assert.throws(() => assert.ok(m.buildGeoIndex({ root: absentRoot }).some(row => row.id === 'cgv')), assert.AssertionError);
});

test('near me: zero distance, ordering, limit and budget boundaries', () => {
  const far = { ...venue, id: 'far', lat: 1 };
  assert.deepEqual(queryNearMe([far, venue], { lat: 0, lng: 0, time: '12:00', maxResults: 1 }).map(v => v.id), ['fixture']);
  assert.equal(queryNearMe([venue], { lat: 0, lng: 0, budget: 1, time: '12:00' })[0].distance_km, 0);
  assert.deepEqual(queryNearMe([venue], { budget: 0, time: '12:00' }), []);
  assert.deepEqual(queryNearMe([venue], { budget: -1, time: '12:00' }), []);
  assert.equal(queryNearMe([venue], { budget: 100000000, time: '12:00' }).length, 1);
  assert.deepEqual(queryNearMe([], { maxResults: 0 }), []);
});
test('near me: invalid coordinates and query', () => {
  assert.deepEqual(queryNearMe([{ ...venue, lat: null }, { ...venue, lng: 'bad' }]), []);
  assert.throws(() => queryNearMe([null]), TypeError);
  assert.throws(() => queryNearMe([], null), TypeError);
  assert.ok(Array.isArray(queryNearMe(null, { maxResults: 0 })));
});
test('near me: mutation is caught', async () => {
  const m = await mutant('v.price_level <= budget;', 'v.price_level < budget;');
  assert.throws(() => assert.equal(m.queryNearMe([venue], { budget: 1, time: '12:00' }).length, 1), assert.AssertionError);
});
