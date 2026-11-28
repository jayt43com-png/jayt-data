import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, mkdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {CLOUD_JOBS, runCloudJobs, recordCloudFailure, runLive, publicationGate as strictPublicationGate} from '../scripts/cloud-feed-jobs.mjs';
import {runLiveCommand} from '../scripts/cloud-feed-live-command.mjs';
// Existing small writer fixtures isolate their own baseline rules from the cloud feed floor.
const publicationGate = (feed, options) => strictPublicationGate(feed, {minimumRecords: 1, wait: async () => {}, ...options});
import {runDealJob, verifyTikiDeals} from '../scripts/deal-feed-job.mjs';
import {dealRows, observedAt, publisherId} from './fixtures/local-delta-sync.mjs';

for (const name of ['runCloudJobs', 'recordCloudFailure']) test(`nối runtime: ${name} -> được điểm vào workflow gọi ngoài tệp định nghĩa`, async () => {
 const runtime = await import('../lib/cloud-job-runtime.mjs');
 const entry = await import('../scripts/cloud-feed-jobs.mjs');
 assert.equal(entry[name], runtime[name]);
 const caller = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 assert.ok(caller.includes('await ' + name + '('));
 assert.ok(!caller.includes('function ' + name + '('));
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.ok(workflow.includes('node scripts/cloud-feed-jobs.mjs --live'));
});

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
test('nối runLive: workflow -> CLI -> nơi gọi ngoài tệp định nghĩa', async () => {
 const entry = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 const command = await readFile(new URL('../scripts/cloud-feed-live-command.mjs', import.meta.url), 'utf8');
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.ok(workflow.includes('node scripts/cloud-feed-jobs.mjs --live'));
 assert.ok(entry.includes("import {runLiveCommand} from './cloud-feed-live-command.mjs'"));
 assert.ok(entry.includes("await runLiveCommand({peakLight: process.argv.includes('--peak-light'), local: process.argv.includes('--local')}, runLive)"));
 assert.ok(!command.includes("from './cloud-feed-jobs.mjs'"));
 assert.ok(command.includes('await runLive(options)'));
 assert.ok(!command.includes('function runLive('));
 const {runLiveCommand} = await import('../scripts/cloud-feed-live-command.mjs');
 await assert.rejects(runLiveCommand({env: {}}, runLive), /CLOUD_SECRET_MISSING/);
});

test('lệnh live: đủ runner -> giữ nguyên tùy chọn và kết quả công bố', async () => {
 const options = {peakLight: true, local: false};
 const expected = {status: 'READY', publication: 'PUBLISHED'};
 let calls = 0;
 assert.equal(await runLiveCommand(options, async received => {
  calls++; assert.equal(received, options); return expected;
 }), expected);
 assert.equal(calls, 1);
});

test('lệnh live: cổng giữ -> không đổi HELD thành thành công', async () => {
 const expected = {status: 'HELD', publication: 'HELD', reason: 'CLOUD_TRUTH_GUARD_HELD'};
 assert.equal(await runLiveCommand({}, async () => expected), expected);
 assert.equal(expected.status, 'HELD');
 assert.equal(expected.reason, 'CLOUD_TRUTH_GUARD_HELD');
});

test('lệnh live: lỗi runner và thiếu runner -> lỗi truyền tới CLI', async () => {
 const error = Error('FIXTURE_SOURCE_DOWN');
 await assert.rejects(runLiveCommand({}, async () => { throw error; }), value => value === error);
 await assert.rejects(runLiveCommand({}), TypeError);
});

