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
 const changed = code.replaceAll('max < 1000', 'max < 0'); assert.notEqual(changed, code);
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

import {buildSourceHealthReport, sourceHealthArtifacts, sourceHealthMarkdown} from '../lib/source-health-report.mjs';
import {sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';

const options = {now};
const result = (records = [], held = [], total = records.length + held.length) => ({records, held, total});
const source = (input, platform = 'shopee') => buildSourceHealthReport({[platform]: input}, options).sources[0];
const assertScale = build => {
 assert.deepEqual(build({shopee: result([record(999, 1000)])}, options).sources[0].flags, ['UNIT_SCALE_SUSPECT']);
 assert.deepEqual(build({shopee: result([record(1000, 2000)])}, options).sources[0].flags, []);
};

test('lý do giữ: lặp từng reason trên nhiều sàn -> đếm độc lập, không đổi tổng nguồn', () => {
 const input = {shopee: result([], [{reason: 'UPSTREAM_HELD'}, {reason: 'UPSTREAM_HELD'}, {reason: 'DISCOUNT_BELOW_20'}]),
  tiki: result([record(80000, 100000)], [{reason: 'UPSTREAM_HELD'}])};
 const report = buildSourceHealthReport(input, options);
 assert.deepEqual(report.sources.map(row => row.held_by_reason), [{UPSTREAM_HELD: 2, DISCOUNT_BELOW_20: 1}, {UPSTREAM_HELD: 1}]);
 assert.deepEqual(report.sources.map(row => [row.total, row.records, row.held]), [[3, 0, 3], [2, 1, 1]]);
 assert.deepEqual(report.sources[0].flags, []);
});

test('lý do giữ: thiếu reason -> vẫn đếm mọi dòng bằng UNKNOWN_REASON', () => {
 const held = [{}, null, {reason: ''}, {reason: ' '}];
 assert.deepEqual(source(result([], held)).held_by_reason, {UNKNOWN_REASON: held.length});
});

test('lý do giữ: dấu tiếng Việt, dấu phẩy và khóa object -> giữ nguyên từng reason', () => {
 const held = ['Thiếu nguồn, cần kiểm', '__proto__', 'constructor', 'toString'].map(reason => ({reason}));
 const row = source(result([], held));
 assert.deepEqual(Object.entries(row.held_by_reason), held.map(item => [item.reason, 1]));
 assert.equal(Object.values(row.held_by_reason).reduce((a, b) => a + b, 0), row.held);
});

test('lý do giữ: 10000 dòng lỗi -> đếm hết, không bỏ nguồn giữ toàn bộ', () => {
 const held = Array.from({length: 10000}, (_, i) => ({id: i, reason: i % 2 ? 'SOURCE_MISSING' : 'PRICE_INVALID'}));
 const row = source(result([], held));
 assert.equal(row.held_by_reason.SOURCE_MISSING, held.filter(item => item.reason === 'SOURCE_MISSING').length);
 assert.equal(row.held_by_reason.PRICE_INVALID, held.filter(item => item.reason === 'PRICE_INVALID').length);
 assert.equal(row.held, held.length);
 assert.deepEqual(row.flags, []);
});

test('thống kê: sàn bình thường và số mẫu lẻ -> min, trung vị, max và giảm đúng', () => {
 const row = source(result([record(120000, 200000), record(50000, 100000), record(80000, 100000)]));
 assert.deepEqual(row.price_vnd, {count: 3, min: 50000, median: 80000, max: 120000});
 assert.deepEqual(row.discount_pct, {count: 3, median: 40});
 assert.deepEqual(row.flags, []);
});

test('thống kê: thiếu giá và giá niêm yết -> bỏ mẫu thiếu, không tự điền hay lấy discount_rate', () => {
 const row = source(result([record(undefined, 100000), record(null, 100000), record('17', 100000),
  record(NaN, 100000), record(Infinity, 100000), record(-1, 100000), {...record(2000), discount_rate: 99}]));
 assert.deepEqual(row.price_vnd, {count: 1, min: 2000, median: 2000, max: 2000});
 assert.deepEqual(row.discount_pct, {count: 0, median: null});
 assert.deepEqual(source(result([record(undefined)])).price_vnd, {count: 0, min: null, median: null, max: null});
 assert.deepEqual(source(result([record(undefined)])).flags, []);
});

test('thống kê: số mẫu chẵn, giảm 0 và 100 phần trăm -> giữ đúng giá trị biên', () => {
 const row = source(result([record(0, 10000), record(10000, 10000)]));
 assert.deepEqual(row.price_vnd, {count: 2, min: 0, median: 5000, max: 10000});
 assert.deepEqual(row.discount_pct, {count: 2, median: 50});
 for (const listing of [undefined, null, '2000', 0, -1, 999, Infinity]) {
  assert.deepEqual(source(result([record(1000, listing)])).discount_pct, {count: 0, median: null});
 }
});

test('thống kê: nhiều giá đảo thứ tự -> trung vị số học, không sửa mảng đầu vào', () => {
 const records = Array.from({length: 10000}, (_, i) => record(20000 - i, 40000));
 const before = structuredClone(records), row = source(result(records));
 assert.deepEqual(row.price_vnd, {count: records.length, min: 10001, median: 15000.5, max: 20000});
 assert.equal(row.discount_pct.count, records.length);
 assert.equal(row.discount_pct.median, (40000 - 15000.5) / 40000 * 100);
 assert.deepEqual(records, before);
});

test('UNIT_SCALE_SUSPECT: giá 0–17đ -> giữ giá thật và bật cờ', () => {
 const row = source(result([record(17, 20), record(0, 20), record(8, 20)]));
 assert.deepEqual(row.price_vnd, {count: 3, min: 0, median: 8, max: 17});
 assert.deepEqual(row.flags, ['UNIT_SCALE_SUSPECT']);
 assert.deepEqual(source(result([record(0, 1)])).flags, ['UNIT_SCALE_SUSPECT']);
});

test('UNIT_SCALE_SUSPECT: thiếu giá hoặc có một giá bình thường -> không bật cờ', () => {
 assert.deepEqual(source(result([record(undefined)])).flags, []);
 assert.deepEqual(source(result([record(0, 20), record(17, 20), record(100000, 200000)])).flags, []);
});

test('UNIT_SCALE_SUSPECT: 999đ và đúng 1000đ -> chỉ bật dưới ngưỡng', () => {
 assertScale(buildSourceHealthReport);
});

test('UNIT_SCALE_SUSPECT: nhiều dòng 17đ -> không bỏ qua nguồn đông dòng', () => {
 const records = Array.from({length: 10000}, () => record(17, 20));
 const row = source(result(records));
 assert.equal(row.price_vnd.count, records.length);
 assert.deepEqual(row.flags, ['UNIT_SCALE_SUSPECT']);
});

test('SOURCE_ZERO: nguồn không có dòng -> cờ rõ ràng và thống kê null', () => {
 const row = source(result(), 'lazada');
 assert.equal(row.platform, 'lazada');
 assert.equal(row.total, 0);
 assert.deepEqual(row.flags, ['SOURCE_ZERO']);
 assert.deepEqual(row.price_vnd, {count: 0, min: null, median: null, max: null});
 assert.deepEqual(row.discount_pct, {count: 0, median: null});
});

test('SOURCE_ZERO: không cung cấp nguồn -> không bịa tổng 0 cho sàn vắng', () => {
 assert.deepEqual(buildSourceHealthReport({}, options), {schema: 'jayt-source-health-v1', generated_at: new Date(now).toISOString(), sources: []});
 assert.deepEqual(buildSourceHealthReport(undefined, options).sources, []);
});

test('SOURCE_ZERO: total bằng 1 hoặc lỗi feed có total 0 -> xét tổng nguồn, giữ lý do', () => {
 assert.deepEqual(source(result([], [{reason: 'DISCOUNT_BELOW_20'}])).flags, []);
 const invalid = source(marketplaceDeals({records: {}}, options));
 assert.deepEqual(invalid.flags, ['SOURCE_ZERO']);
 assert.deepEqual(invalid.held_by_reason, {MARKETPLACE_FEED_INVALID: 1});
});

test('SOURCE_ZERO: nhiều sàn rỗng và sàn có dữ liệu -> giữ tất cả nguồn được cung cấp', () => {
 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const report = buildSourceHealthReport(Object.fromEntries(platforms.map(platform => [platform, result()])), options);
 assert.deepEqual(report.sources.map(row => row.platform), platforms);
 assert.ok(report.sources.every(row => row.flags.length === 1 && row.flags[0] === 'SOURCE_ZERO'));
});

test('đầu vào: thiếu trường bắt buộc hoặc sai kiểu -> báo lỗi, không giả thành nguồn rỗng', () => {
 for (const input of [null, [], 'shopee']) assert.throws(() => buildSourceHealthReport(input, options), /SOURCE_RESULTS_INVALID/);
 for (const input of [{}, null, {records: [], held: []}, {...result(), total: -1}, {...result(), total: '0'},
  {...result(), total: NaN}, {...result(), total: 0.5}, {...result(), records: {}}, {...result(), held: null}]) {
  assert.throws(() => source(input), /SOURCE_RESULT_INVALID:shopee/);
 }
});

test('nối đầu vào: kết quả marketplaceDeals thật -> giữ nhận, giữ loại và không tự phê duyệt', () => {
 const good = sampleDeal(101, 'Sạc dự phòng', 'Phụ kiện điện thoại');
 const bad = {...sampleDeal(102, 'Sạc dự phòng', 'Phụ kiện điện thoại'), price_vnd: 0};
 const input = {shopee: marketplaceDeals({records: [good, bad], fixtureOnly: true}, options)};
 const before = structuredClone(input), report = buildSourceHealthReport(input, options);
 assert.deepEqual(report.sources[0].price_vnd, {count: 1, min: 80000, median: 80000, max: 80000});
 assert.deepEqual(report.sources[0].discount_pct, {count: 1, median: 20});
 assert.deepEqual(report.sources[0].held_by_reason, {DISCOUNT_BELOW_20: 1});
 assert.deepEqual(input, before);
 assert.equal(JSON.stringify(report).includes('approved'), false);
});

test('đầu ra: JSON và Markdown -> cùng dữ liệu, đủ lý do và hai cờ', () => {
 const input = {shopee: result([record(17, 20)], [{reason: 'DISCOUNT_BELOW_20'}]), lazada: result()};
 const artifacts = sourceHealthArtifacts(input, options), report = JSON.parse(artifacts.json);
 assert.deepEqual(report, buildSourceHealthReport(input, options));
 assert.equal(artifacts.markdown, sourceHealthMarkdown(report));
 for (const text of ['shopee', 'lazada', 'DISCOUNT_BELOW_20: 1', '17 / 17 / 17', 'UNIT_SCALE_SUSPECT', 'SOURCE_ZERO']) {
  assert.ok(artifacts.markdown.includes(text), text);
 }
 assert.ok(artifacts.json.endsWith('\n'));
 assert.ok(artifacts.markdown.endsWith('\n'));
});

test('đầu ra: thiếu giá hoặc đầu vào rỗng -> thể hiện chưa có dữ liệu, không viết giá 0', () => {
 assert.match(sourceHealthArtifacts({tiki: result([record(undefined)])}, options).markdown, /— \/ — \/ —/);
 const artifacts = sourceHealthArtifacts({}, options);
 assert.deepEqual(JSON.parse(artifacts.json).sources, []);
 assert.match(artifacts.markdown, /Chưa có kết quả nguồn được cung cấp/);
});

test('đầu ra: ký tự bảng và xuống dòng trong nguồn -> không tạo link hay phá bảng', () => {
 const input = {'sàn|\n[x](https://example.invalid)': result([], [{reason: '<giữ>|\n[x]'}])};
 const artifacts = sourceHealthArtifacts(input, options);
 assert.ok(artifacts.markdown.includes('sàn\\| \\[x\\]'));
 assert.ok(artifacts.markdown.includes('&lt;giữ&gt;\\| \\[x\\]: 1'));
 assert.equal(artifacts.markdown.includes('\n[x]'), false);
 assert.equal(JSON.parse(artifacts.json).sources[0].platform, Object.keys(input)[0]);
});

test('ngoại tuyến: gọi toàn bộ bộ xuất -> không gọi fetch và không phụ thuộc I/O trong module', async () => {
 const previous = globalThis.fetch;
 let calls = 0;
 globalThis.fetch = () => { calls++; throw Error('NETWORK_FORBIDDEN'); };
 try {
  const input = {tiki: result([record(80000, 100000)]), lazada: result()};
  assert.equal(JSON.parse(sourceHealthArtifacts(input, options).json).sources[0].price_vnd.max, 80000);
  sourceHealthMarkdown(buildSourceHealthReport(input, options));
  assert.equal(calls, 0);
 } finally { globalThis.fetch = previous; }
 const code = await readFile(new URL('../lib/source-health-report.mjs', import.meta.url), 'utf8');
 assert.doesNotMatch(code, /\bimport\b|\bfetch\s*\(|\brequire\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/);
});

test('đột biến: đổi ngưỡng thành <= 1000 -> ca biên phát hiện lỗi', async () => {
 const code = await readFile(new URL('../lib/source-health-report.mjs', import.meta.url), 'utf8');
 const changed = code.replaceAll('max < 1000', 'max <= 1000');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assertScale(mutant.buildSourceHealthReport), {code: 'ERR_ASSERTION'});
});
