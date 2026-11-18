import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildPriceHistoryStaleness, runPriceHistoryStaleness} from '../scripts/price-history-staleness.mjs';

const now = Date.parse('2026-11-18T12:00:00Z'), HOUR = 3600000;
const platforms = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
const point = (hoursAgo, extra = {}) => ({platform: 'shopee', item_id: 'sku', price_vnd: 1000,
 source: 'fixture', source_kind: 'PARTNER_API', source_url: 'https://example.test/sku',
 observed_at: new Date(now - hoursAgo * HOUR).toISOString(), ...extra});
const build = points => buildPriceHistoryStaleness(points, {now});
async function temporary(run) {
 const directory = await mkdtemp(join(tmpdir(), 'price-staleness-'));
 try { await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
const cli = directory => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/price-history-staleness.mjs', import.meta.url)),
 '--directory', directory, '--now', new Date(now).toISOString()], {encoding: 'utf8', timeout: 10000});

test('staleness: all five marketplaces with fresh, stale and week-old SKUs -> exact counts', () => {
 const report = build(platforms.flatMap(platform => [point(1, {platform, item_id: 'fresh'}),
  point(49, {platform, item_id: 'stale'}), point(169, {platform, item_id: 'old'})]));
 for (const stats of Object.values(report.per_marketplace))
  assert.deepEqual(stats, {sku_total: 3, sku_le_48h: 1, sku_gt_48h: 2, sku_gt_7d: 1});
 assert.equal(report.ok, false);
 assert.equal(report.generated_at, new Date(now).toISOString());
});

test('staleness: exactly 48 hours and seven days plus one millisecond -> strict boundaries', () => {
 const report = build([point(48, {item_id: '48'}), point(48 + 1 / HOUR, {item_id: '48+'}),
  point(168, {item_id: '7d'}), point(168 + 1 / HOUR, {item_id: '7d+'})]);
 assert.deepEqual(report.per_marketplace.shopee, {sku_total: 4, sku_le_48h: 1, sku_gt_48h: 3, sku_gt_7d: 1});
});

test('threshold: exactly half stale -> success; one more stale -> failure per marketplace', () => {
 const half = [point(0, {item_id: 'fresh'}), point(49, {item_id: 'stale'})];
 assert.equal(build(half).ok, true);
 assert.equal(build([...half, point(50, {item_id: 'stale2'})]).ok, false);
 assert.equal(build([...Array.from({length: 20}, (_, i) => point(0, {item_id: String(i)})),
  point(49, {platform: 'lazada'})]).ok, false);
});

test('identity: duplicate captures, prefixes, numeric zero and TikTok aliases -> latest per SKU', () => {
 const rows = [point(300), point(1), point(49), point(1),
  point(300, {platform: 'tiki', item_id: 'tiki.vn:0', product_id: 0}),
  point(2, {platform: 'tiki', item_id: 'tiki:0'}),
  point(300, {platform: 'tiktok', item_id: 'tiktok:sku'}),
  point(3, {platform: 'tiktokshop', item_id: 'tiktok:sku'})];
 const report = build(rows);
 for (const platform of ['shopee', 'tiki', 'tiktokshop']) {
  assert.equal(report.per_marketplace[platform].sku_total, 1);
  assert.equal(report.per_marketplace[platform].sku_le_48h, 1);
 }
 assert.deepEqual(build(rows.reverse()), report);
 assert.equal(report.oldest.find(row => row.platform === 'tiki').sku, '0');
});

test('validation: missing source, identity, price or time and excluded points -> no counted SKU', () => {
 const invalid = [{source: undefined}, {source_kind: ''}, {source_url: null}, {source_url: 'http://example.test'},
  {source_url: 'https://user:pass@example.test'}, {item_id: ''}, {item_id: null}, {id: 'other'},
  {platform: 'unknown'}, {merchant: 'lazada'}, {price_vnd: 0}, {price_vnd: '1000'},
  {observed_at: null}, {observed_at: 'bad'}, {observed_at: new Date(now + 1).toISOString()},
  {fixtureOnly: true}, {conflicted: true}, {item_id: 'TESTONLY'}];
 const report = build([...invalid.map(extra => point(0, extra)), null, {}]);
 for (const stats of Object.values(report.per_marketplace)) assert.equal(stats.sku_total, 0);
 assert.deepEqual(report.oldest, []);
 assert.throws(() => buildPriceHistoryStaleness([], {now: NaN}), /TIME_INVALID/);
});

