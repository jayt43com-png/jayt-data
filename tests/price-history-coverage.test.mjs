import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPriceHistoryCoverage, runPriceHistoryCoverage} from '../scripts/price-history-coverage.mjs';

const now = Date.parse('2026-11-17T12:00:00Z'), DAY = 86400000;
const point = (daysAgo, extra = {}) => ({platform: 'shopee', item_id: 'sku', price_vnd: 1000,
 source: 'fixture', source_kind: 'PARTNER_API', source_url: 'https://example.test/sku',
 observed_at: new Date(now - daysAgo * DAY).toISOString(), ...extra});
const build = rows => buildPriceHistoryCoverage(rows, {now});
const series = (days, extra) => days.map(day => point(day, extra));
async function temporary(run) {
 const directory = await mkdtemp(join(tmpdir(), 'price-coverage-'));
 try { await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}

test('coverage: 0 observations -> all five marketplaces zero and no invented date', () => {
 const report = build([]);
 assert.equal(report.generated_at, new Date(now).toISOString());
 assert.deepEqual(Object.keys(report.per_marketplace), ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop']);
 for (const stats of Object.values(report.per_marketplace))
  assert.deepEqual(stats, {sku_total: 0, sku_ge_7d: 0, sku_ge_30d: 0, earliest_eligible_date: null});
 assert.deepEqual(report.top_gaps, []);
});

test('VN days: repeated captures in one day -> one distinct day', () => {
 const report = build([point(0), point(0.01), point(0.02), point(0)]);
 assert.equal(report.per_marketplace.shopee.sku_total, 1);
 assert.equal(report.top_gaps[0].observed_days, 1);
 assert.equal(report.top_gaps[0].missing_days_7d, 6);
 assert.equal(report.per_marketplace.shopee.earliest_eligible_date, null);
});

test('VN days: 16:59:59Z and 17:00:00Z -> two distinct dates', () => {
 const report = build(['2026-11-16T16:59:59.999Z', '2026-11-16T17:00:00Z',
  '2026-11-17T00:00:00+07:00'].map(observed_at => point(0, {observed_at})));
 assert.equal(report.top_gaps[0].observed_days, 2);
});

test('eligibility: exactly seven observed days -> seventh actual VN date', () => {
 const stats = build(series([6, 5, 4, 3, 2, 1, 0])).per_marketplace.shopee;
 assert.deepEqual(stats, {sku_total: 1, sku_ge_7d: 1, sku_ge_30d: 0, earliest_eligible_date: '2026-11-17'});
});

test('eligibility: six days and sparse seven days -> no filling gaps', () => {
 const report = build([...series([12, 10, 8, 6, 4, 2, 0]), ...series([29, 25, 21, 17, 13, 9], {item_id: 'six'})]);
 assert.equal(report.per_marketplace.shopee.sku_ge_7d, 1);
 assert.equal(report.per_marketplace.shopee.earliest_eligible_date, '2026-11-17');
 assert.equal(report.top_gaps.find(row => row.sku === 'six').observed_days, 6);
});

test('identity: same SKU across marketplaces -> independent counts', () => {
 const report = build([...series([6, 5, 4, 3, 2, 1, 0]), ...series([2, 1, 0], {platform: 'lazada'})]);
 assert.equal(report.per_marketplace.shopee.sku_ge_7d, 1);
 assert.equal(report.per_marketplace.lazada.sku_total, 1);
 assert.equal(report.per_marketplace.lazada.sku_ge_7d, 0);
 assert.equal(report.top_gaps.find(row => row.marketplace === 'lazada').observed_days, 3);
});

test('identity: store prefixes, numeric product and TikTok alias -> canonical SKU', () => {
 const report = build([point(1, {platform: 'tiki', item_id: 'tiki.vn:0', product_id: 0}),
  point(0, {platform: 'tiki', item_id: 'tiki:0'}), point(0, {platform: 'tiktok', item_id: 'tiktok:sku'}),
  point(1, {platform: 'tiktokshop', item_id: 'tiktokshop:sku'})]);
 assert.equal(report.per_marketplace.tiki.sku_total, 1);
 assert.equal(report.per_marketplace.tiktokshop.sku_total, 1);
 assert.ok(report.top_gaps.every(row => row.observed_days === 2));
});

test('eligibility: 29 versus 30 observed days -> separate thresholds and earliest actual date', () => {
 const report = build([...series(Array.from({length: 30}, (_, i) => i)),
  ...series(Array.from({length: 29}, (_, i) => i + 1), {item_id: 'other'})]);
 assert.equal(report.per_marketplace.shopee.sku_ge_7d, 2);
 assert.equal(report.per_marketplace.shopee.sku_ge_30d, 1);
 assert.equal(report.per_marketplace.shopee.earliest_eligible_date, '2026-10-25');
 assert.deepEqual(report.top_gaps.map(row => row.sku), ['other']);
});

test('window: expired boundary, one millisecond inside and future -> only valid window days', () => {
 const report = build([point(30), point(31), point(30 - 1 / DAY), point(-1 / DAY)]);
 assert.equal(report.top_gaps[0].observed_days, 1);
 const expired = build([point(31)]);
 assert.equal(expired.per_marketplace.shopee.sku_total, 1);
 assert.equal(expired.top_gaps[0].observed_days, 0);
 assert.equal(expired.per_marketplace.shopee.earliest_eligible_date, null);
});

test('validation: missing provenance, identity or valid price/time -> no counted SKU', () => {
 const invalid = [{source: undefined}, {source_kind: ''}, {source_url: 'http://example.test'},
  {source_url: 'https://user:pass@example.test'}, {observed_at: ''}, {observed_at: null},
  {observed_at: 'bad'}, {item_id: ''}, {id: 'other'}, {merchant: 'lazada'}, {platform: 'unknown'},
  {price_vnd: 0}, {price_vnd: '1000'}, {fixtureOnly: true}, {conflicted: true}, {item_id: 'TESTONLY'}];
 assert.equal(build([...invalid.map(extra => point(0, extra)), null, {}]).per_marketplace.shopee.sku_total, 0);
 assert.throws(() => buildPriceHistoryCoverage([], {now: NaN}), /TIME_INVALID/);
});

test('top gaps: more than 20 SKUs -> greatest deficits first, deterministic ties', () => {
 const rows = Array.from({length: 25}, (_, i) => point(0, {item_id: `sku-${String(i).padStart(2, '0')}`}));
 const report = build([...series([4, 3, 2, 1, 0], {item_id: 'more-days'}), ...rows]);
 assert.equal(report.top_gaps.length, 20);
 assert.equal(report.per_marketplace.shopee.sku_total, rows.length + 1);
 assert.ok(report.top_gaps.every(row => row.missing_days_30d === 29));
 assert.deepEqual(report.top_gaps, build([...rows].reverse()).top_gaps);
});

test('local job: JSONL, torn line, fixture file and mismatched marketplace -> valid output only', () => temporary(async directory => {
 const rows = series([6, 5, 4, 3, 2, 1, 0]);
 await writeFile(join(directory, 'shopee.jsonl'), rows.map(JSON.stringify).join('\n') + '\n{torn\n' +
  JSON.stringify(point(0, {platform: 'lazada'})) + '\n');
 await writeFile(join(directory, 'lazada.fixture.jsonl'), JSON.stringify(point(0, {platform: 'lazada'})));
 const outFile = join(directory, 'out', 'coverage.json');
 const report = await runPriceHistoryCoverage({directory, outFile, now});
 assert.deepEqual(report, build(rows));
 assert.deepEqual(JSON.parse(await readFile(outFile, 'utf8')), report);
}));

test('local job: dry run and missing directory -> no output written', () => temporary(async directory => {
 const outFile = join(directory, 'out.json');
 const report = await runPriceHistoryCoverage({directory: join(directory, 'missing'), outFile, now, dryRun: true});
 assert.deepEqual(report, build([]));
 await assert.rejects(readFile(outFile), {code: 'ENOENT'});
}));

test('compaction: valid replay and invalid later replay -> real days preserved', () => {
 const rows = series([6, 5, 4, 3, 2, 1, 0]);
 const report = build([...rows, ...rows, point(0, {source: ''}), point(-1),
  point(0, {price_vnd: 900})]);
 assert.deepEqual(report, build(rows));
});

test('compaction: zoneless or impossible observed time -> no observed SKU', () => {
 const rows = ['2026-11-16T12:00:00', '2026-11-16', '2026-02-30T12:00:00Z']
  .map(observed_at => point(0, {observed_at}));
 assert.deepEqual(build(rows), build([]));
});

test('compaction job: canonical aliases and invalid replay -> same report as clean input', () => temporary(async directory => {
 const rows = series([6, 5, 4, 3, 2, 1, 0], {platform: 'tiktok', item_id: 'tiktok:sku'});
 await writeFile(join(directory, 'tiktok.jsonl'), [...rows, ...rows,
  point(0, {platform: 'tiktok', item_id: 'tiktok:sku', source_kind: ''})].map(JSON.stringify).join('\n'));
 await writeFile(join(directory, 'tiktokshop.jsonl'), JSON.stringify(point(0,
  {platform: 'tiktokshop', item_id: 'tiktokshop:sku'})));
 const report = await runPriceHistoryCoverage({directory, now, dryRun: true});
 assert.deepEqual(report, build(rows));
 assert.equal(report.per_marketplace.tiktokshop.sku_ge_7d, 1);
}));

test('mutation: threshold changed from seven to six -> contract catches premature eligibility', async () => {
 const code = (await readFile(new URL('../scripts/price-history-coverage.mjs', import.meta.url), 'utf8'))
  .replace("'../lib/price-observation-dedupe.mjs'", JSON.stringify(new URL('../lib/price-observation-dedupe.mjs', import.meta.url).href));
 const changed = code.replace('days.size >= 7', 'days.size >= 6');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assert.equal(mutant.buildPriceHistoryCoverage(series([5, 4, 3, 2, 1, 0]), {now})
  .per_marketplace.shopee.sku_ge_7d, 0), assert.AssertionError);
});

test('mutation: bypass compaction -> invalid-time contract catches unwired job', async () => {
 const code = (await readFile(new URL('../scripts/price-history-coverage.mjs', import.meta.url), 'utf8'))
  .replace("'../lib/price-observation-dedupe.mjs'", JSON.stringify(new URL('../lib/price-observation-dedupe.mjs', import.meta.url).href));
 const changed = code.replace('dedupePriceObservations(observations).rows', 'observations');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assert.deepEqual(mutant.buildPriceHistoryCoverage([
  point(0, {observed_at: '2026-11-16T12:00:00'})], {now}), build([])), assert.AssertionError);
});
