import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildPriceHistoryStaleness, runPriceHistoryStaleness} from '../scripts/price-history-staleness.mjs';

const platforms = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
const now = Date.parse('2026-11-18T05:00:00Z'), HOUR = 3600000;
const point = (sku, hours, extra = {}) => ({platform: 'shopee', item_id: sku, price_vnd: 1000,
 source: 'fixture', source_kind: 'PARTNER_API', source_url: 'https://example.test/sku',
 observed_at: new Date(now - hours * HOUR).toISOString(), ...extra});
const build = rows => buildPriceHistoryStaleness(rows, {now});
const stats = rows => build(rows).per_marketplace.shopee;
const cli = (directory, ...args) => spawnSync(process.execPath,
 [fileURLToPath(new URL('../scripts/price-history-staleness.mjs', import.meta.url)), '--directory', directory, '--now', new Date(now).toISOString(), ...args],
 {encoding: 'utf8', timeout: 15000});
async function temporary(run) {
 const directory = await mkdtemp(join(tmpdir(), 'price-staleness-'));
 try { await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}

{
const point = (hoursAgo, extra = {}) => ({platform: 'shopee', item_id: 'sku', price_vnd: 1000,
 source: 'fixture', source_kind: 'PARTNER_API', source_url: 'https://example.test/sku',
 observed_at: new Date(now - hoursAgo * HOUR).toISOString(), ...extra});
const build = points => buildPriceHistoryStaleness(points, {now});

test('staleness: all five marketplaces with fresh, stale and week-old SKUs -> exact counts', () => {
 const report = build(platforms.flatMap(platform => [point(1, {platform, item_id: 'fresh'}),
  point(49, {platform, item_id: 'stale'}), point(169, {platform, item_id: 'old'})]));
 for (const stats of Object.values(report.per_marketplace))
  assert.deepEqual(stats, {sku_total: 3, sku_le_48h: 1, sku_gt_48h: 2, sku_gt_7d: 1, status: 'STALE'});
 assert.equal(report.ok, false);
 assert.equal(report.generated_at, new Date(now).toISOString());
});

test('staleness: exactly 48 hours and seven days plus one millisecond -> strict boundaries', () => {
 const report = build([point(48, {item_id: '48'}), point(48 + 1 / HOUR, {item_id: '48+'}),
  point(168, {item_id: '7d'}), point(168 + 1 / HOUR, {item_id: '7d+'})]);
 assert.deepEqual(report.per_marketplace.shopee, {sku_total: 4, sku_le_48h: 1, sku_gt_48h: 3, sku_gt_7d: 1, status: 'STALE'});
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
 assert.deepEqual(report.per_marketplace.shopee, {sku_total: 1, sku_le_48h: 0, sku_gt_48h: 1, sku_gt_7d: 1, status: 'STALE'});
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
  assert.deepEqual(stats, {sku_total: 0, sku_le_48h: 0, sku_gt_48h: 0, sku_gt_7d: 0, status: 'NO_DATA'});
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
 assert.deepEqual(report, {...build([point(1), point(1, {platform: 'tiktokshop', item_id: 'tiktokshop:x'})]), rejected_rows: 3});
 const after = await Promise.all((await readdir(directory)).sort().map(async file => [file, await readFile(join(directory, file), 'utf8')]));
 assert.deepEqual(after, before);
}));

test('reader load: thousands of captures and all invalid lines -> complete stream without fabricated SKUs', () => temporary(async directory => {
 const rows = Array.from({length: 2000}, (_, i) => point(i % 200, {item_id: String(i % 100)}));
 await writeFile(join(directory, 'shopee.jsonl'), rows.map(JSON.stringify).join('\n'));
 await writeFile(join(directory, 'tiki.jsonl'), Array.from({length: 2000}, () => '{bad').join('\n'));
 assert.deepEqual(await runPriceHistoryStaleness({directory, now}), {...build(rows), rejected_rows: 2000});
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
  assert.equal(result.status, 2);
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
   {sku_total: 1, sku_le_48h: 1, sku_gt_48h: 0, sku_gt_7d: 0, status: 'OK'});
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
 const changed = code.replace('stats.sku_gt_48h * 2 > stats.sku_total', 'stats.sku_gt_48h * 2 >= stats.sku_total');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const rows = [point(0, {item_id: 'fresh'}), point(49, {item_id: 'stale'})];
 assert.throws(() => assert.equal(mutant.buildPriceHistoryStaleness(rows, {now}).ok, true), assert.AssertionError);
});
}

