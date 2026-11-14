import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {survivalScore, rankSurvivingCoupons, trackRecopy, validRecopy} from '../lib/coupon-survival-engine.mjs';

const now = Date.parse('2026-01-01T01:00:00Z');
const coupon = {id: 'a', platform: 'shopee', starts_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-01T02:00:00Z'};
const bounce = {type: 'rapid_recopy_bounce', platform: 'shopee', coupon_id: 'a', next_coupon_id: 'b', elapsed_ms: 10000};
const entry = score => ({coupon: {survivalScore: score}, discount_vnd: 1});

async function mutant(before, after) {
 const source = await readFile(new URL('../lib/coupon-survival-engine.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before), 'mutation target exists');
 const copy = source.replace(before, after).replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href));
 return import(`data:text/javascript;base64,${Buffer.from(copy).toString('base64')}`);
}

test('survivalScore: invalid inputs -> zero', () => {
 for (const value of [null, {}, {...coupon, id: ''}, {...coupon, id: -1}, {...coupon, platform: 'other'}]) assert.equal(survivalScore(value, {now}), 0);
 for (const value of [null, NaN, Infinity, -1, Number.MAX_SAFE_INTEGER]) assert.equal(survivalScore(coupon, {now: value}), 0);
});
test('survivalScore: time boundaries and empty evidence -> score', () => {
 assert.equal(survivalScore(coupon, {now: Date.parse(coupon.starts_at)}), 95);
 assert.equal(survivalScore(coupon, {now: Date.parse(coupon.expires_at)}), 0);
 assert.equal(survivalScore(coupon, {now, events: [], rollups: []}), 45);
});
test('survivalScore: bounce threshold mutation -> detected', async () => {
 const rows = [{platform: 'shopee', coupon_id: 'a', bucket_at: now, rapid_recopy_bounce: 4}];
 const check = fn => assert.equal(fn(coupon, {now, rollups: rows}), 39);
 check(survivalScore);
 const altered = await mutant('bounces >= 4', 'bounces > 4');
 assert.throws(() => check(altered.survivalScore), assert.AssertionError);
});

test('rankSurvivingCoupons: empty and invalid inputs -> unchanged or error', () => {
 const empty = [];
 assert.strictEqual(rankSurvivingCoupons(empty), empty);
 assert.throws(() => rankSurvivingCoupons(null), TypeError);
 assert.throws(() => rankSurvivingCoupons([{}]), TypeError);
});
test('rankSurvivingCoupons: zero, negative and large scores -> swap only', () => {
 const values = [entry(0), entry(-1), entry(Number.MAX_SAFE_INTEGER), entry(40)];
 const result = rankSurvivingCoupons(values);
 assert.deepEqual(result, [values[2], values[1], values[0], values[3]]);
 assert.strictEqual(rankSurvivingCoupons([entry(40)])[0].coupon.survivalScore, 40);
});
test('rankSurvivingCoupons: threshold mutation -> detected', async () => {
 const check = fn => { const values = [entry(39), entry(40)]; assert.strictEqual(fn(values)[0], values[1]); };
 check(rankSurvivingCoupons);
 const altered = await mutant('entry.coupon.survivalScore >= 40', 'entry.coupon.survivalScore > 40');
 assert.throws(() => check(altered.rankSurvivingCoupons), assert.AssertionError);
});

test('trackRecopy: empty and invalid copies -> no event', () => {
 for (const copy of [null, {}, {platform: 'other', coupon_id: 'a'}, {platform: 'shopee', coupon_id: 0}]) assert.deepEqual(trackRecopy({}, copy, now), {state: {}, event: null});
 for (const time of [null, NaN, Infinity]) assert.equal(trackRecopy({}, {platform: 'shopee', coupon_id: 'a'}, time).event, null);
});
test('trackRecopy: zero, negative and large times -> boundaries', () => {
 for (const time of [0, -1, Number.MAX_SAFE_INTEGER]) assert.equal(trackRecopy({}, {platform: 'shopee', coupon_id: 'a'}, time).event, null);
 const state = {shopee: {coupon_id: 'a', at: 0}};
 assert.deepEqual(trackRecopy(state, {platform: 'shopee', coupon_id: 'b'}, 10000).event, bounce);
 assert.equal(state.shopee.at, 0);
});
test('trackRecopy: elapsed mutation -> detected', async () => {
 const check = fn => assert.deepEqual(fn({shopee: {coupon_id: 'a', at: 0}}, {platform: 'shopee', coupon_id: 'b'}, 10000).event, bounce);
 check(trackRecopy);
 const altered = await mutant('now - (previous?.at ?? now)', 'now - (previous?.at ?? now) - 1');
 assert.throws(() => check(altered.trackRecopy), assert.AssertionError);
});

test('validRecopy: missing and invalid input -> false', () => {
 for (const value of [null, {}, {...bounce, platform: 'other'}, {...bounce, coupon_id: ''}, {...bounce, next_coupon_id: 'a'}]) assert.equal(validRecopy(value), false);
});
test('validRecopy: elapsed boundaries -> exact result', () => {
 for (const [elapsed, expected] of [[0, false], [-1, false], [9999, false], [10000, true], [60000, true], [60001, false], [Number.MAX_SAFE_INTEGER, false], [null, false]]) assert.equal(validRecopy({...bounce, elapsed_ms: elapsed}), expected);
});
test('validRecopy: lower boundary mutation -> detected', async () => {
 const check = fn => assert.equal(fn(bounce), true);
 check(validRecopy);
 const altered = await mutant('event.elapsed_ms >= 10000', 'event.elapsed_ms > 10000');
 assert.throws(() => check(altered.validRecopy), assert.AssertionError);
});
