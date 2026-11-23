import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mergeConversions} from '../scripts/conversions-job.mjs';
const row = JSON.parse(await readFile(new URL('./fixtures/V2-10313/conversion.json', import.meta.url), 'utf8'));
const now = '2026-11-14T00:00:00Z';
test('upsert: newer transaction -> exact values', () => {
 const result = mergeConversions([row], [{...row, status:1, amount:200, updated_at:now}], now);
 assert.equal(result[0].status, 1); assert.equal(result[0].amount, 200); assert.equal(result[0].reconciled_at, now);
});
test('upsert: missing identifier -> error', () => assert.throws(() => mergeConversions([], [{...row, tx_id:''}], now), /CONVERSION_INVALID/));
test('upsert: older and zero values -> retain latest', () => {
 const result = mergeConversions([{...row, status:2, updated_at:now}], [row], now);
 assert.equal(result[0].status, 2); assert.equal(result[0].commission, 0); assert.equal(result[0].reconciled_at, undefined);
});
test('upsert: conflicting duplicate -> error', () => assert.throws(() => mergeConversions([row], [{...row, amount:0}], now), /CONVERSION_CONFLICT/));
test('upsert: empty and large inputs -> preserve all distinct keys', () => {
 assert.deepEqual(mergeConversions([], [], now), []);
 const batch = Array.from({length:1000}, (_, i) => ({...row, tx_id:String(i)}));
 assert.equal(new Set(mergeConversions([], batch, now).map(item => item.tx_id)).size, batch.length);
});

test('upsert: replay of a reconciled transaction -> refresh reconciliation without conflict', () => {
 const previous = mergeConversions([], [row], now), later = '2026-11-15T00:00:00Z';
 const result = mergeConversions(previous, [row], later);
 assert.deepEqual(result, [{...row, reconciled_at:later}]);
 assert.equal(previous[0].reconciled_at, now);
});

test('upsert: reordered fields and different reconciliation metadata -> same transaction', () => {
 const reordered = Object.fromEntries(Object.entries(row).reverse());
 assert.deepEqual(mergeConversions([{...row, reconciled_at:now}], [{...reordered, reconciled_at:'2026-11-02T00:00:00Z'}], now),
  [{...row, reconciled_at:now}]);
});

test('upsert: all statuses, attribution and source -> preserve exact fields without mutating inputs', () => {
 const input = [0, 1, 2].map(status => ({...row, tx_id:'tx-' + status, status}));
 const before = structuredClone(input);
 assert.deepEqual(mergeConversions([], input, now), input.map(item => ({...item, reconciled_at:now})));
 assert.deepEqual(input, before);
});

test('upsert: missing or invalid required fields -> reject the entire batch', () => {
 for (const field of ['tx_id', 'campaign', 'status', 'amount', 'commission', 'updated_at']) {
  const invalid = {...row}; delete invalid[field];
  assert.throws(() => mergeConversions([], [row, invalid], now), /CONVERSION_INVALID/, field);
 }
 for (const patch of [{tx_id:' '}, {campaign:' '}, {status:'1'}, {status:3}, {amount:-1}, {amount:Infinity},
  {commission:-1}, {commission:NaN}, {updated_at:'invalid'}])
  assert.throws(() => mergeConversions([], [{...row, ...patch}], now), /CONVERSION_INVALID/);
});

test('upsert: invalid batches and reconciliation clock -> reject before output', () => {
 for (const args of [[null, [], now], [[], {}, now], [[], [], 'invalid']])
  assert.throws(() => mergeConversions(...args), /CONVERSIONS_INPUT_INVALID/);
 for (const invalid of [null, [], {}, 0])
  assert.throws(() => mergeConversions([], [invalid], now), /CONVERSION_INVALID/);
});

test('upsert: older incoming rows and empty feed -> retain prior reconciliation and unrelated rows', () => {
 const previous = [{...row, status:2, updated_at:now, reconciled_at:now}, {...row, tx_id:'untouched'}];
 assert.deepEqual(mergeConversions(previous, [row], '2026-11-15T00:00:00Z'), previous);
 assert.deepEqual(mergeConversions(previous, [], now), previous);
});

