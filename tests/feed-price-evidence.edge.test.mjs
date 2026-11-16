import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {feedPriceEvidence} from '../lib/feed-price-evidence.mjs';

const metadata = {observedAt: '2026-01-01', sourceUpdatedAt: '2025-12-31', sourceUrl: 'https://example.test/item', sourceKind: 'fixture'};
const input = (listing, sale, extra = {}) => ({...metadata, listing, sale, ...extra});
const state = (result, reason) => {
 assert.deepEqual(result.discountEvidenceState, {status: reason ? 'HELD' : 'AVAILABLE', reason});
};

test('feedPriceEvidence: valid prices -> evidence preserves prices and source', () => {
 const result = feedPriceEvidence(input('100.00', '1.0'));
 state(result, null);
 assert.deepEqual(result.discountEvidence, {basis: 'SAME_LISTING_SAME_OBSERVATION', listingPrice: 100, salePrice: 1, observedAt: metadata.observedAt, source_updated_at: metadata.sourceUpdatedAt, source_kind: metadata.sourceKind, source_url: metadata.sourceUrl});
 assert.equal(result.listingPrice, 100);
 assert.equal(result.salePrice, 1);
});

test('feedPriceEvidence: invalid sale values -> held before listing', () => {
 for (const value of ['', null, undefined, 0, -1, 1.5, 'abc', {}, Number.MAX_SAFE_INTEGER + 1]) {
  const result = feedPriceEvidence(input(null, value));
  state(result, 'SALE_PRICE_MISSING_OR_INVALID');
  assert.equal(result.salePrice, null);
  assert.equal(result.listingPrice, null);
  assert.equal(result.discountEvidence, null);
 }
});

test('feedPriceEvidence: invalid listing values -> held while sale remains', () => {
 for (const value of ['', null, undefined, 0, -1, 1.5, 'abc', [], Number.MAX_SAFE_INTEGER + 1]) {
  const result = feedPriceEvidence(input(value, 1));
  state(result, 'LISTING_PRICE_MISSING_OR_INVALID');
  assert.equal(result.salePrice, 1);
  assert.equal(result.listingPrice, null);
  assert.equal(result.discountEvidence, null);
 }
});

test('feedPriceEvidence: ordering and safe integer boundaries -> correct state', () => {
 for (const listing of [1, 2]) {
  const result = feedPriceEvidence(input(listing, 2));
  state(result, 'NO_HIGHER_LISTING_PRICE');
  assert.equal(result.salePrice, 2);
  assert.equal(result.discountEvidence, null);
 }
 const result = feedPriceEvidence(input(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1));
 state(result, null);
 assert.equal(result.discountEvidence.listingPrice, Number.MAX_SAFE_INTEGER);
});

test('feedPriceEvidence: range overrides invalid prices -> held without prices', () => {
 for (const [listing, sale] of [[10, 1], [null, null]]) {
  const result = feedPriceEvidence(input(listing, sale, {range: true}));
  state(result, 'VARIANT_RANGE_NOT_SAME_LISTING');
  assert.equal(result.listingPrice, null);
  assert.equal(result.salePrice, null);
  assert.equal(result.discountEvidence, null);
 }
});

test('feedPriceEvidence: mutated equality boundary -> contract catches defect', async () => {
 const source = await readFile(new URL('../lib/feed-price-evidence.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('listingPrice <= salePrice', 'listingPrice < salePrice');
 assert.notEqual(mutated, source);
 const {feedPriceEvidence: copy} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 const verifyEquality = fn => state(fn(input(2, 2)), 'NO_HIGHER_LISTING_PRICE');
 verifyEquality(feedPriceEvidence);
 assert.throws(() => verifyEquality(copy), assert.AssertionError);
});
