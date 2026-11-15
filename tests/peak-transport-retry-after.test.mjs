import test from 'node:test';
import assert from 'node:assert/strict';
import {peakTransport} from '../lib/peak-sale-shield.mjs';

const reply = (status, headers = {}) => new Response(status === 200 ? '{"ok":true}' : '{}', {status, headers: {'content-type': 'application/json', ...headers}});
test('Retry-After ngắn (1 s) trong ngân sách: chờ rồi gọi tiếp, không hoãn cả việc', async () => {
 let clock = 1000000, calls = 0; const slept = [];
 const transport = peakTransport(async () => ++calls === 1 ? reply(429, {'retry-after': '1'}) : reply(200), {now: () => clock, budgetMs: 44000, sleep: async ms => { slept.push(ms); clock += ms; }});
 const first = await transport.fetch('https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&page=1'); assert.equal(first.status, 429);
 const second = await transport.fetch('https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&page=2'); assert.equal(second.status, 200);
 assert.equal(slept.length, 1); assert.ok(slept[0] >= 1000 && slept[0] <= 1100);
});
test('Retry-After dài (60 s) vẫn hoãn ngay (SHIELD_DEFERRED), và hết ngân sách thì không chờ', async () => {
 let clock = 1000000;
 const long = peakTransport(async () => reply(429, {'retry-after': '60'}), {now: () => clock, sleep: async ms => { clock += ms; }});
 await long.fetch('https://api.accesstrade.vn/v1/x'); await assert.rejects(long.fetch('https://api.accesstrade.vn/v1/y'), /SHIELD_DEFERRED/);
 const tight = peakTransport(async () => reply(429, {'retry-after': '3'}), {now: () => clock, budgetMs: 2000, sleep: async ms => { clock += ms; }});
 await tight.fetch('https://api.accesstrade.vn/v1/x'); await assert.rejects(tight.fetch('https://api.accesstrade.vn/v1/y'), /SHIELD_DEFERRED/);
});