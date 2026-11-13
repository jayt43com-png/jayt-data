import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import * as reportModule from '../scripts/affiliate-report.mjs';

const NOW = Date.parse('2026-11-12T05:00:00Z');
const TOKEN = 'fixture-token';
const row = (overrides = {}) => ({source: 'fixture', observed_at: new Date(NOW).toISOString(),
 merchant: 'shopee', transaction_time: '2026-11-12T00:00:00Z', status: 'approved',
 commission: '1.25', transaction_value: '10.50', is_confirmed: true, ...overrides});
const merchant = (report, name = 'shopee') => report.merchants.find(item => item.merchant === name);

// All requests terminate here. Unexpected requests fail instead of falling back to fetch.
function fixtureFetch(pages) {
 const calls = [];
 return {calls, fetchImpl: async (url, options) => {
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, 'https://api.accesstrade.vn/v1/transactions');
  assert.equal(options.headers.Authorization, 'token ' + TOKEN);
  assert.equal(options.redirect, 'manual');
  assert.equal(options.method, 'GET');
  assert.equal(parsed.searchParams.get('limit'), '50');
  assert.equal(parsed.searchParams.get('page'), String(calls.length + 1));
  calls.push(parsed);
  assert.ok(calls.length <= pages.length, 'unexpected fixture request');
  const page = pages[calls.length - 1];
  return new Response(typeof page === 'string' ? page : JSON.stringify(page),
   {headers: {'content-type': 'application/json'}});
 }};
}
async function runPages(pages, module = reportModule) {
 const fixture = fixtureFetch(pages);
 const report = await module.affiliateReport({env: {ACCESSTRADE_ENV_FILE: 'fixture-only'},
  now: () => NOW, fetchImpl: fixture.fetchImpl, tokenReader: async file => {
   assert.equal(file, 'fixture-only');
   return TOKEN;
  }});
 assert.equal(report.source.calls, fixture.calls.length);
 assert.equal(report.d1_writes, 0);
 return report;
}
const runRows = (rows, module) => runPages([{data: rows, count: rows.length}], module);

test('report: valid rows and aliases -> exact totals and Vietnamese calendar days', async () => {
 const report = await runRows([row(), row({commission: '0.10', transaction_value: 0, is_confirmed: false}),
  row({merchant: 'TIKI'}), row({merchant: 'tiktok'}), row({merchant: 'Partner_1'})]);
 assert.equal(report.schema, 'jayt-affiliate-report-v1');
 assert.equal(report.status, 'MISSING_DATA');
 assert.equal(report.source.complete, true);
 assert.equal(report.source.error, null);
 assert.equal(report.currency, null);
 assert.deepEqual(report.merchants.map(item => item.merchant), ['lazada', 'partner_1', 'shopee', 'tikivn', 'tiktokshop']);
 const group = merchant(report);
 assert.equal(group.orders, 2);
 assert.equal(group.commission, 1.35);
 assert.equal(group.transaction_value, 10.5);
 assert.equal(group.confirmed_orders, 1);
 assert.equal(group.confirmed_commission, 1.25);
 assert.equal(group.cancelled_orders, 0);
 assert.equal(group.daily.find(day => day.day === '2026-11-12').commission, group.commission);
 assert.deepEqual(group.daily.map(day => day.day), ['2026-11-06', '2026-11-07', '2026-11-08',
  '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12']);
 assert.ok(group.missing.includes('CLICK_API_CONTRACT_MISSING'));
 assert.equal(group.clicks, null);
});

test('report: empty source -> missing merchant and day counters stay null', async () => {
 const report = await runRows([]);
 assert.equal(report.source.complete, true);
 assert.equal(report.source.rows_received, 0);
 for (const group of report.merchants) {
  for (const item of [group, ...group.daily]) {
   for (const field of ['orders', 'commission', 'confirmed_orders', 'cancelled_orders', 'clicks'])
    assert.equal(item[field], null);
   assert.ok(item.missing.includes('NO_TRANSACTIONS_FOR_MERCHANT_OR_DAY'));
  }
 }
});