test('staleness: five sourced marketplaces -> separate exact counts', () => {
 const platforms = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
 const report = build(platforms.flatMap(platform => [point('same', 1, {platform}), point('old', 169, {platform})]));
 assert.deepEqual(Object.keys(report.per_marketplace), platforms);
 for (const row of Object.values(report.per_marketplace))
  assert.deepEqual(row, {sku_total: 2, sku_le_48h: 1, sku_gt_48h: 1, sku_gt_7d: 1, status: 'OK'});
 assert.equal(report.ok, true);
 assert.equal(report.rejected_rows, 0);
});

test('staleness: empty history -> five explicit NO_DATA rows, no invented SKU', () => {
 const report = build([]);
 for (const row of Object.values(report.per_marketplace))
  assert.deepEqual(row, {sku_total: 0, sku_le_48h: 0, sku_gt_48h: 0, sku_gt_7d: 0, status: 'NO_DATA'});
 assert.deepEqual(report.oldest_skus, []);
 assert.equal(report.as_of, new Date(now).toISOString());
});

test('observation: required provenance, identity, price or timestamp missing -> rejected', () => {
 const required = ['item_id', 'source', 'source_kind', 'source_url', 'price_vnd', 'observed_at'];
 const rows = required.map(field => { const row = point(field, 0); delete row[field]; return row; });
 const report = build([...rows, point('valid', 1)]);
 assert.equal(report.rejected_rows, required.length);
 assert.equal(report.per_marketplace.shopee.sku_total, 1);
 assert.equal(report.oldest_skus[0].sku, 'valid');
});

test('observation: future, corrupt, conflicted, fixture and zero price -> rejected without losing valid sibling', () => {
 const rows = [null, [], point('future', -1), point('bad', 0, {observed_at: 'bad'}),
  point('zero', 0, {price_vnd: 0}), point('fixture', 0, {fixtureOnly: true}), point('conflict', 0, {conflicted: true}),
  point('unknown', 0, {platform: 'unknown'}), point('unsafe', 0, {source_url: 'http://example.test/sku'}),
  point('credentials', 0, {source_url: 'https://u:p@example.test/sku'}), point('TESTONLY-sku', 0)];
 const report = build([...rows, point('valid', 0)]);
 assert.equal(report.rejected_rows, rows.length);
 assert.equal(report.per_marketplace.shopee.sku_le_48h, 1);
});

test('latest observation: duplicate and out-of-order captures -> latest timestamp once per SKU', () => {
 const report = build([point('a', 500), point('a', 1), point('a', 2), point('a', 1), point('b', 49)]);
 assert.deepEqual(report.per_marketplace.shopee,
  {sku_total: 2, sku_le_48h: 1, sku_gt_48h: 1, sku_gt_7d: 0, status: 'OK'});
 assert.equal(report.oldest_skus.find(row => row.sku === 'a').observed_at, point('a', 1).observed_at);
});

test('fixture provenance: product URL markers -> excluded without replacing the last real observation', () => {
 const markers = ['offline-fixture', 'fixture-only', 'TESTONLY'];
 const rows = markers.map((marker, i) => point('fake-' + i, 0,
  {product_url: 'https://example.test/' + marker}));
 const report = build([...rows, point('real', 49), point('real', 0,
  {product_url: 'https://example.test/TESTONLY'}), point('fresh', 0,
  {product_url: 'https://example.test/product'})]);
 assert.equal(report.rejected_rows, markers.length + 1);
 assert.deepEqual(report.per_marketplace.shopee,
  {sku_total: 2, sku_le_48h: 1, sku_gt_48h: 1, sku_gt_7d: 0, status: 'OK'});
 assert.equal(report.oldest_skus[0].sku, 'real');
 assert.equal(report.oldest_skus[0].observed_at, point('real', 49).observed_at);
 assert.deepEqual(build(rows).oldest_skus, []);
});

