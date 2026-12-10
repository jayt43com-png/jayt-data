import test from 'node:test'; import assert from 'node:assert/strict';
import {mkdtemp, readFile} from 'node:fs/promises'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
import {runCloudJobs, CLOUD_JOBS} from '../lib/cloud-job-runtime.mjs';
test('tran thoi gian: job qua han thanh HELD JOB_TIME_BUDGET, job khac van xong (10/12 M1)', async () => {
 const root = await mkdtemp(join(tmpdir(), 'cjb-'));
 const handlers = Object.fromEntries(CLOUD_JOBS.map(j => [j, async () => ({status: 'READY_OFFLINE'})]));
 handlers['coupon-shopee'] = () => new Promise(r => setTimeout(() => r({status: 'PUBLISHED'}), 5000).unref());
 const t0 = Date.now();
 await runCloudJobs(handlers, {root, budgets: {'coupon-shopee': 50}});
 assert.ok(Date.now() - t0 < 3000);
 const res = JSON.parse(await readFile(join(root, 'results', 'coupon-shopee.json'), 'utf8'));
 assert.deepEqual(res, {status: 'HELD', reason: 'JOB_TIME_BUDGET'});
 const st = JSON.parse(await readFile(join(root, 'results', 'deal-tiki.json'), 'utf8'));
 assert.equal(st.status, 'READY_OFFLINE');
});
