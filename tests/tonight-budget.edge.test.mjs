import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {tonightBudget} from '../lib/tonight-budget.mjs';

const now = Date.parse('2026-11-12T10:30:00+07:00');
const item = (id, priceVnd) => ({id, title: id, priceVnd, status: 'AVAILABLE',
 goPath: `/go/snapshot-${id}`, source: {label: 'fixture', checkedAt: new Date(now).toISOString()},
 expiresAt: new Date(now + 86400000).toISOString(), district: 'hai-chau'});
const snapshot = {shelves: [
 {id: 'danang-places', items: [item('meal', 40000)]},
 {id: 'danang-coffee', items: [item('cafe', 30000)]}
]};
const exactBudget = fn => assert.equal(fn(snapshot, {now, budgetVnd: 140000})[0]?.total_vnd, 140000);

test('ngân sách: tổng bằng mức cho phép -> nhận đúng giá', () => exactBudget(tonightBudget));
test('ngân sách: thấp hơn tổng một đồng -> không có gói', () => {
 assert.deepEqual(tonightBudget(snapshot, {now, budgetVnd: 139999}), []);
});
test('snapshot: rỗng hoặc thiếu -> mảng rỗng', () => {
 for (const value of [null, undefined, {}, {shelves: []}, {shelves: [{id: 'other', items: []}]}])
  assert.deepEqual(tonightBudget(value, {now}), []);
});
test('tham số: ngân sách và số người không hợp lệ -> báo lỗi', () => {
 for (const key of ['budgetVnd', 'people']) for (const value of [null, 0, -1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1])
  assert.throws(() => tonightBudget(snapshot, {now, [key]: value}), /TONIGHT_INPUT_INVALID/);
});
test('thời gian: không hữu hạn hoặc sai kiểu -> báo lỗi', () => {
 for (const value of [NaN, Infinity, -Infinity, 'now', null])
  assert.throws(() => tonightBudget(snapshot, {now: value}), /TONIGHT_INPUT_INVALID/);
});
test('tham số: số nguyên dương lớn nhất an toàn -> chấp nhận', () => {
 assert.deepEqual(tonightBudget(null, {now: 0, budgetVnd: Number.MAX_SAFE_INTEGER, people: Number.MAX_SAFE_INTEGER}), []);
});
test('đột biến: bỏ dấu bằng ở giới hạn ngân sách -> phép kiểm phát hiện lỗi', async () => {
 const path = new URL('../lib/tonight-budget.mjs', import.meta.url);
 const original = await readFile(path, 'utf8');
 const mutant = original.replace('total <= budgetVnd', 'total < budgetVnd');
 assert.notEqual(mutant, original);
 const resolved = mutant.replace(/from '(\.\/[^']+)'/g, (_, specifier) => `from '${new URL(specifier, path).href}'`);
 const {tonightBudget: mutated} = await import(`data:text/javascript;base64,${Buffer.from(resolved).toString('base64')}`);
 assert.throws(() => exactBudget(mutated), assert.AssertionError);
});