test('identity: TikTok aliases and store prefixes -> one canonical SKU', () => {
 const report = build([point('tiktok:a', 100, {platform: 'tiktok'}),
  point('tiktokshop:a', 1, {platform: 'tiktokshop'}), point('tiki.vn:0', 1, {platform: 'tiki', product_id: 0}),
  point('cellphones.com.vn:b', 1, {merchant: 'cellphones', platform: undefined})]);
 assert.equal(report.per_marketplace.tiktokshop.sku_total, 1);
 assert.equal(report.per_marketplace.tiktokshop.sku_le_48h, 1);
 assert.equal(report.oldest_skus.find(row => row.platform === 'tiki').sku, '0');
 assert.equal(report.per_marketplace.cellphones.sku_total, 1);
});

test('identity: contradictory IDs or merchants and empty prefix -> rejected', () => {
 const rows = [point('a', 0, {product_id: 'b'}), point('a', 0, {merchant: 'tiki'}),
  point('shopee:', 0), point(' ', 0), point('a', 0, {id: false})];
 const report = build(rows);
 assert.equal(report.rejected_rows, rows.length);
 assert.equal(report.per_marketplace.shopee.sku_total, 0);
});

test('identity: numeric zero and Vietnamese comma SKU -> exact independent identifiers', () => {
 const report = build([point(0, 1), point('sách, bìa cứng', 1)]);
 assert.deepEqual(report.oldest_skus.map(row => row.sku).sort(), ['0', 'sách, bìa cứng'].sort());
 assert.equal(report.per_marketplace.shopee.sku_total, 2);
});

test('48-hour boundary: one millisecond either side and exact cutoff -> strict older-than count', () => {
 const row = stats([point('new', 48 - 1 / HOUR), point('exact', 48), point('old', 48 + 1 / HOUR)]);
 assert.deepEqual(row, {sku_total: 3, sku_le_48h: 2, sku_gt_48h: 1, sku_gt_7d: 0, status: 'OK'});
});

test('seven-day boundary: one millisecond either side and exact cutoff -> strict older-than subset', () => {
 const row = stats([point('new', 168 - 1 / HOUR), point('exact', 168), point('old', 168 + 1 / HOUR)]);
 assert.equal(row.sku_gt_7d, 1);
 assert.equal(row.sku_gt_48h, 3);
 assert.equal(row.status, 'STALE');
});

test('stale majority: zero, below half, exactly half and above half -> only above half fails', () => {
 assert.equal(build([point('a', 0)]).ok, true);
 assert.equal(build([point('a', 49), point('b', 0), point('c', 0)]).ok, true);
 assert.equal(build([point('a', 49), point('b', 0)]).ok, true);
 assert.equal(build([point('a', 49), point('b', 49), point('c', 0)]).ok, false);
});

test('stale majority: one small stale marketplace amid a fresh large one -> fails per marketplace', () => {
 const rows = Array.from({length: 100}, (_, i) => point(String(i), 0));
 const report = build([...rows, point('old', 200, {platform: 'lazada'})]);
 assert.equal(report.ok, false);
 assert.equal(report.per_marketplace.shopee.status, 'OK');
 assert.equal(report.per_marketplace.lazada.status, 'STALE');
});

test('oldest list: over ten SKUs with tied timestamps -> ten oldest in deterministic order', () => {
 const rows = Array.from({length: 20}, (_, i) => point(String(i).padStart(2, '0'), i));
 const report = build([...rows.reverse(), point('tie', 19, {platform: 'lazada'})]);
 assert.equal(report.oldest_skus.length, 10);
 assert.equal(report.oldest_skus[0].platform, 'lazada');
 assert.equal(report.oldest_skus[1].sku, '19');
 assert.equal(report.oldest_skus[9].sku, '11');
 assert.ok(report.oldest_skus.every((row, i, all) => i === 0 || all[i - 1].age_hours >= row.age_hours));
});

test('load: many observations and all-invalid batch -> no lost valid SKUs or invented results', () => {
 const rows = Array.from({length: 12000}, (_, i) => point(String(i % 1200), i % 240));
 const report = build([...rows, ...Array(100).fill(null)]);
 assert.equal(report.per_marketplace.shopee.sku_total, new Set(rows.map(row => row.item_id)).size);
 assert.equal(report.rejected_rows, 100);
 assert.equal(build(Array(100).fill(null)).oldest_skus.length, 0);
});

test('clock: invalid numbers -> explicit error in builder and local reader', async () => {
 for (const value of [NaN, Infinity, 1e20, '2026-11-18']) {
  assert.throws(() => buildPriceHistoryStaleness([], {now: value}), /TIME_INVALID/);
  await assert.rejects(runPriceHistoryStaleness({now: value}), /TIME_INVALID/);
 }
});

