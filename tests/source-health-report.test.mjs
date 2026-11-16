import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {sourceHealthReport, formatSourceHealthReport} from '../lib/source-health-report.mjs';

const batch = (records = [], held = [], total = records.length + held.length) => ({records, held, total});
const record = (price_vnd, listing_price_vnd) => ({price_vnd, listing_price_vnd, source: 'fixture', observed_at: '2026-11-16T00:00:00Z'});
test('lý do: nhiều dòng cùng lý do -> đếm từng lý do', () => {
 const row = sourceHealthReport({tiki: batch([], [{reason: 'A'}, {reason: 'A'}, {reason: 'B'}])}).tiki;
 assert.deepEqual(row.reasons, {A: 2, B: 1}); assert.equal(row.held, 3); assert.equal(row.total, 3);
});
test('thang giá: giá 0 đến 17 -> cảnh báo', () => {
 const row = sourceHealthReport({shopee: batch([record(0, 20), record(17, 20)])}).shopee;
 assert.deepEqual(row.price, {min: 0, median: 8.5, max: 17}); assert.deepEqual(row.flags, ['UNIT_SCALE_SUSPECT']);
});
test('nguồn: tổng bằng 0 -> SOURCE_ZERO', () => {
 const row = sourceHealthReport({lazada: batch()}).lazada;
 assert.deepEqual(row.flags, ['SOURCE_ZERO']); assert.deepEqual(row.price, {min: null, median: null, max: null});
});
test('giá bình thường: đủ giá -> thống kê và không cảnh báo', () => {
 const row = sourceHealthReport({tiki: batch([record(1000, 2000), record(3000, 4000), record(2000, 4000)])}).tiki;
 assert.deepEqual(row.price, {min: 1000, median: 2000, max: 3000}); assert.equal(row.medianDiscountPercent, 50); assert.deepEqual(row.flags, []);
});
test('thiếu dữ liệu: giá sai hoặc thiếu tổng -> không bịa số', () => {
 const row = sourceHealthReport({tiki: {records: [record(null, 100), record(-1, 100), record(10, null)], held: []}}).tiki;
 assert.deepEqual(row.price, {min: 10, median: 10, max: 10}); assert.equal(row.medianDiscountPercent, null); assert.equal(row.total, null);
 assert.deepEqual(sourceHealthReport(), {});
});
test('xuất báo cáo: JSON và Markdown giữ số liệu', () => {
 const report = sourceHealthReport({tiki: batch([record(1000, 2000)], [{reason: 'BAD'}])});
 const output = formatSourceHealthReport(report);
 assert.deepEqual(JSON.parse(output.json), report); assert.match(output.markdown, /tiki.*1000.*BAD: 1/);
});
test('đột biến: bỏ ngưỡng thang giá -> test phát hiện', async () => {
 const code = await readFile(new URL('../lib/source-health-report.mjs', import.meta.url), 'utf8');
 const changed = code.replace('max < 1000', 'max < 0'); assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.notDeepEqual(mutant.sourceHealthReport({s: batch([record(17, 20)])}).s.flags, ['UNIT_SCALE_SUSPECT']);
});
