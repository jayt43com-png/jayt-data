import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fetchCouponPages, openPageCache} from '../scripts/coupon-job.mjs';
import {resetRetryLedger} from '../src/accesstrade.js';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const base = Date.parse(sample.accessTrade.observed_at);
const row = i => ({...sample.accessTrade.data[0], id: 'row-' + i});
const page = n => Array.from({length: 50}, (_v, i) => row(n * 100 + i));
const ok = (n, count) => new Response(JSON.stringify({data: {data: n >= 3 ? page(n).slice(0, 10) : page(n), count}}), {headers: {'content-type': 'application/json'}});
// Provider with 3 pages (50 + 50 + 10 rows = 110). rateLimit(pageNumber) -> how many 429 answers that page gives (Retry-After 30 s: more than get() may wait itself).
const provider = limits => {
 const calls = [], given = {};
 return {calls, fetchImpl: async url => {
  const n = Number(new URL(url).searchParams.get('page')); calls.push(n);
  if ((given[n] ?? 0) < (limits[n] ?? 0)) { given[n] = (given[n] ?? 0) + 1; return new Response('{}', {status: 429, headers: {'retry-after': '30', 'content-type': 'application/json'}}); }
  return ok(n, 110);
 }};
};
const opts = (p, extra = {}) => ({merchantId: '1', fetchImpl: p.fetchImpl, now: () => base, progress: {}, wave: 1, ...extra});

test('without extra waits a Retry-After of 30 s still fails fast and records the explicit partial state', async () => {
 resetRetryLedger();
 const waits = [], progress = {}, cache = await openPageCache(join(await mkdtemp(join(tmpdir(), 'rl-')), 'c.json'), {now: () => base});
 await assert.rejects(() => fetchCouponPages('t', opts(provider({2: 9}), {progress, pageCache: cache, waitImpl: async ms => { waits.push(ms); }})), error => error.message === 'API_RATE_LIMITED');
 assert.equal(progress.stop, 'RATE_LIMITED_PARTIAL'); assert.equal(progress.rate_limited_at_page, 2); assert.equal(progress.pages_cached, 1, 'page 1 kept for the next run');
 assert.deepEqual(waits, []);
});
test('with bounded extra waits the same page is retried and the pass completes (no whole-run abort)', async () => {
 resetRetryLedger();
 const waits = [], p = provider({2: 2}), out = await fetchCouponPages('t', opts(p, {waitImpl: async ms => { waits.push(ms); }, rateLimitWaits: [15000, 30000, 60000]}));
 assert.equal(out.stop, 'SHORT_PAGE'); assert.deepEqual(out.pages.map(x => x.page), [1, 2, 3]);
 assert.deepEqual(waits, [15000, 30000]); assert.equal(p.calls.filter(n => n === 2).length, 3);
});
test('when the limit outlasts the bounded waits the run stops PARTIAL with the waits used, never complete-looking', async () => {
 resetRetryLedger();
 const waits = [], progress = {}, out = fetchCouponPages('t', opts(provider({3: 99}), {progress, waitImpl: async ms => { waits.push(ms); }, rateLimitWaits: [15000, 30000, 60000]}));
 await assert.rejects(() => out, error => error.message === 'API_RATE_LIMITED');
 assert.deepEqual(waits, [15000, 30000, 60000]); assert.equal(progress.stop, 'RATE_LIMITED_PARTIAL'); assert.equal(progress.rate_limited_at_page, 3); assert.equal(progress.pages_fetched, 2);
});
test('pages kept from a limited pass are reused by the next pass: only the missing pages are requested', async () => {
 resetRetryLedger();
 const file = join(await mkdtemp(join(tmpdir(), 'rl-')), 'c.json'), first = provider({3: 99}), c1 = await openPageCache(file, {now: () => base});
 await assert.rejects(() => fetchCouponPages('t', opts(first, {pageCache: c1, waitImpl: async () => {}, rateLimitWaits: [1]})), error => error.message === 'API_RATE_LIMITED');
 await c1.flush();
 resetRetryLedger();
 const second = provider({}), c2 = await openPageCache(file, {now: () => base}), out = await fetchCouponPages('t', opts(second, {pageCache: c2, waitImpl: async () => {}}));
 assert.equal(out.stop, 'SHORT_PAGE'); assert.deepEqual(second.calls, [3]);
});
test('a non-rate-limit failure keeps the old behaviour (no rate-limit waits)', async () => {
 resetRetryLedger();
 const waits = [];
 await assert.rejects(() => fetchCouponPages('t', opts({fetchImpl: async () => new Response('x', {status: 500})}, {waitImpl: async ms => { waits.push(ms); }, rateLimitWaits: [15000]})), error => error.message !== 'API_RATE_LIMITED');
 // 12/12 M1: 5xx nay duoc thu lai co gian cach 2/4/8 s (loi tam thoi cua cong AT); cho rate-limit (15 s) van khong dung.
 assert.deepEqual(waits.filter(ms => ms === 15000), []); assert.deepEqual(waits, [2000, 4000, 8000]);
});
