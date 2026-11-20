import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as api from '../lib/feed-price-history.mjs';

const seed = JSON.parse(await readFile(new URL('./fixtures/V2-334/price.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-11T05:00:00Z'), day = 86400000;
const record = (n = 0, extra = {}) => ({...seed, observed_at: new Date(now - n * day).toISOString(), ...extra});
const point = (n = 0, extra = {}) => ({item_id: seed.id, platform: seed.platform, variant_key: seed.variant_key,
 seller_key: seed.seller_key, price_vnd: 100 + n, source: seed.product_url, source_url: seed.product_url,
 source_kind: seed.source_kind, observed_at: record(n).observed_at, ...extra});
async function temp(fn) {
 const directory = await mkdtemp(join(tmpdir(), 'feed-edge-'));
 try { return await fn(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
async function mutant(before, after) {
 let source = await readFile(new URL('../lib/feed-price-history.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before));
 source = source.replace(before, after)
  .replace("'./list-price-evidence.mjs'", JSON.stringify(new URL('../lib/list-price-evidence.mjs', import.meta.url).href))
  .replace("'./price-history-shrink-guard.mjs'", JSON.stringify(new URL('../lib/price-history-shrink-guard.mjs', import.meta.url).href))
  .replace("new URL('../state/price-history/', import.meta.url)", JSON.stringify(new URL('../state/price-history/', import.meta.url).href));
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('append: empty and disabled -> zero', async () => {
 assert.equal(await api.appendFeedPriceHistory([], {directory: false}), 0);
 await temp(async directory => assert.equal(await api.appendFeedPriceHistory([], {directory, now}), 0));
});
test('append: invalid prices and missing source -> rejected; valid large price -> retained', () => temp(async directory => {
 const bad = [null, 0, -1, Number.MAX_SAFE_INTEGER + 1].map(price_vnd => record(0, {price_vnd}));
 bad.push(record(0, {id: null}), record(0, {product_url: 'http://example.test/x'}));
 assert.equal(await api.appendFeedPriceHistory(bad, {directory, now}), 0);
 assert.equal(await api.appendFeedPriceHistory([record(0, {price_vnd: Number.MAX_SAFE_INTEGER})], {directory, now}), 1);
}));
test('append: null records and non-iterable -> error', async () => {
 await assert.rejects(api.appendFeedPriceHistory(null, {}), TypeError);
 await assert.rejects(api.appendFeedPriceHistory(42, {}), TypeError);
});
test('read: empty, disabled and missing directory -> empty', () => temp(async directory => {
 assert.deepEqual(await api.readFeedPriceHistory({directory: false}), []);
 assert.deepEqual(await api.readFeedPriceHistory({directory: join(directory, 'missing')}), []);
 assert.deepEqual(await api.readFeedPriceHistory({directory, now, minimumDays: 0}), []);
}));
test('read: valid point survives, invalid price and source do not', () => temp(async directory => {
 const rows = [point(), point(1, {price_vnd: 0}), point(2, {price_vnd: -1}), point(3, {price_vnd: null}),
  point(4, {price_vnd: Number.MAX_SAFE_INTEGER + 1}), point(5, {source_url: 'http://bad.test'}), point(6, {source_kind: null})];
 await writeFile(join(directory, 'shopee.jsonl'), rows.map(JSON.stringify).join('\n'));
 assert.deepEqual((await api.readFeedPriceHistory({directory, now, minimumDays: 0})).map(p => p.price_vnd), [100]);
}));
test('read: malformed JSON and invalid directory type -> error', () => temp(async directory => {
 await writeFile(join(directory, 'shopee.jsonl'), '{bad');
 await assert.rejects(api.readFeedPriceHistory({directory}), SyntaxError);
 await assert.rejects(api.readFeedPriceHistory({directory: 42}), TypeError);
}));
test('minimum: empty, null identity and invalid points -> no minimum', async () => {
 for (const id of [null, '', 'missing']) assert.deepEqual(await api.price_min_30d(id, {now, priceObservations: []}), {value: null, point_count: 0});
 const invalid = [0, -1, null, Number.MAX_SAFE_INTEGER + 1].map(price_vnd => point(0, {price_vnd}));
 invalid.push(point(0, {source_kind: null}), point(0, {source_url: 'http://bad.test'}));
 assert.deepEqual(await api.price_min_30d(seed.id, {now, priceObservations: invalid}), {value: null, point_count: 0});
});
test('minimum: seven valid days including safe maximum -> exact value', async () => {
 const points = Array.from({length: 7}, (_, n) => point(n, {price_vnd: Number.MAX_SAFE_INTEGER - n}));
 assert.deepEqual(await api.price_min_30d(seed.id, {now, priceObservations: points}), {value: Number.MAX_SAFE_INTEGER - 6, point_count: 7});
 await assert.rejects(api.price_min_30d(seed.id, {now, priceObservations: 42}), TypeError);
});
test('mutation: append rejects zero when positive-price operator changes', () => temp(async directory => {
 const changed = await mutant('point.price_vnd > 0', 'point.price_vnd >= 0');
 // Exercise the changed validity predicate on existing stored data.
 await writeFile(join(directory, 'shopee.jsonl'), JSON.stringify(point(0, {price_vnd: 0})) + '\n');
 await changed.appendFeedPriceHistory([], {directory, now});
 const stored = await readFile(join(directory, 'shopee.jsonl'), 'utf8');
 assert.throws(() => assert.equal(stored, ''));
}));
test('mutation: read detects changed minimum-days comparison', () => temp(async directory => {
 const changed = await mutant('>= minimumDays &&', '> minimumDays &&');
 await writeFile(join(directory, 'shopee.jsonl'), [point(0), point(1)].map(JSON.stringify).join('\n'));
 const original = await api.readFeedPriceHistory({directory, now, minimumDays: 2});
 assert.equal(original.length, 0);
 // Two points spanning two days meet the original boundary.
 await writeFile(join(directory, 'shopee.jsonl'), [point(0), point(2)].map(JSON.stringify).join('\n'));
 assert.equal((await api.readFeedPriceHistory({directory, now, minimumDays: 2})).length, 2);
 const result = await changed.readFeedPriceHistory({directory, now, minimumDays: 2});
 assert.throws(() => assert.equal(result.length, 2));
}));
test('mutation: minimum detects altered seven-point threshold', async () => {
 const changed = await mutant('points.length >= 7 ?', 'points.length >= 8 ?');
 const points = Array.from({length: 7}, (_, n) => point(n));
 assert.equal((await api.price_min_30d(seed.id, {now, priceObservations: points})).value, 100);
 const result = await changed.price_min_30d(seed.id, {now, priceObservations: points});
 assert.throws(() => assert.equal(result.value, 100));
});