test('CLI: fixture không mạng -> thoát 0, không unsettled top-level await', {timeout: 185000}, () => workspace(async root => {
 const env = {...process.env, V2_371_FIXTURE_ROOT: join(root, 'state/cloud-fixtures'),
  NODE_OPTIONS: '--import=' + new URL('./fixtures/v2-371/no-network.mjs', import.meta.url).href};
 delete env.NODE_TEST_CONTEXT;
 const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url)), '--fixtures'], {
  encoding: 'utf8', timeout: 180000, // Real SQLite writers need headroom under full-suite contention.
  env
 });
 assert.ifError(result.error);
 const log = await readFile(join(root, 'state/cloud-fixtures/jobs.log'), 'utf8');
 assert.equal(result.status, 0, (result.stdout + result.stderr + log).slice(-6500));
 assert.doesNotMatch(result.stdout + result.stderr + log, /unsettled top-level await/i);
 assert.doesNotMatch(log, /REAL_NETWORK_FORBIDDEN/);
 assert.match(log, /(?:#|ℹ) tests [1-9]\d*/);
 assert.match(log, /^ok \d+ - four existing writers reach the gate(?![^\n]*# SKIP)[^\n]*$/m);
 assert.match(log, /^ok \d+ - restart restores failure streak(?![^\n]*# SKIP)[^\n]*$/m);
 assert.equal((await read(root, 'state/cloud-fixtures/status.json')).exitCode, 0);
}));

test('CLI: live thiếu bí mật -> thoát 1, ghi lỗi thay vì exit 13', () => workspace(async root => {
 const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url)), '--live'], {
  cwd: root, encoding: 'utf8', timeout: 15000,
  env: {...process.env, ACCESSTRADE_API_TOKEN: '', CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '',
   NODE_OPTIONS: '--import=' + new URL('./fixtures/v2-371/no-network.mjs', import.meta.url).href}
 });
 assert.ifError(result.error);
 assert.equal(result.status, 1, result.stderr);
 assert.match(result.stderr, /CLOUD_FEED_JOBS_HELD/);
 assert.doesNotMatch(result.stderr, /unsettled top-level await/i);
 assert.equal((await read(root, 'state/cloud/status.json')).reason, 'CLOUD_SETUP_FAILED');
}));
const now = Date.parse(observedAt) + 3600000;
async function workspace(run) {
 const root = await mkdtemp(new URL('../.tmp-runtime-', import.meta.url));
 try { await run(root); } finally { await rm(root, {recursive: true, force: true}); }
}
const handlers = value => Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => value(job)]));
const read = (root, path) => readFile(join(root, path), 'utf8').then(JSON.parse);

test('lỗi lượt sau: đã công bố -> giữ kết quả và bộ đếm', () => workspace(async root => {
 const first = await runCloudJobs(handlers(() => ({status: 'PUBLISHED', records: 12})), {root, now});
 const before = await readFile(join(root, 'results/deal-tiki.json'), 'utf8');
 const result = await recordCloudFailure(Error('CLOUD_SECRET_MISSING'), {root, now: now + 1});
 assert.deepEqual(result.jobs, first.jobs);
 assert.equal(result.reason, 'CLOUD_SETUP_FAILED');
 assert.equal(await readFile(join(root, 'results/deal-tiki.json'), 'utf8'), before);
}));

test('lỗi lượt sau: chưa có kết quả -> giữ tất cả job với lý do thiết lập', () => workspace(async root => {
 const result = await recordCloudFailure(Error('CLOUD_SECRET_MISSING'), {root, now});
 for (const job of CLOUD_JOBS) {
  assert.equal(result.jobs[job].consecutiveFailures, 1);
  assert.equal((await read(root, 'results/' + job + '.json')).reason, 'CLOUD_SETUP_FAILED');
 }
}));

test('lỗi lượt sau: mất status nhưng có kết quả -> phục hồi trạng thái công bố', () => workspace(async root => {
 await mkdir(join(root, 'results'));
 await writeFile(join(root, 'results/deal-tiki.json'), JSON.stringify({status: 'PUBLISHED', records: 12}));
 const result = await recordCloudFailure(Error('CLOUD_SECRET_MISSING'), {root, now});
 assert.equal(result.jobs['deal-tiki'].status, 'PUBLISHED');
 assert.equal(result.jobs['deal-tiki'].failed, false);
 assert.equal((await read(root, 'results/deal-tiki.json')).records, 12);
}));

