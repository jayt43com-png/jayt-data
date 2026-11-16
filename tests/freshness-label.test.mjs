import test from 'node:test';
import assert from 'node:assert/strict';
import { freshnessLabel } from '../lib/freshness-label.mjs';

const now = new Date('2026-11-15T12:00:00Z');
const minute = 60_000;
const cases = [
  ['vừa kiểm', 0, 'fresh', 'Vừa kiểm'],
  ['59 phút', 59 * minute, 'fresh', 'Vừa kiểm'],
  ['sát 60 phút', 60 * minute - 1, 'fresh', 'Vừa kiểm'],
  ['60 phút', 60 * minute, 'ok', 'Kiểm 1 giờ trước'],
  ['3 giờ', 180 * minute, 'ok', 'Kiểm 3 giờ trước'],
  ['23 giờ', 23 * 60 * minute, 'ok', 'Kiểm 23 giờ trước'],
  ['sát 24 giờ', 24 * 60 * minute - 1, 'ok', 'Kiểm 23 giờ trước'],
  ['24 giờ', 24 * 60 * minute, 'ok', 'Kiểm hôm qua'],
  ['48 giờ', 48 * 60 * minute, 'ok', 'Kiểm 2 ngày trước'],
  ['72 giờ', 72 * 60 * minute, 'ok', 'Kiểm 3 ngày trước'],
  ['quá 72 giờ', 72 * 60 * minute + 1, 'stale', null],
  ['tương lai', -1, 'unknown', null],
];
for (const [name, age, level, label] of cases) {
  test(`độ tuổi: ${name} -> ${level}`, () => {
    assert.deepEqual(freshnessLabel(new Date(now.getTime() - age).toISOString(), now), { level, label });
  });
}
for (const value of [null, undefined, '', 'không phải ngày', 0, {}, new Date(NaN)]) {
  test(`độ tuổi: dữ liệu sai ${String(value)} -> unknown`, () => {
    assert.deepEqual(freshnessLabel(value, now), { level: 'unknown', label: null });
  });
}
test('độ tuổi: thời điểm hiện tại sai -> unknown', () => {
  assert.deepEqual(freshnessLabel(now, 'sai'), { level: 'unknown', label: null });
});
