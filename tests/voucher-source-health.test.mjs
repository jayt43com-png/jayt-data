import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {voucherSourceHealth} from '../lib/source-health-report.mjs';
import {runSourceHealthReport} from '../scripts/source-health-report.mjs';
import {runPriceHistoryCoverage} from '../scripts/price-history-coverage.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-10562/source-health.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.observed_at), completePlatforms = ['shopee', 'tiktokshop', 'lazada', 'tiki'];
const build = (options = {}) => voucherSourceHealth({...fixture, now, completePlatforms, ...options});

test('đếm mã: đủ dữ liệu -> tổng và nhãn theo từng sàn chính xác', () => {
 const report = build();
 assert.deepEqual(report.coupons_by_platform.shopee, {count: 2, observed_count: 2, by_label: {fixture: 1, 'Nguồn gốc, đã kiểm': 1}});
 assert.equal(report.coupons_by_platform.tiki.count, 1);
 assert.equal(report.coupons_by_platform.lazada.count, 0);
 assert.equal(report.coupons_by_platform.cellphones.count, null);
 assert.equal(report.day, '2026-11-16'); assert.equal(report.timezone, 'UTC');
});

test('đếm mã: thiếu danh tính, nguồn hoặc giờ -> loại, không tự điền', () => {
 const invalid = ['voucher_id', 'source', 'observed_at', 'platform'].map(key => {
  const row = {...fixture.records[0]}; delete row[key]; return row;
 });
 invalid.push({...fixture.records[0], observed_at: '2026-11-17T00:00:00Z'}, null);
 const report = build({records: [...invalid, fixture.records[2]]});
 assert.equal(report.rejected, invalid.length); assert.equal(report.coupons_by_platform.shopee.count, 0);
 assert.equal(report.coupons_by_platform.tiki.count, 1);
});

test('đếm mã: trùng id và trùng code khác id -> khử trùng id, giữ hai voucher', () => {
 const report = build({records: [...fixture.records, fixture.records[0]]});
 assert.equal(report.coupons_by_platform.shopee.count, 2); assert.equal(report.rejected, 0);
 const special = build({records: [{...fixture.records[0], source: '__proto__'}, {...fixture.records[1], source_label: 'constructor'}]});
 assert.deepEqual(special.coupons_by_platform.shopee.by_label, Object.fromEntries([['__proto__', 1], ['constructor', 1]]));
});

test('đếm mã: 20000 bản ghi lỗi -> vẫn xử lý mã hợp lệ cuối lô', () => {
 const records = Array.from({length: 20000}, () => ({source: 'fixture', observed_at: fixture.observed_at}));
 const report = build({records: [...records, fixture.records[2]]});
 assert.equal(report.rejected, records.length); assert.equal(report.coupons_by_platform.tiki.count, 1);
 assert.equal(build({records: []}).coupons_by_platform.shopee.count, 0);
});

test('tỷ lệ: số đo D1 đầy đủ -> đúng mẫu số của unknown_link_rates', () => {
 const report = build();
 assert.equal(report.unknown_link_rate, 0.5); assert.equal(report.unknown_voucher_hit_rate, 0.25);
 assert.equal(report.catalog_growth_daily, 3); assert.equal(report.metrics_status, 'AVAILABLE');
});

for (const key of ['total_links', 'unknown_links', 'voucher_hits', 'catalog_growth_daily']) {
 test(`số đo ${key}: thiếu trường -> không bịa 0`, () => {
  const metrics = {...fixture.metrics}; delete metrics[key];
  const report = build({metrics});
  assert.equal(report.metrics_status, 'UNAVAILABLE'); assert.equal(report.catalog_growth_daily, null);
  assert.equal(report.unknown_link_rate, null); assert.equal(report.unknown_voucher_hit_rate, null);
 });
 test(`số đo ${key}: âm, chuỗi hoặc không hữu hạn -> chưa biết`, () => {
  for (const value of [-1, '1', Infinity, NaN, 0.5])
   assert.equal(build({metrics: {...fixture.metrics, [key]: value}}).metrics_status, 'UNAVAILABLE');
 });
}

