import test from 'node:test';
import assert from 'node:assert/strict';
import { ratingLine } from '../lib/rating-line.mjs';

const cases = [
  ['đủ dữ liệu', { rating_avg: 4.5, review_count: 40, sold: 202 }, { label: 'Đánh giá 4,5 (40) · 202 đã bán' }],
  ['nghìn lượt bán', { rating_avg: 4.5, review_count: 40, sold: 1200 }, { label: 'Đánh giá 4,5 (40) · 1,2k đã bán' }],
  ['thiếu lượt bán', { rating_avg: 4.5, review_count: 5 }, { label: 'Đánh giá 4,5 (5)' }],
  ['không lượt bán', { rating_avg: 0, review_count: 5, sold: 0 }, { label: 'Đánh giá 0,0 (5) · 0 đã bán' }],
  ['điểm tối đa', { rating_avg: 5, review_count: 5, sold: 999 }, { label: 'Đánh giá 5,0 (5) · 999 đã bán' }],
  ['ngưỡng nghìn', { rating_avg: 4, review_count: 5, sold: 1000 }, { label: 'Đánh giá 4,0 (5) · 1,0k đã bán' }],
  ['không làm tăng số đã bán', { rating_avg: 4, review_count: 5, sold: 1299 }, { label: 'Đánh giá 4,0 (5) · 1,2k đã bán' }],
  ['thiếu điểm', { review_count: 5 }, null],
  ['thiếu số đánh giá', { rating_avg: 4.5 }, null],
  ['dưới ngưỡng đánh giá', { rating_avg: 4.5, review_count: 4, sold: 202 }, null],
  ['điểm âm', { rating_avg: -0.1, review_count: 5 }, null],
  ['điểm vượt tối đa', { rating_avg: 5.1, review_count: 5 }, null],
  ['điểm không hữu hạn', { rating_avg: NaN, review_count: 5 }, null],
  ['điểm dạng chữ', { rating_avg: '4.5', review_count: 5 }, null],
  ['số đánh giá lẻ', { rating_avg: 4.5, review_count: 5.5 }, null],
  ['số bán âm', { rating_avg: 4.5, review_count: 5, sold: -1 }, { label: 'Đánh giá 4,5 (5)' }],
  ['số bán dạng chữ', { rating_avg: 4.5, review_count: 5, sold: '202' }, { label: 'Đánh giá 4,5 (5)' }],
];

for (const [name, input, expected] of cases) {
  test(`dòng đánh giá: ${name} -> kết quả đúng`, () => assert.deepEqual(ratingLine(input), expected));
}
