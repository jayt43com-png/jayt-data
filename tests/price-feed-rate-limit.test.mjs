import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {runFeedJob, FEED_URL} from '../scripts/price-feed-job.mjs';
import {CLOUD_JOBS, runCloudJobs} from '../lib/cloud-job-runtime.mjs';
import {peakTransport} from '../lib/peak-sale-shield.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const at = Date.parse('2026-12-03T05:00:00Z');
const csv = await readFile(new URL('../test/fixtures/price-feed.csv', import.meta.url), 'utf8');

async function setup(t, replies, {execute = false, body = csv} = {}) {
 const root = await mkdtemp(join(tmpdir(), 'price-429-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const spidsFile = join(root, 'spids.json');
 await writeFile(spidsFile, '["201"]');
 let clock = at, calls = 0, cancelled = 0;
 const waits = [], writes = [], published = [];
 const sleep = async ms => { waits.push(ms); clock += ms; };
 const transport = peakTransport(async (url, options) => {
   assert.equal(url, FEED_URL); assert.equal(options.redirect, 'manual');
   const [status, retry] = replies[Math.min(calls++, replies.length - 1)];
   const headers = {'last-modified': new Date(at - 3600000).toUTCString()};
   if (retry !== undefined) headers['retry-after'] = retry;
   const response = new Response(status === 200 ? body : 'rate limited', {status, headers});
   if (status === 429) { const cancel = response.body.cancel.bind(response.body); response.body.cancel = async () => { cancelled++; await cancel(); }; }
   return response;
  }, {now: () => clock, sleep, budgetMs: 300000, timeoutMs: 10000});
 const result = () => runFeedJob({spidsFile, previousRows: 1, execute, historyDir: false}, {
  now: () => clock, sleep, fetchImpl: transport.fetch,
  query: async (sql, params) => { writes.push({sql, params}); return {results: []}; },
  beforePublish: feed => { published.push(feed); }
 });
 return {root, spidsFile, result, waits, writes, published, calls: () => calls, cancelled: () => cancelled};
}

for (const [name, header, expected] of [
 ['seconds', '60', 60000],
 ['HTTP date', new Date(at + 30000).toUTCString(), 30000],
 ['past HTTP date', new Date(at - 30000).toUTCString(), 1000],
 ['zero', '0', 1000],
 ['missing', undefined, 60000],
 ['invalid', 'invalid', 60000],
 ['negative', '-1', 60000],
 ['cap boundary', '120', 120000]
]) test(`Retry-After: ${name} then 200 -> waits exact safe window, keeps source timestamp`, async t => {
 const f = await setup(t, [[429, header], [200]]);
 const out = await f.result();
 assert.equal(out.status, 'DRY_RUN'); assert.ok(out.records > 0);
 assert.equal(out.observed_at, new Date(at - 3600000).toISOString());
 assert.deepEqual(f.waits, [expected]); assert.equal(f.calls(), 2); assert.equal(f.cancelled(), 1);
 assert.equal(f.writes.length, 0);
});

test('backoff: repeated missing header -> exponential waits stop at total budget', async t => {
 const f = await setup(t, [[429]]);
 const out = await f.result();
 assert.equal(out.status, 'HELD'); assert.equal(out.reason, 'FEED_RATE_LIMITED');
 assert.equal(out.http_status, 429); assert.deepEqual(f.waits, [60000, 120000]);
 assert.equal(f.calls(), 3); assert.equal(f.cancelled(), 3); assert.equal(f.writes.length, 0);
});

test('Retry-After: beyond cap -> no early retry and no writes', async t => {
 const f = await setup(t, [[429, '121'], [200]]);
 const out = await f.result();
 assert.equal(out.status, 'HELD'); assert.equal(out.reason, 'FEED_RATE_LIMITED');
 assert.deepEqual(f.waits, []); assert.equal(f.calls(), 1); assert.equal(f.cancelled(), 1);
 assert.equal(f.writes.length, 0);
});

test('Retry-After: overflowing seconds or long HTTP date -> no early request', async t => {
 for (const header of ['9'.repeat(400), new Date(at + 121000).toUTCString()]) {
  const f = await setup(t, [[429, header], [200]]);
  assert.equal((await f.result()).reason, 'FEED_RATE_LIMITED');
  assert.deepEqual(f.waits, []); assert.equal(f.calls(), 1);
 }
});

test('backoff: next requested window exceeds remaining budget -> no truncated wait', async t => {
 const f = await setup(t, [[429, '120'], [429, '61'], [200]]);
 assert.equal((await f.result()).reason, 'FEED_RATE_LIMITED');
 assert.deepEqual(f.waits, [120000]); assert.equal(f.calls(), 2);
});

test('backoff: zero Retry-After forever -> attempt cap prevents busy loop', async t => {
 const f = await setup(t, [[429, '0']]);
 assert.equal((await f.result()).status, 'HELD');
 assert.deepEqual(f.waits, [1000, 1000, 1000]); assert.equal(f.calls(), 4);
});

test('price job: temporary 429 after fail=1 -> publishes valid partial rows and clears HELD', async t => {
 const f = await setup(t, [[429, '1'], [200]], {execute: true, body: csv + '999,invalid,https://tiki.vn/mau-p999.html,0,0,https://example.test/image.jpg,,Sách\n'});
 const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => ({status: 'PUBLISHED'})]));
 handlers['price-job'] = async () => ({status: 'HELD', reason: 'FEED_HTTP_FAILED'});
 await runCloudJobs(handlers, {root: f.root, now: at});
 handlers['price-job'] = f.result;
 const result = await runCloudJobs(handlers, {root: f.root, now: at + 1000});
 assert.equal(result.jobs['price-job'].status, 'PUBLISHED');
 assert.equal(result.jobs['price-job'].consecutiveFailures, 0);
 assert.equal(result.jobs['price-job'].failed, false);
 assert.deepEqual(f.waits, [1000]); assert.equal(f.published.length, 1);
 const out = JSON.parse(await readFile(join(f.root, 'results/price-job.json'), 'utf8'));
 assert.equal(out.held, 1); assert.equal(out.records, f.published[0].records.length);
 assert.ok(f.writes.some(row => row.sql.startsWith('INSERT INTO price_feed_runs')));
});

