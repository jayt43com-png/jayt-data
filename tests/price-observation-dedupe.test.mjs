import test from 'node:test';
import assert from 'node:assert/strict';
import {createReadStream} from 'node:fs';
import {readFile, readdir, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {dedupePriceObservations} from '../lib/price-observation-dedupe.mjs';

const point = (extra = {}) => ({sku: 'sku', platform: 'shopee', price: 1000,
 source: 'fixture', observed_at: '2026-11-17T01:00:00Z', ...extra});
const stats = (before, after, reasons = {}) => ({before, after, removed: before - after, reasons});

test('dedupe: exact replay -> last row and explained removal', () => {
 const first = point(), last = point();
 const result = dedupePriceObservations([first, last]);
 assert.deepEqual(result, {rows: [last], removed: 1, by_platform: {shopee: stats(2, 1, {duplicate: 1})}});
 assert.equal(result.rows[0], last);
});

test('dedupe: same day with different prices -> both kept', () => {
 const rows = [point(), point({price: 900})];
 assert.deepEqual(dedupePriceObservations(rows).rows, rows);
 assert.equal(dedupePriceObservations(rows).removed, 0);
});

test('dedupe: different days with missing days between -> no invented observations', () => {
 const rows = [point(), point({observed_at: '2026-11-01T01:00:00Z'})];
 assert.deepEqual(dedupePriceObservations(rows).rows, rows);
});

test('VN day: 16:59:59.999Z and 17:00Z -> two days, equivalent offsets deduped', () => {
 const before = point({observed_at: '2026-11-17T16:59:59.999Z'});
 const midnight = point({observed_at: '2026-11-17T17:00:00Z'});
 const local = point({observed_at: '2026-11-18T00:00:00+07:00'});
 assert.deepEqual(dedupePriceObservations([before, midnight, local]).rows, [before, local]);
});

test('VN day: different UTC dates inside one VN day -> latest only', () => {
 const rows = [point({observed_at: '2026-11-17T18:00:00Z'}), point({observed_at: '2026-11-18T01:00:00Z'})];
 assert.deepEqual(dedupePriceObservations(rows).rows, [rows[1]]);
});

test('latest: unordered input -> greatest timestamp wins, metadata preserved', () => {
 const latest = point({observed_at: '2026-11-17T02:00:00Z', source: 'fixture-latest'});
 const result = dedupePriceObservations([latest, point()]);
 assert.deepEqual(result.rows, [latest]);
 assert.equal(result.removed, 1);
});

test('validation: missing observed_at -> dropped with reason, never defaulted', () => {
 const rows = [undefined, null, ''].map(observed_at => point({observed_at}));
 const result = dedupePriceObservations(rows);
 assert.deepEqual(result, {rows: [], removed: rows.length,
  by_platform: {shopee: stats(rows.length, 0, {missing_observed_at: rows.length})}});
});

test('validation: invalid, zoneless or impossible time -> explained rejection', () => {
 const times = ['bad', '2026-11-17', '2026-11-17T01:00:00', '2026-02-30T01:00:00Z',
  '2026-13-01T01:00:00Z', '2026-11-17T24:00:00Z', 0, '2026-11-17T01:00:00+99:00'];
 const result = dedupePriceObservations(times.map(observed_at => point({observed_at})));
 assert.deepEqual(result.rows, []);
 assert.equal(result.by_platform.shopee.reasons.invalid_observed_at, times.length);
});

test('validation: valid leap day and explicit offset -> observations retained', () => {
 const rows = [point({observed_at: '2024-02-29T01:00:00Z'}), point({observed_at: '2026-11-17T08:00:00+07:00'})];
 assert.deepEqual(dedupePriceObservations(rows).rows, rows);
});

test('validation: invalid price -> no zero, coercion or fabricated default', () => {
 const prices = [undefined, null, 0, -1, NaN, Infinity, '1000', 1.5, Number.MAX_SAFE_INTEGER + 1];
 const result = dedupePriceObservations(prices.map(price => point({price})));
 assert.deepEqual(result.rows, []);
 assert.equal(result.by_platform.shopee.reasons.invalid_price, prices.length);
 assert.deepEqual(dedupePriceObservations([point({price: 1})]).rows, [point({price: 1})]);
});

test('identity: missing SKU/platform or malformed row -> excluded with reason', () => {
 const result = dedupePriceObservations([point({sku: ''}), point({sku: undefined}),
  point({platform: ''}), null]);
 assert.deepEqual(result.rows, []);
 assert.equal(result.by_platform.shopee.reasons.missing_sku, 2);
 assert.equal(result.by_platform['(missing)'].reasons.missing_platform, 2);
 assert.throws(() => dedupePriceObservations(null), /ARRAY_REQUIRED/);
});

test('identity: same SKU across platforms and different SKUs -> separate observations', () => {
 const rows = [point(), point({platform: 'lazada'}), point({sku: 'other'}), point({sku: 0})];
 const result = dedupePriceObservations(rows);
 assert.deepEqual(result.rows, rows);
 assert.deepEqual(result.by_platform, {shopee: stats(3, 3), lazada: stats(1, 1)});
});

test('identity: commas, Vietnamese and object prototype keys -> collision-free counts', () => {
 const rows = [point({sku: 'a,b', platform: 'sàn'}), point({sku: 'b', platform: 'sàn,a'}),
  point({sku: 'đỏ', platform: '__proto__'}), point({sku: 'đỏ', platform: 'constructor'})];
 assert.deepEqual(dedupePriceObservations(rows).rows, rows);
 assert.deepEqual(dedupePriceObservations(rows).by_platform.__proto__, stats(1, 1));
});

test('empty input: no observations -> empty result', () => {
 assert.deepEqual(dedupePriceObservations([]), {rows: [], removed: 0, by_platform: {}});
});

test('idempotence: compacted rows reused -> unchanged rows and no removals', () => {
 const once = dedupePriceObservations([point(), point(), point({price: 900})]);
 const twice = dedupePriceObservations(once.rows);
 assert.deepEqual(twice.rows, once.rows);
 assert.equal(twice.removed, 0);
 assert.deepEqual(twice.by_platform, {shopee: stats(2, 2)});
});

test('purity: frozen inputs -> no field or ordering mutation', () => {
 const rows = Object.freeze([Object.freeze(point()), Object.freeze(point({price: 900})), Object.freeze(point())]);
 assert.deepEqual(dedupePriceObservations(rows).rows, [rows[1], rows[2]]);
 assert.equal(rows[0].price, 1000);
});

test('load: many replays and all-invalid batch -> complete accounting', () => {
 const rows = Array.from({length: 10000}, (_, index) => point({sku: String(index % 100)}));
 const result = dedupePriceObservations(rows);
 assert.equal(result.rows.length, new Set(rows.map(row => row.sku)).size);
 assert.equal(result.removed, rows.length - result.rows.length);
 assert.equal(result.by_platform.shopee.reasons.duplicate, result.removed);
 const invalid = rows.map(row => ({...row, observed_at: null}));
 assert.equal(dedupePriceObservations(invalid).removed, invalid.length);
});

test('mutation: VN offset changed to UTC -> midnight contract catches error', async () => {
 const code = await readFile(new URL('../lib/price-observation-dedupe.mjs', import.meta.url), 'utf8');
 const changed = code.replace('VN_OFFSET = 7 * 3600000', 'VN_OFFSET = 0');
 assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const rows = ['2026-11-17T16:59:59.999Z', '2026-11-17T17:00:00Z'].map(observed_at => point({observed_at}));
 assert.throws(() => assert.deepEqual(mutant.dedupePriceObservations(rows).rows, rows), assert.AssertionError);
});

async function inventory(directory) {
 const entries = [];
 for (const entry of await readdir(directory, {withFileTypes: true})) {
  const path = join(directory, entry.name);
  if (entry.isDirectory()) entries.push(...await inventory(path));
  else { const info = await stat(path); entries.push([path, info.size, info.mtimeMs]); }
 }
 return entries.sort(([a], [b]) => a.localeCompare(b));
}

// Run the local-store audit explicitly; other suites can write state concurrently.
test('existing store: read-only compaction -> report rows and distinct SKU-days without writing state',
 {skip: !process.argv.includes('--audit-store')}, async t => {
 const beforeState = await inventory('state'), rows = [];
 for (const file of await readdir('state/price-history')) {
  if (!/^(shopee|lazada|tiki|cellphones|tiktokshop|tiktok)\.jsonl$/.test(file)) continue;
  const lines = createInterface({input: createReadStream(join('state/price-history', file)), crlfDelay: Infinity});
  for await (const line of lines) {
   if (!line.trim()) continue;
   const row = JSON.parse(line);
   rows.push({...row, sku: row.item_id ?? row.product_id ?? row.id,
    platform: row.platform ?? row.merchant, price: row.price_vnd});
  }
 }
 const result = dedupePriceObservations(rows);
 const days = points => new Set(points.filter(row => Number.isFinite(Date.parse(row.observed_at)))
  .map(row => JSON.stringify([row.platform, String(row.sku), Math.floor((Date.parse(row.observed_at) + 7 * 3600000) / 86400000)]))).size;
 t.diagnostic(JSON.stringify({before: rows.length, after: result.rows.length, removed: result.removed,
  sku_days_before: days(rows), sku_days_after: days(result.rows), sku_days_decrease: days(rows) - days(result.rows),
  by_platform: result.by_platform}));
 assert.deepEqual(dedupePriceObservations(result.rows).rows, result.rows);
 assert.equal(result.removed, rows.length - result.rows.length);
 assert.deepEqual(await inventory('state'), beforeState);
});
