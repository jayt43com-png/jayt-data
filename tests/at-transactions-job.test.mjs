import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {collectTransactions, dayWindow, ENDPOINT} from '../lib/at-transactions.mjs';
import {buildTransactionsReport, runTransactionsJob, transactionsMarkdown} from '../scripts/at-transactions-job.mjs';
import {dailyFunnel} from '../scripts/daily-funnel.mjs';
import {JOBS, runFeedJobs} from '../scripts/feed-jobs.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('../fixtures/at-transactions.sample.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(fixture), day = fixture.day, now = Date.parse('2026-11-08T02:00:00Z');
const build = input => buildTransactionsReport(input, {now});
const orders = input => [...input.responses[1].body.data, ...input.responses[2].body.data.data];
const root = fileURLToPath(new URL('../', import.meta.url));
async function temporary(run) {
 const directory = await mkdtemp(join(root, '.tmp-at-transactions-'));
 try { await run(directory); }
 finally {
  assert.ok(resolve(directory).startsWith(resolve(root) + '\\') || resolve(directory).startsWith(resolve(root) + '/'));
  await rm(directory, {recursive: true, force: true});
 }
}

test('multipage replay, VN day boundary, retry, cancellation and exact totals', async () => {
 const report = await build(copy());
 assert.equal(report.source.complete, true);
 assert.equal(report.source.pages, 2); assert.equal(report.source.calls, 3);
 assert.equal(report.transactions.length, 5); assert.equal(report.contract, 'ASSUMED');
 assert.equal(report.status, 'NEEDS_DATA'); assert.equal(report.d1_writes, 0);
 assert.deepEqual(report.totals, {
  pending: {orders: 2, order_value_minor: 70000000, commission_minor: 700000},
  approved: {orders: 2, order_value_minor: 50000000, commission_minor: 523450},
  cancelled: {orders: 1, order_value_minor: 30000000, commission_minor: 300000}
 });
 assert.equal(report.reconciliation.matched_orders, 4); assert.equal(report.reconciliation.match_rate, 0.8);
 assert.deepEqual(report.reconciliation.unmatched_reasons, {AFF_SID_MISSING_OR_INVALID: 1});
 assert.equal(report.reconciliation.latency.mean_seconds, 4500);
 const phim = report.rows.find(row => row.src === 'phim');
 assert.equal(phim.approved.orders, 1); assert.equal(phim.go_clicks, 0);
 assert.equal(phim.latency.mean_seconds, 3600);
 assert.equal(report.rows.find(row => row.src === 'sach').cancelled.orders, 1);
 const markdown = transactionsMarkdown(report);
 assert.match(markdown, /GIẢ ĐỊNH/); assert.match(markdown, /80\.00%/); assert.match(markdown, /\| Hủy \| 1 \| 300000 \| 3000 \|/);
});

test('output whitelist removes personal fields, nested data, arbitrary UTM and raw order ids', async () => {
 const input = copy();
 input.click_events[0].utm_source = 'TEST_SOURCE_MUST_DROP';
 input.click_events[0].utm_content = 'TEST_POST_MUST_DROP';
 orders(input)[1].aff_sid = 'TEST_EMAIL_MUST_DROP';
 const report = await build(input), text = JSON.stringify(report) + transactionsMarkdown(report);
 assert.doesNotMatch(text, /TEST_|buyer_name|phone|address|recipient|reason_rejected|"ip"|"email"|"order_id"/);
 const expected = ['order_hash', 'merchant', 'campaign_id', 'status', 'order_value_minor', 'commission_minor', 'aff_sid', 'transaction_time'].sort();
 for (const row of report.transactions) {
  assert.deepEqual(Object.keys(row).sort(), expected);
  assert.match(row.order_hash, /^[a-f0-9]{64}$/);
 }
 assert.deepEqual((await build(copy())).transactions.map(row => row.order_hash),
  (await build(copy())).transactions.map(row => row.order_hash));
});