test('reader: JSONL aliases, torn line and platform mismatch -> canonical counts, input unchanged', async () => {
 await temporary(async directory => {
  const files = {'tiktok.jsonl': JSON.stringify(point('tiktok:a', 100, {platform: 'tiktok'})) + '\r\n',
   'tiktokshop.jsonl': JSON.stringify(point('tiktokshop:a', 1, {platform: 'tiktokshop'})),
   'shopee.jsonl': '\n' + JSON.stringify(point('a', 200)) + '\n{torn\n' + JSON.stringify(point('wrong', 0, {platform: 'tiki'})),
   'shopee.fixture.jsonl': JSON.stringify(point('fake', 0)), 'other.jsonl': JSON.stringify(point('other', 0)),
   'shopee.jsonl.tmp': JSON.stringify(point('pending', 0))};
  for (const [name, content] of Object.entries(files)) await writeFile(join(directory, name), content);
  const report = await runPriceHistoryStaleness({directory, now});
  assert.equal(report.per_marketplace.tiktokshop.sku_total, 1);
  assert.equal(report.per_marketplace.tiktokshop.sku_le_48h, 1);
  assert.equal(report.per_marketplace.shopee.sku_gt_7d, 1);
  assert.equal(report.per_marketplace.tiki.sku_total, 0);
  assert.equal(report.rejected_rows, 2);
  assert.deepEqual((await readdir(directory)).sort(), Object.keys(files).sort());
  for (const [name, content] of Object.entries(files)) assert.equal(await readFile(join(directory, name), 'utf8'), content);
 });
});

test('reader: missing directory, unreadable history and invalid directory -> no writes or swallowed I/O error', async () => {
 await temporary(async directory => {
  const missing = join(directory, 'missing');
  assert.deepEqual((await runPriceHistoryStaleness({directory: missing, now})).oldest_skus, []);
  assert.deepEqual(await readdir(directory), []);
  await writeFile(join(directory, 'file'), '');
  await assert.rejects(runPriceHistoryStaleness({directory: join(directory, 'file'), now}));
  await mkdir(join(directory, 'shopee.jsonl'));
  await assert.rejects(runPriceHistoryStaleness({directory, now}));
 });
});

test('CLI: fresh, exactly half and stale majority -> printed tables and exit 0/0/1', async () => {
 await temporary(async directory => {
  for (const [rows, expected] of [[[point('a', 0)], 0], [[point('a', 49), point('b', 0)], 0], [[point('a', 49)], 1]]) {
   await writeFile(join(directory, 'shopee.jsonl'), rows.map(row => JSON.stringify(row)).join('\n'));
   const result = cli(directory);
   assert.equal(result.status, expected, result.stderr);
   for (const label of ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop', 'sku_gt_48h', 'sku_gt_7d', '10 oldest SKUs'])
    assert.ok(result.stdout.includes(label), label);
   if (expected === 1) assert.match(result.stderr, /PRICE_HISTORY_STALE/);
   else assert.equal(result.stderr, '');
  }
 });
});

test('CLI: unknown, missing, repeated flags and invalid clock -> exit 2', async () => {
 await temporary(async directory => {
  for (const args of [['--unknown'], ['--directory'], ['--now', 'bad']]) {
   const result = cli(directory, ...args);
   assert.equal(result.status, 2, result.stderr);
   assert.match(result.stderr, /Usage:|TIME_INVALID/);
  }
 });
});

test('mutation: inclusive freshness or half-majority operator -> contract detects wrong result', async () => {
 const source = await readFile(new URL('../scripts/price-history-staleness.mjs', import.meta.url), 'utf8');
 for (const [before, after, rows, field] of [
  ['age > FRESH', 'age >= FRESH', [point('exact', 48)], 'per_marketplace'],
  ['stats.sku_gt_48h * 2 > stats.sku_total', 'stats.sku_gt_48h * 2 >= stats.sku_total', [point('a', 49), point('b', 0)], 'ok']
 ]) {
  assert.ok(source.includes(before));
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
  const expected = build(rows)[field], actual = mutant.buildPriceHistoryStaleness(rows, {now})[field];
  assert.throws(() => assert.deepEqual(actual, expected), assert.AssertionError);
 }
});