for (const [name, replies, body, reason] of [
 ['403', [[403]], csv, 'FEED_HTTP_FAILED'],
 ['empty', [[200]], 'sku,name,url,price,discount,image,desc,category\n', 'FEED_EMPTY'],
 ['500', [[500]], csv, 'FEED_HTTP_FAILED']
]) test(`fatal feed: ${name} -> stays HELD without publishing`, async t => {
 const f = await setup(t, replies, {execute: true, body});
 const out = await f.result();
 assert.equal(out.status, 'HELD'); assert.equal(out.reason, reason);
 assert.equal(f.calls(), 1); assert.equal(f.writes.length, 0); assert.equal(f.published.length, 0);
 assert.deepEqual(f.waits, []);
});

test('fatal CLI: 403, zero rows and job error -> nonzero exit with LEO_THANG', async t => {
 const f = await setup(t, [[403]]);
 for (const [status, body, file, reason] of [
  [403, '', f.spidsFile, 'FEED_HTTP_FAILED'],
  [200, 'sku,name,url,price,discount,image,desc,category\n', f.spidsFile, 'FEED_EMPTY'],
  [200, '', join(f.root, 'missing.json'), 'FEED_JOB_FAILED']
 ]) {
  const preload = 'globalThis.fetch = async () => new Response(' + JSON.stringify(body) + ', {status: ' + status + ', headers: {"last-modified": new Date(Date.now()-3600000).toUTCString()}});';
  const child = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), 'scripts/price-feed-job.mjs', '--spids', file, '--previous-rows', '1'], {encoding: 'utf8', timeout: 10000});
  assert.equal(child.status, 1, child.stderr); assert.match(child.stderr, new RegExp('LEO_THANG ' + reason));
  assert.equal(JSON.parse(child.stdout).reason, reason);
 }
});