for (const value of [null, undefined, '', '1.234', '-1', '1e2', ' 1', true, {}, '90071992547410']) {
 test(`amount: invalid ${JSON.stringify(value)} -> missing amounts persist after valid row`, async () => {
  const group = merchant(await runRows([row({commission: value, transaction_value: value}), row()]));
  assert.equal(group.commission, null);
  assert.equal(group.transaction_value, null);
  assert.equal(group.confirmed_commission, null);
  assert.ok(group.missing.includes('COMMISSION_MISSING_OR_INVALID'));
  assert.ok(group.missing.includes('TRANSACTION_VALUE_MISSING_OR_INVALID'));
 });
}
for (const value of [0, '0', '0.01', '1.2', '1.23', '90071992547409.90']) {
 test(`amount: boundary ${value} -> exact public value`, async () => {
  const group = merchant(await runRows([row({commission: value})]));
  assert.equal(group.commission, Number(value));
  assert.equal(group.confirmed_commission, Number(value));
 });
}
test('amount: safe individual amounts with unsafe sum -> source failure without partial totals', async () => {
 const report = await runRows([row({commission: '90071992547409.90'}), row({commission: '0.02'})]);
 assert.equal(report.status, 'SOURCE_FAILED');
 assert.equal(report.source.error, 'REPORT_SUM_OVERFLOW');
 assert.equal(merchant(report).commission, null);
});

for (const status of ['cancelled', 'canceled', 'rejected', ' REJECTED ']) {
 test(`cancellation: ${status} -> counted and safely labelled`, async () => {
  const group = merchant(await runRows([row({status})]));
  assert.equal(group.cancelled_orders, 1);
  assert.equal(Object.values(group.cancellation_reasons).reduce((a, b) => a + b, 0), 1);
 });
}
for (const status of ['pending', 'approved', 'confirmed', 'success']) {
 test(`cancellation: ${status} with blank reason -> zero cancellations`, async () => {
  const group = merchant(await runRows([row({status, reason_rejected: '  '})]));
  assert.equal(group.cancelled_orders, 0);
  assert.deepEqual(group.cancellation_reasons, {});
 });
}
test('cancellation: reason overrides active status and never publishes customer free text', async () => {
 const secret = 'private customer phone 0901234567';
 const report = await runRows([row({reason_rejected: secret}), row({reason_rejected: ' CUSTOMER CANCELLED '})]);
 assert.equal(merchant(report).cancelled_orders, 2);
 assert.equal(merchant(report).cancellation_reasons['Khách hủy đơn'], 1);
 assert.equal(JSON.stringify(report).includes(secret), false);
});
test('cancellation: unknown status followed by rejected -> null remains sticky', async () => {
 const group = merchant(await runRows([row({status: 'unknown'}), row({status: 'rejected'})]));
 assert.equal(group.cancelled_orders, null);
 assert.equal(group.cancellation_reasons, null);
 assert.ok(group.missing.includes('CANCELLATION_STATUS_UNKNOWN'));
});
for (const value of [undefined, null, 'true', 'false', 1, 0]) {
 test(`confirmation: nonboolean ${JSON.stringify(value)} -> unknown remains sticky`, async () => {
  const group = merchant(await runRows([row({is_confirmed: value}), row()]));
  assert.equal(group.confirmed_orders, null);
  assert.equal(group.confirmed_commission, null);
  assert.ok(group.missing.includes('IS_CONFIRMED_MISSING_OR_INVALID'));
 });
}
test('confirmation: false -> known zero confirmed orders and commission', async () => {
 const group = merchant(await runRows([row({is_confirmed: false})]));
 assert.equal(group.confirmed_orders, 0);
 assert.equal(group.confirmed_commission, 0);
 assert.equal(group.commission, 1.25);
});

for (const [patch, error] of [
 [{merchant: ''}, 'REPORT_ROW_INVALID'], [{merchant: 'x'.repeat(81)}, 'REPORT_ROW_INVALID'],
 [{merchant: null}, 'REPORT_ROW_INVALID'], [{transaction_time: '2026-11-12'}, 'REPORT_TIME_INVALID'],
 [{transaction_time: 'invalidZ'}, 'REPORT_TIME_INVALID'],
 [{transaction_time: '2026-11-05T16:59:59.999Z'}, 'REPORT_TIME_INVALID'],
 [{transaction_time: '2026-11-12T05:00:00.001Z'}, 'REPORT_TIME_INVALID']
]) {
 test(`rows: ${JSON.stringify(patch)} -> ${error}`, async () => {
  const report = await runRows([row(patch)]);
  assert.equal(report.source.error, error);
  assert.equal(report.source.complete, false);
 });
}
test('time: inclusive window endpoints and UTC offset -> correct local day', async () => {
 const report = await runRows([row({transaction_time: '2026-11-06T00:00:00+07:00'}),
  row({transaction_time: new Date(NOW).toISOString()})]);
 assert.equal(report.source.error, null);
 assert.equal(merchant(report).daily[0].orders, 1);
 assert.equal(merchant(report).daily.at(-1).orders, 1);
});

