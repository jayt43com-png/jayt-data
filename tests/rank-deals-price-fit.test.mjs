import assert from 'node:assert/strict';
import {test} from 'node:test';
import {priceFitTier, applyPriceFit, PRICE_FIT} from '../lib/rank-deals.mjs';

const deal = (id, priceVnd) => ({id, priceVnd});
test('tiers: under 2M first, then 5M, 15M, the rest; boundaries belong to the cheaper tier', () => {
 assert.deepEqual([290000, 2000000, 2000001, 5000000, 5000001, 15000000, 15000001, 60000000].map(priceFitTier), [0, 0, 1, 1, 2, 2, 3, 3]);
 assert.equal(priceFitTier(undefined), 3); assert.equal(priceFitTier(-5), 3);
});
test('cheap and worth-it deals lead, a 40M appliance is dropped; order inside a tier is kept (stable)', () => {
 const items = [deal('lg', 40590000), deal('phone', 9490000), deal('film', 290000), deal('cable', 495000), deal('tv', 14090000)];
 assert.deepEqual(applyPriceFit(items, {keepMin: 1}).map(item => item.id), ['film', 'cable', 'phone', 'tv']);
 assert.deepEqual(applyPriceFit(items, {keepMin: 9}).map(item => item.id), ['film', 'cable', 'phone', 'tv', 'lg']);
});
test('a deal above the hard cap is dropped when enough deals remain, kept when dropping would starve the shelf', () => {
 const many = Array.from({length: 40}, (_v, i) => deal('d' + i, 1000000 + i)), big = deal('fridge', PRICE_FIT.hardMax + 1);
 assert.equal(applyPriceFit([big, ...many]).some(item => item.id === 'fridge'), false);
 assert.equal(applyPriceFit([big, ...many.slice(0, 39)]).some(item => item.id === 'fridge'), true);
});
test('input is not mutated and every other field survives', () => {
 const items = [{id: 'a', priceVnd: 9000000, extra: 1}, {id: 'b', priceVnd: 100000, extra: 2}], copy = structuredClone(items);
 const out = applyPriceFit(items, {keepMin: 1});
 assert.deepEqual(items, copy); assert.deepEqual(out.map(item => item.extra), [2, 1]);
});
