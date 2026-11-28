import test from 'node:test';
import assert from 'node:assert/strict';
import {dealHeat} from '../scripts/export-studio-bundle.mjs';

test('cuc-hot needs >=30% AND a proof (30-day low or >=1000 sold/reviews)', () => {
 assert.deepEqual(dealHeat({discountRate: 35, atLowest30d: true}), {hotLevel: 'cuc-hot', hotWhy: ['Giảm 35%', 'Thấp nhất 30 ngày']});
 assert.equal(dealHeat({discountRate: 31, soldCount: 10217, ratingAvg: 4.6}).hotLevel, 'cuc-hot');
 assert.deepEqual(dealHeat({discountRate: 31, soldCount: 10217, ratingAvg: 4.6}).hotWhy, ['Giảm 31%', 'Đã bán 10,2k', '4,6★']);
 // deep discount alone is not cuc-hot
 assert.equal(dealHeat({discountRate: 45}).hotLevel, 'hot');
});
test('hot needs >=20% and a proof or >=40%; weak rating blocks', () => {
 assert.equal(dealHeat({discountRate: 22, reviewCount: 300}).hotLevel, 'hot');
 assert.deepEqual(dealHeat({discountRate: 22}), {});
 assert.deepEqual(dealHeat({discountRate: 25, soldCount: 500, ratingAvg: 4.0}), {});
 assert.deepEqual(dealHeat({discountRate: 15, atLowest30d: true}), {});
});
test('fraction discount rates, unverified discounts and missing data', () => {
 assert.equal(dealHeat({discountRate: 0.35, atLowest30d: true}).hotLevel, 'cuc-hot');
 assert.deepEqual(dealHeat({discountRate: 50, unverifiedDiscount: true}), {});
 assert.deepEqual(dealHeat({}), {});
 assert.deepEqual(dealHeat(null), {});
});
