// 10/12 M2: coupon-shopee ghi D1 theo lô (≤100 tham số/lệnh) thay vì mỗi mã một lượt gọi.
import test from 'node:test';
import assert from 'node:assert/strict';
import {publishFeedDelta} from '../lib/local-delta-sync.mjs';

const mk = i => ({id: 'shopee:' + i, code: 'C' + i, merchant: 'shopee', title: 't' + i, expiry_known: true});
const capture = () => { const calls = []; return {calls, query: async (sql, params) => { calls.push({sql, params}); }}; };

test('12 mã thay đổi -> 3 lệnh, mỗi lệnh <= 100 tham số, đủ 12 dòng', async () => {
  const {calls, query} = capture();
  await publishFeedDelta({changed: Array.from({length: 12}, (_, i) => mk(i)), removed: [], prices: []}, query, {kind: 'coupon', runId: 'r1'});
  assert.equal(calls.length, 3);
  for (const c of calls) { assert.ok(c.params.length <= 100); assert.equal((c.sql.match(/\?/g) || []).length, c.params.length); assert.match(c.sql, /ON CONFLICT \(id\) DO UPDATE/); }
  assert.equal(calls.reduce((n, c) => n + c.params.length, 0), 12 * 17);
  assert.equal(calls[0].params[16], 'r1'); assert.equal(calls[0].params[15], 1);
});

test('id trùng trong một lần -> giữ bản cuối, không đưa 2 dòng cùng id vào một lệnh', async () => {
  const {calls, query} = capture();
  await publishFeedDelta({changed: [mk(1), {...mk(1), code: 'MOI'}, mk(2)], removed: [], prices: []}, query, {kind: 'coupon', runId: 'r'});
  assert.equal(calls.length, 1); assert.equal(calls[0].params.length, 2 * 17); assert.ok(calls[0].params.includes('MOI')); assert.ok(!calls[0].params.includes('C1'));
});

test('xóa 95 mã -> 2 lệnh DELETE IN, chỉ merchant shopee', async () => {
  const {calls, query} = capture();
  await publishFeedDelta({changed: [], removed: Array.from({length: 95}, (_, i) => 'shopee:' + i), prices: []}, query, {kind: 'coupon', runId: 'r'});
  assert.equal(calls.length, 2); assert.equal(calls[0].params.length, 90); assert.equal(calls[1].params.length, 5);
  assert.match(calls[0].sql, /DELETE FROM coupon_feed_shopee WHERE id IN \(.*\) AND merchant = 'shopee'/);
});

test('không có thay đổi -> 0 lệnh', async () => {
  const {calls, query} = capture();
  await publishFeedDelta({changed: [], removed: [], prices: []}, query, {kind: 'coupon', runId: 'r'});
  assert.equal(calls.length, 0);
});

test('deal vẫn ghi từng dòng như cũ (không đổi hành vi)', async () => {
  const {calls, query} = capture();
  await publishFeedDelta({changed: [{domain: 'tiki.vn', product_id: '1', price_vnd: 1}], removed: [], prices: []}, query, {kind: 'deal', runId: 'r'});
  assert.equal(calls.length, 1); assert.match(calls[0].sql, /INSERT INTO deal_feed/); assert.equal(calls[0].params.length, 15);
});
