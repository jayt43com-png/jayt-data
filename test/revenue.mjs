import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {argumentsFor, collectRevenue, parseTransaction, revenueWindow, runRevenueJob, transactionEnvelope} from '../scripts/revenue-job.mjs';

// Row fields are synthetic candidates; only the empty envelope is confirmed live.
const START = Date.parse('2026-11-01T10:00:00Z');
function row(id = '1', overrides = {}) {
 return {id, order_id: 'order-' + id, merchant: 'sample-shop', campaign_id: 'sample-campaign',
  transaction_time: '2026-10-31T18:00:00Z', order_value: '100000.10', commission: '1500.25',
  currency: 'VND', status: 'pending', ...overrides};
}

export async function testRevenue() {
 const sqlite = new DatabaseSync(':memory:');
 sqlite.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
 const directory = await mkdtemp(new URL('../.tmp-revenue-', import.meta.url));
 const envFile = directory + '/credential.env', token = randomUUID();
 const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: randomUUID(), CLOUDFLARE_API_TOKEN_V3: randomUUID()};
 await writeFile(envFile, ['ACCESSTRADE', 'API', 'TOKEN'].join('_') + '=' + token + '\n');
 let clock = START, sourceCalls = 0, writes = 0, failStage = false, failCommit = false;
 let pages = [{data: [row('1'), row('2'), row('3', {merchant: 'another-shop', status: '0'}),
  row('4', {transaction_time: '2026-10-31T16:59:59Z', campaign_id: 'other-campaign'})], count: 4}];
 let status = 200, contentType = 'application/json', rawBody, transportFailure = false;
 let rateLimits = [], retryTrace = [];
 const window = revenueWindow(START);
 const daily = () => sqlite.prepare('SELECT * FROM revenue_daily ORDER BY day, merchant, campaign_id, status').all();
 const transport = async (url, request) => {
  if (url.startsWith('https://api.cloudflare.com/')) {
   assert.equal(request.headers.Authorization, 'Bearer ' + env.CLOUDFLARE_API_TOKEN_V3);
   const {sql, params} = JSON.parse(request.body);
   if (!sql.startsWith('SELECT')) writes++;
   if (failStage && sql.startsWith('INSERT INTO revenue_stage')) throw Error(token);
   if (failCommit && sql.startsWith('INSERT INTO revenue_runs')) {
    // A corrupt staged aggregate fails AFTER the trigger's DELETE; SQLite
    // must roll the entire statement back, preserving all old daily groups.
    const stage = sqlite.prepare('SELECT payload FROM revenue_stage WHERE run_id = ?').get(params[0]);
    const rows = JSON.parse(stage.payload); rows[0].commission_minor = -1;
    sqlite.prepare('UPDATE revenue_stage SET payload = ? WHERE run_id = ?').run(JSON.stringify(rows), params[0]);
   }
   const statement = sqlite.prepare(sql);
   const result = statement.columns().length ? {success: true, results: statement.all(...params)}
    : {success: true, results: [], meta: statement.run(...params)};
   return {status: 200, async json() { return {success: true, result: [result]}; }};
  }
  sourceCalls++;
  const endpoint = new URL(url);
  assert.equal(endpoint.origin, 'https://api.accesstrade.vn');
  assert.equal(endpoint.pathname, '/v1/transactions');
  assert.equal(endpoint.searchParams.get('limit'), '50');
  assert.equal(endpoint.searchParams.get('since'), window.since);
  assert.equal(endpoint.searchParams.get('until'), window.until);
  assert.equal(request.method, 'GET'); assert.equal(request.redirect, 'manual');
  assert.equal(request.headers.Authorization, 'token ' + token);
  if (transportFailure) throw Error(token);
  const page = Number(endpoint.searchParams.get('page'));
  retryTrace.push(['page', page]);
  if (rateLimits.length && (rateLimits[0].page === undefined || rateLimits[0].page === page)) {
   const limited = rateLimits.shift();
   return new Response(JSON.stringify(limited.body), {status: 429,
    headers: {'Content-Type': 'application/json', ...limited.headers}});
  }
  const body = rawBody ?? JSON.stringify(pages[Number(endpoint.searchParams.get('page')) - 1]);
  assert.notEqual(body, undefined, 'Unexpected extra provider page');
  return new Response(body, {status, headers: {'Content-Type': contentType}});
 };
 const run = (execute = false) => {
  clock = START; retryTrace = [];
  return runRevenueJob({envFile, execute}, {env, fetchImpl: transport, now: () => clock++,
   sleep: async ms => { retryTrace.push(['wait', ms]); }});
 };
 try {
  assert.deepEqual(argumentsFor([]), {execute: false});
  assert.deepEqual(argumentsFor(['--dry-run']), {execute: false});
  assert.deepEqual(argumentsFor(['--execute']), {execute: true});
  for (const args of [['--token', token], ['--execute', '--dry-run'], ['--dry-run', '--dry-run']]) assert.throws(() => argumentsFor(args));
  assert.equal(window.from_day, '2026-10-26'); assert.equal(window.to_day, '2026-11-01');
  assert.equal(window.since, '2026-10-25T17:00:00.000Z');
  assert.equal(revenueWindow(Date.parse('2026-10-31T17:00:00Z')).to_day, '2026-11-01');
  const first = await run();
  assert.equal(first.status, 'DRY_RUN'); assert.equal(first.writes, 0); assert.equal(writes, 0);
  assert.equal(first.total_rows, 4); assert.equal(first.rows.length, 3);
  const group = first.rows.find(r => r.orders === 2);
  assert.equal(group.day, '2026-11-01'); assert.equal(group.order_value_vnd, 200000.2); assert.equal(group.commission_vnd, 3000.5);
  assert.ok(first.rows.some(r => r.day === '2026-10-31'));

  assert.equal((await run(true)).status, 'PUBLISHED');
  const original = daily(); assert.equal(original.length, 3);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM revenue_stage').get().n, 0);
  assert.ok(original.every(r => r.source_url === 'https://api.accesstrade.vn/v1/transactions' && r.observed_at > new Date(START).toISOString()));
  assert.equal((await run(true)).status, 'PUBLISHED'); assert.equal(daily().reduce((s, r) => s + r.orders, 0), 4, 'Rerun never adds twice');

  pages = [{data: [row('1', {status: 'approved'})], count: 1}];
  assert.equal((await run(true)).status, 'PUBLISHED');
  assert.equal(daily().length, 1); assert.equal(daily()[0].status, 'approved', 'Old status groups are replaced');
  const approved = daily();
  failStage = true; assert.equal((await run(true)).status, 'HELD'); assert.deepEqual(daily(), approved); failStage = false;
  failCommit = true; assert.equal((await run(true)).status, 'HELD'); assert.deepEqual(daily(), approved); failCommit = false;

  // Older days survive the rolling-window replacement, including empty scans.
  sqlite.prepare(`INSERT INTO revenue_daily (day, merchant, campaign_id, status, orders, order_value_minor,
   commission_minor, observed_at, source_url, run_id) VALUES ('2026-10-25', 'archive', 'archive', 'pending', 1, 100, 1, ?, ?, 'archive')`)
   .run(new Date(START).toISOString(), approved[0].source_url);
  for (const empty of [{total: 0, data: [], page: 1, total_page: 0},
   {total: 0, data: [], page: 1, total_page: 1}, {data: [], total: 0}]) {
   pages = [empty]; sourceCalls = 0;
   const emptyRun = await run(true);
   assert.equal(emptyRun.status, 'PUBLISHED'); assert.equal(emptyRun.total_rows, 0);
   assert.deepEqual(emptyRun.rows, []); assert.equal(emptyRun.pages, 1); assert.equal(sourceCalls, 1);
   const saved = sqlite.prepare('SELECT * FROM revenue_runs ORDER BY rowid DESC LIMIT 1').get();
   assert.equal(saved.total_orders, 0); assert.equal(saved.aggregate_rows, 0); assert.equal(saved.batches, 0);
   assert.equal(daily().length, 1); assert.equal(daily()[0].merchant, 'archive');
  }
  pages = [{total: 0, data: [], page: 1, total_page: 0}];
  rateLimits = [{body: {retry_after: 0}}];
  const recoveredEmpty = await run(true);
  assert.equal(recoveredEmpty.status, 'PUBLISHED'); assert.equal(recoveredEmpty.total_rows, 0);
  assert.deepEqual(retryTrace, [['page', 1], ['wait', 0], ['page', 1]]);

  const full = Array.from({length: 50}, (_, i) => row(String(i)));
  pages = [{total: 51, data: full, page: 1, total_page: 2},
   {total: 51, data: [full[49], row('50')], page: 2, total_page: 2}];
  sourceCalls = 0;
  const paged = await run(); assert.equal(paged.status, 'DRY_RUN'); assert.equal(paged.total_rows, 51);
  assert.equal(paged.duplicates, 1); assert.equal(sourceCalls, 2);
  // Retry the current page, preserving earlier rows and provider pagination.
  rateLimits = [{page: 2, body: {retry_after: 1.5}}, {page: 2, body: {retry_after: 3}}];
  const retriedPage = await run();
  assert.equal(retriedPage.status, 'DRY_RUN'); assert.equal(retriedPage.total_rows, 51);
  assert.equal(retriedPage.pages, 2); assert.equal(retriedPage.duplicates, 1);
  assert.deepEqual(retryTrace, [['page', 1], ['page', 2], ['wait', 1500], ['page', 2], ['wait', 3000], ['page', 2]]);
  pages[1] = {data: full, count: 51}; assert.equal((await run()).reason, 'REVENUE_REPEATED_PAGE');
  pages[1] = {data: [row('50')], count: 52}; assert.equal((await run()).reason, 'REVENUE_COUNT_CHANGED');
  pages = [{data: [row()], count: 2}]; assert.equal((await run()).reason, 'REVENUE_FETCH_INCOMPLETE');
  pages = [{data: full}];
  await assert.rejects(collectRevenue(token, {window, fetchImpl: transport, now: () => START, maxPages: 1}), /REVENUE_FETCH_INCOMPLETE/);
  pages = [{data: [row(), row('1', {commission: '99'})]}]; assert.equal((await run()).reason, 'REVENUE_DUPLICATE_CONFLICT');
  pages = [{data: [row(), row('2', {order_id: 'order-1'})]}]; assert.equal((await run()).reason, 'REVENUE_ORDER_AMBIGUOUS');
  pages = [{total: 2, data: [row('1')], page: 1, total_page: 2},
   {total: 2, data: [row('2')], page: 2, total_page: 2}];
  const shortPages = await run(); assert.equal(shortPages.status, 'DRY_RUN'); assert.equal(shortPages.total_rows, 2);
  assert.equal(shortPages.pages, 2, 'Explicit total_page controls pagination even for a short page');
  pages[1].page = 1; assert.equal((await run()).reason, 'REVENUE_PAGE_INVALID'); pages[1].page = 2;
  pages[1].total_page = 3; assert.equal((await run()).reason, 'REVENUE_COUNT_CHANGED');
  pages[1] = {total: 2, data: [], page: 2, total_page: 2};
  assert.equal((await run()).reason, 'REVENUE_FETCH_INCOMPLETE');

  for (const [override, reason] of [
   [{order_id: null}, 'REVENUE_ID_REQUIRED'], [{merchant: {}}, 'REVENUE_DIMENSION_INVALID'],
   [{campaign_id: null}, 'REVENUE_DIMENSION_INVALID'], [{status: false}, 'REVENUE_DIMENSION_INVALID'],
   [{currency: undefined}, 'REVENUE_CURRENCY_UNCONFIRMED'], [{currency: 'USD'}, 'REVENUE_CURRENCY_UNCONFIRMED'],
   [{transaction_time: '2026-11-01 12:00:00'}, 'REVENUE_TIME_INVALID'],
   [{transaction_time: '2026-02-30T12:00:00Z'}, 'REVENUE_TIME_INVALID'],
   [{transaction_time: '2026-10-25T16:59:59Z'}, 'REVENUE_OUTSIDE_WINDOW'],
   [{transaction_time: '2026-11-01T10:00:01Z'}, 'REVENUE_OUTSIDE_WINDOW'],
   [{order_value: null}, 'REVENUE_MONEY_INVALID'], [{commission: false}, 'REVENUE_MONEY_INVALID'],
   [{commission: '1,000'}, 'REVENUE_MONEY_INVALID'], [{commission: '-1'}, 'REVENUE_MONEY_INVALID'],
   [{commission: '0.001'}, 'REVENUE_MONEY_INVALID'], [{order_value: 1e20}, 'REVENUE_MONEY_INVALID']
  ]) assert.throws(() => parseTransaction(row('1', override), window), new RegExp(reason));
  assert.equal(parseTransaction(row('1', {commission: 0, status: 0}), window).commission_minor, 0);
  assert.equal(parseTransaction(row('1', {transaction_time: window.since}), window).day, window.from_day);
  for (const body of [{}, [], {success: false, data: []}, {success: 'true', data: []},
   {code: 403, data: []}, {data: {code: 'forbidden', data: []}}, {data: {success: false, data: []}},
   {data: [], count: '0'}, {data: [], count: 1, total: 2}, {data: [row()], total_page: 0},
   {total: 0, data: [], page: '1', total_page: 0}, {total: 0, data: [], page: 0, total_page: 0},
   {total: 0, data: [], page: 2, total_page: 0}, {total: 0, data: [], page: 1, total_page: -1},
   {page: 1, data: {data: [], total: 0, page: 2}}]) {
   assert.throws(() => transactionEnvelope(body));
  }
  assert.equal(transactionEnvelope({data: {data: [], count: 0}}).count, 0);

  const stable = daily(), beforeWrites = writes;
  pages = [{total: 2, data: [row()], page: 1, total_page: 2},
   {total: 2, data: [{unknown_field: token}], page: 2, total_page: 2}];
  const unknown = await run(true);
  assert.equal(unknown.status, 'HELD'); assert.equal(unknown.reason, 'REVENUE_ROW_SHAPE_UNKNOWN');
  assert.ok(!JSON.stringify(unknown).includes(token)); assert.equal(writes, beforeWrites); assert.deepEqual(daily(), stable);
  pages = [{total: 0, data: [], page: 1, total_page: 0}];
  rateLimits = [{body: {retry_after: 2}}];
  assert.equal((await run()).status, 'DRY_RUN');
  assert.deepEqual(retryTrace, [['page', 1], ['wait', 2000], ['page', 1]]);
  rateLimits = [{body: {}, headers: {'Retry-After': '4'}}];
  assert.equal((await run()).status, 'DRY_RUN');
  assert.deepEqual(retryTrace, [['page', 1], ['wait', 4000], ['page', 1]]);
  rateLimits = Array.from({length: 3}, () => ({body: {retry_after: 2}}));
  const exhausted = await run(true);
  assert.equal(exhausted.status, 'HELD'); assert.equal(exhausted.reason, 'REVENUE_SOURCE_RATE_LIMITED_429');
  assert.deepEqual(retryTrace, [['page', 1], ['wait', 2000], ['page', 1], ['wait', 2000], ['page', 1]]);
  for (const retry_after of [undefined, null, -1, 'tomorrow', true, {}, 2147484]) {
   rateLimits = [{body: {retry_after}}];
   const invalid = await run(true);
   assert.equal(invalid.status, 'HELD'); assert.equal(invalid.reason, 'REVENUE_RETRY_AFTER_INVALID');
   assert.deepEqual(retryTrace, [['page', 1]], 'Invalid delays must not trigger an immediate retry');
  }
  assert.equal(writes, beforeWrites); assert.deepEqual(daily(), stable);
  status = 403; rawBody = '';
  assert.equal((await run(true)).reason, 'REVENUE_SOURCE_FORBIDDEN_403');
  status = 302; assert.equal((await run(true)).reason, 'REVENUE_SOURCE_HTTP_FAILED');
  status = 200; rawBody = '<html>'; assert.equal((await run(true)).reason, 'REVENUE_SOURCE_JSON_INVALID');
  rawBody = '{}'; assert.equal((await run(true)).reason, 'REVENUE_SOURCE_SHAPE_UNKNOWN');
  contentType = 'text/html'; assert.equal((await run(true)).reason, 'REVENUE_SOURCE_CONTENT_TYPE_INVALID');
  contentType = 'application/json'; transportFailure = true;
  const failed = await run(true); assert.equal(failed.reason, 'REVENUE_JOB_FAILED'); assert.ok(!JSON.stringify(failed).includes(token));
  transportFailure = false; rawBody = undefined; pages = [{data: [row('1', {customer_id: 'PRIVATE-CUSTOMER', customer_name: 'PRIVATE-NAME', phone: 'PRIVATE-PHONE'})]}];
  assert.equal(writes, beforeWrites); assert.deepEqual(daily(), stable);
  const safe = await run(true); assert.equal(safe.status, 'PUBLISHED');
  const last = sqlite.prepare('SELECT * FROM revenue_runs ORDER BY rowid DESC LIMIT 1').get();
  const afterSafe = daily();
  for (const changes of [{parent_run_id: null}, {parent_run_id: last.run_id, requested_at: new Date(START - 1).toISOString()}]) {
   const stale = {...last, run_id: randomUUID(), aggregate_rows: 0, total_orders: 0, batches: 0, ...changes};
   assert.throws(() => sqlite.prepare('INSERT INTO revenue_runs (' + Object.keys(stale).join(', ') + ') VALUES ('
    + Object.keys(stale).map(() => '?').join(', ') + ')').run(...Object.values(stale)), /REVENUE_OUT_OF_ORDER/);
   assert.deepEqual(daily(), afterSafe, 'Stale parent or timestamp cannot erase a newer report');
  }
  const persisted = JSON.stringify(['revenue_daily', 'revenue_stage', 'revenue_runs'].map(table => sqlite.prepare('SELECT * FROM ' + table).all()));
  for (const secret of [token, env.CLOUDFLARE_API_TOKEN_V3, 'order-1', 'PRIVATE-CUSTOMER', 'PRIVATE-NAME', 'PRIVATE-PHONE']) {
   assert.ok(!persisted.includes(secret)); assert.ok(!JSON.stringify(safe).includes(secret));
  }
  assert.equal((await runRevenueJob({}, {env: {}})).reason, 'ACCESSTRADE_ENV_FILE_REQUIRED');
  console.log('PASS: revenue confirmed empty envelopes, pagination, bounded 429 retries, unknown rows HELD, exact money, atomic snapshots and privacy.');
 } finally { sqlite.close(); await rm(directory, {recursive: true, force: true}); }
}
