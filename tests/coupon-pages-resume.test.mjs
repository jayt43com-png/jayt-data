import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fetchCouponPages, openPageCache} from '../scripts/coupon-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const base = Date.parse(sample.accessTrade.observed_at);
const row = i => ({...sample.accessTrade.data[0], id: 'row-' + i});
const page = n => Array.from({length: 50}, (_v, i) => row(n * 100 + i));
const reply = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});
// Provider: 4 full pages then a short one, count 210.
const provider = failAt => {
 const calls = [];
 return {calls, fetchImpl: async url => {
  const p = Number(new URL(url).searchParams.get('page')); calls.push(p);
  if (p === failAt) throw Object.assign(new Error('x'), {name: 'AbortError'});
  return reply({count: 210, data: p <= 4 ? page(p) : page(p).slice(0, 10)});
 }};
};
const dir = () => mkdtemp(join(tmpdir(), 'jayt-page-cache-'));

test('an interrupted run leaves its pages and the next run continues from the failed page', async () => {
 const file = join(await dir(), 'cache.json');
 let now = () => base;
 const first = provider(3), cache1 = await openPageCache(file, {now});
 await assert.rejects(() => fetchCouponPages('t', {merchantId: '1', fetchImpl: first.fetchImpl, now, waitImpl: async () => {}, progress: {}, pageCache: cache1}), error => error.name === 'AbortError');
 await cache1.flush();
 const second = provider(0), cache2 = await openPageCache(file, {now: () => base + 600000});
 assert.equal(cache2.size(), 2, 'pages 1 and 2 survived');
 const out = await fetchCouponPages('t', {merchantId: '1', fetchImpl: second.fetchImpl, now: () => base + 600000, waitImpl: async () => {}, progress: {}, pageCache: cache2});
 assert.equal(out.stop, 'SHORT_PAGE');
 assert.deepEqual(out.pages.map(x => x.page), [1, 2, 3, 4, 5]);
 assert.ok(!second.calls.includes(1) && !second.calls.includes(2), 'cached pages are not requested again: ' + second.calls);
 assert.equal(out.unique_rows, 210);
});

test('pages older than six hours, corrupt files and future timestamps are ignored', async () => {
 const file = join(await dir(), 'cache.json');
 const text = JSON.stringify({count: 210, data: page(1)});
 await writeFile(file, JSON.stringify({pages: {
  1: {text, observed_at: new Date(base - 7 * 3600000).toISOString()},
  2: {text, observed_at: new Date(base + 3600000).toISOString()},
  3: {text, observed_at: new Date(base - 3600000).toISOString()},
  x: {text, observed_at: new Date(base).toISOString()}}}));
 const cache = await openPageCache(file, {now: () => base});
 assert.equal(cache.size(), 1);
 assert.ok(cache.get(3) && !cache.get(1) && !cache.get(2));
 await writeFile(file, '{not json');
 assert.equal((await openPageCache(file, {now: () => base})).size(), 0);
 assert.equal((await openPageCache(join(await dir(), 'missing.json'), {now: () => base})).size(), 0);
});

test('without a cache the behaviour is unchanged', async () => {
 const p = provider(0);
 const out = await fetchCouponPages('t', {merchantId: '1', fetchImpl: p.fetchImpl, now: () => base, waitImpl: async () => {}, progress: {}});
 assert.equal(out.stop, 'SHORT_PAGE');
 assert.deepEqual(out.pages.map(x => x.page), [1, 2, 3, 4, 5]);
});
