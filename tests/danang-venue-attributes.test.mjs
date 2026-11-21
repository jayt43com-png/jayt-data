import test from 'node:test';
import assert from 'node:assert/strict';
import {venueFields} from '../lib/danang-venue-fields.mjs';

const now = Date.parse('2026-11-21T03:00:00Z');
const hours = {source_url: 'https://www.openstreetmap.org/node/1', observed_at: '2026-11-21T01:00:00Z', expires_at: '2026-11-24T01:00:00Z',
 intervals: [{open: '07:00', close: '22:00', days: [0, 1, 2, 3, 4, 5, 6], closes_next_day: false}]};
const cafe = (tags, extra = {}) => ({category: 'cafe', tags: {opening_hours: 'Mo-Su 07:00-22:00', ...tags}, hours, observed_at: '2026-11-21T01:00:00Z', expires_at: '2026-11-24T01:00:00Z', ...extra});

test('wifi/aircon/outdoor come only from real OSM tags with the OSM url and observation time', () => {
 const f = venueFields(cafe({internet_access: 'wlan', air_conditioning: 'yes', outdoor_seating: 'yes'}), now);
 assert.deepEqual(f.attributes.map(a => a.key), ['wifi', 'aircon', 'outdoor']);
 for (const a of f.attributes) { assert.equal(a.source_url, 'https://www.openstreetmap.org/node/1'); assert.equal(a.observedAt, '2026-11-21T01:00:00.000Z'); }
});
test('no tag -> no attribute; "no"/"customers" never turn into a claim; outlet and quiet are reported missing, not invented', () => {
 const f = venueFields(cafe({internet_access: 'no', air_conditioning: 'no', outdoor_seating: 'no'}), now);
 assert.equal(f.attributes, undefined);
 assert.deepEqual(f.attributes_missing, ['outlet', 'quiet']);
 assert.equal(venueFields(cafe({internet_access: 'yes'}), now).attributes, undefined);
});
test('restaurants get no attributes_missing and stale evidence gives nothing', () => {
 assert.equal(venueFields(cafe({internet_access: 'wlan'}, {category: 'food'}), now).attributes_missing, undefined);
 assert.equal(venueFields(cafe({internet_access: 'wlan'}), now + 5 * 86400000).attributes, undefined);
});
test('price_range only with min/max and an https source inside the freshness window', () => {
 const pp = {min: 40000, max: 70000, unit: 'person', source_url: 'https://example.test/menu', observed_at: '2026-11-21T01:00:00Z', expires_at: '2026-11-24T01:00:00Z'};
 const f = venueFields(cafe({}, {price_per_person: pp}), now);
 assert.deepEqual(f.price_range, {min_vnd: 40000, max_vnd: 70000, unit: 'person', source_url: 'https://example.test/menu', observedAt: '2026-11-21T01:00:00.000Z'});
 assert.equal(venueFields(cafe({}, {price_per_person: {...pp, source_url: 'http://x'}}), now).price_range, undefined);
 assert.equal(venueFields(cafe({}, {price_per_person: {...pp, min: 80000}}), now).price_range, undefined);
 assert.equal(venueFields(cafe({}, {price_per_person: {min: null, max: null, source_url: null}}), now).price_range, undefined);
});
