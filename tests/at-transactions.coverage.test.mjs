import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {vnDay, dayWindow, collectTransactions, reconcileTransactions} from '../lib/at-transactions.mjs';

const day = '2026-11-07';
const row = (overrides = {}) => ({order_id: 'order-1', campaign_id: '123', merchant: 'tiki', currency: 'VND',
 status: 'confirmed', transaction_time: '2026-11-06T17:00:00Z', transaction_value: '12.34', commission: '0.01', ...overrides});
const response = (data, extra = {}) => ({status: 200, headers: {'content-type': 'application/json; charset=utf-8'}, body: {data, ...extra}});
const collect = (body, options = {}) => collectTransactions({day, request: async () => body, sleep: async () => {}, ...options});

test('ngày Việt Nam: qua ranh giới và ngày nhuận -> cửa sổ chính xác', () => {
 assert.equal(vnDay(Date.parse('2026-11-06T16:59:59.999Z')), '2026-11-06');
 assert.equal(vnDay(Date.parse('2026-11-06T17:00:00Z')), day);
 assert.deepEqual(dayWindow('2024-02-29'), {since: '2024-02-28T17:00:00.000Z', until: '2024-02-29T16:59:59.999Z'});
 for (const value of ['', '2025-02-29', '2026-11-7', null, '2026-13-01']) assert.throws(() => dayWindow(value), /AT_DAY_INVALID/);
});

test('chuẩn hóa: đơn hợp lệ và biên tiền -> giá trị chính xác', async () => {
 const result = await collect(response([row(), row({order_id: '2', merchant: 'tiktok', status: 'canceled', transaction_time: '2026-11-07T16:59:59.999Z', transaction_value: '0', commission: '90071992547409.91'})], {count: 2}));
 assert.equal(result.transactions[0].merchant, 'tikivn');
 assert.equal(result.transactions[0].status, 'approved');
 assert.equal(result.transactions[0].order_value_minor, 1234);
 assert.equal(result.transactions[0].commission_minor, 1);
 assert.equal(result.transactions[1].merchant, 'tiktokshop');
 assert.equal(result.transactions[1].status, 'cancelled');
 assert.equal(result.transactions[1].commission_minor, Number.MAX_SAFE_INTEGER);
 assert.equal(result.transactions[1].order_value_minor, 0);
 assert.equal(result.transactions[0].aff_sid, null);
});

test('chuẩn hóa: dữ liệu thiếu, sai và quá lớn -> từ chối', async () => {
 for (const changes of [{order_id: ''}, {order_id: 'x'.repeat(201)}, {campaign_id: '0'}, {merchant: 'other'},
  {currency: null}, {status: 'unknown'}, {transaction_time: '2026-11-07T17:00:00Z'},
  {transaction_value: ''}, {commission: '90071992547409.92'}, {commission: '1.234'}]) {
  await assert.rejects(collect(response([row(changes)])), /AT_/);
 }
});

test('trang và nội dung: rỗng hợp lệ, dữ liệu hỏng hoặc vượt giới hạn -> từ chối', async () => {
 assert.deepEqual((await collect(response([], {count: 0, total_page: 0}))).transactions, []);
 for (const bad of [response(Array.from({length: 51}, (_, i) => row({order_id: String(i)}))),
  {status: 200, headers: {'content-type': 'text/html'}, body: '{}'},
  {status: 200, headers: {'content-type': 'application/json'}, body: '{'},
  {status: 200, headers: {'content-type': 'application/json'}, body: ' '.repeat(4 * 1024 * 1024 + 1)},
  response([], {count: -1}), response([], {count: 1}), response([], {page: 2}), response([], {total_page: 201})]) {
  await assert.rejects(collect(bad), /AT_/);
 }
 for (const maxPages of [0, 201, 1.5, Number.MAX_SAFE_INTEGER]) await assert.rejects(collect(response([]), {maxPages}), /AT_ARGUMENT_INVALID/);
});

test('thử lại: mã tạm thời phục hồi hoặc hết ba lần -> kết quả đúng', async () => {
 for (const status of [429, 500, 502, 503, 504]) {
  let calls = 0; const delays = [];
  const result = await collect(response([]), {request: async () => ++calls < 3 ? {status} : response([]), sleep: async ms => delays.push(ms)});
  assert.equal(result.calls, 3); assert.deepEqual(delays, [250, 500]);
 }
 let calls = 0;
 await assert.rejects(collect(response([]), {request: async () => { calls++; return {status: 429}; }}), /AT_RETRY_EXHAUSTED/);
 assert.equal(calls, 3);
 await assert.rejects(collect(response([]), {request: async () => ({status: 400})}), /AT_HTTP_FAILED/);
});

test('đối soát: rỗng, thiếu click và click khớp -> tổng và lý do đúng', async () => {
 const empty = reconcileTransactions({transactions: []}, {day, click_events: []});
 assert.equal(empty.reconciliation.match_rate, null);
 assert.deepEqual(empty.reconciliation.unmatched_reasons, {});
 const id = 'jt-' + 'a'.repeat(32);
 const feed = await collect(response([row({aff_sid: id})]));
 const missing = reconcileTransactions(feed, {day, click_events: null});
 assert.deepEqual(missing.reconciliation.unmatched_reasons, {CLICK_DATA_MISSING: 1});
 const matched = reconcileTransactions(feed, {day, click_events: [{event: 'go', redirected: true, aff_sid: id, merchant: 'tiki', created_at: '2026-11-06T17:00:00Z'}]});
 assert.equal(matched.reconciliation.matched_orders, 1);
 assert.equal(matched.reconciliation.latency.min_seconds, 0);
 assert.equal(matched.totals.approved.commission_minor, 1);
 assert.throws(() => reconcileTransactions(feed, {day, click_events: {}}), /AT_CLICKS_INVALID/);
 assert.throws(() => reconcileTransactions(feed, {day, click_events: [], articles: [{}]}), /AT_ARTICLES_INVALID/);
});

