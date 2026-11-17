import test from 'node:test';
import assert from 'node:assert/strict';
import {couponRows, runTikiCoupons} from '../scripts/tiki-coupon-job.mjs';

const now = Date.parse('2026-11-17T05:00:00Z');
const offer = (extra = {}) => ({coupons: [{coupon_code: 'TIKI50'}], shop_id: '0', min_spend: 200000, max_value: 50000, discount_value: 50000, end_time: '2026-11-30T00:00:00Z', ...extra});
const reply = data => ({status: 200, json: async () => ({data})});
const noWait = async () => {};

test('couponRows keeps real codes with min_spend and future expiry; drops missing code, expired, unknown min', () => {
 const rows = couponRows([offer(), offer({coupons: []}), offer({end_time: '2026-11-01T00:00:00Z'}), offer({min_spend: undefined})], 'https://tiki.vn/a', new Date(now).toISOString());
 assert.equal(rows.length, 1); assert.equal(rows[0].scope, 'platform'); assert.equal(rows[0].source, 'AT_COUPON_BY_URL');
});
test('shop scope only when shop_id is a real shop', () => {
 assert.equal(couponRows([offer({shop_id: '77'})], 'u', new Date(now).toISOString())[0].scope, 'shop');
});
test('runTikiCoupons: codes -> READY; cache hit within 24h does not call the API', async () => {
 let calls = 0; const fetchImpl = async () => { calls++; return reply([offer()]); };
 const first = await runTikiCoupons({urls: ['https://tiki.vn/a'], fetchImpl, token: 't', now, wait: noWait});
 assert.equal(first.output.status, 'READY'); assert.equal(calls, 1);
 const second = await runTikiCoupons({urls: ['https://tiki.vn/a'], cache: first.cache, fetchImpl, token: 't', now: now + 3600000, wait: noWait});
 assert.equal(calls, 1); assert.equal(second.stats.cached, 1);
});
test('zero codes -> NEEDS_DATA with a reason, never invented', async () => {
 const out = await runTikiCoupons({urls: ['https://tiki.vn/a'], fetchImpl: async () => reply([]), token: 't', now, wait: noWait});
 assert.equal(out.output.status, 'NEEDS_DATA'); assert.equal(out.output.reason, 'AT_RETURNED_NO_TIKI_CODES'); assert.deepEqual(out.output.codes, []);
});
test('HTTP errors are counted and cache expires after 24h', async () => {
 const out = await runTikiCoupons({urls: ['https://tiki.vn/a'], fetchImpl: async () => ({status: 429, json: async () => ({})}), token: 't', now, wait: noWait});
 assert.equal(out.stats.http_errors, 1); assert.equal(out.output.status, 'NEEDS_DATA');
 let calls = 0; const f = async () => { calls++; return reply([]); };
 const a = await runTikiCoupons({urls: ['https://tiki.vn/b'], fetchImpl: f, token: 't', now, wait: noWait});
 await runTikiCoupons({urls: ['https://tiki.vn/b'], cache: a.cache, fetchImpl: f, token: 't', now: now + 25 * 3600000, wait: noWait});
 assert.equal(calls, 2);
});
