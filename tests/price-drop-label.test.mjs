import test from 'node:test';
import assert from 'node:assert/strict';
import { priceDropLabel } from '../lib/price-drop-label.mjs';
const now = '2026-11-15T05:00:00Z';
const p = (observed_at, price_vnd) => ({ observed_at, price_vnd });
const old = p('2026-11-09T05:00:00Z', 100000), today = p(now, 88000);
const cases = [
  ['đủ lịch sử: giảm 12% -> nhãn đúng', [old, today], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['thứ tự: đảo điểm -> nhãn đúng', [today, old], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['giá cũ: giá giữa thấp hơn -> dùng điểm cũ nhất', [old, p('2026-11-12T05:00:00Z', 70000), today], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['giá hôm nay: nhiều điểm -> dùng điểm mới nhất', [old, today, p('2026-11-15T04:00:00Z', 95000)], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['lịch sử: rỗng -> null', [], null],
  ['lịch sử: một điểm -> null', [old], null],
  ['lịch sử: thiếu hôm nay -> null', [old, p('2026-11-14T05:00:00Z', 88000)], null],
  ['lịch sử: dưới sáu ngày -> null', [p('2026-11-09T05:00:01Z', 100000), today], null],
  ['lịch sử: quá bảy ngày -> null', [p('2026-11-08T04:59:59Z', 100000), today], null],
  ['lịch sử: đúng bảy ngày -> nhãn đúng', [p('2026-11-08T05:00:00Z', 100000), today], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['giá: tăng -> null', [old, p(now, 110000)], null],
  ['giá: bằng nhau -> null', [old, p(now, 100000)], null],
  ['ngưỡng: đúng 5% và 5000 -> nhãn đúng', [old, p(now, 95000)], 'Rẻ hơn 5% so với 7 ngày trước'],
  ['ngưỡng: dưới 5% -> null', [p(old.observed_at, 200000), p(now, 190001)], null],
  ['ngưỡng: dưới 5000 -> null', [p(old.observed_at, 50000), p(now, 45001)], null],
  ['giá: thiếu -> null', [p(old.observed_at, null), today], null],
  ['giá: bằng không -> null', [old, p(now, 0)], null],
  ['thời gian: tương lai -> bỏ qua', [old, today, p('2026-11-15T06:00:00Z', 1000)], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['thời gian: thiếu múi giờ -> null', [p('2026-11-09T05:00:00', 100000), today], null],
  ['ngày Việt Nam: trước nửa đêm UTC -> nhãn đúng', [old, p('2026-11-14T18:00:00Z', 88000)], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['tỷ lệ: phần lẻ -> làm tròn xuống', [old, p(now, 87501)], 'Rẻ hơn 12% so với 7 ngày trước'],
  ['đầu vào: toàn điểm lỗi -> null', Array(20).fill({}), null],
];
for (const [name, observations, expected] of cases) test(name, () => assert.equal(priceDropLabel(observations, now), expected));
test('đầu vào: thời điểm không hợp lệ -> null', () => assert.equal(priceDropLabel([old, today], null), null));
