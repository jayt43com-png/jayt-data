import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {appendPriceHistory, getPriceHistory, lookupHistoricalBaseline, recordPriceObservations} from '../lib/price-history-store.mjs';
import {appendFeedPriceHistory, readFeedPriceHistory} from '../lib/feed-price-history.mjs';

const now = Date.parse('2026-11-16T12:00:00Z'), day = 86400000;
const row = (days, price, extra = {}) => ({id: 'item', platform: 'shopee', price_vnd: price,
 source_kind: 'PARTNER_API', product_url: 'https://example.test/item', source: 'fixture',
 observed_at: new Date(now - days * day).toISOString(), ...extra});
async function withStore(run) {
 const directory = await mkdtemp(join(tmpdir(), 'price-store-'));
 try { await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
const add = (directory, rows) => recordPriceObservations(rows, {directory, now});
const baseline = (directory, price, merchant = 'shopee', id = 'item') =>
 lookupHistoricalBaseline(merchant, id, price, now, {directory});
const history = directory => getPriceHistory('shopee', 'item', now, {directory});
const proof = record => ({price_vnd: record.price_vnd, observed_at: record.observed_at,
 source: record.source, source_kind: record.source_kind, source_url: record.product_url});
const point = (days, price, extra = {}) => ({platform: 'shopee', item_id: 'item', price_vnd: price,
 source: 'fixture', source_kind: 'PARTNER_API', source_url: row(days, price).product_url,
 observed_at: row(days, price).observed_at, ...extra});
const writePoints = (dir, points) => writeFile(join(dir, 'shopee.jsonl'), points.map(p => JSON.stringify(p)).join('\n'));

test('baseline: first price -> null', () => withStore(async dir => {
 await add(dir, [row(0, 100)]);
 assert.equal(await baseline(dir, 100), null);
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 100, last_observed_price: 100, observations_count: 1});
}));
test('baseline: price falls -> most recent higher observed price and time', () => withStore(async dir => {
 await add(dir, [row(2, 150), row(1, 120), row(0, 80)]);
 assert.deepEqual(await baseline(dir, 80), proof(row(1, 120)));
 assert.deepEqual(await history(dir), {price_min_30d: 80, price_max_30d: 150, last_observed_price: 80, observations_count: 3});
}));
test('baseline: price rises -> null', () => withStore(async dir => {
 await add(dir, [row(1, 80), row(0, 100)]);
 assert.equal(await baseline(dir, 100), null);
}));
test('window: boundary, expired and future -> excluded', () => withStore(async dir => {
 await add(dir, [row(31, 300), row(30, 250), row(29, 120), row(-1, 400), row(0, 100)]);
 assert.deepEqual(await baseline(dir, 100), proof(row(29, 120)));
 assert.equal((await history(dir)).observations_count, 2);
}));
test('identity: same product on different merchants -> isolated', () => withStore(async dir => {
 await add(dir, [row(1, 150), row(1, 220, {platform: 'lazada'}), row(0, 100)]);
 assert.equal((await baseline(dir, 100)).price_vnd, 150);
 assert.equal((await baseline(dir, 100, 'lazada')).price_vnd, 220);
 assert.equal(await baseline(dir, 100, 'shopee', 'other'), null);
 assert.equal(await baseline(dir, 100, '../shopee'), null);
}));
test('ordering: captures arriving out of order -> latest timestamp wins', () => withStore(async dir => {
 await add(dir, [row(0, 90), row(3, 170), row(1, 130)]);
 assert.equal((await baseline(dir, 90)).price_vnd, 130);
 assert.equal((await history(dir)).last_observed_price, 90);
}));
test('validation: missing source or time and nonpositive price -> ignored', () => withStore(async dir => {
 await add(dir, [row(1, 100, {source_kind: undefined}), row(1, 110, {observed_at: undefined}), row(1, 0)]);
 assert.equal(await history(dir), null);
 assert.equal(await baseline(dir, 0), null);
}));
test('validation: conflicted or fixture rows -> ignored even when file contains them', () => withStore(async dir => {
 const point = {platform: 'shopee', item_id: 'item', price_vnd: 200, source: 'fixture', source_kind: 'API',
  source_url: 'https://example.test/item', observed_at: row(1, 200).observed_at};
 await writeFile(join(dir, 'shopee.jsonl'), [JSON.stringify({...point, conflicted: true}), JSON.stringify({...point, fixtureOnly: true})].join('\n'));
 assert.equal(await baseline(dir, 100), null);
}));

