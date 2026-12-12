// 13/12 M1: lọc món cũ khỏi khóa khách đọc, giữ tối thiểu 100 món mỗi sàn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {locTuoi} from '../scripts/kv-deals-refresh.mjs';
const NOW = Date.parse('2026-12-13T00:00:00Z'), r = (p, h, i) => ({platform: p, observed_at: new Date(NOW - h * 3600e3).toISOString(), payload: '{"id":"' + p + i + '"}'});
test('mon qua 6 gio bi bo khi san con du 100 mon tuoi', () => {
  const rows = [...Array(120)].map((_, i) => r('A', 1, i)).concat([...Array(30)].map((_, i) => r('A', 10, i)));
  const k = locTuoi(rows, NOW); assert.equal(k.rows.length, 120); assert.equal(k.bo.A, 30);
});
test('san thieu mon tuoi thi giu mon cu moi nhat cho du 100, khong bo het', () => {
  const rows = [...Array(40)].map((_, i) => r('B', 1, i)).concat([...Array(90)].map((_, i) => r('B', 7 + i / 10, i)));
  const k = locTuoi(rows, NOW); assert.equal(k.rows.length, 100); assert.equal(k.bo.B, 30);
  assert.ok(k.rows.filter((x) => Date.parse(x.observed_at) < NOW - 6 * 3600e3).every((x) => Date.parse(x.observed_at) >= NOW - 13 * 3600e3));
});
test('san duoi 100 mon thi giu nguyen', () => { const rows = [...Array(50)].map((_, i) => r('C', 20, i)); assert.equal(locTuoi(rows, NOW).rows.length, 50); });