test('V2-227 consumes aggregates without multiplying money or duplicating src groups', async () => {
 const report = await build(copy());
 const funnel = await dailyFunnel(report.funnel_input, day);
 assert.equal(funnel.rows.reduce((sum, row) => sum + (row.orders ?? 0), 0), 5);
 assert.equal(funnel.rows.reduce((sum, row) => sum + (row.confirmed_orders ?? 0), 0), 2);
 assert.equal(funnel.rows.reduce((sum, row) => sum + (row.commission_vnd ?? 0), 0), 15234.5);
 assert.equal(funnel.rows.reduce((sum, row) => sum + (row.confirmed_commission_vnd ?? 0), 0), 5234.5);
 const input = copy(), row = structuredClone(input.click_events[1]);
 row.aff_sid = 'jt-55555555555555555555555555555555'; row.src = 'caphe';
 input.click_events.push(row);
 orders(input)[4].merchant = 'lazada'; orders(input)[4].aff_sid = row.aff_sid;
 const combined = await build(input);
 const joined = await dailyFunnel(combined.funnel_input, day);
 assert.equal(joined.rows.reduce((sum, item) => sum + (item.orders ?? 0), 0), 5);
 assert.equal(joined.rows.find(item => item.merchant === 'lazada').orders, 2);
});

test('no input or no clicks remains NEEDS_DATA and never claims a measured zero match rate', async () => {
 const empty = await buildTransactionsReport({}, {day, now});
 assert.equal(empty.totals, null); assert.equal(empty.reconciliation, null);
 assert.equal(empty.source.complete, false); assert.equal(empty.needs_data.length, 3);
 const input = copy(); delete input.click_events;
 const report = await build(input);
 assert.equal(report.reconciliation.match_rate, null);
 assert.equal(report.reconciliation.unmatched_reasons.CLICK_DATA_MISSING, 5);
 assert.ok(report.rows.every(row => row.go_clicks === null));
});

test('duplicate click export is deduplicated, conflicting aff_sid is never attributed', async () => {
 const input = copy(); input.click_events.push(structuredClone(input.click_events[1]));
 let report = await build(input);
 assert.equal(report.rows.find(row => row.src === 'sukien').go_clicks, 1);
 input.click_events.at(-1).src = 'caphe';
 report = await build(input);
 assert.equal(report.reconciliation.unmatched_reasons.AFF_SID_AMBIGUOUS, 1);
 assert.equal(report.reconciliation.matched_orders, 3);
});

test('merchant mismatch, future click and unsuccessful redirect are not matched', async () => {
 const input = copy();
 input.click_events[0].merchant = 'lazada';
 input.click_events[1].created_at = '2026-11-07T03:00:00Z';
 input.click_events[2].redirected = false;
 const report = await build(input);
 assert.deepEqual(report.reconciliation.unmatched_reasons, {
  MERCHANT_MISMATCH: 1, CLICK_AFTER_ORDER: 1, CLICK_NOT_FOUND: 1, AFF_SID_MISSING_OR_INVALID: 1
 });
 assert.equal(report.reconciliation.matched_orders, 1);
});

test('unknown units, ambiguous line items, invalid timestamps and status are rejected', async () => {
 const changes = [row => { row.currency = undefined; }, row => { row.commission = -1; },
  row => { row.commission = '0.001'; }, row => { row.status = 'toString'; }, row => { row.status = '1'; },
  row => { row.transaction_time = '2026-11-07T02:00:00'; }, row => { row.transaction_time = '2026-11-07T17:00:00Z'; },
  row => { row.campaign_id = ['123']; }];
 for (const change of changes) {
  const input = copy(); change(orders(input)[0]); await assert.rejects(build(input), /^Error: AT_/);
 }
 const conflict = copy();
 conflict.responses[2].body.data.data.push({...orders(conflict)[0], commission: 999});
 await assert.rejects(build(conflict), /AT_ORDER_CONFLICT/);
});

test('pages cannot change totals, repeat, stop early or exceed caps', async () => {
 const incomplete = copy(); incomplete.responses[2].body.data.count = 6;
 await assert.rejects(build(incomplete), /AT_COUNT_CHANGED/);
 const emptyPage = copy(); emptyPage.responses[2].body.data.data = [];
 await assert.rejects(build(emptyPage), /AT_INCOMPLETE/);
 const repeated = copy(); repeated.responses[2].body.data.data = repeated.responses[1].body.data;
 await assert.rejects(build(repeated), /AT_REPEATED_PAGE/);
 const wrongPage = copy(); wrongPage.responses[2].body.data.page = 3;
 await assert.rejects(build(wrongPage), /AT_PAGE_INVALID/);
 const huge = copy(); huge.responses[1].body.total_page = 201;
 await assert.rejects(build(huge), /AT_PAGE_INVALID/);
});

