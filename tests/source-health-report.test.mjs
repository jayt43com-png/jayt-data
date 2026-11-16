import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {sourceHealthReport, formatSourceHealthReport} from '../lib/source-health-report.mjs';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow} from '../fixtures/coffee-cross-sell.sample.mjs';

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
 assert.throws(() => assert.deepEqual(mutant.sourceHealthReport({s: batch([record(17, 20)])}).s.flags, ['UNIT_SCALE_SUSPECT']), assert.AssertionError);
});

test('lý do: thiếu, rỗng hoặc sai kiểu -> mọi dòng thuộc UNKNOWN_REASON', () => {
 const held = [{}, null, {reason: ''}, {reason: '  '}, {reason: 1}, {reason: 'UNKNOWN_REASON'}];
 const row = sourceHealthReport({tiki: batch([], held)}).tiki;
 assert.deepEqual(row.reasons, {UNKNOWN_REASON: held.length});
 assert.equal(Object.values(row.reasons).reduce((sum, count) => sum + count, 0), row.held);
});

test('lý do: dấu tiếng Việt, dấu phẩy và khóa đặc biệt -> giữ nguyên, tách từng sàn', () => {
 const reasons = ['Thiếu nguồn, giờ', '__proto__', 'constructor', 'toString'];
 const report = sourceHealthReport({tiki: batch([], reasons.flatMap(reason => [{reason}, {reason}])),
  shopee: batch([], [{reason: reasons[0]}])});
 assert.deepEqual(report.tiki.reasons, Object.fromEntries(reasons.map(reason => [reason, 2])));
 assert.deepEqual(report.shopee.reasons, {[reasons[0]]: 1});
 assert.deepEqual(JSON.parse(formatSourceHealthReport(report).json), report);
});

test('lý do: nhiều dòng lỗi -> đếm hết và không bỏ sàn chỉ có held', () => {
 const held = Array.from({length: 10000}, (_, i) => ({reason: i % 2 ? 'A' : 'B'}));
 const row = sourceHealthReport({shopee: batch([], held)}).shopee;
 assert.deepEqual(row.reasons, {B: held.length / 2, A: held.length / 2});
 assert.equal(row.held, held.length); assert.equal(row.total, held.length);
 assert.deepEqual(row.flags, []);
});

test('giá: sai kiểu, giá lẻ hoặc vượt số nguyên an toàn -> bỏ mẫu, không thay bằng 0', () => {
 const invalid = [undefined, null, '17', NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1];
 const row = sourceHealthReport({tiki: batch([...invalid.map(price => record(price, 2000)), record(1000, 2000)])}).tiki;
 assert.deepEqual(row.price, {min: 1000, median: 1000, max: 1000});
 assert.equal(row.records, invalid.length + 1); assert.equal(row.medianDiscountPercent, 50);
});

test('giá: mọi mẫu thiếu hoặc lỗi -> thống kê null, không cảnh báo thang giá', () => {
 const row = sourceHealthReport({tiki: batch([null, {}, record(null, 2000), record('17', 2000)])}).tiki;
 assert.deepEqual(row.price, {min: null, median: null, max: null});
 assert.equal(row.medianDiscountPercent, null); assert.deepEqual(row.flags, []);
});

test('giá: mẫu chẵn và số nguyên an toàn lớn nhất -> trung vị đúng', () => {
 const row = sourceHealthReport({tiki: batch([record(4000, 4000), record(1000, 2000)])}).tiki;
 assert.deepEqual(row.price, {min: 1000, median: 2500, max: 4000});
 assert.equal(row.medianDiscountPercent, 25);
 const max = Number.MAX_SAFE_INTEGER;
 assert.equal(sourceHealthReport({tiki: batch([record(max, max), record(max, max)])}).tiki.price.median, max);
});

test('giá: lô lớn hơn giới hạn truyền đối số -> thống kê đủ, không tràn ngăn xếp', () => {
 const records = Array.from({length: 150000}, (_, i) => record(1000 + i, 200000));
 const row = sourceHealthReport({tiki: batch(records)}).tiki;
 assert.deepEqual(row.price, {min: 1000, median: 1000 + (records.length - 1) / 2, max: 1000 + records.length - 1});
 assert.equal(row.records, records.length); assert.deepEqual(row.flags, []);
});

test('giảm: thiếu hoặc sai giá niêm yết -> không lấy discount_rate thay thế', () => {
 const records = [undefined, null, '2000', NaN, Infinity, -1, 0, 0.5, Number.MAX_SAFE_INTEGER + 1]
  .map(listing => ({...record(1000, listing), discount_rate: 90}));
 records.push({...record(1000, 999), discount_rate: 90});
 assert.equal(sourceHealthReport({tiki: batch(records)}).tiki.medianDiscountPercent, null);
 records.push({...record(1000, 2000), discount_rate: 90});
 assert.equal(sourceHealthReport({tiki: batch(records)}).tiki.medianDiscountPercent, 50);
});

test('giảm: ranh giới 0 và 100 phần trăm -> trung vị đúng, giữ nguyên giá 0', () => {
 const row = sourceHealthReport({tiki: batch([record(0, 1000), record(1000, 1000)])}).tiki;
 assert.equal(row.medianDiscountPercent, 50);
 assert.deepEqual(row.price, {min: 0, median: 500, max: 1000});
});

