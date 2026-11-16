import test from 'node:test';
import assert from 'node:assert/strict';
import {openingHoursSummary} from '../lib/opening-hours-summary.mjs';

const span = (days, open = '08:00', close = '17:00', closes_next_day = false) => ({days, open, close, closes_next_day});
const all = [0, 1, 2, 3, 4, 5, 6];
const cases = [
 ['đủ tuần', [span(all, '07:00', '22:00')], 'Hàng ngày 07:00-22:00'],
 ['ngày trong tuần và thứ bảy', [span([1, 2, 3, 4, 5]), span([6], '08:00', '12:00')], 'T2-T6 08:00-17:00; T7 08:00-12:00'],
 ['24 giờ', [span(all, '00:00', '00:00', true)], 'Hàng ngày 00:00-00:00'],
 ['hai khoảng mỗi ngày', [span(all, '13:00', '17:00'), span(all, '08:00', '12:00')], 'Hàng ngày 08:00-12:00, 13:00-17:00'],
 ['qua nửa đêm', [span([6], '18:00', '02:00', true)], 'T7 18:00-02:00'],
 ['thiếu chủ nhật', [span([1, 2, 3, 4, 5, 6])], 'T2-T7 08:00-17:00'],
 ['chủ nhật riêng', [span([0])], 'CN 08:00-17:00'],
 ['ngày không liền nhau', [span([1, 3])], 'T2 08:00-17:00; T4 08:00-17:00'],
 ['trùng khoảng và ngày', [span([1, 1]), span([1])], 'T2 08:00-17:00'],
 ['rỗng', [], null],
 ['không phải mảng', null, null],
 ['thiếu cờ qua ngày', [{days: [1], open: '08:00', close: '17:00'}], null],
 ['ngày ngoài biên', [span([7])], null],
 ['giờ không hợp lệ', [span([1], '24:00', '02:00', true)], null],
 ['đảo giờ không có cờ', [span([1], '18:00', '02:00')], null],
 ['cờ qua ngày sai', [span([1], '08:00', '17:00', true)], null],
 ['một khoảng sai trong nhiều khoảng', [span([1]), span([], '08:00', '12:00')], null],
 ['đủ tuần từ nhiều khoảng', all.map(day => span([day])), 'Hàng ngày 08:00-17:00'],
];
for (const [scenario, input, expected] of cases) test(`tóm tắt giờ: ${scenario} -> ${expected}`, () => {
 assert.equal(openingHoursSummary(input), expected);
});
