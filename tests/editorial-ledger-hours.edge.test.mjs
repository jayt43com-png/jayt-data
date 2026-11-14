import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validateHours, evaluateHours} from '../lib/editorial-ledger-hours.mjs';

const schedule = intervals => ({week: Object.fromEntries(Array.from({length: 7}, (_, day) => [day, intervals]))});
const open = schedule([['09:00', '17:00']]);
const at = Date.parse('2025-01-06T09:00:00+07:00');

test('validateHours: lịch rỗng và giờ biên hợp lệ', () => {
 assert.equal(validateHours(schedule([])), true);
 assert.equal(validateHours(schedule([['00:00', '24:00']])), true);
});

test('validateHours: giá trị rỗng, null và số không phải lịch', () => {
 for (const value of ['', null, 0, -1, Number.MAX_VALUE, {}, []]) assert.equal(validateHours(value), false);
});

test('validateHours: giờ sai và khoảng có hai đầu bằng nhau bị từ chối', () => {
 for (const pair of [['-1:00', '10:00'], ['09:00', '999999:00'], ['09:00', '09:00'], [null, '10:00']]) {
  assert.equal(validateHours(schedule([pair])), false);
 }
});

test('evaluateHours: thời điểm mở và đóng đúng ranh giới', () => {
 assert.equal(evaluateHours(open, at).openNow, true);
 assert.equal(evaluateHours(open, at - 1).openNow, false);
 assert.equal(evaluateHours(open, at + 8 * 3600000).openNow, false);
 assert.equal(evaluateHours(open, at).closeAt, '2025-01-06T10:00:00.000Z');
});

test('evaluateHours: lịch rỗng và thời gian không, âm', () => {
 for (const now of [0, -1]) assert.deepEqual(evaluateHours(schedule([]), now), {
  timeZone: 'Asia/Ho_Chi_Minh', openNow: false, openLate: false, closeAt: null
 });
});

test('evaluateHours: dữ liệu sai và thời gian ngoài miền ngày bị từ chối', () => {
 for (const now of [null, '', NaN, Infinity]) assert.throws(() => evaluateHours(open, now), /HOURS_INVALID/);
 assert.throws(() => evaluateHours(null, at), /HOURS_INVALID/);
 assert.throws(() => evaluateHours(schedule([['09:00', '09:00']]), at), /HOURS_INVALID/);
 assert.throws(() => evaluateHours(open, Number.MAX_VALUE), RangeError);
});

test('đột biến: bộ kiểm bắt sai điều kiện hai đầu bằng nhau', async () => {
 const source = await readFile(new URL('../lib/editorial-ledger-hours.mjs', import.meta.url), 'utf8');
 const original = 'clock(pair[0]) === clock(pair[1], true)';
 assert.ok(source.includes(original));
 const mutated = source.replace(original, 'clock(pair[0]) !== clock(pair[1], true)');
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 const check = fn => assert.equal(fn(schedule([['09:00', '09:00']])), false);
 check(validateHours);
 assert.throws(() => check(copy.validateHours), assert.AssertionError);
});

test('đột biến: bộ kiểm bắt sai điều kiện thời điểm đóng', async () => {
 const source = await readFile(new URL('../lib/editorial-ledger-hours.mjs', import.meta.url), 'utf8');
 const original = 'now < span.end';
 assert.ok(source.includes(original));
 const mutated = source.replace(original, 'now <= span.end');
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 const check = fn => assert.equal(fn(open, at + 8 * 3600000).openNow, false);
 check(evaluateHours);
 assert.throws(() => check(copy.evaluateHours), assert.AssertionError);
});
