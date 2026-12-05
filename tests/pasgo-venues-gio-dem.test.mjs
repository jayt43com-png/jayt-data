import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePasgoVenue, pasgoHoursToday, pasgoHoursLabel} from '../lib/pasgo-venues.mjs';

// 06/12 TĐH: ban đêm PasGo đổi dòng trạng thái thành "Sắp mở cửa: 10:30" (không có giờ đóng) -> bộ đọc bỏ mọi quán (vòng 23:10: 57 trang, 0 quán).
const page = (body) => `<html><body><h1>Thai Market - Trần Quốc Toản</h1><div>${body}</div></body></html>`;
const HEAD_DEM = 'Thai Market - Trần Quốc Toản Số 04 Trần Quốc Toản, P. Hải Châu, Đà Nẵng Loại hình: Gọi món Thái Khoảng giá : 250.000 - 350.000 đ/người Sắp mở cửa: 10:30 Đề xuất Tóm tắt Bảng giá Giờ hoạt động Chi tiết';
const DAYS = ['Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy', 'Chủ nhật'];
const GIO = (ca = '10:30 - 22:00', sat = ca) => ' Giờ hoạt động ' + DAYS.map((d) => d + ' ' + (d === 'Thứ bảy' ? sat : ca)).join(' ') + ' Đang cập nhật...';
const URL = 'https://pasgo.vn/nha-hang/thai-market-tran-quoc-toan-2420';
const SUN_NIGHT = Date.parse('2026-12-05T17:40:00Z'); // 00:40 Chủ nhật 06/12 giờ VN
const SAT_NIGHT = Date.parse('2026-12-05T16:30:00Z'); // 23:30 Thứ bảy 05/12 giờ VN
const label = (body, now = SUN_NIGHT) => parsePasgoVenue(page(body), {pageUrl: URL, now})?.open_label ?? null;

test('đêm "Sắp mở cửa: HH:MM": lấy giờ hôm nay trong bảng Giờ hoạt động', () => {
  const v = parsePasgoVenue(page(HEAD_DEM + GIO()), {pageUrl: URL, now: SUN_NIGHT});
  assert.ok(v);
  assert.equal(v.open_label, '10:30 - 22:00');
  assert.deepEqual([v.price_range.min_vnd, v.price_range.max_vnd], [250000, 350000]);
});

test('thứ tính theo giờ VN (UTC+7), không theo UTC', () => {
  assert.equal(label(HEAD_DEM + GIO('10:30 - 22:00', '09:00 - 23:30'), SAT_NIGHT), '09:00 - 23:30');
  assert.equal(label(HEAD_DEM + GIO('10:30 - 22:00', '09:00 - 23:30'), SUN_NIGHT), '10:30 - 22:00');
});

test('quán bán hai ca: giữ đủ hai ca, không chỉ ca đầu', () => {
  assert.equal(label(HEAD_DEM + GIO('09:00 - 14:00 16:30 - 21:00')), '09:00 - 14:00, 16:30 - 21:00');
});

test('quán mở qua nửa đêm: bảng thắng dòng "Đang mở cửa: 00:00 - 03:00"', () => {
  const head = HEAD_DEM.replace('Sắp mở cửa: 10:30', 'Đang mở cửa: 00:00 - 03:00');
  assert.equal(label(head + GIO('00:00 - 03:00 17:00 - 23:59')), '17:00 - 03:00');
});

test('không có bảng thì dùng dòng trạng thái có khoảng giờ', () => {
  assert.equal(label(HEAD_DEM.replace('Sắp mở cửa: 10:30', 'Đang mở cửa: 10:00 - 22:30')), '10:00 - 22:30');
});

test('không có giờ ở cả dòng đầu lẫn bảng -> bỏ quán như cũ', () => {
  assert.equal(label(HEAD_DEM), null);
});

test('hôm nay nghỉ (thứ hôm nay có trong bảng mà không có giờ) -> bỏ quán, không mượn giờ thứ khác', () => {
  assert.equal(label(HEAD_DEM + GIO().replace('Chủ nhật 10:30 - 22:00', 'Chủ nhật Nghỉ')), null);
});

test('pasgoHoursToday: bỏ nhãn tab "Giờ hoạt động Chi tiết"; "Hàng ngày"; dải thứ không tách được; đầu vào hỏng', () => {
  assert.equal(pasgoHoursToday('Giờ hoạt động Chi tiết 08:00 - 09:00 ưu đãi', SUN_NIGHT), null);
  assert.equal(pasgoHoursToday('Giờ hoạt động Chi tiết ... Giờ hoạt động Thứ hai 7:00 - 21:00 Chủ nhật 7:00 - 21:00', SUN_NIGHT), '07:00 - 21:00');
  assert.equal(pasgoHoursToday('Giờ hoạt động Hàng ngày 06:30 - 22:00', SUN_NIGHT), '06:30 - 22:00');
  assert.equal(pasgoHoursToday('Giờ hoạt động Thứ hai - Thứ sáu 10:00 - 22:00 Thứ bảy 09:00 - 23:00', SUN_NIGHT), null);
  assert.equal(pasgoHoursToday('Giờ hoạt động Chủ nhật 10:00 - 22:00 Ưu đãi 16:00 - 18:00', SUN_NIGHT), '10:00 - 22:00');
  assert.equal(pasgoHoursToday('', SUN_NIGHT), null);
  assert.equal(pasgoHoursToday(null, SUN_NIGHT), null);
});

test('pasgoHoursLabel: đệm số 0, gộp ca qua nửa đêm, nối nhiều ca', () => {
  assert.equal(pasgoHoursLabel([['7:00', '21:00']]), '07:00 - 21:00');
  assert.equal(pasgoHoursLabel([['17:00', '23:59'], ['0:00', '3:00']]), '17:00 - 03:00');
  assert.equal(pasgoHoursLabel([['16:30', '21:00'], ['9:00', '14:00']]), '09:00 - 14:00, 16:30 - 21:00');
  assert.equal(pasgoHoursLabel([['00:00', '23:59']]), '00:00 - 23:59');
});
