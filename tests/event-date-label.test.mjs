import test from 'node:test';
import assert from 'node:assert/strict';
import { eventDateLabel } from '../lib/event-date-label.mjs';

const now = '2026-11-16T03:00:00Z';
const cases = [
  ['hôm nay: cùng ngày -> hôm nay', '2026-11-16', '2026-11-16', now, 'today', 'Hôm nay'],
  ['hôm nay: đang diễn ra -> hôm nay', '2026-11-15', '2026-11-18', now, 'today', 'Hôm nay'],
  ['ngày mai: ngày kế -> ngày mai', '2026-11-17', '2026-11-17', now, 'soon', 'Ngày mai'],
  ['cuối tuần: thứ bảy tuần này -> cuối tuần', '2026-11-21', '2026-11-21', now, 'soon', 'Cuối tuần này'],
  ['cuối tuần: chủ nhật tuần này -> cuối tuần', '2026-11-22', '2026-11-22', now, 'soon', 'Cuối tuần này'],
  ['cuối tuần: tuần sau -> ngày cụ thể', '2026-11-28', '2026-11-28', now, 'upcoming', '28/11'],
  ['nhiều ngày: cùng tháng -> khoảng ngày', '2026-11-24', '2026-11-26', now, 'upcoming', '24–26/11'],
  ['nhiều ngày: qua tháng -> hai tháng', '2026-11-30', '2026-12-02', now, 'upcoming', '30/11–2/12'],
  ['một ngày: tương lai -> ngày cụ thể', '2026-11-24', '2026-11-24', now, 'upcoming', '24/11'],
  ['đã qua: ngày trước -> past', '2026-11-15', '2026-11-15', now, 'past', null],
  ['đã qua: đúng thời điểm kết thúc -> hôm nay', '2026-11-16T02:00:00Z', '2026-11-16T03:00:00Z', now, 'today', 'Hôm nay'],
  ['múi giờ: qua nửa đêm Việt Nam -> hôm nay', '2026-11-17T00:00:00+07:00', '2026-11-17T23:00:00+07:00', '2026-11-16T17:00:00Z', 'today', 'Hôm nay'],
  ['múi giờ: trước nửa đêm Việt Nam -> ngày mai', '2026-11-17', '2026-11-17', '2026-11-16T16:59:59Z', 'soon', 'Ngày mai'],
  ['thiếu ngày: không có bắt đầu -> unknown', null, '2026-11-17', now, 'unknown', null],
  ['thiếu ngày: không có kết thúc -> unknown', '2026-11-17', null, now, 'unknown', null],
  ['ngày sai: không hợp lệ -> unknown', '2026-02-30', '2026-03-01', now, 'unknown', null],
  ['ngày đảo: kết thúc trước bắt đầu -> unknown', '2026-11-24', '2026-11-20', now, 'unknown', null],
  ['thiếu giờ hiện tại: không đoán -> unknown', '2026-11-24', '2026-11-25', null, 'unknown', null],
];
for (const [name, start, end, current, state, label] of cases) {
  test(name, () => assert.deepEqual(eventDateLabel(start, end, current), { state, label }));
}