test('observations: three captures within one day -> all instants retained across writes', () => withStore(async dir => {
 await add(dir, [row(2 / 24, 150)]);
 await add(dir, [row(1 / 24, 120)]);
 await add(dir, [row(0, 80)]);
 assert.deepEqual(await baseline(dir, 80), proof(row(1 / 24, 120)));
 assert.deepEqual(await history(dir), {price_min_30d: 80, price_max_30d: 150, last_observed_price: 80, observations_count: 3});
 assert.equal((await readdir(dir)).some(file => /lock|tmp/.test(file)), false);
}));

test('baseline: exactly two observations with a fall -> old price with complete provenance', () => withStore(async dir => {
 await add(dir, [row(1, 120), row(0, 80)]);
 assert.deepEqual(await baseline(dir, 80), proof(row(1, 120)));
}));

test('baseline: equal or higher current price and invalid inputs -> null', () => withStore(async dir => {
 await add(dir, [row(1, 100), row(0, 100)]);
 for (const price of [100, 101, 0, -1, NaN, Infinity, '80', 1.5, Number.MAX_SAFE_INTEGER + 1])
  assert.equal(await baseline(dir, price), null);
 assert.equal(await lookupHistoricalBaseline('shopee', 'item', 80, NaN, {directory: dir}), null);
 assert.equal(await getPriceHistory('shopee', 'item', now, {directory: false}), null);
}));

test('window: raw persisted rows at 30 days and in future -> excluded; one millisecond inside -> retained', () => withStore(async dir => {
 const inside = point(30 - 1 / day, 130);
 await writePoints(dir, [point(31, 400), point(30, 300), inside, point(-1 / day, 500), point(0, 90)]);
 assert.deepEqual(await history(dir), {price_min_30d: 90, price_max_30d: 130, last_observed_price: 90, observations_count: 2});
 assert.deepEqual(await baseline(dir, 90), {...proof(row(30 - 1 / day, 130))});
}));

test('identity: five merchants and known prefixes -> isolated canonical keys', () => withStore(async dir => {
 const merchants = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 for (const [i, merchant] of merchants.entries()) {
  const prefix = {tiki: 'tiki.vn', cellphones: 'cellphones.com.vn'}[merchant] ?? merchant;
  await appendPriceHistory([row(1, 150 + i, {id: prefix + ':item', merchant, platform: merchant, product_id: 'item'})], {directory: dir, now});
 }
 for (const [i, merchant] of merchants.entries()) {
  assert.equal((await baseline(dir, 100, merchant, 'item')).price_vnd, 150 + i);
  assert.equal((await baseline(dir, 100, merchant, merchant + ':item')).price_vnd, 150 + i);
 }
 assert.equal(await baseline(dir, 100, 'tiki', 'unknown:item'), null);
}));

test('identity: merchant/product_id only and numeric ID -> persisted without inventing another key', () => withStore(async dir => {
 await appendPriceHistory([row(1, 120, {id: undefined, platform: undefined, merchant: 'shopee', product_id: 42})], {directory: dir, now});
 assert.equal((await baseline(dir, 100, 'shopee', '42')).price_vnd, 120);
 assert.equal(await baseline(dir, 100, 'shopee', 'item'), null);
}));

test('identity: disagreeing merchant or product aliases -> rejected on write and read', () => withStore(async dir => {
 assert.equal(await add(dir, [row(1, 200, {merchant: 'lazada'}), row(1, 200, {product_id: 'other'})]), 0);
 await writePoints(dir, [point(1, 200, {merchant: 'lazada'}), point(1, 200, {product_id: 'other'})]);
 assert.equal(await history(dir), null);
}));

test('ordering: raw JSONL has newest line first -> chronological summary and nearest higher baseline', () => withStore(async dir => {
 await writePoints(dir, [point(0, 90), point(1, 130), point(3, 170), point(2, 160)]);
 assert.deepEqual(await history(dir), {price_min_30d: 90, price_max_30d: 170, last_observed_price: 90, observations_count: 4});
 assert.deepEqual(await baseline(dir, 90), proof(row(1, 130)));
}));