test('thang giá: 999 bật cờ, 1000 tắt cờ -> xét giá tối đa', () => {
 for (const max of [0, 17, 999, 1000]) {
  const row = sourceHealthReport({shopee: batch([record(0, 2000), record(max, 2000)])}).shopee;
  assert.deepEqual(row.flags, max < 1000 ? ['UNIT_SCALE_SUSPECT'] : []);
  assert.equal(row.price.max, max);
 }
});

test('nguồn: thiếu hoặc sai tổng -> tổng null, không tự suy ra SOURCE_ZERO', () => {
 for (const total of [undefined, null, '0', -1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
  const row = sourceHealthReport({tiki: {records: [], held: [], total}}).tiki;
  assert.equal(row.total, null); assert.deepEqual(row.flags, []);
 }
});

test('nguồn: không có records nhưng còn held -> không coi là nguồn 0 dòng', () => {
 const row = sourceHealthReport({tiki: batch([], [{reason: 'HELD'}])}).tiki;
 assert.equal(row.total, 1); assert.deepEqual(row.flags, []);
});

test('nguồn: thiếu trường mảng hoặc thiếu sàn -> giữ nguồn đã biết, không bịa nguồn khác', () => {
 const report = sourceHealthReport({tiki: {records: null, held: {}, total: 0}, shopee: null});
 assert.deepEqual(Object.keys(report), ['tiki', 'shopee']);
 assert.deepEqual(report.tiki.flags, ['SOURCE_ZERO']);
 assert.deepEqual(report.shopee.flags, []); assert.equal(report.shopee.total, null);
 assert.equal(report.shopee.records, 0); assert.equal(report.shopee.held, 0);
});

test('xuất báo cáo: khóa nguồn đặc biệt -> giữ nguồn trong JSON và Markdown', () => {
 const input = Object.fromEntries(['__proto__', 'constructor', 'toString'].map(key => [key, batch()]));
 const report = sourceHealthReport(input), output = formatSourceHealthReport(report);
 assert.deepEqual(Object.keys(report), Object.keys(input));
 assert.deepEqual(JSON.parse(output.json), report);
 for (const key of Object.keys(input)) assert.ok(output.markdown.includes(`| ${key} | 0 | 0 | 0 |`));
});

test('xuất báo cáo: ký tự Markdown và HTML trong nguồn, lý do -> không vỡ bảng hay tạo liên kết', () => {
 const label = 'Nguồn | [mua](sàn) `giá` <b> & \\\r\nmới';
 const report = sourceHealthReport({[label]: batch([], [{reason: label}])});
 const output = formatSourceHealthReport(report);
 assert.deepEqual(JSON.parse(output.json), report);
 const row = output.markdown.split('\n').find(line => line.startsWith('| Nguồn'));
 const dataRow = output.markdown.split('\n').filter(line => line.startsWith('| Nguồn'))[1];
 assert.ok(row); assert.ok(dataRow);
 assert.equal((dataRow.match(/\|/g) ?? []).length, 9);
 for (const entity of ['&#124;', '&#91;', '&#93;', '&#96;', '&#60;', '&#62;', '&#38;', '&#92;']) assert.ok(dataRow.includes(entity), entity);
 assert.doesNotMatch(dataRow, /<b>|\[mua\]|`giá`|\r/);
});

test('xuất báo cáo: đầu vào rỗng -> JSON rỗng và lý do rõ trong Markdown', () => {
 const output = formatSourceHealthReport(sourceHealthReport());
 assert.deepEqual(JSON.parse(output.json), {});
 assert.match(output.markdown, /Chưa có dữ liệu nguồn/);
 assert.match(output.markdown, /không phê duyệt nguồn/);
});

test('đầu vào: thống kê và xuất báo cáo -> không sửa giá hoặc thêm approved', () => {
 const input = {shopee: batch([record(17, 20), record(0, 20)], [{reason: 'CHECK'}])};
 const before = structuredClone(input), report = sourceHealthReport(input);
 formatSourceHealthReport(report);
 assert.deepEqual(input, before);
 assert.deepEqual(report.shopee.price, {min: 0, median: 8.5, max: 17});
 assert.equal(Object.hasOwn(report.shopee, 'approved'), false);
 assert.equal(Object.hasOwn(report.shopee, 'status'), false);
});

test('hợp đồng marketplaceDeals: kết quả nhận và held thật từ hàm -> báo cáo khớp từng sàn', () => {
 const deal = sampleDeal(301, 'Ly giữ nhiệt', 'Nhà cửa');
 const result = marketplaceDeals({records: [deal, {...deal, id: 'bad', status: 'HELD'}], fixtureOnly: true}, {now: sampleNow});
 const report = sourceHealthReport({shopee: result, tiki: marketplaceDeals([], {now: sampleNow})});
 assert.equal(report.shopee.records, result.records.length);
 assert.equal(report.shopee.held, result.held.length);
 assert.equal(report.shopee.total, result.total);
 assert.deepEqual(report.shopee.reasons, {UPSTREAM_HELD: 1});
 assert.deepEqual(report.shopee.price, {min: 80000, median: 80000, max: 80000});
 assert.ok(Math.abs(report.shopee.medianDiscountPercent - 20) < 1e-10);
 assert.deepEqual(report.tiki.flags, ['SOURCE_ZERO']);
});
