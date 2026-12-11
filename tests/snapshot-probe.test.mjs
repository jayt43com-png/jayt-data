import test from 'node:test';
import assert from 'node:assert/strict';
import {probeViaWorker} from '../scripts/snapshot-probe.mjs';

test('probeViaWorker: co khoa thi do qua Worker; 5xx la hong; Worker loi thi khong tra goi cu', async () => {
 const mk = (status, calls) => async () => new Response(JSON.stringify({calls}), {status});
 assert.equal(await probeViaWorker({key: ''}), null);
 assert.equal((await probeViaWorker({key: 'k', fetchImpl: mk(200, [{status: 200, ms: 5}, {status: 200, ms: 4}, {status: 200, ms: 3}])})).ok, true);
 assert.equal((await probeViaWorker({key: 'k', fetchImpl: mk(200, [{status: 200, ms: 5}, {status: 503, ms: 4}])})).ok, false);
 const down = await probeViaWorker({key: 'k', fetchImpl: mk(404, [])});
 assert.equal(down.ok, true); assert.equal(down.unavailable, 404);
});