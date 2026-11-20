import assert from 'node:assert/strict';
import {test} from 'node:test';
import {rawGet, fetchDealPages, MIN_PARTIAL_PAGES} from '../scripts/deal-feed-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const now = () => Date.parse('2026-11-20T09:00:00Z');
const noSleep = waits => async ms => { waits.push(ms); };
const json = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});
const limited = () => new Response('{}', {status: 429, headers: {'retry-after': '1', 'content-type': 'application/json'}});
const pageBody = n => json({data: {data: Array.from({length: 50}, (_v, i) => ({product_id: 'p' + n + '-' + i, name: 'x'})), count: 100000}});
// Provider: pages answer 200; pages in `limitFrom` and later answer 429 `times` times (Infinity = always).
const provider = (limitFrom, times) => {
 const calls = [], given = {};
 return {calls, fetchImpl: async url => {
  const n = Number(new URL(url).searchParams.get('page')); calls.push(n);
  if (n >= limitFrom && (given[n] ?? 0) < times) { given[n] = (given[n] ?? 0) + 1; return limited(); }
  return pageBody(n);
 }};
};
const crawl = (p, extra = {}, waits = []) => fetchDealPages('t', {domain: 'tiki.vn', fetchImpl: p.fetchImpl, now, maxPages: 30, sleep: noSleep(waits), ...extra});

test('rawGet: 429 after the 5 quick tries is retried with the extra waits on the same page', async () => {
 const waits = [], p = provider(1, 7), x = await rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&limit=50&page=1', 't', p.fetchImpl, now, {sleep: noSleep(waits), extraWaits: [15000, 30000, 60000]});
 assert.ok(x.text.includes('p1-0')); assert.deepEqual(waits.slice(-3), [15000, 30000, 60000]); assert.equal(p.calls.length, 8);
});
test('rawGet without extra waits keeps the old behaviour and now carries http_status 429', async () => {
 const p = provider(1, Infinity);
 await assert.rejects(() => rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&limit=50&page=1', 't', p.fetchImpl, now, {sleep: noSleep([])}), error => error.message === 'DEAL_SOURCE_HTTP_FAILED' && error.http_status === 429);
 assert.equal(p.calls.length, 5);
});
test('a non-200 answer reports its real status (500) instead of one anonymous code', async () => {
 await assert.rejects(() => rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&limit=50&page=1', 't', async () => new Response('x', {status: 500}), now, {sleep: noSleep([])}), error => error.message === 'DEAL_SOURCE_HTTP_FAILED' && error.http_status === 500);
});
test('crawl: a limit that outlasts every wait after >= MIN_PARTIAL_PAGES keeps the pages read and says what is missing', async () => {
 const waits = [], p = provider(MIN_PARTIAL_PAGES + 1, Infinity), out = await crawl(p, {extraWaits: [10, 20]}, waits);
 assert.equal(out.stop, 'RATE_LIMITED_PARTIAL'); assert.equal(out.pages.length, MIN_PARTIAL_PAGES);
 assert.deepEqual(out.missing, {from_page: MIN_PARTIAL_PAGES + 1, pages_kept: MIN_PARTIAL_PAGES});
});
test('crawl: with fewer than MIN_PARTIAL_PAGES read nothing is kept and the run fails with the 429', async () => {
 await assert.rejects(() => crawl(provider(3, Infinity), {extraWaits: [10]}), error => error.http_status === 429);
});
test('crawl: no rate limit -> complete page cap, no missing field', async () => {
 const out = await crawl(provider(999, 0));
 assert.equal(out.stop, 'PAGE_CAP_REACHED'); assert.equal('missing' in out, false); assert.equal(out.pages.length, 30);
});
