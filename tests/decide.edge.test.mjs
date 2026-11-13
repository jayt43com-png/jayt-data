import test from 'node:test';
import assert from 'node:assert/strict';
import {decide} from '../lib/decide.mjs';
import {priceDecisionSamples, now} from '../fixtures/price-decisions.sample.mjs';

const samples = await priceDecisionSamples();
const sample = () => structuredClone(samples.find(row => row.name === 'falling-1'));
const DAY = 86400000;
const run = (row, extra = {}) => decide(row.item, {now, priceObservations: row.priceObservations, ...extra});

test('nguồn hiện tại: đủ dữ liệu -> xác nhận giá thấp', () => {
 const result = run(sample());
 assert.equal(result.code, 'AT_OBSERVED_30_DAY_LOW');
 assert.equal(result.canClaimLowest, true);
});

test('nguồn hiện tại: thiếu đường dẫn an toàn -> từ chối', () => {
 const row = sample();
 Object.assign(row.item, {product_url: null, source_url: null, sourceUrl: null, priceSource: null});
 assert.equal(run(row).code, 'CURRENT_SOURCE_REQUIRED');
});

test('nguồn hiện tại: ranh giới hết hạn -> từ chối đúng thời điểm', () => {
 const row = sample();
 row.item.expires_at = new Date(now + 1).toISOString();
 assert.notEqual(run(row).code, 'CURRENT_SOURCE_REQUIRED');
 row.item.expires_at = new Date(now).toISOString();
 assert.equal(run(row).code, 'CURRENT_SOURCE_REQUIRED');
});

test('nguồn hiện tại: ranh giới 72 giờ -> nhận tại ngưỡng', () => {
 const row = sample();
 const captured = new Date(now - 3 * DAY).toISOString();
 Object.assign(row.item, {observedAt: captured, source_updated_at: captured, priceSource: null});
 assert.notEqual(run(row).code, 'CURRENT_SOURCE_REQUIRED');
 row.item.observedAt = new Date(now - 3 * DAY - 1).toISOString();
 assert.equal(run(row).code, 'CURRENT_SOURCE_REQUIRED');
});

test('lịch sử giá: điểm trùng và xung đột -> không tăng bằng chứng', () => {
 const row = sample(), point = row.priceObservations[0];
 row.priceObservations = [point, point, {...point, price_vnd: point.price_vnd + 1}];
 const result = run(row);
 assert.equal(result.pointCount, 0);
 assert.equal(result.code, 'MORE_OBSERVATIONS_REQUIRED');
});

test('lịch sử giá: nhiều điểm sai nguồn -> không tạo kết luận mua', () => {
 const row = sample(), point = row.priceObservations[0];
 row.priceObservations = Array.from({length: 100}, (_, i) => ({...point, source_url: '', observed_at: new Date(now - i * 1000).toISOString()}));
 const result = run(row);
 assert.equal(result.pointCount, 0);
 assert.equal(result.canClaimLowest, false);
});

test('ngưỡng lịch sử: dưới hai hoặc không nguyên -> báo lỗi', () => {
 for (const minObservations of [0, 1, 2.5, NaN]) assert.throws(() => run(sample(), {minObservations}), /MIN_OBSERVATIONS_INVALID/);
 assert.equal(run(sample(), {minObservations: 2}).minObservations, 2);
});

test('lịch sử giá: nhiều điểm hợp lệ và thiếu nguồn -> chỉ đếm điểm hợp lệ', () => {
 const row = sample(), point = row.priceObservations[0];
 const valid = Array.from({length: 40}, (_, i) => ({...point, observed_at: new Date(Date.parse(point.observed_at) - i * 1000).toISOString()}));
 const invalid = valid.map((entry, i) => ({...entry, source_url: '', observed_at: new Date(Date.parse(point.observed_at) - (i + valid.length) * 1000).toISOString()}));
 row.priceObservations = [...valid, ...invalid];
 assert.equal(run(row).pointCount, valid.length);
});