for (const phase of ['snapshot', 'collection']) test(`lỗi lượt sau: toàn bộ job xong rồi ${phase} lỗi -> không gán lỗi thiết lập`, () => workspace(async root => {
 const first = await runCloudJobs(handlers(() => ({status: 'PUBLISHED'})), {root, now});
 const error = Error('COPY_GATE_FAILED'); error.cloudPhase = phase;
 const result = await recordCloudFailure(error, {root, now});
 assert.equal(result.reason, phase === 'snapshot' ? 'CLOUD_SNAPSHOT_FAILED' : 'CLOUD_COLLECTION_FAILED');
 assert.equal(result.last_error.error_code, 'COPY_GATE_FAILED');
 assert.deepEqual(result.jobs, first.jobs);
 assert.ok(!(await readFile(join(root, 'jobs.log'), 'utf8')).includes('CLOUD_SETUP_FAILED'));
}));

for (const concurrency of [1, 3, 4]) test(`hàng đợi: trần ${concurrency} -> đủ job và selector chạy sau writer`, () => workspace(async root => {
 let active = 0, peak = 0;
 const completed = new Set();
 const result = await runCloudJobs(Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => {
  active++; peak = Math.max(peak, active);
  if (job === 'deal-selector') {
   assert.equal(completed.size, CLOUD_JOBS.length - 1);
   assert.equal((await read(root, 'results/deal-tiki.json')).status, 'PUBLISHED');
  }
  await new Promise(resolve => setTimeout(resolve, 2));
  active--; completed.add(job); return {status: 'PUBLISHED'};
 }])), {root, now, concurrency});
 assert.equal(peak, concurrency); assert.equal(active, 0);
 assert.equal(result.status, 'READY');
 assert.deepEqual(Object.keys(result.jobs), CLOUD_JOBS);
 assert.deepEqual((await read(root, 'status.json')).jobs, result.jobs);
}));

test('hàng đợi: trần không hợp lệ và toàn bộ nguồn lỗi -> từ chối cấu hình, vẫn xử lý đủ job', () => workspace(async root => {
 for (const concurrency of [0, 5, 1.5]) await assert.rejects(runCloudJobs({}, {root, concurrency}), /CONCURRENCY_INVALID/);
 const result = await runCloudJobs(handlers(() => { throw Error('FIXTURE_SOURCE_DOWN'); }), {root, now});
 assert.deepEqual(Object.keys(result.jobs), CLOUD_JOBS);
 for (const job of CLOUD_JOBS) {
  assert.equal(result.jobs[job].consecutiveFailures, 1);
  assert.equal((await read(root, 'results/' + job + '.json')).error_code, 'FIXTURE_SOURCE_DOWN');
 }
}));

const records = dealRows(20).map(row => ({...row, observed_at: observedAt}));
const feed = rows => ({records: rows, guard: {status: 'AVAILABLE'}, total_rows: rows.length});
const transport = calls => ({async get(url) {
 calls.push(url);
 const parsed = new URL(url);
 if (parsed.hostname === 'go.isclix.com') {
  const target = new URL(parsed.searchParams.get('url')); target.searchParams.set('af_siteid', publisherId);
  return {status: 302, headers: {location: target.href}};
 }
 return {status: 200, page_check: 'URL_REACHED'};
}});
test('kiểm link: còn ngân sách -> mọi link có bằng chứng tới sàn', async () => {
 const calls = [];
 const result = await publicationGate(feed(records), {now, clock: () => 1, budgetMs: 1, http: transport(calls)});
 assert.equal(result.redirectChecked, records.length);
 assert.equal(calls.length, records.length * 2);
});
test('kiểm link: thiếu guard -> không gửi yêu cầu', async () => {
 const calls = [];
 await assert.rejects(publicationGate({...feed(records), guard: undefined}, {now, http: transport(calls)}), /TRUTH_GUARD_HELD/);
 assert.equal(calls.length, 0);
});
test('kiểm link: hết ngân sách đúng ranh giới -> giữ cả feed', async () => {
 const calls = []; let ticks = 0;
 await assert.rejects(publicationGate(feed(records), {now, clock: () => ticks++, budgetMs: 1, http: transport(calls)}), /CHECK_BUDGET_HELD/);
 assert.equal(calls.length, 0);
});
test('kiểm link: hàng đợi lớn với link trùng -> tái dùng cùng bằng chứng, không bỏ bản ghi', async () => {
 const calls = [], rows = Array.from({length: 829}, () => ({...records[0]}));
 const result = await publicationGate(feed(rows), {now, http: transport(calls)});
 assert.equal(calls.length, 2); assert.equal(result.redirectChecked, rows.length);
 assert.ok(result.snapshotLinks.every(row => row.redirect_report.results[0].status === 'PASS'));
});

