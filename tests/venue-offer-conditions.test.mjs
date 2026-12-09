import test from 'node:test';
import assert from 'node:assert/strict';
import {parseVenueOfferConditions, evaluateVenueOfferNow, parseVenueOpeningHours} from '../lib/venue-offer-conditions.mjs';
import {auditDanangTools} from '../scripts/danang-tool-audit.mjs';

const now = Date.parse('2026-12-08T12:30:00+07:00'); // Thứ ba, 12:30 giờ Đà Nẵng.

test('điều kiện ưu đãi: nguồn đủ dữ kiện -> giữ điều kiện có cấu trúc, không làm rơi luật', () => {
 const parsed = parseVenueOfferConditions({title: 'Giảm 20% Thứ 2 - Thứ 6',
  conditions: '11:00-14:00, đơn tối thiểu 200.000đ, từ 2 người, tối đa 50.000đ, đặt bàn trước 2 giờ, chỉ thành viên, không cộng dồn, lấy mã Zalo OA',
  da_nang_branches: ['12 Trần Phú, Hải Châu'], starts_at: '2026-12-01', expires_at: '2026-12-31'}, {now});
 assert.deepEqual(parsed.fields.weekdays.value, [1,2,3,4,5]);
 assert.deepEqual(parsed.fields.time_windows.value, [{start: '11:00', end: '14:00'}]);
 assert.equal(parsed.fields.min_spend_vnd.value, 200000);
 assert.equal(parsed.fields.min_people.value, 2);
 assert.equal(parsed.fields.max_discount_vnd.value, 50000);
 assert.deepEqual(parsed.fields.branches.value, ['12 Trần Phú, Hải Châu']);
 assert.deepEqual(parsed.fields.reservation.value, {required: true, advance: {amount: 2, unit: 'giờ'}});
 assert.equal(parsed.fields.customer.value, 'member');
 assert.equal(parsed.fields.stacks_with_other_promos.value, false);
 assert.equal(parsed.fields.redemption.value, 'zalo_oa');
 assert.equal(parsed.usable_now, false);
 assert.equal(parsed.usable_now_reason, 'cần xác nhận tư cách thành viên');
});

test('điều kiện ưu đãi: nguồn thiếu điều khoản -> null kèm lý do, không tự đặt mặc định', () => {
 const parsed = parseVenueOfferConditions({conditions: 'Ưu đãi tại quán', expires_at: '2026-12-31'}, {now});
 for (const key of ['weekdays', 'holidays', 'time_windows', 'branches', 'min_spend_vnd', 'min_people',
  'max_discount_vnd', 'reservation', 'customer', 'stacks_with_other_promos', 'redemption']) {
  assert.equal(parsed.fields[key].value, null, key);
  assert.equal(parsed.fields[key].reason, 'không có trong nguồn', key);
 }
 assert.ok(parsed.condition_coverage_pct < 100);
});

test('điều kiện ưu đãi: sai thứ hoặc ngoài khung giờ -> dùng ngay false với lý do cụ thể', () => {
 const weekday = parseVenueOfferConditions({weekdays: [1], expires_at: '2026-12-31'}, {now});
 assert.deepEqual(evaluateVenueOfferNow(weekday, {now}), {usable_now: false, reason: 'không đúng ngày áp dụng'});
 const hours = parseVenueOfferConditions({time_windows: [{start: '18:00', end: '21:00'}], expires_at: '2026-12-31'}, {now});
 assert.deepEqual(evaluateVenueOfferNow(hours, {now}), {usable_now: false, reason: 'ngoài khung giờ áp dụng'});
});

test('điều kiện ưu đãi: hạn ngày theo giờ Việt Nam -> dùng hết ngày, sang ngày sau thì hết hạn', () => {
 const offer = parseVenueOfferConditions({expires_at: '2026-12-08'}, {now});
 assert.equal(offer.usable_now, true);
 assert.deepEqual(evaluateVenueOfferNow(offer, {now: Date.parse('2026-12-09T00:00:00+07:00')}),
  {usable_now: false, reason: 'ưu đãi đã hết hạn'});
});

test('giờ mở: tách ca trưa/đêm, tính ca qua nửa đêm và giữ trạng thái thiếu giờ', () => {
 const schedule = {week: {2: [['11:00','14:00'], ['20:00','02:00']]}};
 assert.deepEqual(parseVenueOpeningHours(schedule, {now: Date.parse('2026-12-08T21:00:00+07:00')}), {open_now: true, closes_at: '02:00', reason: null});
 assert.deepEqual(parseVenueOpeningHours({week: {}}, {now}), {open_now: null, closes_at: null, reason: 'thiếu giờ theo thứ hôm nay'});
});

test('bảng kiểm tổng: đếm đọc lại/quận/nguồn, ưu đãi và thiếu đầu ra cinema/live', () => {
 const report = auditDanangTools({
  foodRows: [{id: 'a', name: 'Quán A', district: 'Hải Châu', source_url: 'https://a.vn', source_quote: 'có mặt', observed_at: '2026-12-01'}],
  cafeRows: [{id: 'b', name: 'Quán B', address: 'Sơn Trà', source_url: 'https://b.vn'}],
  promoDoc: {items: [{offer_conditions: {condition_coverage_pct: 50, usable_now: true}, source_url: 'https://promo.vn'}]},
  pasgoDoc: {venues: [{district: 'Hải Châu', source_url: 'https://pasgo.vn', venue_promos: [], opening_hours_by_day: {week: {0: []}}}]},
 });
 assert.equal(report.tools.readback.total, 2);
 assert.equal(report.tools.readback.reviewed, 1);
 assert.deepEqual(report.tools.readback.districts, ['Hải Châu', 'Sơn Trà']);
 assert.equal(report.tools.readback.missing.source_or_quote_or_district, 1);
 assert.equal(report.tools.venue_promos.conditions_pct, 0);
 assert.equal(report.tools.pasgo_venues.hours_by_weekday_pct, 0);
 assert.equal(report.tools.cinema_showtimes.missing, 'đầu ra chưa có trong state/out');
 assert.equal(report.tools.danang_live.missing, 'đầu ra chưa có trong state/out');
 assert.deepEqual(report.overall.sources, ['https://a.vn', 'https://b.vn', 'https://pasgo.vn', 'https://promo.vn']);
});
