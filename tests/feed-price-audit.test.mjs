import test from 'node:test';
import assert from 'node:assert/strict';
import {auditFeedRows} from '../scripts/feed-price-audit.mjs';

for (const platform of ['shopee', 'lazada', 'tiktokshop']) {
 test(`gia ${platform}: du du lieu -> thong ke va ung vien`, () => {
  const result = auditFeedRows([{price: 100000, discount: 80000, discount_rate: 0.2, price_min: 80000, price_max: 100000}, {price: 200000, discount: 100000, discount_rate: 0.5}], platform);
  assert.deepEqual(result.fields.price, {count: 2, min: 100000, max: 200000, median: 150000, zeroRatio: 0, equalRatio: 0.5});
  assert.deepEqual(result.candidate, {platform, listing: 'price', sale: 'discount', discountRate: 'discount_rate', rateUnit: 'fraction'});
  assert.deepEqual(result.suspicious, []);
 });
}
test('thieu gia: khong du cap -> khong doan', () => {
 const result = auditFeedRows([{price: 100000}, {discount: null}], 'shopee');
 assert.equal(result.candidate.listing, null); assert.equal(result.fields.discount.median, null);
});
test('bien: khong va gia lap -> ty le dung', () => {
 const result = auditFeedRows([{price: 0}, {price: '0'}, {price: 12}, {price: 'bad'}], 'lazada');
 assert.equal(result.fields.price.zeroRatio, 2 / 3); assert.equal(result.fields.price.equalRatio, 2 / 3); assert.equal(result.fields.price.median, 0);
});
test('bat thuong: dao truong, phan tram, khoang dao va don vi -> canh bao', () => {
 const reversed = auditFeedRows([{price: 20, discount: 40, price_min: 50, price_max: 10}], 'tiktokshop');
 assert.equal(reversed.candidate.listing, 'discount');
 assert.ok(reversed.suspicious.includes('PRICE_DISCOUNT_POSSIBLY_REVERSED'));
 assert.ok(reversed.suspicious.includes('PRICE_RANGE_REVERSED'));
 assert.ok(reversed.suspicious.includes('PRICE_POSSIBLY_WRONG_UNIT'));
 const percent = auditFeedRows([{price: 100000, discount: 80000, discount_rate: 20}], 'shopee');
 assert.equal(percent.candidate.rateUnit, 'percent'); assert.ok(percent.suspicious.includes('DISCOUNT_RATE_POSSIBLY_PERCENT'));
 assert.ok(auditFeedRows([{price: 100000, discount: 80000, discount_rate: 70}], 'shopee').suspicious.includes('DISCOUNT_RATE_MISMATCH'));
});
test('tai: nhieu dong loi va mang rong -> thong ke rong', () => {
 for (const rows of [[], Array.from({length: 1000}, () => ({price: 'bad'}))]) {
  const result = auditFeedRows(rows, 'lazada'); assert.equal(result.fields.price.count, 0); assert.equal(result.candidate.sale, null);
 }
 assert.throws(() => auditFeedRows(null, 'lazada'), TypeError);
});