test('validation: invalid newer capture -> does not conceal stale valid observation', () => {
 const report = build([point(1000), point(0, {source: ''}), point(0, {fixtureOnly: true})]);
 assert.deepEqual(report.per_marketplace.shopee, {sku_total: 1, sku_le_48h: 0, sku_gt_48h: 1, sku_gt_7d: 1});
 assert.equal(report.oldest[0].age_hours, 1000);
});

test('oldest: more than ten SKUs and ties -> globally oldest ten in deterministic order', () => {
 const rows = Array.from({length: 25}, (_, i) => point(100 + i, {item_id: `sku-${i}`}));
 const report = build([...rows, point(1000, {platform: 'lazada', item_id: 'cũ, nhất'})]);
 assert.equal(report.oldest.length, 10);
 assert.equal(report.per_marketplace.shopee.sku_total, rows.length);
 assert.equal(report.oldest[0].sku, 'cũ, nhất');
 assert.deepEqual(report.oldest.slice(1).map(row => row.age_hours), [124, 123, 122, 121, 120, 119, 118, 117, 116]);
 const tied = [point(50, {item_id: 'b'}), point(50, {item_id: 'a'})];
 assert.deepEqual(build(tied).oldest, build(tied.reverse()).oldest);
});

test('empty history: missing directory and empty input -> five zero rows without invented timestamps', () => temporary(async directory => {
 const report = await runPriceHistoryStaleness({directory: join(directory, 'missing'), now});
 assert.deepEqual(report, build([]));
 assert.deepEqual(Object.keys(report.per_marketplace), platforms);
 for (const stats of Object.values(report.per_marketplace))
  assert.deepEqual(stats, {sku_total: 0, sku_le_48h: 0, sku_gt_48h: 0, sku_gt_7d: 0});
 assert.equal(report.ok, true);
 assert.deepEqual(report.oldest, []);
}));

test('reader: JSONL aliases, torn lines and wrong-platform or fixture files -> read-only valid report', () => temporary(async directory => {
 const rows = [point(1000), point(1), point(49, {platform: 'lazada'})];
 await writeFile(join(directory, 'shopee.jsonl'), rows.map(JSON.stringify).join('\r\n') + '\r\n{torn\r\nnull\n');
 await writeFile(join(directory, 'tiktok.jsonl'), JSON.stringify(point(169, {platform: 'tiktok', item_id: 'tiktok:x'})));
 await writeFile(join(directory, 'tiktokshop.jsonl'), JSON.stringify(point(1, {platform: 'tiktokshop', item_id: 'tiktokshop:x'})));
 await writeFile(join(directory, 'lazada.fixture.jsonl'), JSON.stringify(point(1000, {platform: 'lazada'})));
 await writeFile(join(directory, 'other.jsonl'), '{not relevant');
 const before = await Promise.all((await readdir(directory)).sort().map(async file => [file, await readFile(join(directory, file), 'utf8')]));
 const report = await runPriceHistoryStaleness({directory, now});
 assert.deepEqual(report, build([point(1), point(1, {platform: 'tiktokshop', item_id: 'tiktokshop:x'})]));
 const after = await Promise.all((await readdir(directory)).sort().map(async file => [file, await readFile(join(directory, file), 'utf8')]));
 assert.deepEqual(after, before);
}));

test('reader load: thousands of captures and all invalid lines -> complete stream without fabricated SKUs', () => temporary(async directory => {
 const rows = Array.from({length: 2000}, (_, i) => point(i % 200, {item_id: String(i % 100)}));
 await writeFile(join(directory, 'shopee.jsonl'), rows.map(JSON.stringify).join('\n'));
 await writeFile(join(directory, 'tiki.jsonl'), Array.from({length: 2000}, () => '{bad').join('\n'));
 assert.deepEqual(await runPriceHistoryStaleness({directory, now}), build(rows));
}));

