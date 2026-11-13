import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {collectTransactions, dayWindow, vnDay, reconcileTransactions} from '../lib/at-transactions.mjs';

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
