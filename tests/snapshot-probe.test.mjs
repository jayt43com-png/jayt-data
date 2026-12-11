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
test('probeLite: do qua canonical_deployment, seen200; khong co token thi khong seen200', async () => {
  const {probeLite} = await import('../scripts/snapshot-probe.mjs');
  const urls = [];
  const fetchImpl = async (u) => { urls.push(String(u)); if (/api\.cloudflare\.com/.test(u)) return {status: 200, json: async () => ({result: {canonical_deployment: {url: 'https://28c2fd1f.jayt43-web.pages.dev'}}})}; return {status: 200, text: async () => '{}'}; };
  const prev = process.env.CLOUDFLARE_API_TOKEN_V3; process.env.CLOUDFLARE_API_TOKEN_V3 = 'x';
  const r = await probeLite({fetchImpl, waitMs: 0});
  assert.equal(r.via, 'canonical'); assert.equal(r.seen200, true); assert.equal(r.calls.length, 3);
  assert.ok(urls.slice(1).every(u => u.startsWith('https://28c2fd1f.jayt43-web.pages.dev/studio-api/snapshot?part=lite')));
  const r2 = await probeLite({fetchImpl: async u => /api\.cloudflare/.test(u) ? {status: 200, json: async () => ({})} : {status: 403, text: async () => 'Forbidden'}, waitMs: 0});
  assert.equal(r2.seen200, false); assert.equal(r2.ok, true);
  if (prev === undefined) delete process.env.CLOUDFLARE_API_TOKEN_V3; else process.env.CLOUDFLARE_API_TOKEN_V3 = prev;
});
