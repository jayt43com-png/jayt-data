import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CLOUD_JOBS, runCloudJobs, recordCloudFailure} from '../lib/cloud-job-runtime.mjs';

const now = Date.parse('2026-01-01T00:00:00Z');
async function workspace(t) {
 const root = await mkdtemp(join(tmpdir(), 'cloud-edge-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 return root;
}
const handlers = fn => Object.fromEntries(CLOUD_JOBS.map(job => [job, () => fn(job)]));
const json = async file => JSON.parse(await readFile(file, 'utf8'));

test('phục hồi: kết quả đã hoàn tất -> giữ nguyên khi lỗi snapshot', async t => {
 const root = await workspace(t);
 const first = await runCloudJobs(handlers(() => ({status: 'PUBLISHED'})), {root, now});
 const error = Object.assign(new Error('fixture'), {cloudPhase: 'snapshot'});
 const result = await recordCloudFailure(error, {root, now: now + 1000});
 assert.deepEqual(result.jobs, first.jobs);
 assert.equal(result.reason, 'CLOUD_SNAPSHOT_FAILED');
 assert.deepEqual((await json(join(root, 'status.json'))).jobs, first.jobs);
});

test('phục hồi: thiếu trạng thái và kết quả -> tạo HELD cho mọi job', async t => {
 const root = await workspace(t);
 const result = await recordCloudFailure(Object.assign(new Error('fixture'), {cloudPhase: 'collection'}), {root, now});
 assert.equal(result.reason, 'CLOUD_COLLECTION_FAILED');
 for (const job of CLOUD_JOBS) {
  assert.deepEqual(result.jobs[job], {status: 'HELD', failed: true, consecutiveFailures: 1});
  assert.deepEqual(await json(join(root, 'results', job + '.json')), {status: 'HELD', reason: result.reason});
 }
});

test('phục hồi: kết quả có sẵn nhưng thiếu trạng thái -> giữ kết quả và lấp phần thiếu', async t => {
 const root = await workspace(t);
 await mkdir(join(root, 'results'));
 await writeFile(join(root, 'results', CLOUD_JOBS[0] + '.json'), JSON.stringify({status: 'READY_OFFLINE', marker: 'fixture'}));
 const result = await recordCloudFailure(new Error('fixture'), {root, now});
 assert.deepEqual(result.jobs[CLOUD_JOBS[0]], {status: 'READY_OFFLINE', failed: false, consecutiveFailures: 0});
 assert.equal((await json(join(root, 'results', CLOUD_JOBS[0] + '.json'))).marker, 'fixture');
 assert.equal(result.jobs[CLOUD_JOBS[1]].consecutiveFailures, 1);
});

test('phục hồi: trạng thái JSON hỏng -> từ chối thay vì ghi đè', async t => {
 const root = await workspace(t);
 await writeFile(join(root, 'status.json'), '{');
 await assert.rejects(recordCloudFailure(new Error('fixture'), {root, now}), /CLOUD_STATE_INVALID/);
 assert.equal(await readFile(join(root, 'status.json'), 'utf8'), '{');
});

test('hàng đợi: mọi job lỗi ở giới hạn bốn worker -> selector vẫn chạy sau các job khác', async t => {
 const root = await workspace(t);
 const seen = [];
 const result = await runCloudJobs(handlers(job => { seen.push(job); throw new Error('fixture'); }), {root, now, concurrency: 4});
 assert.deepEqual([...seen].sort(), [...CLOUD_JOBS].sort());
 assert.equal(seen.at(-1), 'deal-selector');
 assert.equal(result.status, 'HELD');
 for (const job of CLOUD_JOBS) assert.deepEqual(result.jobs[job], {status: 'HELD', consecutiveFailures: 1, failed: true});
});

test('hàng đợi: giới hạn sai -> từ chối trước khi gọi handler', async t => {
 const root = await workspace(t);
 let calls = 0;
 for (const concurrency of [0, 5, 1.5]) await assert.rejects(runCloudJobs(handlers(() => calls++), {root, now, concurrency}), /CLOUD_CONCURRENCY_INVALID/);
 assert.equal(calls, 0);
});

test('chuỗi lỗi: lần thứ hai -> tạo cảnh báo, lần thứ ba không ghi lại', async t => {
 const root = await workspace(t);
 const bad = handlers(() => ({status: 'HELD', reason: 'FIXTURE_FAILED'}));
 await runCloudJobs(bad, {root, now});
 const second = await runCloudJobs(bad, {root, now: now + 1000});
 assert.equal(second.jobs['deal-tiki'].consecutiveFailures, 2);
 const alert = await json(join(root, 'outbox', 'deal-tiki.json'));
 assert.equal(alert.consecutiveFailures, 2);
 const third = await runCloudJobs(bad, {root, now: now + 2000});
 assert.equal(third.jobs['deal-tiki'].consecutiveFailures, 3);
 assert.deepEqual(await json(join(root, 'outbox', 'deal-tiki.json')), alert);
});

test('chuỗi lỗi: thành công sau lỗi -> đặt lại bộ đếm', async t => {
 const root = await workspace(t);
 await runCloudJobs(handlers(() => ({status: 'HELD'})), {root, now});
 const result = await runCloudJobs(handlers(() => ({status: 'PUBLISHED'})), {root, now});
 assert.equal(result.status, 'READY');
 for (const job of CLOUD_JOBS) assert.deepEqual(result.jobs[job], {status: 'PUBLISHED', consecutiveFailures: 0, failed: false});
});

test('nguồn thiếu: đúng nguồn và lý do -> không tính lỗi; sai lý do -> HELD', async t => {
 const root = await workspace(t);
 const result = await runCloudJobs(handlers(job => job === 'venue-source'
  ? {status: 'NEEDS_DATA', reason: 'VENUE_SOURCE_MISSING'}
  : job === 'sale-source' ? {status: 'NEEDS_DATA', reason: 'VENUE_SOURCE_MISSING'} : {status: 'PUBLISHED'}), {root, now});
 assert.deepEqual(result.jobs['venue-source'], {status: 'NEEDS_DATA', consecutiveFailures: 0, failed: false});
 assert.deepEqual(result.jobs['sale-source'], {status: 'HELD', consecutiveFailures: 1, failed: true});
 assert.equal(result.status, 'HELD');
});

test('phục hồi: kết quả lỗi có sẵn -> giữ dữ liệu và đánh dấu lỗi', async t => {
 const root = await workspace(t);
 await mkdir(join(root, 'results'));
 const existing = {status: 'HELD', reason: 'FIXTURE_FAILED'};
 await writeFile(join(root, 'results', 'deal-tiki.json'), JSON.stringify(existing));
 const result = await recordCloudFailure(new Error('fixture'), {root, now});
 assert.deepEqual(result.jobs['deal-tiki'], {status: 'HELD', failed: true, consecutiveFailures: 0});
 assert.deepEqual(await json(join(root, 'results', 'deal-tiki.json')), existing);
 assert.equal(result.reason, 'CLOUD_SETUP_FAILED');
});
