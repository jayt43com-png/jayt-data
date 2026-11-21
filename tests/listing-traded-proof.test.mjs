import assert from 'node:assert/strict';
import {test} from 'node:test';
import {listingTradedProof, LISTING_TRADED_RATIO} from '../lib/listing-traded-proof.mjs';

const now = Date.parse('2026-11-21T00:00:00Z'), day = 86400000;
const at = days => new Date(now - days * day).toISOString();
const point = (days, price) => ({observed_at: at(days), price_vnd: price});

test('LG case: price flat for 11 days far below the listing -> the listing never traded, no saving claim', () => {
 const points = Array.from({length: 11}, (_v, i) => point(i, 38990000));
 const proof = listingTradedProof({priceVnd: 38990000, listPriceVnd: 69890000, points, now});
 assert.equal(proof.proven, false); assert.equal(proof.reason, 'LISTING_NEVER_TRADED_IN_30D'); assert.equal(proof.max_sale_30d, 38990000); assert.equal(proof.days, 11);
});
test('a real earlier sale at (or within 5% of) the listing proves it', () => {
 const points = [point(20, 66500000), ...Array.from({length: 5}, (_v, i) => point(i, 38990000))];
 const proof = listingTradedProof({priceVnd: 38990000, listPriceVnd: 69890000, points, now});
 assert.equal(proof.proven, true); assert.equal(proof.max_sale_30d, 66500000);
 assert.equal(LISTING_TRADED_RATIO, 0.95);
});
test('boundary: exactly 95% of the listing proves, one dong less does not', () => {
 assert.equal(listingTradedProof({priceVnd: 50, listPriceVnd: 100, points: [point(3, 95)], now}).proven, true);
 assert.equal(listingTradedProof({priceVnd: 50, listPriceVnd: 100, points: [point(3, 94)], now}).proven, false);
});
test('no history at all -> not proven (no listing without history)', () => {
 const proof = listingTradedProof({priceVnd: 100, listPriceVnd: 200, points: [], now});
 assert.deepEqual([proof.proven, proof.reason, proof.days], [false, 'LISTING_NEVER_TRADED_IN_30D', 0]);
});
test('observations older than 30 days or from the future do not count', () => {
 const proof = listingTradedProof({priceVnd: 50, listPriceVnd: 100, points: [point(31, 100), {observed_at: new Date(now + day).toISOString(), price_vnd: 100}], now});
 assert.equal(proof.proven, false);
});
test('invalid prices are refused, never guessed', () => {
 for (const input of [{priceVnd: 0, listPriceVnd: 100}, {priceVnd: 50, listPriceVnd: 40}, {priceVnd: 50.5, listPriceVnd: 100}, {priceVnd: 50, listPriceVnd: undefined}])
  assert.equal(listingTradedProof({...input, points: [point(1, 100)], now}).proven, false);
});
