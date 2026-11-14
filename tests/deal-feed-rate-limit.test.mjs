import test from 'node:test';
import assert from 'node:assert/strict';
import {rawGet} from '../scripts/deal-feed-job.mjs';

const url = 'https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&limit=50&page=2';
const reply = (status, headers = {}) => ({status, headers: {get: name => ({'content-type': 'application/json', ...headers})[name.toLowerCase()] ?? null}, text: async () => '{"data":[]}'});
test('429 với Retry-After -> chờ rồi thử lại, thành công ở lần sau', async () => {
 let calls = 0, slept = [];
 const fetchImpl = async () => ++calls < 3 ? reply(429, {'retry-after': '1.0'}) : reply(200);
 const out = await rawGet(url, 't', fetchImpl, () => 0, {sleep: async ms => { slept.push(ms); }});
 assert.equal(calls, 3); assert.deepEqual(slept, [1250, 1250]); assert.ok(out.text);
});
test('429 mãi -> DEAL_SOURCE_HTTP_FAILED sau 5 lần; 500 không thử lại; 403 giữ mã riêng', async () => {
 let calls = 0;
 await assert.rejects(rawGet(url, 't', async () => { calls++; return reply(429); }, () => 0, {sleep: async () => {}}), /DEAL_SOURCE_HTTP_FAILED/);
 assert.equal(calls, 5);
 calls = 0; await assert.rejects(rawGet(url, 't', async () => { calls++; return reply(500); }, () => 0, {sleep: async () => {}}), /DEAL_SOURCE_HTTP_FAILED/); assert.equal(calls, 1);
 await assert.rejects(rawGet(url, 't', async () => reply(403), () => 0, {sleep: async () => {}}), /DEAL_SOURCE_FORBIDDEN_403/);
});