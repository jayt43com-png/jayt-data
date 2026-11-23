import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mergePriceHistoryKeys, scanPriceHistoryKeys} from '../lib/price-history-key-merge.mjs';

const base = 'https://shopee.vn/product/12/34';
const alias = 'https://m.shopee.vn/mon-i.12.34/?utm_source=share';
const point = (day = 1, extra = {}) => ({platform: 'shopee', item_id: base, price_vnd: 1000,
 source: 'fixture', source_kind: 'feed', observed_at: `2026-11-${String(day).padStart(2, '0')}T01:00:00Z`, ...extra});
const vnDay = row => Math.floor((Date.parse(row.observed_at) + 7 * 3600000) / 86400000);

test('canonical: two URL keys on different days -> one sorted series with seven days', () => {
 const rows = Array.from({length: 7}, (_, i) => point(i + 1, {item_id: i < 4 ? alias : base}));
 const {kept, report} = mergePriceHistoryKeys(rows.toReversed());
 assert.deepEqual(kept.map(row => row.item_id), rows.map(() => base));
 assert.deepEqual(kept.map(row => row.observed_at), rows.map(row => row.observed_at));
 assert.equal(report.merged_key_groups, 1);
 assert.equal(report.skus_gaining_days, 1);
 assert.equal(report.skus_reaching_7d_after_merge, 1);
 assert.deepEqual(report.sku_day_changes, [{platform: 'shopee', sku: base, keys_before: 2, days_before: 4, days_after: 7}]);
 assert.equal(report.skus_losing_days, 0);
});

test('daily point: duplicate VN day across UTC dates -> latest actual price and metadata', () => {
 const early = point(1, {item_id: alias, observed_at: '2026-11-01T18:00:00Z', price_vnd: 500});
 const late = point(2, {price_vnd: 2000, note: 'giữ nguồn', source_url: base + '?aff_id=JayT'});
 const {kept, report} = mergePriceHistoryKeys([late, early, late]);
 assert.deepEqual(kept, [late]);
 assert.equal(report.skus_gaining_days, 0);
 assert.equal(report.sku_day_changes[0].days_after, 1);
});

test('VN midnight: one millisecond either side -> both days survive', () => {
 const rows = [point(1, {item_id: alias, observed_at: '2026-11-01T16:59:59.999Z'}),
  point(1, {observed_at: '2026-11-01T17:00:00.000Z'})];
 assert.deepEqual(mergePriceHistoryKeys(rows).kept.map(vnDay), rows.map(vnDay));
 assert.deepEqual(mergePriceHistoryKeys([point(1, {observed_at: '2026-11-02T00:00:00+07:00'})]).kept,
  [point(1, {observed_at: '2026-11-02T00:00:00+07:00'})]);
});

test('candidate: provenance overrides feed label -> exclude every candidate without losing real day', () => {
 const candidates = ['source', 'source_kind'].map(field => point(2, {[field]: 'candidate'}));
 for (const field of ['source', 'source_file', 'source_path', 'source_url'])
  candidates.push(point(2, {[field]: 'state/out/shopee-history-candidates.json'}));
 const {kept, report} = mergePriceHistoryKeys([...candidates, point()]);
 assert.deepEqual(kept, [point()]);
 assert.equal(report.candidate_points_dropped, candidates.length);
 assert.equal(report.skus_reaching_7d_after_merge, 0);
 assert.deepEqual(mergePriceHistoryKeys(candidates).kept, []);
});

test('identity: platform, product, variant, seller, provenance and fixture -> separate series', () => {
 const rows = [point(), point(2, {platform: 'tiki'}), point(3, {item_id: 'https://tiki.vn/mon-p34.html'}),
  point(4, {item_id: base + '?sku_id=0'}), point(5, {variant_key: 'đỏ,0'}),
  point(6, {seller_key: '0'}), point(7, {source_kind: 'manual'}), point(8, {fixtureOnly: true})];
 const {kept, report} = mergePriceHistoryKeys(rows);
 assert.equal(kept.length, rows.length);
 assert.equal(report.merged_key_groups, 0);
 assert.equal(report.skus_reaching_7d_after_merge, 0);
});

