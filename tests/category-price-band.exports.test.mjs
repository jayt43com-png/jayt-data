import test from 'node:test';
import assert from 'node:assert/strict';
import {recordCategoryId, recordPrice, recordHasEvidence, calculatePercentile, pricePosition, calculateCategoryPriceBands, attachCategoryPriceBands} from '../lib/category-price-band.mjs';

const now = Date.parse('2026-01-10T00:00:00Z');
const band = {min: 25, max: 65, n: 8, as_of: new Date(now).toISOString()};
const row = (id, price) => ({id: String(id), platform: 'shopee', category_id: 'cable', salePrice: price, source: 'fixture', observed_at: new Date(now).toISOString()});

test('recordCategoryId: explicit identifier -> trimmed identifier', () => {
 assert.equal(recordCategoryId({category_id: ' cable '}), 'cable');
});
test('recordCategoryId: missing identifier -> null; numeric zero -> string', () => {
 assert.equal(recordCategoryId(null), null);
 assert.equal(recordCategoryId({category_id: 0}), '0');
});
test('recordPrice: positive integer -> exact price', () => {
 assert.equal(recordPrice({salePrice: 12345}), 12345);
});
test('recordPrice: missing, zero and unsafe values -> null', () => {
 for (const value of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.equal(recordPrice({salePrice: value}), null);
});
test('recordHasEvidence: current fixture row -> accepted', () => {
 assert.equal(recordHasEvidence(row(1, 10), {now}), true);
});
test('recordHasEvidence: expiry boundary and stale observation -> rejected', () => {
 assert.equal(recordHasEvidence({...row(1, 10), expires_at: new Date(now).toISOString()}, {now}), false);
 assert.equal(recordHasEvidence({...row(1, 10), observed_at: new Date(now - 72 * 3600000 - 1).toISOString()}, {now}), false);
 assert.equal(recordHasEvidence({...row(1, 10), observed_at: new Date(now - 72 * 3600000).toISOString()}, {now}), true);
});
test('calculatePercentile: eight sorted prices -> exact quartiles', () => {
 assert.equal(calculatePercentile([10, 20, 30, 40, 50, 60, 70, 80], 0.25), 25);
 assert.equal(calculatePercentile([10, 20, 30, 40, 50, 60, 70, 80], 0.75), 65);
});
test('calculatePercentile: empty and seven prices -> null', () => {
 assert.equal(calculatePercentile([], 0.25), null);
 assert.equal(calculatePercentile([1, 2, 3, 4, 5, 6, 7], 0.25), null);
});
test('pricePosition: band edges -> middle', () => {
 assert.equal(pricePosition(25, band), 'vừa');
 assert.equal(pricePosition(65, band), 'vừa');
});
test('pricePosition: outside band and invalid sample -> expected result', () => {
 assert.equal(pricePosition(24, band), 'rẻ');
 assert.equal(pricePosition(66, band), 'đắt');
 assert.equal(pricePosition(25, {...band, n: 7}), null);
});
test('calculateCategoryPriceBands: eight distinct records -> exact band', () => {
 assert.deepEqual(calculateCategoryPriceBands(Array.from({length: 8}, (_, i) => row(i, (i + 1) * 10)), {now}).get('cable'), band);
});
test('calculateCategoryPriceBands: duplicate identity leaves seven -> no band', () => {
 const rows = Array.from({length: 8}, (_, i) => row(i === 7 ? 0 : i, (i + 1) * 10));
 assert.equal(calculateCategoryPriceBands(rows, {now}).has('cable'), false);
});
test('attachCategoryPriceBands: matching source -> band and position', () => {
 const shelves = [{items: [{id: '1', priceVnd: 20}]}];
 const result = attachCategoryPriceBands(shelves, new Map([['cable', band]]), {productSources: new Map([['1', row(1, 20)]]), now});
 assert.deepEqual(result[0].items[0].category_price_band, band);
 assert.equal(result[0].items[0].price_position, 'rẻ');
});
test('attachCategoryPriceBands: invalid price -> stale fields removed', () => {
 const shelves = [{items: [{id: '1', category_id: 'cable', priceVnd: 0, category_price_band: band, price_position: 'vừa'}]}];
 const item = attachCategoryPriceBands(shelves, new Map([['cable', band]]), {now})[0].items[0];
 assert.equal(Object.hasOwn(item, 'category_price_band'), false);
 assert.equal(Object.hasOwn(item, 'price_position'), false);
});
