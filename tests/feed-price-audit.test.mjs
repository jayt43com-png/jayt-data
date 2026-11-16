import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditFeedRows} from '../scripts/feed-price-audit.mjs';

const row = values => ({source: 'fixture', observed_at: '2026-11-16T00:00:00Z', ...values});
const cases = [
 ['shopee', [row({price: 100000, discount: 70000, discount_rate: 0.3}), row({price: 200000, discount: 150000, discount_rate: 0.25})], 'price', 'discount'],
 ['lazada', [row({price: 70000, discount: 100000, discount_rate: 30}), row({price: 150000, discount: 200000, discount_rate: 25})], 'discount', 'price'],
 ['tiktokshop', [row({price_max: 100000, price: 80000, discount_rate: 20}), row({price_max: 200000, price: 150000, discount_rate: 25})], 'price_max', 'price'],
];
for (const [platform, rows, listing, sale] of cases) test(`candidate: ${platform} -> matched fields`, () => {
 const result = auditFeedRows(rows, platform);
 assert.equal(result.candidate.listing, listing); assert.equal(result.candidate.sale, sale);
 assert.equal(result.candidate.discountRate, 'discount_rate');
});
test('statistics: zero, median and paired equality -> measured values', () => {
 const result = auditFeedRows([row({price: 0, discount: 0}), row({price: 20, discount: 10}), row({price: 10})], 'shopee');
 assert.deepEqual([result.fields.price.min, result.fields.price.max, result.fields.price.median, result.fields.price.zeroRate, result.fields.price.equalRate.discount], [0, 20, 10, 1 / 3, 1 / 2]);
});
test('candidate: missing rate or invalid values -> no inference', () => {
 const result = auditFeedRows([row({price: 100, discount: 80}), row({price: '', discount: false, discount_rate: 101})], 'lazada');
 assert.equal(result.candidate, null); assert.equal(result.fields.price.count, 1); assert.ok(result.suspicious.includes('INVALID_DISCOUNT_RATE'));
});
test('candidate: equal alternatives -> ambiguous', () => {
 const result = auditFeedRows([row({price: 100, price_max: 100, discount: 80, discount_rate: .2})], 'shopee');
 assert.equal(result.candidate, null); assert.ok(result.suspicious.includes('AMBIGUOUS_PRICE_FIELDS'));
});
test('candidate: contradictory comparable rows -> no inference', () => {
 const result = auditFeedRows([row({price: 100, discount: 80, discount_rate: 20}), row({price: 100, discount: 120, discount_rate: 20})], 'shopee');
 assert.equal(result.candidate, null); assert.ok(result.suspicious.includes('AMBIGUOUS_PRICE_FIELDS'));
});
test('audit: empty and all invalid -> null statistics', () => {
 for (const rows of [[], Array.from({length: 100}, () => row({price: 'bad'}))]) {
  const result = auditFeedRows(rows, 'tiktokshop');
  assert.equal(result.fields.price.median, null); assert.equal(result.fields.price.zeroRate, null); assert.equal(result.candidate, null);
 }
});
test('audit: range and unsafe units -> flagged', () => {
 const result = auditFeedRows([row({price_min: 1.5, price_max: 2})], 'lazada');
 assert.ok(result.suspicious.includes('VARIANT_PRICE_RANGE')); assert.ok(result.suspicious.includes('POSSIBLE_PRICE_UNIT_ERROR'));
});
