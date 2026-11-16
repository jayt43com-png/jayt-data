import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {buildSourceHealthReport, sourceHealthArtifacts, sourceHealthMarkdown} from '../lib/source-health-report.mjs';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';

const options = {now};
const record = (price_vnd, listing_price_vnd) => ({price_vnd, listing_price_vnd, source: 'fixture', observed_at: new Date(now).toISOString()});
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
 const changed = code.replace('max < 1000', 'max <= 1000');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assertScale(mutant.buildSourceHealthReport), {code: 'ERR_ASSERTION'});
});
