import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPriceRanges} from '../scripts/danang-osm-job.mjs';
import {venueFields} from '../lib/danang-venue-fields.mjs';

const now = Date.parse('2026-11-21T03:00:00Z');
const row = (extra = {}) => ({venue: 'osm-node-1', min: 40000, max: 70000, unit: 'person', source_url: 'https://example.test/menu', observed_at: '2026-11-21T01:00:00Z', expires_at: '2026-11-24T01:00:00Z', ...extra});

test('a sourced row is attached by osm id or exact name; others stay without price', () => {
 const venues = [{id: 'osm-node-1', name: 'A'}, {id: 'osm-node-2', name: 'B'}, {id: 'osm-node-3', name: 'Quán C'}];
 assert.equal(applyPriceRanges(venues, [row(), row({venue: 'Quán C', min: 30000, max: 30000, unit: 'cup'})], {now}), 2);
 assert.equal(venues[0].price_per_person.max, 70000); assert.equal(venues[2].price_per_person.unit, 'cup'); assert.equal(venues[1].price_per_person, undefined);
});
test('rows without https source, expired, or with bad numbers are ignored', () => {
 const v = () => [{id: 'osm-node-1', name: 'A'}];
 for (const bad of [row({source_url: 'http://x'}), row({source_url: null}), row({expires_at: '2026-11-20T00:00:00Z'}), row({min: 0}), row({min: 90000}), row({observed_at: '2026-11-22T00:00:00Z'})])
  assert.equal(applyPriceRanges(v(), [bad], {now}), 0);
 assert.equal(applyPriceRanges(v(), null, {now}), 0);
});
test('end to end: job row becomes snapshot price_range via venueFields', () => {
 const venue = {id: 'osm-node-1', name: 'A', category: 'food', tags: {}, hours: {source_url: 'https://www.openstreetmap.org/node/1', observed_at: '2026-11-21T01:00:00Z', expires_at: '2026-11-24T01:00:00Z', intervals: []}};
 applyPriceRanges([venue], [row()], {now});
 assert.equal(venueFields(venue, now).price_range.min_vnd, 40000);
});
