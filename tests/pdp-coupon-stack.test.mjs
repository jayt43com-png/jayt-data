import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pdpCouponStack} from '../lib/pdp-coupon-stack.mjs';

const now = Date.parse('2026-11-21T03:00:00Z'), H = 3600000;
const iso = hours => new Date(now + hours * H).toISOString();
const offer = (platform, price, extra = {}) => ({platform, item_id: platform + '-1', price_vnd: price, go_path: '/go/snapshot-' + platform, ...extra});
const coupon = (platform, extra = {}) => ({voucher_id: platform + '-c', code: 'GIAM' + platform, platform, scope: 'platform', discount_vnd: 50000, min_spend_vnd: 100000, checked_at: iso(-2), expires_at: iso(48), ...extra});
const run = (offers, coupons) => pdpCouponStack({offers, coupons, now});

test('a platform-wide code on its own platform is applied and the arithmetic closes', () => {
 const out = run([offer('shopee', 300000)], [coupon('shopee')]);
 assert.equal(out.stack[0].coupon.code, 'GIAMshopee'); assert.equal(out.stack[0].final_price_vnd, 250000);
 assert.equal(out.stack[0].price_vnd - out.stack[0].coupon_saving_vnd, out.stack[0].final_price_vnd);
});
test('a shop code needs the same shop; a code of another platform never applies', () => {
 const shop = coupon('shopee', {scope: 'shop', shop_id: 'S1'});
 assert.equal(run([offer('shopee', 300000, {shop_id: 'S2'})], [shop]).stack[0].coupon, null);
 assert.equal(run([offer('shopee', 300000, {shop_id: 'S1'})], [shop]).stack[0].final_price_vnd, 250000);
 assert.equal(run([offer('lazada', 300000)], [coupon('shopee')]).stack[0].coupon, null);
});
test('a code checked more than 24 hours ago, an expired code and a code whose minimum spend exceeds the price are dropped', () => {
 for (const bad of [{checked_at: iso(-25)}, {expires_at: iso(-1)}, {min_spend_vnd: 400000}, {checked_at: iso(1)}])
  assert.equal(run([offer('shopee', 300000)], [coupon('shopee', bad)]).stack[0].coupon, null, JSON.stringify(bad));
});
test('the cheapest platform can change after the code is taken off', () => {
 const out = run([offer('shopee', 300000), offer('lazada', 280000)], [coupon('shopee', {discount_vnd: 60000})]);
 assert.equal(out.cheapest_platform, 'shopee'); assert.equal(out.final_price_vnd, 240000);
 assert.deepEqual(out.stack.map(row => row.platform), ['shopee', 'lazada']);
});
test('no code keeps the listed price; several codes -> the deepest discount', () => {
 assert.equal(run([offer('tiki', 90000)], []).stack[0].final_price_vnd, 90000);
 const out = run([offer('shopee', 300000)], [coupon('shopee', {voucher_id: 'a', code: 'A', discount_vnd: 20000}), coupon('shopee', {voucher_id: 'b', code: 'B', discount_vnd: 70000})]);
 assert.equal(out.stack[0].coupon.code, 'B'); assert.equal(out.stack[0].coupon_saving_vnd, 70000);
});
test('a percentage code is capped and never takes the price to zero', () => {
 const pct = coupon('shopee', {discount_vnd: undefined, discount_percentage: 10, max_value_vnd: 15000});
 assert.equal(run([offer('shopee', 300000)], [pct]).stack[0].coupon_saving_vnd, 15000);
 assert.equal(run([offer('shopee', 100000)], [coupon('shopee', {discount_vnd: 100000, min_spend_vnd: 0})]).stack[0].coupon, null);
});
test('equal final prices are ordered by platform name (stable) and bad input does not throw', () => {
 assert.deepEqual(run([offer('tiki', 100000), offer('lazada', 100000)], []).stack.map(row => row.platform), ['lazada', 'tiki']);
 assert.deepEqual(pdpCouponStack({offers: [], coupons: null, now}), {stack: [], cheapest_platform: null, final_price_vnd: null});
});

test('equal discounts -> the lower voucher_id wins (deterministic); the offer list is not mutated', () => {
 const offers = [offer('shopee', 300000)], copy = structuredClone(offers);
 const out = run(offers, [coupon('shopee', {voucher_id: 'b', code: 'B', discount_vnd: 40000}), coupon('shopee', {voucher_id: 'a', code: 'A', discount_vnd: 40000})]);
 assert.equal(out.stack[0].coupon.code, 'A'); assert.deepEqual(offers, copy);
});