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

{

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

}

{

const day = '2026-11-08';
const row = overrides => ({order_id: 'fixture-1', campaign_id: '1', merchant: 'tiki', currency: 'VND', status: 'confirmed', transaction_time: '2026-11-08T00:00:00+07:00', transaction_value: '12.34', commission: '0.01', aff_sid: 'jt-' + 'a'.repeat(32), ...overrides});
const response = data => ({status: 200, headers: {'content-type': 'application/json; charset=utf-8'}, body: {data}});
const collect = (data, extra = {}) => collectTransactions({day, request: async () => response(data), sleep: async () => {}, ...extra});

test('ngày: ranh giới Việt Nam và ngày sai -> cửa sổ đúng hoặc từ chối', () => {
 assert.deepEqual(dayWindow(day), {since: '2026-11-07T17:00:00.000Z', until: '2026-11-08T16:59:59.999Z'});
 assert.equal(vnDay(Date.parse('2026-11-07T16:59:59.999Z')), '2026-11-07');
 assert.equal(vnDay(Date.parse('2026-11-07T17:00:00Z')), day);
 for (const value of ['', '2026-02-29', '2026-11-8', null, '999999-01-01']) assert.throws(() => dayWindow(value), /AT_DAY_INVALID/);
 assert.equal(dayWindow('2024-02-29').until, '2024-02-29T16:59:59.999Z');
});

test('chuẩn hóa: bản ghi thật giả lập -> tiền chính xác và không lộ mã đơn', async () => {
 const result = await collect([row()]);
 assert.equal(result.transactions[0].merchant, 'tikivn');
 assert.equal(result.transactions[0].status, 'approved');
 assert.equal(result.transactions[0].order_value_minor, 1234);
 assert.equal(result.transactions[0].commission_minor, 1);
 assert.equal(result.transactions[0].order_hash.length, 64);
 assert.equal('order_id' in result.transactions[0], false);
 assert.equal((await collect([])).transactions.length, 0);
});

test('tiền: rỗng, sai định dạng và vượt giới hạn -> từ chối', async () => {
 for (const value of ['', '-1', '1.001', '1e3', null, '90071992547409.92']) await assert.rejects(collect([row({transaction_value: value})]), /AT_MONEY_INVALID/);
 assert.equal((await collect([row({transaction_value: '0', commission: '90071992547409.91'})])).transactions[0].commission_minor, Number.MAX_SAFE_INTEGER);
});

test('bản ghi: thiếu trường, sai sàn hoặc ngoài ngày -> từ chối', async () => {
 for (const overrides of [{order_id: ''}, {campaign_id: '0'}, {merchant: 'other'}, {order_id: 'x'.repeat(201)}]) await assert.rejects(collect([row(overrides)]), /AT_ROW_INVALID/);
 await assert.rejects(collect([row({currency: 'USD'})]), /AT_CURRENCY_UNCONFIRMED/);
 await assert.rejects(collect([row({status: 'unknown'})]), /AT_STATUS_UNKNOWN/);
 await assert.rejects(collect([row({transaction_time: '2026-11-07T16:59:59Z'})]), /AT_OUTSIDE_DAY/);
 await assert.rejects(collect([row({transaction_time: '2026-11-08'})]), /AT_TIME_INVALID/);
});

test('ngày giao dịch: cuối ngày và đầu ngày kế -> nhận đúng hoặc từ chối', async () => {
 const last = await collect([row({transaction_time: '2026-11-08T16:59:59.999Z'})]);
 assert.equal(last.transactions[0].transaction_time, '2026-11-08T16:59:59.999Z');
 await assert.rejects(collect([row({transaction_time: '2026-11-08T17:00:00.000Z'})]), /AT_OUTSIDE_DAY/);
 await assert.rejects(collect([row({transaction_time: ''})]), /AT_TIME_INVALID/);
 assert.deepEqual((await collect([])).transactions, []);
});

test('vận chuyển: ngoại lệ liên tiếp và phục hồi -> giới hạn thử lại', async () => {
 let calls = 0; const waits = [];
 const request = async () => { if (++calls < 3) throw Error('offline'); return response([]); };
 const result = await collect([], {request, sleep: async ms => waits.push(ms)});
 assert.equal(result.calls, 3);
 assert.deepEqual(waits, [250, 500]);
 calls = 0;
 await assert.rejects(collect([], {request: async () => { calls++; throw Error('offline'); }}), /AT_RETRY_EXHAUSTED/);
 assert.equal(calls, 3);
});

test('phân trang: giới hạn và metadata -> kiểm tra chặt', async () => {
 for (const maxPages of [0, 201, 1.5, Number.MAX_SAFE_INTEGER]) await assert.rejects(collect([], {maxPages}), /AT_ARGUMENT_INVALID/);
 assert.equal((await collect([], {maxPages: 1})).pages, 1);
 await assert.rejects(collect([], {request: async () => ({...response([]), body: {data: [], page: 2}})}), /AT_PAGE_INVALID/);
 await assert.rejects(collect([], {request: async () => ({...response([]), body: {data: [], count: 1}})}), /AT_INCOMPLETE/);
 await assert.rejects(collect(Array.from({length: 51}, (_, i) => row({order_id: String(i)}))), /AT_ENVELOPE_INVALID/);
});

test('vận chuyển: thử lại có giới hạn, nội dung sai -> từ chối', async () => {
 let calls = 0; const waits = [];
 const result = await collect([], {request: async () => ++calls < 3 ? {status: 429} : response([]), sleep: async ms => waits.push(ms)});
 assert.equal(result.calls, 3); assert.deepEqual(waits, [250, 500]);
 await assert.rejects(collect([], {request: async () => ({status: 503})}), /AT_RETRY_EXHAUSTED/);
 await assert.rejects(collect([], {request: async () => ({status: 401})}), /AT_HTTP_FAILED/);
 await assert.rejects(collect([], {request: async () => ({status: 200, headers: {'content-type': 'text/html'}, body: '{}'})}), /AT_CONTENT_TYPE_INVALID/);
 await assert.rejects(collect([], {request: async () => ({...response([]), body: '{'})}), /AT_BODY_INVALID/);
 await assert.rejects(collect([], {request: async () => ({...response([]), body: ' '.repeat(4 * 1024 * 1024 + 1)})}), /AT_BODY_INVALID/);
});

test('đối soát: khớp mã, thiếu click và click sau đơn -> kết quả đúng', async () => {
 const feed = await collect([row()]);
 const click = {event: 'go', redirected: true, created_at: '2026-11-07T16:59:00Z', merchant: 'tiki', aff_sid: row().aff_sid};
 const matched = reconcileTransactions(feed, {day, click_events: [click]});
 assert.equal(matched.reconciliation.matched_orders, 1);
 assert.equal(matched.totals.approved.commission_minor, 1);
 assert.equal(matched.reconciliation.latency.mean_seconds, 60);
 assert.equal(reconcileTransactions(feed, {day, click_events: null}).reconciliation.unmatched_reasons.CLICK_DATA_MISSING, 1);
 assert.equal(reconcileTransactions(feed, {day, click_events: [{...click, created_at: '2026-11-07T17:00:01Z'}]}).reconciliation.unmatched_reasons.CLICK_AFTER_ORDER, 1);
 assert.throws(() => reconcileTransactions(feed, {day, click_events: {}, articles: []}), /AT_CLICKS_INVALID/);
});

test('đột biến: nới giới hạn trang và bỏ kiểm tiền -> test phát hiện', async () => {
 const source = await readFile(new URL('../lib/at-transactions.mjs', import.meta.url), 'utf8');
 async function mutant(before, after) {
  assert.ok(source.includes(before));
  return import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
 }
 const pages = await mutant('maxPages <= 200', 'maxPages <= 201');
 await assert.rejects(async () => assert.rejects(pages.collectTransactions({day, maxPages: 201, request: async () => response([])}), /AT_ARGUMENT_INVALID/), assert.AssertionError);
 const money = await mutant('Number.isSafeInteger(minor)', 'Number.isFinite(minor)');
 await assert.rejects(async () => assert.rejects(money.collectTransactions({day, request: async () => response([row({transaction_value: '90071992547409.92'})])}), /AT_MONEY_INVALID/), assert.AssertionError);
});

test('phân trang: trùng đơn và dữ liệu thay đổi -> đếm đúng hoặc từ chối', async () => {
 const first = Array.from({length: 50}, (_, i) => row({order_id: String(i)}));
 const run = second => collect([], {request: async ({page}) => response(page === 1 ? first : second)});
 const result = await run([first[0], row({order_id: 'new'})]);
 assert.equal(result.transactions.length, 51);
 assert.equal(result.duplicates, 1);
 assert.equal(result.pages, 2);
 await assert.rejects(run([first[0]]), /AT_REPEATED_PAGE/);
 await assert.rejects(run([{...first[0], commission: '2'}]), /AT_ORDER_CONFLICT/);
 await assert.rejects(collect([], {maxPages: 1, request: async () => response(first)}), /AT_PAGE_LIMIT/);
});

test('đối soát: mã click trùng, khác sàn và vắng mặt -> lý do chính xác', async () => {
 const feed = await collect([row()]);
 const click = {event: 'go', redirected: true, created_at: '2026-11-07T17:00:00Z', merchant: 'tiki', aff_sid: row().aff_sid};
 const reconcile = click_events => reconcileTransactions(feed, {day, click_events}).reconciliation;
 assert.equal(reconcile([click, click]).matched_orders, 1);
 assert.equal(reconcile([click, {...click, created_at: '2026-11-07T16:59:59Z'}]).unmatched_reasons.AFF_SID_AMBIGUOUS, 1);
 assert.equal(reconcile([{...click, merchant: 'shopee'}]).unmatched_reasons.MERCHANT_MISMATCH, 1);
 assert.equal(reconcile([]).unmatched_reasons.CLICK_NOT_FOUND, 1);
 assert.equal(reconcile([{...click, redirected: false}]).unmatched_reasons.CLICK_NOT_FOUND, 1);
});

test('metadata: hai lớp thống nhất, mâu thuẫn và giá trị biên -> nhận hoặc từ chối', async () => {
 const request = body => async () => ({...response([]), body});
 const valid = {page: 1, count: 1, data: {page: 1, total: 1, total_page: 1, data: [row()]}};
 assert.equal((await collect([], {request: request(valid)})).transactions[0].order_value_minor, 1234);
 await assert.rejects(collect([], {request: request({...valid, count: 2})}), /AT_METADATA_INVALID/);
 await assert.rejects(collect([], {request: request({...valid, page: -1})}), /AT_METADATA_INVALID/);
 await assert.rejects(collect([], {request: request({...valid, data: {...valid.data, total_page: 0}})}), /AT_PAGE_INVALID/);
 assert.equal((await collect([], {request: request({page: 1, total_page: 0, count: 0, data: []})})).transactions.length, 0);
});

test('đối soát: mã không hợp lệ và tổng vượt số an toàn -> lý do hoặc từ chối', async () => {
 const feed = await collect([row({aff_sid: 'bad'})]);
 assert.equal(feed.transactions[0].aff_sid, null);
 assert.equal(reconcileTransactions(feed, {day, click_events: []}).reconciliation.unmatched_reasons.AFF_SID_MISSING_OR_INVALID, 1);
 const large = await collect([row({order_id: 'one', commission: '90071992547409.91'}), row({order_id: 'two', commission: '0.01'})]);
 assert.throws(() => reconcileTransactions(large, {day, click_events: []}), /AT_SUM_OVERFLOW/);
 assert.throws(() => reconcileTransactions(feed, {day, click_events: [], articles: [{utm_campaign: 'campaign-0', utm_content: 'post-1'}]}), /AT_ARTICLES_INVALID/);
});

test('đối soát: click đúng ranh giới, thiếu mã và danh sách rỗng -> kết quả theo đầu ra', async () => {
 const feed = await collect([row()]);
 const click = {event: 'go', redirected: true, created_at: '2026-11-07T17:00:00Z', merchant: 'tiki', aff_sid: row().aff_sid};
 const run = events => reconcileTransactions(feed, {day, click_events: events});
 assert.equal(run([click]).reconciliation.latency.min_seconds, 0);
 assert.equal(run([{...click, aff_sid: null}]).reconciliation.unmatched_reasons.CLICK_NOT_FOUND, 1);
 assert.equal(run([]).reconciliation.matched_orders, 0);
 const empty = reconcileTransactions(await collect([]), {day, click_events: []});
 assert.equal(empty.reconciliation.match_rate, null);
 assert.deepEqual(empty.funnel_input.accesstrade.rows, []);
});

test('đột biến: bỏ kiểm click chuyển hướng và click sau đơn -> test phát hiện', async () => {
 const source = await readFile(new URL('../lib/at-transactions.mjs', import.meta.url), 'utf8');
 const feed = await collect([row()]);
 const click = {event: 'go', redirected: true, created_at: '2026-11-07T17:00:00Z', merchant: 'tiki', aff_sid: row().aff_sid};
 for (const [before, after, event, expected] of [
  ["raw.redirected !== true", 'false', {...click, redirected: false}, 'CLICK_NOT_FOUND'],
  ["delay < 0 ? 'CLICK_AFTER_ORDER' : null", 'null', {...click, created_at: '2026-11-07T17:00:01Z'}, 'CLICK_AFTER_ORDER']
 ]) {
  assert.ok(source.includes(before));
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
  assert.throws(() => assert.equal(mutant.reconcileTransactions(feed, {day, click_events: [event]}).reconciliation.unmatched_reasons[expected], 1), assert.AssertionError);
 }
});
}
