// 11/12 M2: Worker jayt-offers-cron (lấy hộ nguồn bị chặn IP GitHub, có khóa bí mật) + fetch qua Worker cho job mã TikTok/Lazada.
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeOfferProxyFetch} from '../lib/offer-proxy-fetch.mjs';
import {handle, judge, SOURCES} from '../workers/jayt-offers-cron/worker.mjs';

const page = 'x'.repeat(3000);
const W = 'https://w.workers.dev';
const env = {OFFER_KEY: 'k'.repeat(40)};
const req = (path, key = env.OFFER_KEY) => new Request(W + path, {headers: key ? {'x-jayt-key': key} : {}});
const raw = u => '/raw?u=' + encodeURIComponent(u);
const ok = async () => ({status: 200, text: async () => page});
const bad = async () => ({status: 403, text: async () => page});

test('judge: 200 đủ lớn = OK; 403, trang thử thách, quá nhỏ = lỗi', () => {
 assert.equal(judge(200, page), 'OK');
 assert.equal(judge(403, page), 'HTTP_403');
 assert.equal(judge(200, 'Just a moment...' + page), 'CHALLENGE');
 assert.equal(judge(200, 'tiny'), 'TOO_SMALL');
});

test('Worker: thiếu khóa, sai khóa, Worker chưa có secret => 404 cho cả /raw và /status (không gọi nguồn)', async () => {
 let calls = 0; const count = async () => { calls++; return {status: 200, text: async () => page}; };
 assert.equal((await handle(req(raw(SOURCES.dorabot_lazada), ''), env, count)).status, 404);
 assert.equal((await handle(req(raw(SOURCES.dorabot_lazada), 'k'.repeat(39) + 'x'), env, count)).status, 404);
 assert.equal((await handle(req('/status', 'short'), env, count)).status, 404);
 assert.equal((await handle(req(raw(SOURCES.dorabot_lazada)), {}, count)).status, 404);
 assert.equal(calls, 0);
});

test('Worker có khóa: /raw chỉ 2 host cố định; nguồn lỗi 502; /status chỉ mã HTTP', async () => {
 assert.equal((await handle(req(raw('https://evil.example/')), env, ok)).status, 404);
 assert.equal((await handle(req(raw('https://dorabot.io/admin')), env, ok)).status, 404);
 assert.equal((await handle(req(raw('https://iprice.vn/o-nha-mua-sam/x/')), env, ok)).status, 200);
 const r = await handle(req(raw(SOURCES.dorabot_lazada)), env, ok);
 assert.equal(r.status, 200); assert.ok(r.headers.get('x-fetched-at'));
 assert.equal((await handle(req(raw(SOURCES.dorabot_lazada)), env, bad)).status, 502);
 const st = await (await handle(req('/status'), env, ok)).json();
 assert.deepEqual(Object.values(st), Object.keys(SOURCES).map(() => 200));
});

test('proxy fetch: gửi khóa; URL bị chặn đọc qua Worker; Worker lỗi/bản cũ thì gọi thẳng; không khóa thì gọi thẳng', async () => {
 const now = Date.parse('2026-12-11T06:00:00Z'); const seen = [];
 const mk = (at, st = 200) => async (u, init) => { if (/workers\.dev/.test(u)) { seen.push(init?.headers?.['x-jayt-key']); return new Response('cached', {status: st, headers: {'x-fetched-at': at}}); } return new Response('direct'); };
 const f1 = makeOfferProxyFetch(W, {key: 'abc', baseFetch: mk('2026-12-11T05:59:00Z'), now: () => now});
 assert.equal(await (await f1(SOURCES.dorabot_lazada)).text(), 'cached');
 assert.equal(seen[0], 'abc');
 await makeOfferProxyFetch(W, {key: 'abc\r\n', baseFetch: mk('2026-12-11T05:59:00Z'), now: () => now})(SOURCES.dorabot_lazada);
 assert.equal(seen.at(-1), 'abc', 'khóa dính xuống dòng được cắt');
 assert.equal(await (await f1('https://iprice.vn/o-nha-mua-sam/jcb-voucher-tiktok-shop/')).text(), 'cached');
 assert.equal(await (await f1('https://dealngon.vn/ma-giam-gia-lazada/')).text(), 'direct');
 assert.equal(await (await makeOfferProxyFetch(W, {key: 'abc', baseFetch: mk('2026-12-11T05:59:00Z', 404), now: () => now})(SOURCES.dorabot_lazada)).text(), 'direct');
 assert.equal(await (await makeOfferProxyFetch(W, {key: 'abc', baseFetch: mk('2026-12-10T20:00:00Z'), now: () => now})(SOURCES.dorabot_lazada)).text(), 'direct');
 assert.equal(makeOfferProxyFetch(W, {key: '', baseFetch: fetch}), fetch);
 assert.equal(makeOfferProxyFetch('', {key: 'abc', baseFetch: fetch}), fetch);
});
