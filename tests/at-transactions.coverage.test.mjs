import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {collectTransactions, dayWindow, vnDay} from '../lib/at-transactions.mjs';

const day = '2026-11-07';
const row = {order_id: 'order-1', campaign_id: '1', merchant: 'tiki', currency: 'VND', status: 'confirmed',
 transaction_time: '2026-11-06T17:00:00Z', transaction_value: '12.34', commission: '0.01', aff_sid: 'jt-' + 'a'.repeat(32)};
const response = data => ({status: 200, headers: {'content-type': 'application/json'}, body: {data}});
const collect = (data, options = {}) => collectTransactions({day, request: async () => response(data), sleep: async () => {}, ...options});

test('ngày Việt Nam: ranh giới UTC+7 -> cửa sổ chính xác', () => {
 const window = dayWindow(day);
 assert.deepEqual(window, {since: '2026-11-06T17:00:00.000Z', until: '2026-11-07T16:59:59.999Z'});
 assert.equal(vnDay(Date.parse(window.since) - 1), '2026-11-06');
 assert.equal(vnDay(Date.parse(window.since)), day);
 assert.equal(vnDay(Date.parse(window.until)), day);
 assert.equal(vnDay(Date.parse(window.until) + 1), '2026-11-08');
 for (const invalid of ['', '2026-02-29', '2026-11-7', null]) assert.throws(() => dayWindow(invalid), /AT_DAY_INVALID/);
});

test('chuẩn hóa giao dịch: giá trị hợp lệ và ranh giới -> số chính xác', async () => {
 const {transactions} = await collect([row, {...row, order_id: 'order-2', merchant: 'tiktok', status: 'rejected',
  transaction_time: '2026-11-07T16:59:59.999Z', transaction_value: '0', commission: '90071992547409.91'}]);
 assert.deepEqual(transactions.map(({merchant, status, order_value_minor, commission_minor}) =>
  ({merchant, status, order_value_minor, commission_minor})), [
  {merchant: 'tikivn', status: 'approved', order_value_minor: 1234, commission_minor: 1},
  {merchant: 'tiktokshop', status: 'cancelled', order_value_minor: 0, commission_minor: Number.MAX_SAFE_INTEGER}]);
 assert.match(transactions[0].order_hash, /^[a-f0-9]{64}$/);
 assert.equal(transactions[0].aff_sid, row.aff_sid);
 assert.equal((await collect([])).transactions.length, 0);
});

test('đầu vào giao dịch: hỏng hoặc vượt giới hạn -> mã lỗi AT', async () => {
 for (const [patch, code] of [
  [{order_id: ''}, 'ROW_INVALID'], [{campaign_id: '0'}, 'ROW_INVALID'], [{merchant: 'unknown'}, 'ROW_INVALID'],
  [{currency: ''}, 'CURRENCY_UNCONFIRMED'], [{status: 'unknown'}, 'STATUS_UNKNOWN'],
  [{transaction_time: '2026-11-06T16:59:59.999Z'}, 'OUTSIDE_DAY'],
  [{transaction_time: '2026-11-07T17:00:00Z'}, 'OUTSIDE_DAY'], [{transaction_time: 'bad'}, 'TIME_INVALID'],
  [{commission: '-1'}, 'MONEY_INVALID'], [{commission: '0.001'}, 'MONEY_INVALID'],
  [{commission: '90071992547409.92'}, 'MONEY_INVALID']]) {
  await assert.rejects(collect([{...row, ...patch}]), new RegExp('AT_' + code));
 }
 assert.equal((await collect([{...row, aff_sid: 'invalid'}])).transactions[0].aff_sid, null);
});

test('phân trang và vận chuyển: dữ liệu rỗng, lỗi, quá lớn -> xử lý có giới hạn', async () => {
 for (const maxPages of [0, 201, 1.5]) await assert.rejects(collect([], {maxPages}), /AT_ARGUMENT_INVALID/);
 await assert.rejects(collect(Array.from({length: 51}, (_, i) => ({...row, order_id: String(i)}))), /AT_ENVELOPE_INVALID/);
 await assert.rejects(collect([], {request: async () => ({...response([]), body: '{'})}), /AT_BODY_INVALID/);
 await assert.rejects(collect([], {request: async () => ({...response([]), body: ' '.repeat(4 * 1024 * 1024 + 1)})}), /AT_BODY_INVALID/);
 await assert.rejects(collect([], {request: async () => ({status: 401})}), /AT_HTTP_FAILED/);
 let calls = 0; const sleeps = [];
 await assert.rejects(collect([], {request: async () => { calls++; throw Error('offline'); }, sleep: async ms => sleeps.push(ms)}), /AT_RETRY_EXHAUSTED/);
 assert.equal(calls, 3); assert.deepEqual(sleeps, [250, 500]);
});