test('upsert: repeated keys in either order -> select latest once and preserve zero money', () => {
 const latest = {...row, amount:0, commission:0, status:2, updated_at:now};
 for (const incoming of [[row, latest, row], [latest, row, latest]])
  assert.deepEqual(mergeConversions([], incoming, now), [{...latest, reconciled_at:now}]);
});

test('upsert: equal-time attribution or money conflict -> reject without changing stored rows', () => {
 const previous = [{...row, reconciled_at:now}], before = structuredClone(previous);
 for (const patch of [{status:1}, {campaign:'102'}, {commission:1}, {utm_content:'khác'}, {click_time:null}])
  assert.throws(() => mergeConversions(previous, [{...row, ...patch}], now), /CONVERSION_CONFLICT/);
 assert.deepEqual(previous, before);
});

test('upsert: all rows invalid in a large batch -> fail without partial output', () => {
 const invalid = Array.from({length:10000}, (_, index) => ({...row, tx_id:String(index), status:9}));
 assert.throws(() => mergeConversions([row], invalid, now), /CONVERSION_INVALID/);
 assert.equal(row.status, 0);
});

test('thời điểm: chuỗi có múi giờ -> chọn giao dịch mới hơn theo thời gian thực', () => {
 const previous = {...row, updated_at:'2026-11-13T23:59:59Z'};
 const latest = {...row, status:1, updated_at:'2026-11-13T19:00:00-05:00'};
 assert.deepEqual(mergeConversions([previous], [latest], now), [{...latest, reconciled_at:now}]);
});

test('thời điểm: số hoặc mảng có thể ép thành ngày -> từ chối cả dữ liệu cũ và mới', () => {
 for (const updated_at of [0, [now]]) {
  const invalid = {...row, updated_at};
  assert.throws(() => mergeConversions([invalid], [], now), /CONVERSION_INVALID/);
  assert.throws(() => mergeConversions([], [invalid], now), /CONVERSION_INVALID/);
 }
});

test('thời điểm: mốc Unix bằng 0 -> nhận chuỗi ngày, từ chối đồng hồ sai kiểu', () => {
 const epoch = '1970-01-01T00:00:00Z', transaction = {...row, updated_at:epoch};
 assert.deepEqual(mergeConversions([], [transaction], epoch), [{...transaction, reconciled_at:epoch}]);
 for (const invalid of [0, [now]])
  assert.throws(() => mergeConversions([], [transaction], invalid), /CONVERSIONS_INPUT_INVALID/);
});

test('thời điểm: dòng sai kiểu ở cuối lô lớn -> từ chối toàn bộ, giữ giao dịch đã lưu', () => {
 const previous = [{...row, reconciled_at:now}], before = structuredClone(previous);
 const incoming = Array.from({length:1000}, (_, index) => ({...row, tx_id:String(index)}));
 incoming.push({...row, updated_at:[now]});
 assert.throws(() => mergeConversions(previous, incoming, now), /CONVERSION_INVALID/);
 assert.deepEqual(previous, before);
});

test('upsert: broken freshness, status or timestamp check -> contract checks catch the mutation', async () => {
 const source = await readFile(new URL('../scripts/conversions-job.mjs', import.meta.url), 'utf8');
 const verify = merge => {
  const latest = {...row, status:1, amount:200, updated_at:now};
  assert.deepEqual(merge([row], [latest], now), [{...latest, reconciled_at:now}]);
  assert.throws(() => merge([], [{...row, status:3}], now), /CONVERSION_INVALID/);
  assert.throws(() => merge([], [{...row, updated_at:[now]}], now), /CONVERSION_INVALID/);
  assert.throws(() => merge([], [row], 0), /CONVERSIONS_INPUT_INVALID/);
 };
 verify(mergeConversions);
 for (const [before, after] of [
  ['Date.parse(row.updated_at) > Date.parse(old.updated_at)', 'Date.parse(row.updated_at) < Date.parse(old.updated_at)'],
  ['![0, 1, 2].includes(row.status)', 'false'],
  ["typeof row.updated_at !== 'string'", 'false'],
  ["typeof reconciledAt !== 'string'", 'false']
 ]) {
  assert.ok(source.includes(before));
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
  assert.throws(() => verify(mutant.mergeConversions), assert.AssertionError);
 }
});
