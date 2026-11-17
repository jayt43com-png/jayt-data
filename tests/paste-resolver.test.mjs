import test from 'node:test';
import assert from 'node:assert/strict';
import {resolvePaste} from '../lib/paste-resolver.mjs';

const item = (extra = {}) => ({id: 'tiki:tiki.vn:62_10325549', platform: 'tiki', priceVnd: 201000, goPath: '/go/a', ...extra});
const snap = (...items) => ({shelves: [{id: 'deals', items}]});
const link = {platform: 'tiki', productId: '62_10325549'};

test('found: returns the real price and the buy path', () => {
 const r = resolvePaste(link, snap(item())); assert.equal(r.found, true); assert.equal(r.price_now, 201000); assert.equal(r.goPath, '/go/a');
});
test('coupon: returned only when price_after_coupon is a real lower price', () => {
 const coupon = {code: 'X'};
 assert.equal(resolvePaste(link, snap(item({best_coupon: coupon, price_after_coupon: 180000}))).price_after_coupon, 180000);
 assert.equal('best_coupon' in resolvePaste(link, snap(item({best_coupon: coupon, price_after_coupon: 201000}))), false);
 assert.equal('best_coupon' in resolvePaste(link, snap(item({best_coupon: coupon}))), false);
});
test('cheaper elsewhere: lowest other-platform price below ours, with delta', () => {
 const r = resolvePaste(link, snap(item({price_by_platform: [{platform: 'tiki', price_vnd: 201000}, {platform: 'shopee', price_vnd: 190000, source: {goPath: '/go/s'}}, {platform: 'lazada', price_vnd: 195000}]})));
 assert.deepEqual(r.cheaper_elsewhere, {platform: 'shopee', delta: 11000, goPath: '/go/s'});
 assert.equal('cheaper_elsewhere' in resolvePaste(link, snap(item({price_by_platform: [{platform: 'shopee', price_vnd: 250000}]}))), false);
});
test('not found / bad link / wrong platform / no price -> found=false with a reason, no guess', () => {
 assert.deepEqual(resolvePaste(link, snap()), {found: false, reason: 'NOT_IN_SNAPSHOT'});
 assert.equal(resolvePaste({platform: 'tiki'}, snap(item())).reason, 'LINK_NOT_PARSED');
 assert.equal(resolvePaste({platform: 'shopee', productId: '62_10325549'}, snap(item())).reason, 'NOT_IN_SNAPSHOT');
 assert.equal(resolvePaste(link, snap(item({priceVnd: undefined}))).reason, 'NO_PRICE_IN_SNAPSHOT');
 assert.equal(resolvePaste(null, null).found, false);
});
test('aliases: tikivn/tiktokshop map to tiki/tiktok; only product shelves are searched', () => {
 assert.equal(resolvePaste({platform: 'tikivn', productId: '62_10325549'}, snap(item())).found, true);
 assert.equal(resolvePaste(link, {shelves: [{id: 'danang-places', items: [item()]}]}).found, false);
});
