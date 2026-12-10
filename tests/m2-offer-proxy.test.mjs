// 11/12 M2: Worker jayt-offers-cron (lấy hộ nguồn bị chặn IP GitHub) + fetch qua Worker cho job mã TikTok/Lazada.
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeOfferProxyFetch} from '../lib/offer-proxy-fetch.mjs';
import {handle, judge, SOURCES} from '../workers/jayt-offers-cron/worker.mjs';

const page = 'x'.repeat(3000);
const W = 'https://w.workers.dev';

test('judge: 200 đủ lớn = OK; 403, trang thử thách, quá nhỏ = lỗi', () => {
 assert.equal(judge(200, page), 'OK');
 assert.equal(judge(403, page), 'HTTP_403');
 assert.equal(judge(200, 'Just a moment...' + page), 'CHALLENGE');
 assert.equal(judge(200, 'tiny'), 'TOO_SMALL');
});

test('Worker /raw: chỉ phục vụ danh sách cố định; nguồn lỗi trả 502 (job tự gọi thẳng/HELD)', async () => {
 const ok = async () => ({status: 200, text: async () => page});
 const bad = async () => ({status: 403, text: async () => page});
 assert.equal((await handle(new Request(W + '/raw?u=' + encodeURIComponent('https://evil.example/')), ok)).status, 404);
 assert.equal((await handle(new Request(W + '/raw?u=' + encodeURIComponent('https://dorabot.io/admin')), ok)).status, 404);
 assert.equal((await handle(new Request(W + '/raw?u=' + encodeURIComponent('https://iprice.vn/o-nha-mua-sam/x/')), ok)).status, 200);
 const r = await handle(new Request(W + '/raw?u=' + encodeURIComponent(SOURCES.dorabot_lazada)), ok);
 assert.equal(r.status, 200); assert.ok(r.headers.get('x-fetched-at'));
 assert.equal((await handle(new Request(W + '/raw?u=' + encodeURIComponent(SOURCES.dorabot_lazada)), bad)).status, 502);
});

test('proxy fetch: URL bị chặn đọc qua Worker; Worker lỗi hoặc bản cũ thì gọi thẳng; URL khác gọi thẳng', async () => {
 const now = Date.parse('2026-12-11T06:00:00Z');
 const mk = (at, st = 200) => async u => /workers\.dev/.test(u) ? new Response('cached', {status: st, headers: {'x-fetched-at': at}}) : new Response('direct');
 const f1 = makeOfferProxyFetch(W, {baseFetch: mk('2026-12-11T05:59:00Z'), now: () => now});
 assert.equal(await (await f1(SOURCES.dorabot_lazada)).text(), 'cached');
 assert.equal(await (await f1('https://dealngon.vn/ma-giam-gia-lazada/')).text(), 'direct');
 const f2 = makeOfferProxyFetch(W, {baseFetch: mk('2026-12-11T05:59:00Z', 502), now: () => now});
 assert.equal(await (await f2(SOURCES.dorabot_lazada)).text(), 'direct');
 const f3 = makeOfferProxyFetch(W, {baseFetch: mk('2026-12-10T20:00:00Z'), now: () => now});
 assert.equal(await (await f3(SOURCES.dorabot_lazada)).text(), 'direct');
 assert.equal(await (await f1('https://iprice.vn/o-nha-mua-sam/jcb-voucher-tiktok-shop/')).text(), 'cached', 'trang chi tiết iPrice cũng qua Worker');
 assert.equal(makeOfferProxyFetch('', {baseFetch: fetch}), fetch);
});
