import test from 'node:test';
import assert from 'node:assert/strict';
import {keepPreviousOptimized} from '../scripts/coupon-basket-optimizer.mjs';

const NOW = Date.parse('2026-12-03T13:00:00Z');
const doc = (n, at = '2026-12-03T10:00:00Z') => ({generatedAt: at, coupons: Array.from({length: n}, (_, i) => ({id: 'c' + i}))});

test('feed lỗi giữa lượt: bản mới < 1/2 bản cũ còn tươi thì giữ bản cũ', () => {
 assert.equal(keepPreviousOptimized(doc(3485), doc(45), NOW), true);
});
test('giảm ít, bản cũ nhỏ, bản cũ quá 72 giờ hoặc không có bản cũ: ghi bản mới', () => {
 assert.equal(keepPreviousOptimized(doc(3485), doc(2000), NOW), false);
 assert.equal(keepPreviousOptimized(doc(80), doc(10), NOW), false);
 assert.equal(keepPreviousOptimized(doc(3485, '2026-11-29T00:00:00Z'), doc(45), NOW), false);
 assert.equal(keepPreviousOptimized(null, doc(45), NOW), false);
 assert.equal(keepPreviousOptimized({coupons: 'x'}, doc(45), NOW), false);
});