test('merchant: maximum 80 characters -> retained with exact totals', async () => {
 const name = 'a'.repeat(80);
 const report = await runRows([row({merchant: name})]);
 assert.equal(report.source.error, null);
 assert.equal(merchant(report, name).orders, 1);
 assert.equal(merchant(report, name).commission, 1.25);
});

for (const [pages, error] of [
 [['{broken'], 'REPORT_SOURCE_FAILED'], [[{data: {}}], 'REVENUE_SOURCE_SHAPE_UNKNOWN'],
 [[{data: [null]}], 'REPORT_ROW_INVALID'],
 [[{data: Array.from({length: 51}, () => row())}], 'REVENUE_PAGE_TOO_LARGE'],
 [[{data: [], count: -1}], 'REVENUE_COUNT_INVALID'],
 [[{data: [], page: 2}], 'REVENUE_PAGE_INVALID'],
 [[{data: [row()], count: 0}], 'REPORT_INCOMPLETE'],
 [[{data: [], count: 1}], 'REPORT_INCOMPLETE'],
 [[{data: [], total_page: 2}], 'REPORT_INCOMPLETE'],
 [[{data: [row()], count: 2, total_page: 2}, {data: [], count: 3, total_page: 2}], 'REPORT_COUNT_CHANGED'],
 [[{data: [row()], total_page: 2}, {data: [], total_page: 3}], 'REPORT_COUNT_CHANGED'],
 [[{data: [row()], total_page: 2}, {data: [row()], total_page: 2}], 'REPORT_REPEATED_PAGE']
]) {
 test(`pagination: malformed/incomplete fixture ${error} ${JSON.stringify(pages).slice(0, 55)} -> fails closed`, async () => {
  const report = await runPages(pages);
  assert.equal(report.status, 'SOURCE_FAILED');
  assert.equal(report.source.error, error);
  assert.equal(report.source.rows_received, null);
  assert.equal(merchant(report).orders, null);
 });
}
test('pagination: two complete pages -> request scope and exact aggregate', async () => {
 const fixture = fixtureFetch([{data: [row()], count: 2, page: 1, total_page: 2},
  {data: [row({commission: '2.50'})], count: 2, page: 2, total_page: 2}]);
 const window = {since: '2026-11-05T17:00:00.000Z', until: new Date(NOW).toISOString()};
 const progress = {calls: 0};
 const source = await reportModule.collectReportPages(TOKEN, {window, ...fixture, now: () => NOW, progress});
 assert.equal(source.rows, 2);
 assert.equal(source.pages, 2);
 assert.equal(progress.calls, 2);
 assert.equal(source.groups.get('shopee').commission, 375);
 for (const url of fixture.calls) {
  assert.equal(url.searchParams.get('since'), window.since);
  assert.equal(url.searchParams.get('until'), window.until);
 }
});
test('pagination: twenty full distinct pages -> exact bounded load succeeds', async () => {
 const pages = Array.from({length: 20}, (_, page) => ({data: Array.from({length: 50}, (_, i) =>
  row({id: page * 50 + i, commission: '0.01'})), total_page: 20}));
 const report = await runPages(pages);
 assert.equal(report.source.pages, pages.length);
 assert.equal(merchant(report).orders, pages.reduce((sum, page) => sum + page.data.length, 0));
 assert.equal(merchant(report).commission, 10);
});

test('pagination: no metadata and exactly 50 rows -> empty next page completes', async () => {
 const rows = Array.from({length: 50}, (_, id) => row({id}));
 const report = await runPages([{data: rows}, {data: []}]);
 assert.equal(report.source.error, null);
 assert.equal(report.source.pages, 2);
 assert.equal(merchant(report).orders, rows.length);
 assert.equal(merchant(report).commission, rows.length * 1.25);
});