const tikiRows = count => dealRows(count).map((row, index) => ({...row, domain: 'tiki.vn', product_id: String(100000 + index),
 aff_link: row.aff_link.replace('6259155740535091857', '4348614231480407268')
  .replace(/cellphones\.com\.vn%2Foffline-fixture-\d+\.html/, 'tiki.vn%2Ffixture-p' + (100000 + index) + '.html%3Fspid%3D201')}));
for (const [count, failure] of [[35, false], [35, true], [0, false], [1, false]]) {
 test(`kiểm giá Tiki: ${count} món, nguồn lỗi ${failure} -> trần sáu và giữ giới hạn 30`, async () => {
  let active = 0, peak = 0;
  const rows = tikiRows(count).map(row => ({product_id: row.product_id, affiliate_url: row.aff_link, price_vnd: 350000, listing_price_vnd: 1000000}));
  const input = {records: rows, held: []};
  const result = await verifyTikiDeals(input, {now: () => now, fetchImpl: async url => {
   active++; peak = Math.max(active, peak);
   await new Promise(resolve => setTimeout(resolve, 1)); active--;
   if (failure) return new Response('', {status: 503});
   return new Response(JSON.stringify({id: Number(new URL(url).pathname.split('/').pop()), price: 350000,
    current_seller: {product_id: '201', price: 350000}, inventory_status: 'available'}),
   {headers: {'content-type': 'application/json', date: new Date(now).toUTCString()}});
  }});
  assert.equal(peak, Math.min(count, 6)); assert.equal(active, 0);
  assert.equal(result.checked, Math.min(count, 30));
  assert.equal(result.held, failure ? Math.min(count, 30) : 0);
  assert.equal(input.records.length, count - result.held);
 });
}

for (const code of ['CLOUD_AFFILIATE_REDIRECT_HELD', 'CLOUD_AFFILIATE_CHECK_BUDGET_HELD', 'CLOUD_TRUTH_GUARD_HELD', 'CLOUD_HONESTY_GATE_HELD']) {
 test(`lý do Tiki: ${code} -> giữ mã cổng và không ghi D1`, () => workspace(async root => {
  let writes = 0;
  const result = await runDealJob({domain: 'tiki.vn', execute: true, historyDir: false,
   pagesOverride: [{rows: tikiRows(1), evidence: {observed_at: observedAt}}]}, {
   now: () => now, stateDir: root, env: {}, sourceMedian: 2,
   // A held source may measure retained rows, but must never write them.
   query: async sql => { if (/^SELECT COUNT/.test(sql)) return {results: [{retained_records: 0}]}; writes++; throw Error('UNEXPECTED_D1'); },
   fetchImpl: async () => new Response(JSON.stringify({id: 100000, price: 350000, current_seller: {product_id: '201', price: 350000}, inventory_status: 'available'}),
    {headers: {'content-type': 'application/json', date: new Date(now).toUTCString()}}),
   beforePublish: async () => { throw Error(code); }
  });
  assert.equal(result.reason, code); assert.equal(result.status, 'HELD'); assert.equal(writes, 0);
 }));
}
