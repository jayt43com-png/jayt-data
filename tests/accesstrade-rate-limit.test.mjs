import test from 'node:test';
import assert from 'node:assert/strict';
import {get} from '../src/accesstrade.js';

const url = 'https://api.accesstrade.vn/v1/offers_informations/coupon?page=2';
const reply = (status, headers = {}) => ({status, headers: {get: name => ({'content-type': 'application/json', ...headers})[name.toLowerCase()] ?? null}, text: async () => '{"data":[]}'});
test('429 với Retry-After -> chờ và thử lại, thành công ở lần ba', async () => {
 let calls = 0; const slept = [];
 const out = await get(url, 't', async () => ++calls < 3 ? reply(429, {'retry-after': '1.0'}) : reply(200), () => 0, undefined, async ms => { slept.push(ms); });
 assert.equal(calls, 3); assert.deepEqual(slept, [1250, 1250]); assert.ok(out.text);
});
test('429 mãi -> API_HTTP_OR_CONTENT_TYPE sau 5 lần; lỗi khác (500) không thử lại', async () => {
 let calls = 0;
 await assert.rejects(get(url, 't', async () => { calls++; return reply(429); }, () => 0, undefined, async () => {}), /API_HTTP_OR_CONTENT_TYPE/); assert.equal(calls, 5);
 calls = 0; await assert.rejects(get(url, 't', async () => { calls++; return reply(500); }, () => 0, undefined, async () => {}), /API_HTTP_OR_CONTENT_TYPE/); assert.equal(calls, 1);
});