test('đột biến: sai lệch múi giờ và bỏ giới hạn tiền -> test phát hiện', async () => {
 const source = await readFile(new URL('../lib/at-transactions.mjs', import.meta.url), 'utf8');
 async function mutant(before, after) {
  assert.ok(source.includes(before));
  const changed = source.replace(before, after);
  return import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 }
 const timezone = await mutant('OFFSET = 7 * 3600000', 'OFFSET = 6 * 3600000');
 assert.throws(() => assert.equal(timezone.vnDay(Date.parse('2026-11-06T17:00:00Z')), day), assert.AssertionError);
 const money = await mutant('need(Number.isSafeInteger(minor),', 'need(true,');
 await assert.rejects(async () => assert.rejects(money.collectTransactions({day, request: async () => response([row({commission: '90071992547409.92'})])}), /AT_MONEY_INVALID/), assert.AssertionError);
});

test('phân trang: trùng hợp lệ, trùng xung đột và trang lặp -> kiểm đủ dữ liệu', async () => {
 const first = Array.from({length: 50}, (_, i) => row({order_id: String(i)}));
 const run = pages => collect(response([]), {request: async ({page}) => response(pages[page - 1], {page, total_page: 2, count: 51})});
 const result = await run([first, [first[0], row({order_id: '50'})]]);
 assert.equal(result.transactions.length, 51);
 assert.equal(result.duplicates, 1);
 assert.equal(result.pages, 2);
 await assert.rejects(run([first, [row({order_id: '0', commission: '2'}), row({order_id: '50'})]]), /AT_ORDER_CONFLICT/);
 await assert.rejects(run([first, [first[0]]]), /AT_REPEATED_PAGE/);
});

test('đối soát: click sai sàn, sau đơn hoặc trùng mâu thuẫn -> đúng lý do', async () => {
 const id = 'jt-' + 'b'.repeat(32);
 const feed = await collect(response([row({aff_sid: id})]));
 const click = {event: 'go', redirected: true, aff_sid: id, merchant: 'tiki', created_at: '2026-11-06T17:00:00Z'};
 for (const [events, reason] of [
  [[], 'CLICK_NOT_FOUND'],
  [[{...click, merchant: 'shopee'}], 'MERCHANT_MISMATCH'],
  [[{...click, created_at: '2026-11-06T17:00:01Z'}], 'CLICK_AFTER_ORDER'],
  [[click, {...click, merchant: 'shopee'}], 'AFF_SID_AMBIGUOUS']
 ]) {
  const result = reconcileTransactions(feed, {day, click_events: events});
  assert.deepEqual(result.reconciliation.unmatched_reasons, {[reason]: 1});
  assert.equal(result.reconciliation.matched_orders, 0);
 }
 const duplicate = reconcileTransactions(feed, {day, click_events: [click, click]});
 assert.equal(duplicate.reconciliation.matched_orders, 1);
 assert.equal(duplicate.rows[0].go_clicks, 1);
});

test('metadata: hai tầng nhất quán, mâu thuẫn hoặc đổi giữa trang -> kiểm tính đầy đủ', async () => {
 const nested = {status: 200, headers: {'content-type': 'application/json'}, body: {page: 1, count: 1, data: {page: 1, count: 1, data: [row()]}}};
 assert.equal((await collect(nested)).transactions.length, 1);
 await assert.rejects(collect({...nested, body: {...nested.body, count: 2}}), /AT_METADATA_INVALID/);
 const first = Array.from({length: 50}, (_, i) => row({order_id: String(i)}));
 await assert.rejects(collect(response([]), {request: async ({page}) => page === 1
  ? response(first, {page, total_page: 2, count: 51})
  : response([row({order_id: '50'})], {page, total_page: 2, count: 52})}), /AT_COUNT_CHANGED/);
});

test('vận chuyển: ngoại lệ được thử lại, hết lượt hoặc giới hạn trang -> lỗi rõ ràng', async () => {
 let calls = 0;
 const ok = await collect(response([]), {request: async () => { if (++calls === 1) throw Error('offline'); return response([]); }});
 assert.equal(ok.calls, 2);
 await assert.rejects(collect(response([]), {request: async () => { throw Error('offline'); }}), /AT_RETRY_EXHAUSTED/);
 const full = Array.from({length: 50}, (_, i) => row({order_id: String(i)}));
 await assert.rejects(collect(response(full), {maxPages: 1}), /AT_PAGE_LIMIT/);
});

test('tổng tiền: sát giới hạn an toàn hoặc vượt một đơn vị -> tính đúng hoặc từ chối', async () => {
 const safe = await collect(response([row({commission: '90071992547409.90'}), row({order_id: '2', commission: '0.01'})]));
 assert.equal(reconcileTransactions(safe, {day, click_events: []}).totals.approved.commission_minor, Number.MAX_SAFE_INTEGER);
 const overflow = await collect(response([row({commission: '90071992547409.91'}), row({order_id: '2', commission: '0.01'})]));
 assert.throws(() => reconcileTransactions(overflow, {day, click_events: []}), /AT_SUM_OVERFLOW/);
});