for (const field of ['source', 'source_kind', 'source_url', 'observed_at', 'price_vnd']) {
 test(`validation: raw point missing ${field} -> no history or baseline`, () => withStore(async dir => {
  await writePoints(dir, [point(1, 200, {[field]: undefined})]);
  assert.equal(await history(dir), null);
  assert.equal(await baseline(dir, 100), null);
 }));
}

test('validation: twenty invalid observations followed by valid one -> continue without defaults', () => withStore(async dir => {
 const invalid = Array.from({length: 20}, (_, i) => row(1, i, {product_url: 'http://example.test/item'}));
 assert.equal(await add(dir, [...invalid, null, row(0, 100)]), 1);
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 100, last_observed_price: 100, observations_count: 1});
 assert.equal(await add(dir, []), 0);
 assert.equal(await recordPriceObservations([row(0, 100)], {directory: false, now}), 0);
}));

test('replays: same capture repeated across writes -> count once', () => withStore(async dir => {
 await add(dir, [row(1, 150), row(1, 150), row(0, 100)]);
 await add(dir, [row(1, 150)]);
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 150, last_observed_price: 100, observations_count: 2});
}));

test('replays: contradictory same instant then replay -> conflict remains excluded', () => withStore(async dir => {
 await add(dir, [row(1, 150), row(1, 170), row(0, 100)]);
 await add(dir, [row(1, 150)]);
 assert.equal(await baseline(dir, 100), null);
 assert.equal((await history(dir)).observations_count, 1);
}));

test('fixtures: explicit option and marker URL -> separate files, no live baseline', () => withStore(async dir => {
 await appendPriceHistory([row(1, 200)], {directory: dir, now, fixtureOnly: true});
 await add(dir, [row(1, 300, {product_url: 'https://example.test/TESTONLY/item'})]);
 assert.equal(await history(dir), null);
 assert.deepEqual(await readdir(dir), ['shopee.fixture.jsonl']);
 await add(dir, [row(0, 100)]);
 assert.equal(await baseline(dir, 100), null);
}));

test('locking: concurrent writers and orphan lock -> no observations lost', () => withStore(async dir => {
 const lock = join(dir, 'shopee.jsonl.lock');
 await mkdir(lock);
 const old = new Date(Date.now() - 130000);
 await utimes(lock, old, old);
 await Promise.all(Array.from({length: 20}, (_, i) => add(dir, [row(i / 24, 100 + i)])));
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 119, last_observed_price: 100, observations_count: 20});
}));

test('interop: existing collector JSONL -> same canonical product and provenance', () => withStore(async dir => {
 const seed = JSON.parse(await readFile(new URL('./fixtures/V2-334/price.json', import.meta.url), 'utf8'));
 const older = {...seed, observed_at: row(1, 120).observed_at, price_vnd: 120};
 await appendFeedPriceHistory([older], {directory: dir, now});
 await appendPriceHistory([{...seed, observed_at: row(0, 80).observed_at, price_vnd: 80}], {directory: dir, now});
 assert.deepEqual(await baseline(dir, 80, 'shopee', 'history-334'), {...proof(older), source: older.product_url});
 const captures = await readFeedPriceHistory({directory: dir, now, minimumDays: 0});
 assert.deepEqual(captures.map(p => p.price_vnd), [120, 80]);
 assert.equal(captures.every(p => p.variant_key === seed.variant_key && p.seller_key === seed.seller_key), true);
}));

test('mutation: allow exactly 30 days -> boundary assertion catches corrupted condition', () => withStore(async dir => {
 const before = 'at > now - WINDOW';
 let source = await readFile(new URL('../lib/price-history-store.mjs', import.meta.url), 'utf8');
 assert.equal(source.includes(before), true);
 source = source.replace(before, 'at >= now - WINDOW')
  .replace("'./list-price-evidence.mjs'", JSON.stringify(new URL('../lib/list-price-evidence.mjs', import.meta.url).href))
  .replace("new URL('../state/price-history/', import.meta.url)", JSON.stringify(new URL('../state/price-history/', import.meta.url).href));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 await writePoints(dir, [point(30, 200)]);
 assert.equal(await history(dir), null);
 const wrong = await mutant.getPriceHistory('shopee', 'item', now, {directory: dir});
 assert.throws(() => assert.equal(wrong, null), assert.AssertionError);
}));
