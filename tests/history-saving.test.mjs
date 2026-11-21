import assert from 'node:assert/strict';
import {test} from 'node:test';
import {historySaving} from '../lib/history-saving.mjs';

test('E1 / E3 with a real saving from the item own history -> the usual price (price + saving), so saving_vnd = usual - price', () => {
 assert.deepEqual(historySaving({tier: 'E1', saving_vnd: 160000}, 340000), {price_original: 500000});
 assert.deepEqual(historySaving({tier: 'E3', saving_vnd: 5000}, 95000), {price_original: 100000});
});
test('E2 (lowest in 7+ days) counts only when it carries a positive saving', () => {
 assert.deepEqual(historySaving({tier: 'E2', saving_vnd: 12000}, 88000), {price_original: 100000});
 assert.equal(historySaving({tier: 'E2', saving_vnd: 0}, 88000), null);
});
test('no tier, E4 (coupon), E7 (paired listing), missing or invalid savings -> null (never a claim)', () => {
 for (const evidence of [null, undefined, {}, {tier: null, saving_vnd: 5}, {tier: 'E4', saving_vnd: 5000}, {tier: 'E7', saving_vnd: 5000}, {tier: 'E1', saving_vnd: -1}, {tier: 'E1', saving_vnd: 1.5}, {tier: 'E1'}, {tier: 'E1', saving_vnd: '9000'}])
  assert.equal(historySaving(evidence, 100000), null, JSON.stringify(evidence));
 assert.equal(historySaving({tier: 'E1', saving_vnd: 5000}, 0), null); assert.equal(historySaving({tier: 'E1', saving_vnd: 5000}, 99.5), null);
});
