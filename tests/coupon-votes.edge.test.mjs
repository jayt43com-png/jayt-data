import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readCouponVotes, COUPON_VOTES_READ } from '../lib/coupon-votes.mjs';

const queryReturning = results => async () => ({ results });
const unavailable = { message: 'COUPON_VOTES_UNAVAILABLE' };

for (const now of [0, -1, null, 8640000000000000]) {
 test(`thời gian: ${now} -> cửa sổ hai giờ`, async () => {
  const events = [{ id: 'fixture' }];
  let args;
  const output = await readCouponVotes(async (...received) => { args = received; return { results: events }; }, { now });
  assert.deepEqual(output.events, events);
  assert.deepEqual(args, [COUPON_VOTES_READ, [new Date(now - 7200000).toISOString(), new Date(now).toISOString()]]);
 });
}

test('kết quả: mảng rỗng -> giữ nguyên', async () => {
 assert.deepEqual(await readCouponVotes(queryReturning([]), { now: 0 }), { events: [] });
});

test('kết quả: null -> báo không khả dụng', async () => {
 await assert.rejects(readCouponVotes(async () => null, { now: 0 }), unavailable);
});

test('kết quả: không phải mảng -> báo không khả dụng', async () => {
 await assert.rejects(readCouponVotes(queryReturning({ length: 0 }), { now: 0 }), unavailable);
});

test('thời gian: ngoài miền ngày -> lỗi', async () => {
 await assert.rejects(readCouponVotes(queryReturning([]), { now: Infinity }), RangeError);
});

test('truy vấn: không phải hàm -> lỗi', async () => {
 await assert.rejects(readCouponVotes(null, { now: 0 }), TypeError);
});

async function checkLimit(fn) {
 const atLimit = Array(100000).fill(null);
 assert.equal((await fn(queryReturning(atLimit), { now: 0 })).events, atLimit);
 await assert.rejects(fn(queryReturning([...atLimit, null]), { now: 0 }), unavailable);
}

test('giới hạn: đúng ngưỡng và vượt một -> nhận rồi từ chối', async () => {
 await checkLimit(readCouponVotes);
});

test('đột biến: đổi > thành >= -> kiểm tra ngưỡng bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/coupon-votes.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('result.results.length > 100000', 'result.results.length >= 100000');
 assert.notEqual(mutated, source);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 await assert.rejects(checkLimit(copy.readCouponVotes));
});
