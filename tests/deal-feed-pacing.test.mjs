import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchDealPages} from '../scripts/deal-feed-job.mjs';

const page = n => ({status: 200, headers: {get: name => name.toLowerCase() === 'content-type' ? 'application/json' : null}, text: async () => JSON.stringify({data: Array.from({length: 50}, (_, i) => ({product_id: 'p' + n + '-' + i})), total: 100000})});
test('fetchDealPages: paceMs chờ giữa các trang (không chờ trước trang đầu), mặc định 0', async () => {
 const slept = []; let n = 0;
 await fetchDealPages('t', {domain: 'tiki.vn', fetchImpl: async () => page(++n), now: () => 0, maxPages: 4, paceMs: 1100, sleep: async ms => { slept.push(ms); }});
 assert.deepEqual(slept, [1100, 1100, 1100]);
 slept.length = 0; n = 0;
 await fetchDealPages('t', {domain: 'tiki.vn', fetchImpl: async () => page(++n), now: () => 0, maxPages: 3, sleep: async ms => { slept.push(ms); }});
 assert.deepEqual(slept, []);
});