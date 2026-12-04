import test from 'node:test';
import assert from 'node:assert/strict';
import {venueHoursLabel} from '../lib/venue-hours-label.mjs';

// 03/12 TDH: 40/40 quán có giờ thật (opening_hours) bị in giờ đóng 22:30 vì nhãn trạng thái "Đóng cửa · mở 06:00" bị gắn đuôi "- 22:30".
test('nhãn trạng thái + giờ thật -> dùng giờ thật', () => {
  assert.equal(venueHoursLabel('Đóng cửa · mở 06:00', '06:00-17:30', '07:00 - 22:30'), '06:00 - 17:30');
  assert.equal(venueHoursLabel('Đang mở · tới 22:30', '06:30-22:00', '07:00 - 22:00'), '06:30 - 22:00');
});

test('giờ thật nhiều khung giữ đủ khung', () => {
  assert.equal(venueHoursLabel('', '06:00-10:00, 16:00-22:00', '07:00 - 22:00'), '06:00 - 10:00, 16:00 - 22:00');
});

test('nhãn trạng thái không có giờ thật -> không bịa giờ đóng', () => {
  assert.equal(venueHoursLabel('Đóng cửa · mở 07:00', '', '07:00 - 22:30'), '');
  assert.equal(venueHoursLabel('Đóng cửa, mở 07:00', null, '07:00 - 22:30'), '');
});

test('nhãn giờ khung có sẵn (nguồn menu) giữ nguyên, bỏ tiền tố', () => {
  assert.equal(venueHoursLabel('Giờ theo nguồn: 06:30 - 21:00', '', '07:00 - 22:00'), '06:30 - 21:00');
  assert.equal(venueHoursLabel('06:30 - 21:00', '06:00-17:30', '07:00 - 22:00'), '06:00 - 17:30');
});

test('giờ thật sai dạng thì không dùng', () => {
  assert.equal(venueHoursLabel('06:30 - 21:00', 'Mo-Su 06:00-17:30', '07:00 - 22:00'), '06:30 - 21:00');
  assert.equal(venueHoursLabel('Đóng cửa · mở 07:00', '25:00-26:00', 'x'), '');
});

// 04/12 TĐH (sổ gộp dòng 47): không nhãn, không giờ thật thì KHÔNG điền giờ mặc định của kệ (khách thấy 'Đang mở · tới 22:00' bịa).
test('không nhãn, không giờ thật -> để trống, không bịa giờ', () => {
  assert.equal(venueHoursLabel('', '', '07:00 - 22:30'), '');
  assert.equal(venueHoursLabel(null, undefined, '07:00 - 22:00'), '');
  assert.equal(venueHoursLabel('mở đến 23:59', '', '07:00 - 22:30'), '07:00 - 23:00');
});
