import assert from 'node:assert/strict';
import {test} from 'node:test';
import {peakTransport} from '../lib/peak-sale-shield.mjs';
import {LOCAL_MAX_WAIT_MS} from '../scripts/cloud-feed-jobs.mjs';

const ok = () => new Response('{}', {headers: {'content-type': 'application/json'}});
const run = async (maxWaitMs, cooldown) => {
 let t = 1000000; const slept = [], origin = 'https://api.accesstrade.vn';
 const transport = peakTransport(async () => ok(), {now: () => t, budgetMs: 40 * 60000, maxWaitMs, cooldowns: {[origin]: t + cooldown}, sleep: async ms => { slept.push(ms); t += ms; }});
 try { await transport.fetch(origin + '/v1/x'); return {slept, error: null}; } catch (error) { return {slept, error: error.message}; }
};

test('default 5 s cap: a persisted 60 s partner cooldown defers the job (old behaviour)', async () => {
 assert.deepEqual(await run(undefined, 60000), {slept: [], error: 'SHIELD_DEFERRED'});
});
test('local cap: the same 60 s cooldown is waited out and the request goes through', async () => {
 const out = await run(LOCAL_MAX_WAIT_MS, 60000);
 assert.equal(out.error, null); assert.equal(out.slept.length, 1); assert.ok(out.slept[0] >= 60000 && out.slept[0] <= 60100);
});
test('a cooldown longer than the local cap still defers, never waits unbounded', async () => {
 assert.deepEqual(await run(LOCAL_MAX_WAIT_MS, LOCAL_MAX_WAIT_MS + 5000), {slept: [], error: 'SHIELD_DEFERRED'});
});