test('canonical: direct product URL with opaque IDs -> merge while affiliate URLs remain exact', () => {
 const affiliate = 'https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent(base);
 const rows = [point(1, {item_id: 'old', product_url: alias, source_url: affiliate}),
  point(2, {item_id: 'new', product_url: base, source_url: affiliate})];
 const {kept, report} = mergePriceHistoryKeys(rows);
 assert.deepEqual(kept.map(row => row.item_id), [base, base]);
 assert.deepEqual(kept.map(row => row.source_url), rows.map(row => row.source_url));
 assert.equal(report.merged_key_groups, 1);
 const opaque = [point(1, {item_id: 'old', source_url: affiliate}), point(1, {item_id: 'new', source_url: affiliate})];
 assert.deepEqual(new Set(mergePriceHistoryKeys(opaque).kept.map(row => row.item_id)), new Set(['old', 'new']));
});

test('canonical: alternate marketplace URL forms -> same canonical within each marketplace', () => {
 for (const [platform, left, right] of [
  ['tiktokshop', 'https://m.tiktok.com/shop/product/123?af_sub1=x', 'https://tiktok.com/product/123'],
  ['lazada', 'https://www.lazada.vn/products/mon-i123-s456.html?spm=x', 'https://lazada.vn/products/-i123-s456.html'],
  ['tiki', 'https://tiki.vn/mon-p123.html?spid=456&utm_source=x', 'https://tiki.vn/-p123.html?spid=456']
 ]) {
  const {kept, report} = mergePriceHistoryKeys([point(1, {platform, sku: left}), point(2, {platform, sku: right})]);
  assert.deepEqual(kept.map(row => row.sku), [right, right]);
  assert.equal(report.merged_key_groups, 1);
 }
});

test('validation: absent provenance, identity, price or explicit instant -> rejected and counted', () => {
 const invalid = [null, {}, ...['source', 'platform', 'item_id', 'price_vnd', 'observed_at'].map(field => point(1, {[field]: undefined})),
  ...[0, -1, 1.5, '1000'].map(price_vnd => point(1, {price_vnd})),
  ...['2026-02-30T01:00:00Z', '2026-11-01', '2026-11-01T01:00:00', 'bad'].map(observed_at => point(1, {observed_at})),
  point(1, {conflicted: true}), point(1, {seller_key: 0})];
 const {kept, report} = mergePriceHistoryKeys([...invalid, point()]);
 assert.deepEqual(kept, [point()]);
 assert.equal(report.invalid_points_dropped, invalid.length);
 assert.deepEqual(mergePriceHistoryKeys(invalid).kept, []);
 assert.throws(() => mergePriceHistoryKeys(null), /HISTORY_ARRAY_REQUIRED/);
});

test('empty and zero identifiers: no made-up days; numeric zero and Unicode remain valid', () => {
 assert.deepEqual(mergePriceHistoryKeys([]).kept, []);
 assert.equal(mergePriceHistoryKeys([]).report.merged_key_groups, 0);
 for (const sku of [0, '0', 'món,đáng tiền']) {
  const rows = [point(1, {sku}), point(2, {sku})];
  assert.deepEqual(mergePriceHistoryKeys(rows).kept.map(row => row.sku), [String(sku), String(sku)]);
 }
});

test('day conservation: overlaps and gaps -> exact union; seven-day boundary counts only new eligibility', () => {
 for (const [leftDays, rightDays, reaching] of [
  [[1, 2, 3], [3, 4, 5, 6], 0], [[1, 2, 3, 4], [4, 5, 6, 7], 1],
  [[1, 2, 3, 4, 5, 6, 7], [7, 9], 0], [[1], [1], 0]
 ]) {
  const rows = [...leftDays.map(day => point(day, {item_id: alias})), ...rightDays.map(day => point(day))];
  const {kept, report} = mergePriceHistoryKeys(rows);
  assert.deepEqual(new Set(kept.map(vnDay)), new Set(rows.map(vnDay)));
  assert.equal(report.sku_day_changes[0].days_before, Math.max(leftDays.length, rightDays.length));
  assert.equal(report.skus_reaching_7d_after_merge, reaching);
  assert.equal(report.skus_losing_days, 0);
 }
});