test('pagination: count reached at exactly 50 rows -> no extra request', async () => {
 const rows = Array.from({length: 50}, (_, id) => row({id}));
 const report = await runRows(rows);
 assert.equal(report.source.error, null);
 assert.equal(report.source.pages, 1);
 assert.equal(merchant(report).orders, rows.length);
});
test('pagination: more than twenty pages -> cap failure with no partial report', async () => {
 const pages = Array.from({length: 20}, (_, id) => ({data: [row({id})], total_page: 21}));
 const report = await runPages(pages);
 assert.equal(report.source.calls, 20);
 assert.equal(report.source.error, 'REPORT_PAGE_LIMIT');
 assert.equal(merchant(report).orders, null);
});
test('source: HTTP, byte limit and private exception -> safe errors without token disclosure', async () => {
 for (const [fetchImpl, error] of [
  [async () => new Response('redirect', {status: 302}), 'API_HTTP_OR_CONTENT_TYPE'],
  [async () => new Response('{}', {headers: {'content-type': 'application/json', 'content-length': '4194305'}}), 'MAX_BYTES'],
  [async () => { throw Error(TOKEN); }, 'REPORT_SOURCE_FAILED']
 ]) {
  const report = await reportModule.affiliateReport({fetchImpl, now: () => NOW, tokenReader: async () => TOKEN});
  assert.equal(report.source.error, error);
  assert.equal(report.source.calls, 1);
  assert.equal(JSON.stringify(report).includes(TOKEN), false);
 }
});
test('source: token failure -> no request and safe missing data', async () => {
 const report = await reportModule.affiliateReport({now: () => NOW,
  tokenReader: async () => { throw Error('ACCESSTRADE_API_TOKEN_MISSING'); },
  fetchImpl: async () => assert.fail('must not fetch without token')});
 assert.equal(report.source.calls, 0);
 assert.equal(report.source.error, 'ACCESSTRADE_API_TOKEN_MISSING');
 assert.ok(merchant(report).missing.includes('ACCESSTRADE_API_TOKEN_MISSING'));
});

for (const [a, b, expected] of [[130, 100, {relative_difference: 0.3, warning: false}],
 [131, 100, {relative_difference: 0.31, warning: true}], [70, 100, {relative_difference: 0.3, warning: false}],
 [69, 100, {relative_difference: 0.31, warning: true}], [0, 0, {relative_difference: 0, warning: false}],
 [1, 0, {relative_difference: null, warning: true}], [0, 1, {relative_difference: 1, warning: true}],
 [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, {relative_difference: 0, warning: false}],
 [-1, 2, null], [1.1, 2, null], ['1', 2, null], [null, 2, null], [1, undefined, null],
 [Infinity, 2, null], [NaN, 2, null], [1, Number.MAX_SAFE_INTEGER + 1, null]]) {
 test(`clicks: ${a}/${b} -> validated comparison`, () => {
  assert.deepEqual(reportModule.compareClicks(a, b), expected);
 });
}

test('output: valid report -> dated JSON roundtrip; invalid date -> no extra file', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-affiliate-'));
 try {
  const url = pathToFileURL(directory + sep);
  const report = await runRows([]);
  const file = await reportModule.writeReport(report, url);
  assert.equal(file.href, new URL('affiliate-2026-11-12.json', url).href);
  const text = await readFile(file, 'utf8');
  assert.deepEqual(JSON.parse(text), report);
  assert.ok(text.endsWith('\n'));
  for (const date of ['', '../escape', '2026-1-01', '2026-11-12/other']) {
   await assert.rejects(reportModule.writeReport({window: {to_day: date}}, url), /REPORT_DATE_INVALID/);
  }
  assert.deepEqual(await readdir(directory), ['affiliate-2026-11-12.json']);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

// Execute the same public-output oracle against the original and an in-memory
// mutant. No production file, temporary module, network or D1 is involved.
async function mutatedModule(before, after) {
 const file = new URL('../scripts/affiliate-report.mjs', import.meta.url);
 const source = await readFile(file, 'utf8');
 assert.equal(source.split(before).length, 2, 'mutation must target exactly one condition');
 const mutated = source.replace(before, after).replace(/from '(\.\.?\/[^']+)'/g,
  (_, path) => `from '${new URL(path, file).href}'`);
 return import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));
}
test('mutation: warning > 30% changed to >= -> boundary oracle must fail', async () => {
 const oracle = module => assert.deepEqual(module.compareClicks(130, 100), {relative_difference: 0.3, warning: false});
 oracle(reportModule);
 const mutant = await mutatedModule('ratio > 0.3', 'ratio >= 0.3');
 assert.throws(() => oracle(mutant), {code: 'ERR_ASSERTION'});
});
test('mutation: strict confirmation changed to truthiness -> nonboolean oracle must fail', async () => {
 const oracle = async module => {
  const group = merchant(await runRows([row({is_confirmed: 'true'})], module));
  assert.equal(group.confirmed_orders, null);
  assert.equal(group.confirmed_commission, null);
 };
 await oracle(reportModule);
 const mutant = await mutatedModule('raw.is_confirmed === true', 'raw.is_confirmed');
 await assert.rejects(oracle(mutant), {code: 'ERR_ASSERTION'});
});
