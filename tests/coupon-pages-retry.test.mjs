import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fetchCouponPages} from '../scripts/coupon-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const now = () => Date.parse(sample.accessTrade.observed_at);
const row = i => ({...sample.accessTrade.data[0], id: 'row-' + i});
const page = n => Array.from({length: 50}, (_v, i) => row(n * 100 + i));
const reply = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});

// Provider: 3 full pages then a short one; count announced (so waves may run ahead inside the announced range).
const provider = (hook = () => {}) => {
 const calls = [];
 return {calls, fetchImpl: async url => {
  const p = Number(new URL(url).searchParams.get('page')); calls.push(p); hook(p, calls);
  return reply({count: 160, data: p <= 3 ? page(p) : page(p).slice(0, 10)});
 }};
};

test('a page that aborts is retried with a pause and the fetch still completes in page order', async () => {
 let aborted = 0; const pauses = [];
 const {calls, fetchImpl} = provider((p) => { if (p === 2 && aborted < 2) { aborted++; throw Object.assign(new Error('x'), {name: 'AbortError'}); } });
 const progress = {};
 const out = await fetchCouponPages('t', {merchantId: '1', fetchImpl, now, waitImpl: async ms => { pauses.push(ms); }, progress});
 assert.equal(out.stop, 'SHORT_PAGE');
 assert.deepEqual(out.pages.map(x => x.page), [1, 2, 3, 4]);
 assert.equal(aborted, 2);
 assert.deepEqual(pauses.slice(0, 2), [1000, 2000]);
 assert.equal(progress.unique_rows, 160);
});

test('no request beyond the pages the provider count announces; non-transient errors are not retried', async () => {
 const {calls, fetchImpl} = provider();
 await fetchCouponPages('t', {merchantId: '1', fetchImpl, now, waitImpl: async () => {}, progress: {}});
 assert.ok(Math.max(...calls) <= 4, 'never past page 4 (count 160 / 50)');
 let hits = 0;
 await assert.rejects(() => fetchCouponPages('t', {merchantId: '1', now, waitImpl: async () => {}, progress: {},
  fetchImpl: async () => { hits++; throw Object.assign(new Error('API_HTTP_OR_CONTENT_TYPE'), {name: 'Error'}); }}), /API_HTTP_OR_CONTENT_TYPE/);
 assert.equal(hits, 1);
});

test('a page that keeps aborting stops after four attempts', async () => {
 let hits = 0;
 await assert.rejects(() => fetchCouponPages('t', {merchantId: '1', now, waitImpl: async () => {}, progress: {},
  fetchImpl: async () => { hits++; throw Object.assign(new Error('x'), {name: 'AbortError'}); }}), error => error.name === 'AbortError');
 assert.equal(hits, 4);
});
// 12/12 M1 (TĐH P0, lượt 48918485403): HTTP 502 ở trang 30/138 từng làm cả lượt coupon-shopee HELD -> kệ deal Shopee 100 -> 0.
const status = code => new Response('{"message":"bad gateway"}', {status: code, headers: {'content-type': 'application/json'}});
test('duong: trang tra 502 hai lan roi 200 thi duoc thu lai co gian cach va lay du trang', async () => {
 let bad = 0; const pauses = [];
 const {fetchImpl: ok} = provider();
 const out = await fetchCouponPages('t', {merchantId: '1', now, wave: 1, waitImpl: async ms => { pauses.push(ms); }, progress: {},
  fetchImpl: async (url, init) => { const p = Number(new URL(url).searchParams.get('page')); if (p === 2 && bad < 2) { bad++; return status(502); } return ok(url, init); }});
 assert.equal(out.stop, 'SHORT_PAGE'); assert.deepEqual(out.pages.map(x => x.page), [1, 2, 3, 4]);
 assert.equal(bad, 2); assert.deepEqual(pauses.filter(ms => ms >= 2000).slice(0, 2), [2000, 4000]);
});

test('am: 502 mai thi dung sau 4 lan, giu http_status 502; 403 khong thu lai', async () => {
 let hits = 0;
 await assert.rejects(() => fetchCouponPages('t', {merchantId: '1', now, wave: 1, waitImpl: async () => {}, progress: {}, fetchImpl: async () => { hits++; return status(502); }}),
  error => error.message === 'API_HTTP_OR_CONTENT_TYPE' && error.http_status === 502);
 assert.equal(hits, 4);
 let forb = 0;
 await assert.rejects(() => fetchCouponPages('t', {merchantId: '1', now, wave: 1, waitImpl: async () => {}, progress: {}, fetchImpl: async () => { forb++; return status(403); }}),
  error => error.message === 'COUPON_SOURCE_FORBIDDEN_403');
 assert.equal(forb, 1);
});