test('idempotence and ties: replay and shuffled input -> identical canonical rows without mutation', () => {
 const rows = [point(1, {item_id: alias}), point(1, {price_vnd: 2000}), point(2, {item_id: alias})];
 rows.forEach(Object.freeze);
 Object.freeze(rows);
 const first = mergePriceHistoryKeys(rows);
 assert.deepEqual(mergePriceHistoryKeys(rows.toReversed()), first);
 const second = mergePriceHistoryKeys(first.kept);
 assert.deepEqual(second.kept, first.kept);
 assert.equal(second.report.merged_key_groups, 0);
 assert.equal(second.report.skus_gaining_days, 0);
 assert.equal(rows[0].item_id, alias);
});

test('load: many independent split SKUs and invalid rows -> no SKU loses its observed-day union', () => {
 const rows = Array.from({length: 250}, (_, sku) => Array.from({length: 8}, (_, day) =>
  point(day + 1, {item_id: `https://shopee.vn/product/12/${sku}?utm_source=${day % 2}`}))).flat();
 const {kept, report} = mergePriceHistoryKeys([...rows, ...Array(2000).fill(null)]);
 assert.equal(report.merged_key_groups, 250);
 assert.equal(report.skus_reaching_7d_after_merge, 250);
 assert.equal(report.invalid_points_dropped, 2000);
 assert.equal(report.skus_losing_days, 0);
 assert.equal(kept.length, rows.length);
 for (const sku of new Set(kept.map(row => row.item_id)))
  assert.deepEqual(new Set(kept.filter(row => row.item_id === sku).map(vnDay)), new Set(rows.slice(0, 8).map(vnDay)));
});

test('standalone scan: JSONL store -> metrics on stdout, fixture files excluded, original bytes unchanged', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-key-merge-'));
 try {
  const rows = [point(1, {item_id: alias}), point(2)];
  const file = join(directory, 'shopee.jsonl'), contents = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  await writeFile(file, contents);
  await writeFile(join(directory, 'shopee.fixture.jsonl'), 'not evidence');
  const report = await scanPriceHistoryKeys({directory});
  assert.equal(report.files_scanned, 1);
  assert.equal(report.merged_key_groups, 1);
  assert.equal(report.skus_losing_days, 0);
  const cli = JSON.parse(execFileSync(process.execPath,
   [fileURLToPath(new URL('../lib/price-history-key-merge.mjs', import.meta.url)), directory], {encoding: 'utf8'}));
  const {sku_day_changes, ...summary} = report;
  assert.deepEqual(cli, summary);
  assert.equal(await readFile(file, 'utf8'), contents);
  assert.deepEqual((await readdir(directory)).sort(), ['shopee.fixture.jsonl', 'shopee.jsonl']);
  await writeFile(file, '{broken}\n');
  await assert.rejects(scanPriceHistoryKeys({directory}), SyntaxError);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('mutation: earliest observation, UTC boundary, candidates or tracking merge broken -> contracts detect errors', async () => {
 let source = await readFile(new URL('../lib/price-history-key-merge.mjs', import.meta.url), 'utf8');
 for (const file of ['sku-key-canonical', 'price-observation-source-tag', 'data-window'])
  source = source.replace(`'./${file}.mjs'`, JSON.stringify(new URL(`../lib/${file}.mjs`, import.meta.url).href));
 const cases = [
  ['at > previous.at', 'at < previous.at', [point(), point(1, {observed_at: '2026-11-01T12:00:00Z'})]],
  ['VN_OFFSET = 7 * 3600000', 'VN_OFFSET = 0', [point(1, {observed_at: '2026-11-01T18:00:00Z'}), point(2)]],
  ["tagObservation(row) === 'candidate'", 'false', [point(1, {source_kind: 'candidate'})]],
  ['productUrl(rawUrl)', 'String(rawUrl)', [point(1, {item_id: alias}), point(2)]]
 ];
 for (const [condition, replacement, rows] of cases) {
  assert.ok(source.includes(condition));
  const mutant = await import(`data:text/javascript;base64,${Buffer.from(source.replace(condition, replacement)).toString('base64')}`);
  assert.throws(() => assert.deepEqual(mutant.mergePriceHistoryKeys(rows).kept,
   mergePriceHistoryKeys(rows).kept), assert.AssertionError);
 }
});