test('CLI: exactly half stale then majority stale -> printed tables and exit codes 0 then 1', () => temporary(async directory => {
 const file = join(directory, 'shopee.jsonl'), rows = [point(0, {item_id: 'fresh'}), point(49, {item_id: 'stale'})];
 await writeFile(file, rows.map(JSON.stringify).join('\n'));
 const good = cli(directory);
 assert.equal(good.status, 0, good.stderr);
 for (const platform of platforms) assert.ok(good.stdout.includes(platform));
 assert.match(good.stdout, /sku_total/);
 assert.match(good.stdout, /sku_le_48h/);
 assert.match(good.stdout, /sku_gt_48h/);
 assert.match(good.stdout, /sku_gt_7d/);
 assert.match(good.stdout, /10 oldest SKUs/);
 await writeFile(file, [...rows, point(169, {item_id: 'oldest'})].map(JSON.stringify).join('\n'));
 const bad = cli(directory);
 assert.equal(bad.status, 1);
 assert.match(bad.stderr, /PRICE_HISTORY_STALE/);
 assert.ok(bad.stdout.includes('oldest'));
}));

test('CLI: unknown flag or invalid clock -> nonzero usage or time error', () => {
 const script = fileURLToPath(new URL('../scripts/price-history-staleness.mjs', import.meta.url));
 for (const [args, pattern] of [[['--write'], /Usage/], [['--now', 'bad'], /TIME_INVALID/]]) {
  const result = spawnSync(process.execPath, [script, ...args], {encoding: 'utf8', timeout: 10000});
  assert.equal(result.status, 1);
  assert.match(result.stderr, pattern);
 }
});

test('identity: merchant-only product_id and id captures -> latest observation per marketplace', () => {
 const rows = platforms.flatMap(merchant => [
  point(169, {platform: undefined, merchant, item_id: undefined, product_id: 0}),
  point(48, {platform: undefined, merchant, item_id: undefined, id: `${merchant}:0`})
 ]);
 const report = build(rows);
 for (const platform of platforms) {
  assert.deepEqual(report.per_marketplace[platform],
   {sku_total: 1, sku_le_48h: 1, sku_gt_48h: 0, sku_gt_7d: 0});
  assert.equal(report.oldest.find(row => row.platform === platform).sku, '0');
 }
 assert.equal(report.ok, true);
 assert.deepEqual(build(rows.reverse()), report);
});

test('CLI: each marketplace alone exceeds half stale -> failure despite fresh SKUs elsewhere', () => temporary(async directory => {
 for (const platform of platforms) {
  for (const other of platforms) {
   const rows = other === platform ? [point(48, {platform: other, item_id: 'fresh'}),
    point(48 + 1 / HOUR, {platform: other, item_id: 'stale'}),
    point(168 + 1 / HOUR, {platform: other, item_id: 'oldest'})] :
    Array.from({length: 10}, (_, i) => point(0, {platform: other, item_id: String(i)}));
   await writeFile(join(directory, `${other}.jsonl`), rows.map(JSON.stringify).join('\n'));
  }
  const result = cli(directory);
  assert.equal(result.status, 1, `${platform}: ${result.stderr}`);
  assert.match(result.stderr, /PRICE_HISTORY_STALE/);
  assert.ok(result.stdout.includes(platform));
  assert.ok(result.stdout.includes('oldest'));
 }
}));

test('mutation: allow exactly half stale to fail -> boundary contract catches regression', async () => {
 const code = await readFile(new URL('../scripts/price-history-staleness.mjs', import.meta.url), 'utf8');
 const changed = code.replace('stats.sku_gt_48h * 2 <= stats.sku_total', 'stats.sku_gt_48h * 2 < stats.sku_total');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const rows = [point(0, {item_id: 'fresh'}), point(49, {item_id: 'stale'})];
 assert.throws(() => assert.equal(mutant.buildPriceHistoryStaleness(rows, {now}).ok, true), assert.AssertionError);
});
