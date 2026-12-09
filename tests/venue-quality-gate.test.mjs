import test from 'node:test';
import assert from 'node:assert/strict';
import {selectVenueQuality} from '../lib/venue-quality-gate.mjs';

const NOW = Date.parse('2026-12-10T05:00:00Z');
const FUTURE = new Date(NOW + 4 * 86400000).toISOString();
const SOURCE = 'https://example.vn/da-nang/quan';

function venue(overrides = {}) {
  return {
    id: 'venue-1', name: 'Quán Mì Đà Nẵng', shelf: 'danang-places', place_type: 'Quán ăn',
    address: '12 Trần Phú, Hải Châu, Đà Nẵng', district: 'Hải Châu', source_url: SOURCE,
    observed_at: new Date(NOW - 3600000).toISOString(), expires_at: FUTURE,
    image: {src: '/img/venue.webp', source_url: SOURCE}, imageSource: SOURCE,
    open_label: '07:00 - 22:00', hours_source_url: SOURCE, open_now: true,
    price_range: {min_vnd: 35000, max_vnd: 75000, unit: 'person', source_url: SOURCE,
      observedAt: new Date(NOW - 3600000).toISOString(), expires_at: FUTURE},
    venue_promos: [{title: 'Giảm 20%', discount_pct: 20, source_url: SOURCE,
      observed_at: new Date(NOW - 3600000).toISOString(), expires_at: FUTURE}],
    lat: 16.0678, lng: 108.2208,
    ...overrides,
  };
}

test('venue quality contract: complete sourced venue -> scored and selected', () => {
  const result = selectVenueQuality([venue()], {now: NOW});
  assert.equal(result.venues.length, 1);
  assert.equal(result.report.scores[0].score, 100);
  assert.deepEqual(result.report.shownByKind, {restaurant: 1, cafe: 0});
});

test('venue quality contract: missing photo source -> held with reason', () => {
  const result = selectVenueQuality([venue({imageSource: null, image: '/img/unattributed.webp'})], {now: NOW});
  assert.equal(result.venues.length, 0);
  assert.equal(result.report.rejectedByReason.photo_missing_or_unattributed, 1);
});

test('venue quality contract: unreadable or unsourced hours -> held', () => {
  const result = selectVenueQuality([venue({open_label: 'Cả ngày', hours_source_url: null})], {now: NOW});
  assert.equal(result.venues.length, 0);
  assert.equal(result.report.rejectedByReason.hours_missing_unreadable_or_unproved, 1);
});

test('venue quality contract: missing price range -> held', () => {
  const result = selectVenueQuality([venue({price_range: null})], {now: NOW});
  assert.equal(result.venues.length, 0);
  assert.equal(result.report.rejectedByReason.price_missing_unreadable_or_unproved, 1);
});

test('venue quality contract: non-Da Nang address -> held', () => {
  const result = selectVenueQuality([venue({address: '12 Trần Phú, Huế', district: 'Hải Châu'})], {now: NOW});
  assert.equal(result.venues.length, 0);
  assert.equal(result.report.rejectedByReason.address_not_verified_danang, 1);
});

test('venue quality contract: stale promo with no sourced dishes or rating -> held', () => {
  const result = selectVenueQuality([venue({venue_promos: [{title: 'Giảm 15%', source_url: SOURCE,
    observed_at: new Date(NOW - 5 * 86400000).toISOString(), expires_at: new Date(NOW - 1).toISOString()}]})], {now: NOW});
  assert.equal(result.venues.length, 0);
  assert.equal(result.report.rejectedByReason.no_sourced_reason_to_visit, 1);
});

test('venue quality contract: sourced PasGo dishes qualify without promo', () => {
  const result = selectVenueQuality([venue({venue_promos: [], dishes: [{name: 'Mì Quảng'}],
    dishes_source: {source_url: SOURCE, observed_at: new Date(NOW - 3600000).toISOString()}})], {now: NOW});
  assert.equal(result.venues.length, 1);
});

test('venue quality contract: source-backed rating requires score and public review count', () => {
  const result = selectVenueQuality([venue({venue_promos: [], rating_avg: 4.6, review_count: 80,
    rating_source_url: SOURCE, rating_observed_at: new Date(NOW - 3600000).toISOString()})], {now: NOW});
  assert.equal(result.venues.length, 1);
  const held = selectVenueQuality([venue({venue_promos: [], rating_avg: 4.6, review_count: 0,
    rating_source_url: SOURCE, rating_observed_at: new Date(NOW - 3600000).toISOString()})], {now: NOW});
  assert.equal(held.venues.length, 0);
});

test('venue quality contract: ranking caps at 30 with up to 15 from each category', () => {
  const rows = [
    ...Array.from({length: 18}, (_, i) => venue({id: `food-${i}`})),
    ...Array.from({length: 18}, (_, i) => venue({id: `cafe-${i}`, shelf: 'danang-coffee', place_type: 'Quán cà phê',
      price_range: {...venue().price_range, max_vnd: 50000}})),
  ];
  const result = selectVenueQuality(rows, {now: NOW});
  assert.equal(result.venues.length, 30);
  assert.deepEqual(result.report.shownByKind, {restaurant: 15, cafe: 15});
  assert.equal(result.report.rejectedByReason.display_cap, 6);
});