test('host request uses exact daily window and bounded retries, without any credentials', async () => {
 let calls = 0;
 const sleeps = [];
 const result = await collectTransactions({day, sleep: async ms => sleeps.push(ms), request: async options => {
  calls++;
  assert.deepEqual(options, {endpoint: ENDPOINT, ...dayWindow(day), page: 1, limit: 50, timeout_ms: 10000});
  if (calls < 3) return {status: 503};
  return {status: 200, headers: {'content-type': 'application/json'}, body: {data: [], count: 0, page: 1, total_page: 0}};
 }});
 assert.equal(result.calls, 3); assert.deepEqual(sleeps, [250, 500]);
 assert.deepEqual(dayWindow(day), {since: '2026-11-06T17:00:00.000Z', until: '2026-11-07T16:59:59.999Z'});
 calls = 0;
 await assert.rejects(collectTransactions({day, sleep: async () => {}, request: async () => { calls++; throw Error('TEST_SECRET'); }}), /AT_RETRY_EXHAUSTED/);
 assert.equal(calls, 3);
 calls = 0;
 await assert.rejects(collectTransactions({day, request: async () => { calls++; return {status: 403}; }}), /AT_HTTP_FAILED/);
 assert.equal(calls, 1);
});

test('daily runner is idempotent, missing input can recover and fixture cannot suppress real input', async () => temporary(async directory => {
 const options = {day, now, outputDir: join(directory, 'reports'), statusFile: join(directory, 'status.json')};
 const missing = await runTransactionsJob({...options, input: {}});
 assert.equal(missing.last_complete_day, null);
 const first = await runTransactionsJob({...options, input: copy()});
 assert.equal(first.last_complete_day, day);
 const second = await runTransactionsJob({...options, input: copy()});
 assert.equal(second.skipped, 'ALREADY_RAN_TODAY');
 const real = copy(); real.fixtureOnly = false;
 assert.equal((await runTransactionsJob({...options, input: real})).skipped, undefined);
 const report = JSON.parse(await readFile(first.report_json, 'utf8'));
 assert.equal(report.d1_writes, 0); assert.equal(report.status, 'NEEDS_DATA');
}));

test('feed-jobs opt-in retains other jobs and runs transactions only once per VN day', async () => temporary(async directory => {
 const inputFile = join(directory, 'input.json');
 await writeFile(inputFile, JSON.stringify({fixtureOnly: true, atTransactions: copy()}));
 const options = {inputFile, now, jobs: ['at-transactions'], statusFile: join(directory, 'feed.json'),
  logFile: join(directory, 'feed.log'), evidenceDir: join(directory, 'evidence')};
 const first = await runFeedJobs(options);
 assert.equal(first.internal_jobs.at_transactions.day, day);
 // Partner jobs can grow; opt-in must preserve every configured base job.
 assert.deepEqual(first.sources.filter(row => row.job !== 'at-transactions').map(row => row.job), JOBS);
 assert.ok(first.sources.filter(row => JOBS.includes(row.job)).every(row => row.status === 'DISABLED'));
 assert.equal(first.sources.filter(row => row.job === 'at-transactions').length, 1);
 assert.equal((await runFeedJobs(options)).internal_jobs.at_transactions.skipped, 'ALREADY_RAN_TODAY');
 assert.doesNotMatch(await readFile(options.logFile, 'utf8'), /commission|aff_sid|order_hash|TEST_/);
 const nextDay = await runFeedJobs({...options, now: now + 86400000});
 assert.equal(nextDay.internal_jobs.at_transactions.day, '2026-11-08');
}));

test('CLI defaults to dry-run and rejects execution flags with fixed errors', async () => temporary(async directory => {
 const script = fileURLToPath(new URL('../scripts/at-transactions-job.mjs', import.meta.url));
 const result = spawnSync(process.execPath, [script, '--input', fileURLToPath(new URL('../fixtures/at-transactions.sample.json', import.meta.url)),
  '--output-dir', join(directory, 'reports'), '--status-file', join(directory, 'status.json')], {encoding: 'utf8'});
 assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).mode, 'DRY_RUN');
 const failure = spawnSync(process.execPath, [script, '--execute', 'TEST_SECRET'], {encoding: 'utf8'});
 assert.equal(failure.status, 1); assert.equal(failure.stderr.trim(), 'AT_TRANSACTIONS_JOB_FAILED');
}));
