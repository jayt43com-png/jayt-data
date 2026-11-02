import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {affiliateReport, compareClicks, writeReport} from '../scripts/affiliate-report.mjs';

export async function testAffiliateReport() {
 const clock = Date.parse('2026-11-02T01:00:00Z');
 const token = 'fixture-secret-never-output';
 const response = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});
 const transaction = extra => ({merchant: 'shopee', status: 'pending', is_confirmed: false,
  commission: '12.30', transaction_value: 100, reason_rejected: '',
  transaction_time: '2026-11-01T18:00:00Z', click_time: '2026-10-31T12:00:00Z',
  conversion_platform: 'web', product_name: 'private-product', ...extra});
 const run = (fetchImpl, extra = {}) => affiliateReport({now: () => clock,
  env: {}, tokenReader: async () => token, fetchImpl, ...extra});
 let calls = 0;
 const empty = await run(async (url, options) => {
  calls++;
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.headers.Authorization, 'token ' + token);
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://api.accesstrade.vn');
  assert.equal(parsed.pathname, '/v1/transactions');
  assert.equal(parsed.searchParams.get('since'), '2026-10-26T17:00:00.000Z');
  assert.equal(parsed.searchParams.get('until'), '2026-11-02T01:00:00.000Z');
  return response({data: [], total: 0});
 });
 assert.equal(calls, 1);
 assert.equal(empty.status, 'MISSING_DATA');
 assert.equal(empty.source.complete, true);
 assert.equal(empty.source.rows_received, 0);
 assert.equal(empty.currency, null);
 assert.equal(empty.window.to_day, '2026-11-02');
 assert.equal(empty.merchants.length, 4);
 for (const row of empty.merchants) {
  for (const key of ['clicks', 'quality_clicks', 'orders', 'cancelled_orders', 'cancellation_reasons', 'commission', 'jayt_clicks', 'click_comparison']) assert.equal(row[key], null);
  assert.ok(row.missing.includes('NO_TRANSACTIONS_FOR_MERCHANT_OR_DAY'));
  assert.equal(row.daily.length, 7);
  assert.ok(row.daily.every(day => day.orders === null));
 }
 assert.deepEqual(empty.reconciliation.map(row => row.host), ['s.shopee.vn', 's.lazada.vn']);

 // Source fields aggregate; private fields and free text must not escape.
 calls = 0;
 const multiple = await run(async url => {
  const page = Number(new URL(url).searchParams.get('page'));
  calls++;
  return response({data: Array.from({length: page === 1 ? 50 : 1}, (_, i) => transaction({
   id: (page - 1) * 50 + i, merchant: 'cellphones', order_id: 'private-order',
   account: 'private-account', payment: 'private-payment', commission: 123,
   status: 'cancelled', reason_rejected: 'private-reason private-product', is_confirmed: true})), total: 51});
 });
 assert.equal(calls, 2);
 assert.equal(multiple.source.rows_received, 51);
 assert.equal(multiple.source.complete, true);
 const cellphones = multiple.merchants.find(row => row.merchant === 'cellphones');
 assert.equal(cellphones.orders, 51);
 assert.equal(cellphones.cancelled_orders, 51);
 assert.equal(cellphones.commission, 6273);
 assert.equal(cellphones.confirmed_commission, 6273);
 assert.equal(cellphones.confirmed_orders, 51);
 assert.equal(cellphones.daily.find(day => day.day === '2026-11-02').commission, 6273);
 assert.equal(cellphones.daily.find(day => day.day === '2026-11-01').orders, null);
 assert.equal(Object.values(cellphones.cancellation_reasons)[0], 51);
 for (const privateValue of [token, 'private-order', 'private-account', 'private-payment', 'private-reason', 'private-product']) assert.ok(!JSON.stringify(multiple).includes(privateValue));

 const summed = await run(async () => response({total: 4, data: [transaction({is_confirmed: true}),
  transaction({status: 'rejected', reason_rejected: 'customer cancelled', commission: 0}),
  transaction({transaction_time: '2026-10-31T16:59:59Z'}),
  transaction({merchant: 'tiki', commission: 7})]}));
 const shopee = summed.merchants.find(row => row.merchant === 'shopee');
 assert.equal(shopee.orders, 3);
 assert.equal(shopee.commission, 24.6);
 assert.equal(shopee.confirmed_commission, 12.3);
 assert.equal(shopee.transaction_value, 300);
 assert.equal(shopee.cancelled_orders, 1);
 assert.equal(shopee.cancellation_reasons['Khách hủy đơn'], 1);
 assert.equal(shopee.daily.find(day => day.day === '2026-10-31').orders, 1);
 assert.equal(summed.merchants.find(row => row.merchant === 'tikivn').orders, 1);
 const missingMoney = await run(async () => response({total: 2, data: [transaction(), transaction({commission: null, status: 0, is_confirmed: null})]}));
 const incompleteMerchant = missingMoney.merchants.find(row => row.merchant === 'shopee');
 assert.equal(incompleteMerchant.orders, 2);
 assert.equal(incompleteMerchant.commission, null);
 assert.equal(incompleteMerchant.cancelled_orders, null);
 assert.equal(incompleteMerchant.confirmed_orders, null);
 assert.ok(incompleteMerchant.missing.includes('CANCELLATION_STATUS_UNKNOWN'));
 const badTime = await run(async () => response({total: 1, data: [transaction({transaction_time: '2020-01-01T00:00:00Z'})]}));
 assert.equal(badTime.source.error, 'REPORT_TIME_INVALID');
 assert.ok(badTime.merchants.every(row => row.orders === null));
 const partial = await run(async url => {
  if (new URL(url).searchParams.get('page') === '2') throw Error(token);
  return response({total: 51, data: Array.from({length: 50}, (_, id) => transaction({id}))});
 });
 assert.equal(partial.source.calls, 2);
 assert.equal(partial.source.complete, false);
 assert.ok(partial.merchants.every(row => row.commission === null && row.daily.every(day => day.orders === null)));
 const invalidMoney = await run(async () => response({total: 1, data: [transaction({commission: '12.345'})]}));
 assert.equal(invalidMoney.merchants.find(row => row.merchant === 'shopee').commission, null);

 for (const transport of [async () => { throw Error(token); },
  async () => new Response(token, {status: 403}),
  async () => response({success: false, data: []}),
  async () => new Response(token, {headers: {'content-type': 'application/json'}})]) {
  const failed = await run(transport);
  assert.equal(failed.status, 'SOURCE_FAILED');
  assert.equal(failed.source.complete, false);
  assert.equal(failed.source.rows_received, null);
  assert.ok(!JSON.stringify(failed).includes(token));
  assert.ok(failed.merchants.every(row => row.orders === null));
 }
 const missingToken = await run(() => { throw Error('MUST_NOT_FETCH'); }, {
  tokenReader: async () => { throw Error('ACCESSTRADE_ENV_FILE_REQUIRED'); }});
 assert.equal(missingToken.source.calls, 0);
 assert.equal(missingToken.source.error, 'ACCESSTRADE_ENV_FILE_REQUIRED');

 const capped = await run(async url => {
  const page = Number(new URL(url).searchParams.get('page'));
  return response({data: Array.from({length: 50}, (_, i) => transaction({id: page * 50 + i})), total: 1050});
 });
 assert.equal(capped.source.calls, 20);
 assert.equal(capped.source.error, 'REPORT_PAGE_LIMIT');
 const atCap = await run(async url => {
  const page = Number(new URL(url).searchParams.get('page'));
  return response({total: 1000, data: Array.from({length: 50}, (_, id) => transaction({id: page * 50 + id}))});
 });
 assert.equal(atCap.source.calls, 20);
 assert.equal(atCap.source.complete, true);
 assert.equal(atCap.merchants.find(row => row.merchant === 'shopee').orders, 1000);
 const repeated = await run(async () => response({data: Array.from({length: 50}, (_, id) => transaction({id}))}));
 assert.equal(repeated.source.calls, 2);
 assert.equal(repeated.source.error, 'REPORT_REPEATED_PAGE');
 const changed = await run(async url => response({data: Array.from({length: 50}, (_, id) => transaction({id})),
  count: Number(new URL(url).searchParams.get('page')) === 1 ? 101 : 102}));
 assert.equal(changed.source.error, 'REPORT_COUNT_CHANGED');
 const incomplete = await run(async () => response({data: [], count: 50}));
 assert.equal(incomplete.source.error, 'REPORT_INCOMPLETE');

 assert.equal(compareClicks(null, 100), null);
 assert.equal(compareClicks(100, undefined), null);
 assert.equal(compareClicks(-1, 100), null);
 assert.equal(compareClicks(130, 100).warning, false);
 assert.equal(compareClicks(131, 100).warning, true);
 assert.equal(compareClicks(69, 100).warning, true);
 assert.equal(compareClicks(0, 0).warning, false);
 assert.deepEqual(compareClicks(1, 0), {relative_difference: null, warning: true});

 const root = fileURLToPath(new URL('../', import.meta.url));
 const directory = await mkdtemp(resolve(root, '.tmp-affiliate-report-'));
 try {
  const file = await writeReport(multiple, pathToFileURL(directory + '/'));
  assert.ok(file.href.endsWith('/affiliate-2026-11-02.json'));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), multiple);
 } finally {
  assert.equal(dirname(resolve(directory)), resolve(root));
  assert.ok(directory.startsWith(resolve(root, '.tmp-affiliate-report-')));
  await rm(directory, {recursive: true, force: true});
 }
}
