import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  VALID_DISTRICTS,
  DA_NANG_BOUNDS,
  buildGeoIndex,
  queryNearMe,
  isVenueOpen
} from '../lib/geo-index.mjs';

import {runGeoIndexJob} from '../scripts/geo-index-job.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const geoIndexPath = join(root, 'data/venues/geo-index.json');
const raw = readFileSync(geoIndexPath, 'utf8');
const geoIndex = JSON.parse(raw);

test('geo-index.json is a valid array of standardized venue objects', () => {
  assert.strictEqual(Array.isArray(geoIndex), true, 'geoIndex must be an array');
  assert.strictEqual(geoIndex.length, 120, 'geoIndex must contain exactly 120 venues');

  for (const v of geoIndex) {
    assert(typeof v.id === 'string' && v.id.length > 0, `Venue missing id: ${JSON.stringify(v)}`);
    assert(typeof v.name === 'string' && v.name.length > 0, `Venue missing name: ${v.id}`);
    assert(['restaurant', 'cafe', 'cinema'].includes(v.kind), `Venue invalid kind: ${v.id}`);
    assert(typeof v.open_hour === 'string' && /^\d{2}:\d{2}$/.test(v.open_hour), `Venue invalid open_hour: ${v.id}`);
    assert(typeof v.close_hour === 'string' && /^\d{2}:\d{2}$/.test(v.close_hour), `Venue invalid close_hour: ${v.id}`);
    assert(typeof v.price_level === 'number' && v.price_level >= 1 && v.price_level <= 5, `Venue invalid price_level: ${v.id}`);
    assert(typeof v.source_ref === 'string' && v.source_ref.length > 0, `Venue missing source_ref: ${v.id}`);
  }
});

test('CRITERION 1: Every coordinate is within Da Nang bounds and has source_ref', () => {
  const withCoords = geoIndex.filter(v => typeof v.lat === 'number' && typeof v.lng === 'number');
  assert.strictEqual(withCoords.length, 5, 'Exactly 5 venues should have verified coordinates');

  for (const v of withCoords) {
    assert(
      v.lat >= DA_NANG_BOUNDS.minLat && v.lat <= DA_NANG_BOUNDS.maxLat,
      `lat out of Da Nang bounds for ${v.id}: ${v.lat}`
    );
    assert(
      v.lng >= DA_NANG_BOUNDS.minLng && v.lng <= DA_NANG_BOUNDS.maxLng,
      `lng out of Da Nang bounds for ${v.id}: ${v.lng}`
    );
    assert(
      typeof v.source_ref === 'string' && v.source_ref.length > 0,
      `source_ref missing for ${v.id}`
    );
  }
});

test('CRITERION 1b: Records without coordinates MUST NOT have lat/lng properties (no false null, no 0)', () => {
  const withoutCoords = geoIndex.filter(v => typeof v.lat !== 'number' || typeof v.lng !== 'number');
  assert.strictEqual(withoutCoords.length, 115, 'Exactly 115 venues lack coordinates');

  for (const v of withoutCoords) {
    assert.strictEqual(
      Object.hasOwn(v, 'lat'),
      false,
      `Venue ${v.id} must NOT have lat property (found ${v.lat})`
    );
    assert.strictEqual(
      Object.hasOwn(v, 'lng'),
      false,
      `Venue ${v.id} must NOT have lng property (found ${v.lng})`
    );
    assert.notStrictEqual(v.lat, 0, `Venue ${v.id} has false 0 for lat`);
    assert.notStrictEqual(v.lat, null, `Venue ${v.id} has false null for lat`);
    assert.notStrictEqual(v.lng, 0, `Venue ${v.id} has false 0 for lng`);
    assert.notStrictEqual(v.lng, null, `Venue ${v.id} has false null for lng`);
  }
});

test('CRITERION 2: District belongs strictly to valid Da Nang districts list', () => {
  const withDistrict = geoIndex.filter(v => Object.hasOwn(v, 'district'));
  assert(withDistrict.length >= 5, 'Venues with district must be at least 5');

  for (const v of withDistrict) {
    assert(
      VALID_DISTRICTS.includes(v.district),
      `District "${v.district}" of venue ${v.id} is not in VALID_DISTRICTS`
    );
  }
});

test('CRITERION 4: Venue breakdown by kind matches repository records', () => {
  const restaurants = geoIndex.filter(v => v.kind === 'restaurant');
  const cafes = geoIndex.filter(v => v.kind === 'cafe');
  const cinemas = geoIndex.filter(v => v.kind === 'cinema');

  assert.strictEqual(restaurants.length, 65, 'Must have 65 restaurants');
  assert.strictEqual(cafes.length, 44, 'Must have 44 cafes');
  assert.strictEqual(cinemas.length, 11, 'Must have 11 cinemas');
  assert.strictEqual(restaurants.length + cafes.length + cinemas.length, 120, 'Total must be 120');
});

test('Customer 1-touch "Near Me" (FABLE_D #3): 3 open venues within budget, with district & directions', () => {
  const results = queryNearMe(geoIndex, {
    lat: 16.0680,
    lng: 108.2120,
    time: '20:00',
    budget: 2,
    maxResults: 3
  });

  assert.strictEqual(results.length, 3, 'Must return exactly 3 venues');
  for (const r of results) {
    assert(VALID_DISTRICTS.includes(r.district), `District missing or invalid for ${r.id}`);
    assert(
      typeof r.directions === 'string' && r.directions.startsWith('https://www.google.com/maps/dir/'),
      `Directions missing or invalid for ${r.id}`
    );
    assert(typeof r.distance_km === 'number' && r.distance_km > 0, `distance_km invalid for ${r.id}`);
    assert.strictEqual(isVenueOpen(r.open_hour, r.close_hour, '20:00'), true, `${r.id} must be open at 20:00`);
    assert(r.price_level <= 2, `${r.id} exceeds budget price_level 2`);
  }
});

test('Customer "Near Me" cinema query at evening (20:00) returns CGV with directions', () => {
  const results = queryNearMe(geoIndex, {
    lat: 16.0680,
    lng: 108.2200,
    kind: 'cinema',
    time: '20:00',
    maxResults: 5
  });

  assert(results.length > 0, 'Must return at least one cinema');
  const cgv = results.find(r => r.id === 'cgv');
  assert(cgv !== undefined, 'Query at evening must return CGV');
  assert(cgv.directions.includes('16.0718,108.2325'), 'CGV must have proper coordinates in directions');
  assert.strictEqual(cgv.district, 'Sơn Trà', 'CGV must have district Sơn Trà');
  assert.strictEqual(isVenueOpen(cgv.open_hour, cgv.close_hour, '20:00'), true, 'CGV must be open at 20:00');
});

test('geo-index-job re-builds identical data from sources', () => {
  const rebuilt = runGeoIndexJob({ root });
  assert.strictEqual(rebuilt.length, geoIndex.length, 'Rebuilt count must match geo-index.json length');
  assert.strictEqual(rebuilt.length, 120, 'Rebuilt count must be exactly 120');

  // Verify deep equality of all 120 records
  const pureRebuilt = rebuilt.map(v => {
    const copy = {...v};
    return copy;
  });
  assert.deepStrictEqual(pureRebuilt, geoIndex, 'Rebuilt records must match geoIndex deeply');
});
