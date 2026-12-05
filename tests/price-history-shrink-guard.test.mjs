import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {assertPriceHistoryNotShrunk as guard} from '../lib/price-history-shrink-guard.mjs';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';

const point = (sku = 'item', extra = {}) => ({platform: 'shopee', sku, price_vnd: 100,
 source: 'fixture', observed_at: '2026-11-19T00:00:00Z', ...extra});
const loss = (before, after, expected) => {
 assert.throws(() => guard(before, after), error => {
  assert.equal(error.code, 'PRICE_HISTORY_SHRINK');
  assert.deepEqual(error.shrunk, expected);
  return true;
 });
};
const shrink = (sku, before, after, extra = {}) => ({platform: 'shopee', sku,
 variant_key: null, seller_key: null, before, after, ...extra});

test('counts: unchanged and growing histories -> exact metrics', () => {
 const before = [point()];
 assert.deepEqual(guard(before, before), {skus_before: 1, skus_after: 1, points_before: 1, points_after: 1});
 assert.deepEqual(guard(before, [...before, point('new'), point('item', {observed_at: '2026-11-20T00:00:00Z'})]),
  {skus_before: 1, skus_after: 2, points_before: 1, points_after: 3});
});

test('counts: one SKU loses a point while total grows -> reject exact loss', () => {
 loss([point(), point(), point('other')], [point(), point('other'), point('other'), point('other')],
  [shrink('item', 2, 1)]);
});

test('identity: missing SKU replaced by another with equal count -> reject', () => {
 loss([point()], [point('replacement')], [shrink('item', 1, 0)]);
});

test('empty: initial store and empty replay -> accept; emptied existing store -> reject', () => {
 assert.deepEqual(guard([], []), {skus_before: 0, skus_after: 0, points_before: 0, points_after: 0});
 assert.deepEqual(guard([], [point()]), {skus_before: 0, skus_after: 1, points_before: 0, points_after: 1});
 loss([point()], [], [shrink('item', 1, 0)]);
});

test('input: missing SKU or platform in either side -> reject without default identity', () => {
 for (const bad of [null, {}, point(undefined, {sku: undefined}), point('', {}), point('item', {platform: undefined}),
  point('item', {platform: ''}), point(-1), point(NaN), point({}), point('item', {variant_key: 0}),
  point('item', {seller_key: []})]) {
  assert.throws(() => guard([bad], []), TypeError);
  assert.throws(() => guard([], [bad]), TypeError);
 }
 for (const bad of [null, {}, '[]', undefined]) {
  assert.throws(() => guard(bad, []), TypeError);
  assert.throws(() => guard([], bad), TypeError);
 }
});

test('keys: numeric zero and persisted item_id -> same key; commas and Vietnamese -> separate keys', () => {
 const before = [point(0), point('áo, đỏ'), point('a,b', {platform: 'c'})];
 const after = [point(undefined, {sku: undefined, item_id: '0'}), point('áo, đỏ'), point('b', {platform: 'c,a'})];
 loss(before, after, [shrink('a,b', 1, 0, {platform: 'c'})]);
 assert.equal(guard([point(0)], [point('0')]).skus_after, 1);
});

test('identity: platform, variant and seller change -> cannot cover a lost series', () => {
 for (const extra of [{platform: 'lazada'}, {variant_key: 'large'}, {seller_key: 'shop'}]) {
  loss([point()], [point('item', extra)], [shrink('item', 1, 0)]);
 }
});

test('retention: old SKU disappears -> reject regardless of timestamp', () => {
 loss([point('old', {observed_at: '2020-01-01T00:00:00Z'})], [point()], [shrink('old', 1, 0)]);
});

test('duplicates: two stored points reduced to one -> reject at one-point boundary', () => {
 loss([point(), point()], [point()], [shrink('item', 2, 1)]);
});

test('identity: populated variant and seller lose points across platforms -> report each exact loss', () => {
 const identities = [{platform: 'shopee', variant_key: 'đỏ', seller_key: 'shop,1'},
  {platform: 'shopee', variant_key: 'xanh', seller_key: 'shop,1'},
  {platform: 'shopee', variant_key: 'đỏ', seller_key: 'shop,2'},
  {platform: 'tiki', variant_key: 'đỏ', seller_key: 'shop,1'}];
 const before = identities.flatMap(identity => [point('item', identity), point('item', identity)]);
 const after = identities.flatMap((identity, i) => Array.from({length: i === 0 ? 10 : i === 1 ? 1 : 0},
  () => point('item', identity)));
 loss(before, after, identities.slice(1).map((identity, i) => shrink('item', 2, i === 0 ? 1 : 0, identity)));
 assert.deepEqual(guard(before, [...before, ...after]),
  {skus_before: 4, skus_after: 4, points_before: before.length, points_after: before.length + after.length});
});