test('tỷ lệ: mẫu số 0 và đúng ngày UTC -> null cho tỷ lệ, giữ tăng kho 0', () => {
 const report = build({metrics: {day: fixture.metrics.day, total_links: 0, unknown_links: 0, voucher_hits: 0, catalog_growth_daily: 0}});
 assert.equal(report.metrics_status, 'AVAILABLE'); assert.equal(report.catalog_growth_daily, 0);
 assert.equal(report.unknown_link_rate, null); assert.equal(report.unknown_voucher_hit_rate, null);
 const known = build({metrics: {...fixture.metrics, unknown_links: 0, voucher_hits: 0}});
 assert.equal(known.unknown_link_rate, 0); assert.equal(known.unknown_voucher_hit_rate, null);
 assert.equal(build({now: Date.parse('2026-11-17T00:00:00Z')}).metrics_status, 'UNAVAILABLE');
});

test('tỷ lệ: giới hạn 1 và mẫu lớn -> không mất số hoặc nhận bộ đếm mâu thuẫn', () => {
 const n = Number.MAX_SAFE_INTEGER;
 const report = build({metrics: {...fixture.metrics, total_links: n, unknown_links: n, voucher_hits: n, catalog_growth_daily: 500}});
 assert.equal(report.unknown_link_rate, 1); assert.equal(report.unknown_voucher_hit_rate, 1);
 assert.equal(report.catalog_growth_daily, 500);
 assert.equal(build({metrics: {...fixture.metrics, unknown_links: 9}}).metrics_status, 'UNAVAILABLE');
 assert.equal(build({metrics: {...fixture.metrics, voucher_hits: 5}}).metrics_status, 'UNAVAILABLE');
 assert.equal(build({metrics: null}).metrics_status, 'UNAVAILABLE');
});

test('cảnh báo: sàn đang có mã tụt 0 -> phát đúng sàn và giữ đến khi hồi phục', () => {
 const previous = build(), zero = build({records: [], previous});
 assert.deepEqual(zero.alerts, [{code: 'PLATFORM_DROPPED_TO_ZERO', platform: 'shopee'}, {code: 'PLATFORM_DROPPED_TO_ZERO', platform: 'tiki'}]);
 assert.deepEqual(build({records: [], previous: zero}).alerts, zero.alerts);
 assert.deepEqual(build({previous: zero}).alerts, []);
});

test('cảnh báo: thiếu nguồn hay trang quét chưa đủ -> không gọi là tụt 0', () => {
 const report = build({records: [], completePlatforms: [], previous: build()});
 assert.equal(report.coupons_by_platform.shopee.count, null); assert.deepEqual(report.alerts, []);
 assert.equal(report.last_known_counts.shopee, 2);
 assert.equal(build({records: [], previous: report}).alerts[0].platform, 'shopee');
});

test('cảnh báo: khởi tạo rỗng, ngưỡng 1 và cảnh báo chưa rõ hồi phục -> không báo giả', () => {
 assert.deepEqual(build({records: []}).alerts, []);
 const previous = build({records: [fixture.records[0]]});
 const zero = build({records: [], previous});
 assert.deepEqual(zero.alerts, [{code: 'PLATFORM_DROPPED_TO_ZERO', platform: 'shopee'}]);
 assert.deepEqual(build({records: [], completePlatforms: [], previous: zero}).alerts, zero.alerts);
 assert.deepEqual(build({records: [fixture.records[0]], previous: zero}).alerts, []);
});

test('cảnh báo: lô 20000 mã mất hết -> cảnh báo vẫn đủ theo sàn', () => {
 const records = Array.from({length: 20000}, (_, i) => ({...fixture.records[i % 3], voucher_id: i}));
 const previous = build({records});
 assert.equal(previous.coupons_by_platform.shopee.count + previous.coupons_by_platform.tiki.count, records.length);
 assert.equal(build({records: [], previous}).alerts.length, 2);
});

