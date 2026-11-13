import test from 'node:test';
import assert from 'node:assert/strict';
import {currentBestHours, bestHours} from '../lib/best-hours.mjs';

const day = 86400000, now = Date.parse('2026-12-20T05:00:00Z');
const claim = {hours: [0, 23], day_of_week: 6, median_gap_pct: 5, n: 20};
const report = (changes = {}) => ({schema: 'jayt-best-hours-v1', as_of: new Date(now - day).toISOString(),
 history_days: 30, eligible_from: new Date(now - 2 * day).toISOString(),
 best_hours: {'phụ kiện': {shopee: {...claim}}}, ...changes});
const slice = value => currentBestHours(value, {now});

test('báo cáo: đủ ngưỡng -> giữ đúng số liệu', () => {
 const out = slice(report());
 assert.deepEqual(out.best_hours['phụ kiện'].shopee, claim);
 assert.equal(out.best_hours_status.ready, true);
 assert.equal(out.best_hours_status.history_days, 30);
});
test('báo cáo: thiếu thời điểm kiểm -> loại báo cáo', () => {
 const input = report(); delete input.as_of;
 assert.deepEqual(slice(input), {});
});
test('độ mới: đúng 8 ngày -> nhận, quá 8 ngày một mili giây -> loại', () => {
 assert.deepEqual(slice(report({as_of: new Date(now - 8 * day).toISOString(), eligible_from: new Date(now - 8 * day).toISOString()})).best_hours['phụ kiện'].shopee, claim);
 assert.deepEqual(slice(report({as_of: new Date(now - 8 * day - 1).toISOString()})), {});
});
test('thời điểm đủ lịch sử: bằng giờ báo cáo -> nhận, sau một mili giây -> chưa sẵn sàng', () => {
 const asOf = now - day;
 assert.equal(slice(report({eligible_from: new Date(asOf).toISOString()})).best_hours_status.ready, true);
 const out = slice(report({eligible_from: new Date(asOf + 1).toISOString()}));
 assert.equal(out.best_hours_status.ready, false);
 assert.equal(Object.hasOwn(out, 'best_hours'), false);
});
test('tuyên bố: thiếu số quan sát -> loại riêng tuyên bố', () => {
 const incomplete = {...claim}; delete incomplete.n;
 const out = slice(report({best_hours: {'phụ kiện': {shopee: incomplete, tiki: claim}}}));
 assert.deepEqual(out.best_hours['phụ kiện'], {tiki: claim});
});
test('tuyên bố: giờ và ngày ngoài biên -> loại', () => {
 for (const changes of [{hours: []}, {hours: [-1]}, {hours: [24]}, {hours: [1.5]}, {day_of_week: -1}, {day_of_week: 7}, {n: 19}, {median_gap_pct: 4.9}]) {
  const out = slice(report({best_hours: {'phụ kiện': {shopee: {...claim, ...changes}}}}));
  assert.equal(Object.hasOwn(out, 'best_hours'), false, JSON.stringify(changes));
 }
});
test('tuyên bố: nhiều sàn lỗi cùng một sàn hợp lệ -> chỉ giữ sàn hợp lệ', () => {
 const platforms = Object.fromEntries(Array.from({length: 100}, (_, i) => [`invalid${i}`, claim]));
 platforms.tiki = claim;
 assert.deepEqual(slice(report({best_hours: {'phụ kiện': platforms}})).best_hours, {'phụ kiện': {tiki: claim}});
});
test('quan sát: tất cả đầu vào lỗi -> không có lịch sử hoặc giờ vàng', () => {
 const rows = Array.from({length: 100}, () => ({item_id: 'a', platform: 'shopee', category: 'phụ kiện', price_vnd: 0, observed_at: new Date(now - 40 * day).toISOString()}));
 assert.deepEqual(bestHours(rows, {now}), {best_hours: {}, history_days: 0, eligible_from: null, subsections: 0});
});
