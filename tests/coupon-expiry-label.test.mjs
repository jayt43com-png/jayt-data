import test from 'node:test';
import assert from 'node:assert/strict';
import { couponExpiryLabel } from '../lib/coupon-expiry-label.mjs';

const now = '2026-11-15T05:00:00Z';
const cases = [
  ['hôm nay: cùng ngày Việt Nam', '2026-11-15T16:59:59Z', now, 'today', 'Hết hạn hôm nay'],
  ['hôm nay: đúng thời điểm hết hạn', now, now, 'today', 'Hết hạn hôm nay'],
  ['hết hạn: trước hiện tại một mili giây', '2026-11-15T04:59:59.999Z', now, 'expired', null],
  ['sắp hết: ngày mai theo UTC+7', '2026-11-15T17:00:00Z', now, 'soon', 'Còn 1 ngày'],
  ['sắp hết: hai ngày', '2026-11-17T05:00:00Z', now, 'soon', 'Còn 2 ngày'],
  ['sắp hết: ba ngày', '2026-11-18T05:00:00Z', now, 'soon', 'Còn 3 ngày'],
  ['còn hạn: bốn ngày', '2026-11-19T05:00:00Z', now, 'ok', null],
  ['còn hạn: đúng 90 ngày', '2027-02-13T05:00:00Z', now, 'ok', null],
  ['không rõ: quá 90 ngày một mili giây', '2027-02-13T05:00:00.001Z', now, 'unknown', null],
  ['không rõ: hạn giả 2038', '2038/01/18', now, 'unknown', null],
  ['ngày nguồn: dấu gạch chéo đến cuối ngày', '2026/11/20', now, 'ok', null],
  ['ngày nguồn: hôm nay đến cuối ngày', '2026/11/15', now, 'today', 'Hết hạn hôm nay'],
  ['ngày nguồn: ngày sai', '2026/02/30', now, 'unknown', null],
  ['thiếu hạn: null', null, now, 'unknown', null],
  ['thiếu giờ hiện tại: null', '2026/11/15', null, 'unknown', null],
  ['ISO: múi giờ tường minh', '2026-11-18T12:00:00+07:00', now, 'soon', 'Còn 3 ngày'],
  ['ISO: thiếu múi giờ', '2026-11-18T12:00:00', now, 'unknown', null],
  ['giờ: đối tượng Date', new Date('2026-11-18T05:00:00Z'), new Date(now), 'soon', 'Còn 3 ngày'],
];
for (const [name, end, current, state, label] of cases) {
  test(name, () => assert.deepEqual(couponExpiryLabel(end, current), { state, label }));
}
