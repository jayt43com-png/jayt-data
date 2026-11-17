import test from 'node:test';
import assert from 'node:assert/strict';
import {stackAdvisor, usableCodes} from '../lib/stack-advisor.mjs';

const now = Date.parse('2026-11-17T05:00:00Z');
const code = (extra = {}) => ({voucher_id: 'v1', code: 'A', platform: 'shopee', scope: 'shop', shop_id: '12', kind: 'AMOUNT', value: 30000, min_spend: 100000, new_user_only: false,
 checked_at: '2026-11-17T01:00:00Z', expires_at: '2026-11-19T00:00:00Z', goPath: '/go/x', ...extra});
const at = (vs, basket) => stackAdvisor(vs, {now, baskets: [basket]})[0];

test('shop code applies when basket reaches min_spend and lowers the basket', () => {
 const r = at([code()], 100000);
 assert.equal(r.found, true); assert.equal(r.saving_vnd, 30000); assert.equal(r.basket_after_vnd, 70000);
});
test('platform + shop codes of the same platform stack; two shop codes do not', () => {
 const r = at([code(), code({code: 'B', voucher_id: 'v2', value: 50000}), code({code: 'P', voucher_id: 'v3', scope: 'PLATFORM_OR_CLUB', shop_id: null, value: 20000})], 300000);
 assert.deepEqual(r.codes.map(c => c.code).sort(), ['B', 'P']); assert.equal(r.saving_vnd, 70000);
});
test('percent code is capped; amount never exceeds basket', () => {
 assert.equal(at([code({kind: 'PERCENT', value: 10, max_discount_vnd: 20000})], 300000).saving_vnd, 20000);
 assert.equal(at([code({value: 900000, min_spend: 0})], 100000).found, false);
 assert.equal(at([code({value: 49999, min_spend: 0})], 100000).saving_vnd, 49999);
});
test('min_spend above basket, expired, stale check, new-user-only and unknown shop are excluded with a reason', () => {
 for (const bad of [{min_spend: 100001}, {expires_at: '2026-11-17T04:00:00Z'}, {checked_at: '2026-11-16T04:59:00Z'}, {new_user_only: true}, {shop_id: null}, {shop_id: '0'}]) {
  const r = at([code(bad)], 100000); assert.equal(r.found, false); assert.equal(r.reason, 'NO_CODE_VALID_FOR_BASKET');
 }
});
test('no vouchers -> NO_VOUCHER_DATA for each of 100K/300K/500K', () => {
 assert.deepEqual(stackAdvisor([], {now}).map(r => [r.basket, r.found, r.reason]), [[100000, false, 'NO_VOUCHER_DATA'], [300000, false, 'NO_VOUCHER_DATA'], [500000, false, 'NO_VOUCHER_DATA']]);
});
test('best shop code is chosen by amount; ties break by code text', () => {
 const r = at([code({code: 'Z', value: 40000}), code({code: 'Y', voucher_id: 'v9', value: 40000})], 300000);
 assert.equal(r.codes[0].code, 'Y');
});
test('usableCodes ignores a platform code from another platform when stacking with a shop code', () => {
 const r = at([code(), code({code: 'T', voucher_id: 'v7', platform: 'tiki', scope: 'PLATFORM_OR_CLUB', shop_id: null, value: 99000})], 300000);
 assert.deepEqual(r.codes.map(c => c.code), ['A']);
 assert.equal(usableCodes([code()], 300000, now).length, 1);
});