test('nối dây: kỳ feed gọi báo cáo trước snapshot -> artifact, lịch và outbox có nơi nhận', async () => {
 const code = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 assert.match(code, /await runSourceHealthReport\(\{records: \[\.\.\.healthDirectCoupons, \.\.\.healthCoupons\], completePlatforms: healthCompletePlatforms, query, root\}\)/);
 assert.ok(code.indexOf('await runSourceHealthReport(') < code.indexOf("cloudPhase = 'snapshot'"));
 assert.match(code, /await runPriceHistoryCoverage\(\{outFile: join\(root, 'price-history-coverage.json'\)\}\)/);
 assert.ok(code.indexOf('await runPriceHistoryCoverage(') < code.indexOf('await runSourceHealthReport('));
 assert.match(code, /if \(!capture\.acquisition\?\.partial && !capture\.merchant && !capture\.merchant_id && !normalized\.sourceErrors\.length\)/);
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /cron:/); assert.match(workflow, /node scripts\/cloud-feed-jobs.mjs --live/);
 assert.match(workflow, /\.\/(?:v2\/jayt-data\/)?\.github\/actions\/nop-artifact/); assert.match(workflow, /state\/cloud\//);
});

test('job: nhiều lượt cùng ngày và qua ngày -> JSON ngày, cảnh báo, hồi phục, không ghi D1', async () => {
 const root = await mkdtemp(new URL('../.tmp-source-health-', import.meta.url));
 const calls = [], query = async (sql, params) => { calls.push({sql, params}); return {results: [fixture.metrics]}; };
 const run = options => runSourceHealthReport({...fixture, completePlatforms, query, now, root, ...options});
 try {
  const first = await run();
  assert.deepEqual(JSON.parse(await readFile(join(root, 'source-health-report', '2026-11-16.json'), 'utf8')), first);
   assert.equal(first.price_history_coverage, null);
  const zero = await run({records: []});
  assert.deepEqual(JSON.parse(await readFile(join(root, 'outbox', 'source-health-report.json'), 'utf8')).alerts, zero.alerts);
  const missing = await run({records: [], completePlatforms: [], query: async () => { throw Error('OFFLINE'); }});
  assert.equal(missing.unknown_link_rate, null); assert.deepEqual(missing.alerts, zero.alerts);
  const recovered = await run({now: now + 86400000});
  assert.deepEqual(recovered.alerts, []); assert.equal(recovered.metrics_status, 'UNAVAILABLE');
  await assert.rejects(readFile(join(root, 'outbox', 'source-health-report.json')), {code: 'ENOENT'});
  assert.deepEqual(JSON.parse(await readFile(join(root, 'source-health-report.json'), 'utf8')), recovered);
  assert.equal(JSON.parse(await readFile(join(root, 'source-health-report', '2026-11-16.json'), 'utf8')).day, first.day);
  assert.ok(calls.every(({sql, params}) => sql.startsWith('SELECT ') && params.length === 1));
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('price coverage: lịch sử thật -> báo cáo nguồn giữ đủ số liệu và ngày theo sàn', async () => {
 const root = await mkdtemp(new URL('../.tmp-source-health-', import.meta.url));
 try {
  const coverage = await runPriceHistoryCoverage({outFile: join(root, 'price-history-coverage.json'), now});
  const report = await runSourceHealthReport({...fixture, completePlatforms, root, now,
   query: async () => ({results: [fixture.metrics]})});
  assert.deepEqual(report.price_history_coverage, coverage);
  assert.deepEqual(Object.keys(report.price_history_coverage.per_marketplace).sort(),
   ['cellphones', 'lazada', 'shopee', 'tiki', 'tiktokshop']);
  for (const file of ['source-health-report.json', join('source-health-report', '2026-11-16.json')]) {
   assert.deepEqual(JSON.parse(await readFile(join(root, file), 'utf8')).price_history_coverage, coverage);
  }
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('đột biến: dùng total_links cho voucher hit -> hợp đồng bắt được lỗi', async () => {
 const code = await readFile(new URL('../lib/source-health-report.mjs', import.meta.url), 'utf8');
 const changed = code.replace('metrics.voucher_hits / metrics.unknown_links', 'metrics.voucher_hits / metrics.total_links');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assert.equal(mutant.voucherSourceHealth({...fixture, now}).unknown_voucher_hit_rate, 0.25), assert.AssertionError);
 const zeroChanged = code.replace('count === 0 && (money(old)', 'count < 0 && (money(old)');
 assert.notEqual(zeroChanged, code);
 const zeroMutant = await import('data:text/javascript;base64,' + Buffer.from(zeroChanged).toString('base64'));
 assert.throws(() => assert.equal(zeroMutant.voucherSourceHealth({records: [], completePlatforms, now, previous: build()}).alerts.length, 2), assert.AssertionError);
});