test('identity: delimiter-like variant and seller keys -> cannot conceal a missing series', () => {
 for (const [previous, replacement] of [
  [{variant_key: 'a,b', seller_key: 'c'}, {variant_key: 'a', seller_key: 'b,c'}],
  [{variant_key: 'a","b', seller_key: 'c'}, {variant_key: 'a', seller_key: 'b","c'}],
  [{variant_key: null, seller_key: 'áo'}, {variant_key: 'null', seller_key: 'áo'}]
 ]) loss([point('item', previous)], [point('item', replacement)], [shrink('item', 1, 0, previous)]);
});

test('counts mutation: reject equal counts -> unchanged history contract detects false alarm', async () => {
 const source = await readFile(new URL('../lib/price-history-shrink-guard.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes('count < entry.count'));
 const changed = source.replace('count < entry.count', 'count <= entry.count');
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const rows = [point('item', {variant_key: 'đỏ', seller_key: 'shop'})];
 const check = fn => assert.deepEqual(fn(rows, [...rows]),
  {skus_before: 1, skus_after: 1, points_before: 1, points_after: 1});
 check(guard);
 assert.throws(() => check(mutant.assertPriceHistoryNotShrunk), {code: 'PRICE_HISTORY_SHRINK'});
});

test('load: many SKUs grow while twenty disappear -> enumerate every lost SKU', () => {
 const before = Array.from({length: 20000}, (_, i) => point(String(i)));
 const after = before.slice(20).flatMap(row => [row, {...row, observed_at: '2026-11-20T00:00:00Z'}]);
 loss(before, after, before.slice(0, 20).map(row => shrink(row.sku, 1, 0)));
 assert.equal(guard(before, [...before, ...after]).points_after, before.length + after.length);
});

test('immutability: frozen rows and arrays -> no mutations on success or rejection', () => {
 const before = Object.freeze([Object.freeze(point())]);
 assert.equal(guard(before, before).points_after, 1);
 loss(before, [], [shrink('item', 1, 0)]);
 assert.deepEqual(before, [point()]);
});

test('mutation: disable loss comparison -> contract detects removed SKU and lost point', async () => {
 const source = await readFile(new URL('../lib/price-history-shrink-guard.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes('count < entry.count'));
 const changed = source.replace('count < entry.count', 'count < 0');
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 for (const [before, after] of [[[point()], []], [[point(), point()], [point()]]]) {
  assert.throws(() => guard(before, after), {code: 'PRICE_HISTORY_SHRINK'});
  assert.throws(() => assert.throws(() => mutant.assertPriceHistoryNotShrunk(before, after)), assert.AssertionError);
 }
});

const seed = JSON.parse(await readFile(new URL('./fixtures/V2-334/price.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-20T05:00:00Z'), DAY = 86400000;
const record = (days = 0, extra = {}) => ({...seed, observed_at: new Date(now - days * DAY).toISOString(), ...extra});
const storedPoint = (days = 0, extra = {}) => ({...record(days), item_id: seed.id,
 source_url: seed.product_url, ...extra});
async function withHistory(rows, run) {
 const directory = await mkdtemp(join(tmpdir(), 'history-shrink-'));
 const file = join(directory, 'shopee.jsonl');
 try {
  if (rows !== null) await writeFile(file, rows.map(JSON.stringify).join('\n') + '\n');
  await run({directory, file});
 } finally { await rm(directory, {recursive: true, force: true}); }
}
async function rejectsWithoutWrite(context, records, expected, options = {}) {
 const {directory, file} = context, before = await readFile(file, 'utf8');
 await assert.rejects(appendFeedPriceHistory(records, {directory, now, ...options}), expected);
 assert.equal(await readFile(file, 'utf8'), before);
 assert.deepEqual(await readdir(directory), ['shopee.jsonl']);
}

test('writer: initial capture, replay and growth -> exact stored counts without shrink', () => withHistory(null, async ({directory, file}) => {
 const options = {directory, now};
 assert.equal(await appendFeedPriceHistory([], options), 0);
 assert.deepEqual(await readdir(directory), []);
 assert.equal(await appendFeedPriceHistory([record()], options), 1);
 const first = await readFile(file, 'utf8');
 assert.equal(await appendFeedPriceHistory([record()], options), 1);
 assert.equal(await readFile(file, 'utf8'), first);
 assert.equal(await appendFeedPriceHistory([record(1), record(0, {id: 'shopee:new'})], options), 2);
 const after = (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
 assert.deepEqual(guard([JSON.parse(first)], after),
  {skus_before: 1, skus_after: 2, points_before: 1, points_after: 3});
}));

test('writer: one SKU shrinks while total grows -> reject before temp write and release lock', () => {
 const previous = [storedPoint(), storedPoint(0, {observed_at: new Date(now - 3600000).toISOString()}),
  storedPoint(0, {item_id: 'shopee:other'})];
 return withHistory(previous, context => rejectsWithoutWrite(context,
  [record(1, {id: 'shopee:other'}), record(2, {id: 'shopee:other'})], error => {
   assert.equal(error.code, 'PRICE_HISTORY_SHRINK');
   assert.deepEqual(error.shrunk, [shrink(seed.id, 2, 1, {variant_key: seed.variant_key, seller_key: seed.seller_key})]);
   return true;
  }));
});

test('writer batch: later file loses SKU or point -> preserve all files and release locks', async () => {
 for (const rows of [
  [storedPoint(91, {platform: 'tiki', item_id: 'tiki:old'})],
  [storedPoint(0, {platform: 'tiki', item_id: 'tiki:old'}),
   storedPoint(0, {platform: 'tiki', item_id: 'tiki:old', observed_at: new Date(now - 3600000).toISOString()})]
 ]) await withHistory([storedPoint()], async ({directory, file}) => {
  const other = join(directory, 'tiki.jsonl');
  const before = await readFile(file, 'utf8'), otherBefore = rows.map(JSON.stringify).join('\n') + '\n';
  await writeFile(other, otherBefore);
  await assert.rejects(appendFeedPriceHistory([record(1)], {directory, now}), error => {
   assert.equal(error.code, 'PRICE_HISTORY_SHRINK');
   assert.deepEqual(error.shrunk, [shrink('tiki:old', rows.length, rows.length - 1,
    {platform: 'tiki', variant_key: seed.variant_key, seller_key: seed.seller_key})]);
   return true;
  });
  assert.equal(await readFile(file, 'utf8'), before);
  assert.equal(await readFile(other, 'utf8'), otherBefore);
  assert.deepEqual(await readdir(directory), ['shopee.jsonl', 'tiki.jsonl']);
  await writeFile(other, JSON.stringify(storedPoint(0, {platform: 'tiki', item_id: 'tiki:old'})) + '\n');
  assert.equal(await appendFeedPriceHistory([record(1), record(1, {platform: 'tiki', id: 'tiki:old'})], {directory, now}), 2);
  for (const path of [file, other]) assert.equal((await readFile(path, 'utf8')).trim().split('\n').length, 2);
  assert.deepEqual(await readdir(directory), ['shopee.jsonl', 'tiki.jsonl']);
 });
});

test('writer: old SKU disappears -> retain exact file and permit later safe retry', () => withHistory(
 [storedPoint(91, {item_id: 'shopee:old'}), storedPoint()], async context => {
  await rejectsWithoutWrite(context, [record(1)], error => {
   assert.equal(error.code, 'PRICE_HISTORY_SHRINK');
   assert.deepEqual(error.shrunk, [shrink('shopee:old', 1, 0, {variant_key: seed.variant_key, seller_key: seed.seller_key})]);
   return true;
  });
  assert.equal(await appendFeedPriceHistory([record(1)], {directory: context.directory, now: now - 2 * DAY}), 1);
  assert.deepEqual(await readdir(context.directory), ['shopee.jsonl']);
 }));

test('writer batch: new file precedes shrinking file -> reject without publishing partial history', () => withHistory(
 [storedPoint(91)], async context => {
  await rejectsWithoutWrite(context, [record(0, {platform: 'lazada', id: 'lazada:new'})], error => {
   assert.equal(error.code, 'PRICE_HISTORY_SHRINK');
   assert.deepEqual(error.shrunk, [shrink(seed.id, 1, 0,
    {variant_key: seed.variant_key, seller_key: seed.seller_key})]);
   return true;
  });
 }));

test('writer concurrency: simultaneous safe appends -> retain every day and release locks', () => withHistory(
 [storedPoint()], async ({directory, file}) => {
  const additions = Array.from({length: 8}, (_, i) => record(i + 1));
  assert.deepEqual(await Promise.all(additions.map(row => appendFeedPriceHistory([row], {directory, now}))),
   additions.map(() => 1));
  const stored = (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(stored.map(row => row.observed_at).sort(),
   [storedPoint(), ...additions].map(row => row.observed_at).sort());
  assert.deepEqual(guard([storedPoint()], stored),
   {skus_before: 1, skus_after: 1, points_before: 1, points_after: additions.length + 1});
  assert.deepEqual(await readdir(directory), ['shopee.jsonl']);
 }));

test('writer: exact 90-day cutoff -> hold; one millisecond inside -> retain', async () => {
 for (const offset of [0, 1]) await withHistory([storedPoint(90, {observed_at: new Date(now - 90 * DAY + offset).toISOString()})], async context => {
  if (!offset) await rejectsWithoutWrite(context, [], {code: 'PRICE_HISTORY_SHRINK'});
  else {
   assert.equal(await appendFeedPriceHistory([], {directory: context.directory, now}), 0);
   assert.equal(JSON.parse(await readFile(context.file, 'utf8')).observed_at, new Date(now - 90 * DAY + 1).toISOString());
  }
 });
});

test('writer: missing stored platform or malformed JSON -> reject and preserve old bytes', async () => {
 await withHistory([storedPoint(0, {platform: undefined})], context => rejectsWithoutWrite(context, [], TypeError));
 await withHistory([], async context => {
  await writeFile(context.file, '{broken\n');
  await rejectsWithoutWrite(context, [record()], SyntaxError);
 });
});

// 05/12 TĐH: the writer used to merge these two series by item/day, lose one and then stop at the guard
// (deal-tiki HELD 4 runs). The writer now keeps one point per item/variant/seller/day: both series survive.
test('writer: same item/day with different variants or sellers -> keep both series, no shrink', async () => {
 for (const change of [{variant_key: 'other'}, {seller_key: 'other'}])
  await withHistory([storedPoint(), storedPoint(0, change)], async ({directory, file}) => {
   await appendFeedPriceHistory([], {directory, now});
   const rows = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
   assert.equal(rows.length, 2);
   assert.ok(rows.some(row => Object.entries(change).every(([key, value]) => row[key] === value)));
  });
});

test('writer load: twenty old SKUs among growing series -> report every loss without writing', () => {
 const old = Array.from({length: 20}, (_, i) => storedPoint(91, {item_id: 'old:' + i}));
 const active = Array.from({length: 2000}, (_, i) => storedPoint(0, {item_id: 'active:' + i}));
 return withHistory([...old, ...active], context => rejectsWithoutWrite(context,
  active.map(row => record(1, {id: row.item_id})), error => {
   assert.equal(error.code, 'PRICE_HISTORY_SHRINK');
   assert.deepEqual(error.shrunk, old.map(row => shrink(row.item_id, 1, 0,
    {variant_key: seed.variant_key, seller_key: seed.seller_key})));
   return true;
  }));
});

test('writer mutation: remove guard call -> contract catches overwritten history', async () => {
 let source = await readFile(new URL('../lib/feed-price-history.mjs', import.meta.url), 'utf8');
 const call = 'assertPriceHistoryNotShrunk(previous, points);';
 assert.ok(source.includes(call));
 source = source.replace(call, '')
  .replace(/from '(\.\/[^']+)'/g, (_, path) => 'from ' + JSON.stringify(new URL('../lib/' + path, import.meta.url).href))
  .replace("new URL('../state/price-history/', import.meta.url)", JSON.stringify(new URL('../state/price-history/', import.meta.url).href));
 const changed = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 await withHistory([storedPoint(91)], async context => {
  await rejectsWithoutWrite(context, [], {code: 'PRICE_HISTORY_SHRINK'});
  await assert.rejects(assert.rejects(changed.appendFeedPriceHistory([], {directory: context.directory, now}),
   {code: 'PRICE_HISTORY_SHRINK'}), assert.AssertionError);
  assert.equal(await readFile(context.file, 'utf8'), '');
 });
});