test('phân trang: bản ghi trùng và số lượng mâu thuẫn -> từ chối dữ liệu không đầy đủ', async () => {
 const page = (data, extra) => ({status: 200, headers: {'content-type': 'application/json'}, body: {data, ...extra}});
 const valid = await collectTransactions({day, request: async ({page: n}) => n === 1
  ? page([row], {page: 1, total_page: 2, total: 2})
  : page([row, {...row, order_id: 'order-2'}], {page: 2, total_page: 2, total: 2})});
 assert.equal(valid.transactions.length, 2);
 assert.equal(valid.duplicates, 1);
 await assert.rejects(collectTransactions({day, request: async ({page: n}) => n === 1
  ? page([row], {page: 1, total_page: 2, total: 2})
  : page([{...row, commission: '2'}], {page: 2, total_page: 2, total: 2})}), /AT_ORDER_CONFLICT/);
 await assert.rejects(collectTransactions({day, request: async () => page([], {page: 1, total_page: 1, total: 1})}), /AT_INCOMPLETE/);
});

test('đột biến: nới giới hạn trang và đổi múi giờ -> kiểm tra phát hiện', async () => {
 const source = await readFile(new URL('../lib/at-transactions.mjs', import.meta.url), 'utf8');
 async function mutant(before, after) {
  assert.ok(source.includes(before));
  return import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
 }
 const pages = await mutant('maxPages <= 200', 'maxPages <= 201');
 await assert.rejects(async () => assert.rejects(pages.collectTransactions({day, maxPages: 201,
  request: async () => response([]), sleep: async () => {}}), /AT_ARGUMENT_INVALID/), assert.AssertionError);
 const timezone = await mutant('OFFSET = 7 * 3600000', 'OFFSET = 6 * 3600000');
 assert.throws(() => assert.equal(timezone.vnDay(Date.parse('2026-11-06T17:00:00Z')), day), assert.AssertionError);
});

import {reconcileTransactions} from '../lib/at-transactions.mjs';

const click = {event: 'go', redirected: true, created_at: '2026-11-06T17:00:00Z',
 merchant: 'tiki', aff_sid: row.aff_sid, src: 'deal', utm_source: 'jayt', utm_medium: 'social'};
test('reconcile: valid, missing and boundary clicks -> exact results', async () => {
 const feed = await collect([row]);
 const matched = reconcileTransactions(feed, {day, click_events: [click]});
 assert.equal(matched.reconciliation.matched_orders, 1);
 assert.equal(matched.reconciliation.latency.min_seconds, 0);
 assert.equal(matched.totals.approved.commission_minor, 1);
 assert.equal(matched.funnel_input.accesstrade.rows[0].confirmed_commission_vnd, 0.01);
 assert.equal(reconcileTransactions(feed, {day, click_events: []}).reconciliation.unmatched_reasons.CLICK_NOT_FOUND, 1);
 assert.equal(reconcileTransactions(feed, {day, click_events: null}).reconciliation.unmatched_reasons.CLICK_DATA_MISSING, 1);
 assert.equal(reconcileTransactions(feed, {day, click_events: [{...click, merchant: 'shopee'}]}).reconciliation.unmatched_reasons.MERCHANT_MISMATCH, 1);
 assert.equal(reconcileTransactions(feed, {day, click_events: [{...click, created_at: '2026-11-06T17:00:00.001Z'}]}).reconciliation.unmatched_reasons.CLICK_AFTER_ORDER, 1);
 assert.throws(() => reconcileTransactions(feed, {day, click_events: {}, articles: []}), /AT_CLICKS_INVALID/);
 assert.throws(() => reconcileTransactions(feed, {day, click_events: [], articles: [{}]}), /AT_ARTICLES_INVALID/);
 const empty = reconcileTransactions({transactions: []}, {day, click_events: []});
 assert.equal(empty.reconciliation.match_rate, null);
 assert.deepEqual(empty.funnel_input.accesstrade.rows, []);
});

