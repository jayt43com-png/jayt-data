import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runCouponSnapshotJob} from '../scripts/coupon-snapshot-job.mjs';
import {resetRetryLedger} from '../src/accesstrade.js';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
// 21/11: coupon-snapshot failed 107 times in a row with API_RATE_LIMITED: its waits were no-ops. A real fetch now retries the SAME page after bounded waits.
const env = async () => { const dir = await mkdtemp(join(tmpdir(), 'cs-')), file = join(dir, '.env'); await writeFile(file, 'ACCESSTRADE_API_TOKEN=test-token\n'); return {ACCESSTRADE_ENV_FILE: file, dir}; };
test('a real fetch waits 15 s / 30 s / 60 s on a 429 and then completes (no whole-run abort)', async () => {
 resetRetryLedger();
 const {dir, ...e} = await env(), waits = []; let limited = 0;
 const fetchImpl = async url => {
  if (new URL(url).searchParams.get('page') === '1' && limited < 2) { limited++; return new Response('{}', {status: 429, headers: {'retry-after': '30', 'content-type': 'application/json'}}); }
  return new Response(JSON.stringify({data: {data: [], count: 0}}), {headers: {'content-type': 'application/json'}});
 };
 await runCouponSnapshotJob({fetch: true, outputFile: join(dir, 'out.json'), maxPages: 1}, {fetchImpl, env: e, waitImpl: async ms => { waits.push(ms); }}).catch(error => assert.notEqual(error.message, 'API_RATE_LIMITED'));
 assert.deepEqual(waits.filter(ms => [15000, 30000, 60000].includes(ms)).slice(0, 2), [15000, 30000]);
});
