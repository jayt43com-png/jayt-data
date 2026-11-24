import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {appendFeedPriceHistory, price_min_30d, readFeedPriceHistory} from '../lib/feed-price-history.mjs';

const seed = JSON.parse(await readFile(new URL('./fixtures/V2-334/price.json', import.meta.url), 'utf8'));
const DAY = 86400000, now = Date.parse('2026-11-11T05:00:00Z');
const record = (days, overrides = {}) => ({...seed, observed_at: new Date(now - days * DAY).toISOString(), ...overrides});
const rows = count => Array.from({length: count}, (_, index) => record(index, {price_vnd: 120000 - index * 1000}));
async function temporary(run) {
 const directory = await mkdtemp(new URL('../.tmp-v2-334-', import.meta.url));
 try { await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
const stored = async directory => (await readFile(join(directory, 'shopee.jsonl'), 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
const append = (directory, records) => appendFeedPriceHistory(records, {directory, now});
const minimum = directory => price_min_30d(seed.id, {directory, now});

test('price_min_30d: seven sourced daily points -> exact minimum and count', () => temporary(async directory => {
 for (const row of rows(7)) await append(directory, [row]);
 assert.deepEqual(await minimum(directory), {value: 114000, point_count: 7});
 assert.ok((await stored(directory)).every(point => point.source && point.observed_at));
}));

test('price_min_30d: two points -> no value and exact count', () => temporary(async directory => {
 await append(directory, rows(2));
 assert.deepEqual(await minimum(directory), {value: null, point_count: 2});
}));

test('price_min_30d: six points, empty state and unknown id -> no value', () => temporary(async directory => {
 assert.deepEqual(await minimum(directory), {value: null, point_count: 0});
 await append(directory, rows(6));
 assert.deepEqual(await minimum(directory), {value: null, point_count: 6});
 assert.deepEqual(await price_min_30d('unknown', {directory, now}), {value: null, point_count: 0});
 assert.deepEqual(await price_min_30d(seed.id, {directory: false, now}), {value: null, point_count: 0});
}));

test('history: missing source, timestamp, identity or positive price -> rejected without losing valid siblings', () => temporary(async directory => {
 const invalid = [{source_kind: undefined}, {product_url: undefined}, {observed_at: undefined}, {id: undefined},
  {price_vnd: 0}, {price_vnd: -1}, {price_vnd: 1.5}, {product_url: 'https://user:password@example.test/x'}];
 await append(directory, [...invalid.map(change => record(0, change)), ...rows(2)]);
 assert.deepEqual(await minimum(directory), {value: null, point_count: 2});
 assert.ok((await stored(directory)).every(point => point.price_vnd > 0 && point.source && point.observed_at));
}));

test('history: replay, same-day rises and out-of-order arrivals -> actual daily low once per id/day', () => temporary(async directory => {
 const initial = record(0), later = {...initial, observed_at: new Date(now + 3600000).toISOString(), price_vnd: 110000};
 await append(directory, [initial, initial]);
 await append(directory, [later, initial, record(1)]);
 await append(directory, [{...initial, observed_at: new Date(now + 2 * 3600000).toISOString(), price_vnd: 130000}]);
 assert.equal((await stored(directory)).length, 2);
 assert.deepEqual(await price_min_30d(seed.id, {directory, now: now + 3600000}), {value: null, point_count: 2});
 assert.equal((await stored(directory)).at(-1).price_vnd, 110000);
}));

test('history: Vietnam midnight with equivalent offset timestamps -> distinct days, identical instants deduplicated', () => temporary(async directory => {
 await append(directory, [record(0, {observed_at: '2026-11-10T16:59:59Z'}),
  record(0, {observed_at: '2026-11-10T17:00:00Z'}), record(0, {observed_at: '2026-11-11T00:00:00+07:00'})]);
 assert.deepEqual(await minimum(directory), {value: null, point_count: 2});
 assert.equal((await stored(directory)).length, 2);
}));

test('history: contradictory replay -> day rejected and repeated replay cannot restore it', () => temporary(async directory => {
 await append(directory, rows(7));
 await append(directory, [record(0, {price_vnd: 1})]);
 await append(directory, [record(0)]);
 assert.deepEqual(await minimum(directory), {value: null, point_count: 6});
 assert.equal((await stored(directory)).length, 7);
}));

// The shrink guard now holds a replacement that would delete persisted points.
test('history: 90-day boundary and empty later run -> reject shrink and retain stored points', () => temporary(async directory => {
 await append(directory, [record(91), record(90), record(89), record(0)]);
 assert.deepEqual((await stored(directory)).map(point => point.observed_at), [record(89).observed_at, record(0).observed_at]);
 const before = await readFile(join(directory, 'shopee.jsonl'), 'utf8');
 await assert.rejects(appendFeedPriceHistory([], {directory, now: now + 2 * DAY}), {code: 'PRICE_HISTORY_SHRINK'});
 assert.equal(await readFile(join(directory, 'shopee.jsonl'), 'utf8'), before);
}));

test('price_min_30d: exact 30-day boundary and future capture -> excluded', () => temporary(async directory => {
 await append(directory, [...rows(6), record(30), record(31), record(-1)]);
 assert.deepEqual(await minimum(directory), {value: null, point_count: 6});
 await append(directory, [record(29)]);
 assert.deepEqual(await minimum(directory), {value: 115000, point_count: 7});
}));

test('price_min_30d: fixture captures -> never live minimum', () => temporary(async directory => {
 await appendFeedPriceHistory(rows(7), {directory, now, fixtureOnly: true});
 assert.deepEqual(await minimum(directory), {value: null, point_count: 0});
 const text = await readFile(join(directory, 'shopee.fixture.jsonl'), 'utf8');
 await writeFile(join(directory, 'shopee.jsonl'), text);
 assert.deepEqual(await minimum(directory), {value: null, point_count: 0});
}));

test('price_min_30d: mixed sources, variants, sellers or platforms -> no blended minimum', async () => {
 for (const change of [{source_kind: 'OTHER_API'}, {product_url: 'https://other.test/product'}, {variant_key: 'other'},
  {seller_key: 'other'}, {platform: 'lazada'}]) {
  await temporary(async directory => {
   await append(directory, [...rows(6), record(6, change)]);
   assert.deepEqual(await minimum(directory), {value: null, point_count: 0});
  });
 }
});

test('history: legacy duplicates and missing metadata -> reader compacts but writer holds shrinking replacement', () => temporary(async directory => {
 await append(directory, rows(7));
 const points = await stored(directory);
 await writeFile(join(directory, 'shopee.jsonl'), [...points, ...points, {...points[0], source_kind: undefined}].map(JSON.stringify).join('\n'));
 assert.deepEqual(await minimum(directory), {value: 114000, point_count: 7});
 const before = await readFile(join(directory, 'shopee.jsonl'), 'utf8');
 await assert.rejects(append(directory, []), {code: 'PRICE_HISTORY_SHRINK'});
 assert.equal(await readFile(join(directory, 'shopee.jsonl'), 'utf8'), before);
 assert.equal((await readFeedPriceHistory({directory, now, minimumDays: 0})).length, 7);
}));

test('history: large batch with invalid siblings -> bounded by days, each id independent', () => temporary(async directory => {
 const batch = Array.from({length: 1200}, (_, index) => record(index % 100, {id: seed.id + ':' + (index % 4)}));
 await append(directory, [...batch, ...batch.map(row => ({...row, source_kind: undefined}))]);
 const points = await stored(directory);
 assert.ok(points.every(point => Date.parse(point.observed_at) > now - 90 * DAY));
 assert.equal(new Set(points.map(point => point.item_id + ':' + point.observed_at.slice(0, 10))).size, points.length);
 for (let index = 0; index < 4; index++) {
  const result = await price_min_30d(seed.id + ':' + index, {directory, now});
  assert.ok(result.point_count >= 7 && result.point_count <= 30);
  assert.equal(result.value, 120000);
 }
}));

test('history: concurrent collectors -> no lost daily points or leftover locks', () => temporary(async directory => {
 await Promise.all(rows(14).map(row => append(directory, [row, row])));
 assert.deepEqual(await minimum(directory), {value: 107000, point_count: 14});
 assert.equal((await stored(directory)).length, 14);
 assert.deepEqual(await readdir(directory), ['shopee.jsonl']);
}));

test('history: orphaned lock directory from a killed writer -> cleared, append succeeds', () => temporary(async directory => {
 const {mkdir, utimes} = await import('node:fs/promises');
 await append(directory, [record(0)]);
 const lock = join(directory, 'shopee.jsonl.lock');
 await mkdir(lock);
 const old = new Date(Date.now() - 600000); await utimes(lock, old, old);
 await append(directory, [record(1, {price_vnd: 99000})]);
 assert.equal((await stored(directory)).length, 2);
 assert.ok(!(await readdir(directory)).includes('shopee.jsonl.lock'));
}));
