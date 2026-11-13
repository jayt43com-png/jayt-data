import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dayWindow, collectTransactions, reconcileTransactions} from '../lib/at-transactions.mjs';

const day = '2026-11-07';
const response = data => ({status: 200, headers: {'content-type': 'application/json'}, body: {data}});
const row = (changes = {}) => ({order_id: '1', campaign_id: '1', merchant: 'shopee', currency: 'VND',
 status: 'pending', transaction_time: '2026-11-06T17:00:00Z', transaction_value: '0', commission: '0', ...changes});
const collect = (data, options = {}) => collectTransactions({day, request: async () => response(data), ...options});
const options = {day, click_events: []};

test('dayWindow: ngày hợp lệ và biên ngày -> cửa sổ đủ một ngày', () => {
 assert.deepEqual(dayWindow(day), {since: '2026-11-06T17:00:00.000Z', until: '2026-11-07T16:59:59.999Z'});
 assert.equal(dayWindow('0000-01-01').since, '-000001-12-31T17:00:00.000Z');
 assert.equal(dayWindow('9999-12-31').until, '9999-12-31T16:59:59.999Z');
});
test('dayWindow: rỗng, null, số và ngày sai -> từ chối', () => {
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER, '2026-02-29', '10000-01-01'])
  assert.throws(() => dayWindow(value), /AT_DAY_INVALID/);
});
test('collectTransactions: rỗng và tiền biên -> đầu ra chính xác', async () => {
 assert.deepEqual((await collect([])).transactions, []);
 const result = await collect([row({commission: '90071992547409.91'})]);
 assert.equal(result.transactions[0].order_value_minor, 0);
 assert.equal(result.transactions[0].commission_minor, Number.MAX_SAFE_INTEGER);
});
test('collectTransactions: tham số và tiền sai -> từ chối', async () => {
 for (const maxPages of [null, 0, -1, Number.MAX_SAFE_INTEGER])
  await assert.rejects(collect([], {maxPages}), /AT_ARGUMENT_INVALID/);
 for (const value of [null, '', -1, '90071992547409.92'])
  await assert.rejects(collect([row({commission: value})]), /AT_MONEY_INVALID/);
 await assert.rejects(collectTransactions({day, request: null}), /AT_ARGUMENT_INVALID/);
});
test('reconcileTransactions: rỗng và số không -> tổng chính xác', async () => {
 const empty = reconcileTransactions({transactions: []}, options);
 assert.equal(empty.reconciliation.orders, 0);
 assert.equal(empty.reconciliation.match_rate, null);
 const missing = reconcileTransactions({transactions: []}, {...options, click_events: null});
 assert.deepEqual(missing.reconciliation.unmatched_reasons, {});
 assert.equal(missing.reconciliation.match_rate, null);
 const feed = await collect([row()]);
 const result = reconcileTransactions(feed, options);
 assert.equal(result.totals.pending.orders, 1);
 assert.equal(result.totals.pending.commission_minor, 0);
 assert.equal(result.reconciliation.unmatched_reasons.AFF_SID_MISSING_OR_INVALID, 1);
});
test('reconcileTransactions: dữ liệu sai và tổng quá lớn -> từ chối', () => {
 assert.throws(() => reconcileTransactions({transactions: []}, {...options, click_events: -1}), /AT_CLICKS_INVALID/);
 assert.throws(() => reconcileTransactions({transactions: []}, {...options, articles: [null]}), /AT_ARTICLES_INVALID/);
 assert.throws(() => reconcileTransactions(null, options), TypeError);
 const transaction = {merchant: 'shopee', status: 'pending', order_value_minor: Number.MAX_SAFE_INTEGER, commission_minor: 0};
 assert.throws(() => reconcileTransactions({transactions: [transaction, transaction]}, options), /AT_SUM_OVERFLOW/);
});
test('reconcileTransactions: click sai kiểu tại các biên -> từ chối', () => {
 for (const click_events of ['', 0, Number.MAX_SAFE_INTEGER])
  assert.throws(() => reconcileTransactions({transactions: []}, {day, click_events}), /AT_CLICKS_INVALID/);
});

test('đột biến: thay hằng số hoặc điều kiện từng hàm -> kiểm tra phát hiện', async () => {
 const source = await readFile(new URL('../lib/at-transactions.mjs', import.meta.url), 'utf8');
 const mutate = async (before, after) => {
  assert.ok(source.includes(before));
  return import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
 };
 const dayMutant = await mutate('start + DAY - 1', 'start + DAY');
 assert.throws(() => assert.equal(dayMutant.dayWindow(day).until, dayWindow(day).until), assert.AssertionError);
 const collectMutant = await mutate('maxPages >= 1', 'maxPages >= 0');
 await assert.rejects(assert.rejects(collectMutant.collectTransactions({day, request: async () => response([]), maxPages: 0}), /AT_ARGUMENT_INVALID/), assert.AssertionError);
 const reconcileMutant = await mutate('target.orders++', 'target.orders += 2');
 const feed = await collect([row()]);
 assert.throws(() => assert.equal(reconcileMutant.reconcileTransactions(feed, options).totals.pending.orders, 1), assert.AssertionError);
});
