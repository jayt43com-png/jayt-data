import test from 'node:test';
import assert from 'node:assert/strict';
import {handle, PROBE_URL} from '../workers/jayt-offers-cron/worker.mjs';

const env = {OFFER_KEY: 'k'.repeat(40)};
const req = (path, key = env.OFFER_KEY) => new Request('https://w.workers.dev' + path, {headers: key ? {'x-jayt-key': key} : {}});

test('/probe: chi goi URL co dinh 3 lan, tra ma + thoi gian; thieu khoa thi 404', async () => {
 const seen = [];
 const f = async url => { seen.push(url); return new Response('{}', {status: 200, headers: {'cf-ray': 'abc'}}); };
 const r = await handle(req('/probe?u=https://evil.example'), env, f);
 const j = await r.json();
 assert.deepEqual(seen, [PROBE_URL, PROBE_URL, PROBE_URL]);
 assert.deepEqual(j.calls.map(c => c.status), [200, 200, 200]);
 assert.equal((await handle(req('/probe', ''), env, f)).status, 404);
 assert.equal(seen.length, 3);
});