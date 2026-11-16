import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getPriceHistory, lookupHistoricalBaseline, recordPriceObservations} from '../lib/price-history-store.mjs';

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

test('baseline: first price -> null', () => withStore(async dir => {
 await add(dir, [row(0, 100)]);
 assert.equal(await baseline(dir, 100), null);
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 100, last_observed_price: 100, observations_count: 1});
}));
test('baseline: price falls -> most recent higher observed price and time', () => withStore(async dir => {
 await add(dir, [row(2, 150), row(1, 120), row(0, 80)]);
 assert.deepEqual(await baseline(dir, 80), {price: 120, observed_at: row(1, 120).observed_at});
 assert.deepEqual(await history(dir), {price_min_30d: 80, price_max_30d: 150, last_observed_price: 80, observations_count: 3});
}));
test('baseline: price rises -> null', () => withStore(async dir => {
 await add(dir, [row(1, 80), row(0, 100)]);
 assert.equal(await baseline(dir, 100), null);
}));
test('window: boundary, expired and future -> excluded', () => withStore(async dir => {
 await add(dir, [row(31, 300), row(30, 250), row(29, 120), row(-1, 400), row(0, 100)]);
 assert.deepEqual(await baseline(dir, 100), {price: 120, observed_at: row(29, 120).observed_at});
 assert.equal((await history(dir)).observations_count, 2);
}));
test('identity: same product on different merchants -> isolated', () => withStore(async dir => {
 await add(dir, [row(1, 150), row(1, 220, {platform: 'lazada'}), row(0, 100)]);
 assert.equal((await baseline(dir, 100)).price, 150);
 assert.equal((await baseline(dir, 100, 'lazada')).price, 220);
 assert.equal(await baseline(dir, 100, 'shopee', 'other'), null);
 assert.equal(await baseline(dir, 100, '../shopee'), null);
}));
test('ordering: captures arriving out of order -> latest timestamp wins', () => withStore(async dir => {
 await add(dir, [row(0, 90), row(3, 170), row(1, 130)]);
 assert.equal((await baseline(dir, 90)).price, 130);
 assert.equal((await history(dir)).last_observed_price, 90);
}));
test('validation: missing source or time and nonpositive price -> ignored', () => withStore(async dir => {
 await add(dir, [row(1, 100, {source_kind: undefined}), row(1, 110, {observed_at: undefined}), row(1, 0)]);
 assert.equal(await history(dir), null);
 assert.equal(await baseline(dir, 0), null);
}));
test('validation: conflicted or fixture rows -> ignored even when file contains them', () => withStore(async dir => {
 const point = {platform: 'shopee', item_id: 'item', price_vnd: 200, source_kind: 'API',
  source_url: 'https://example.test/item', observed_at: row(1, 200).observed_at};
 await writeFile(join(dir, 'shopee.jsonl'), [JSON.stringify({...point, conflicted: true}), JSON.stringify({...point, fixtureOnly: true})].join('\n'));
 assert.equal(await baseline(dir, 100), null);
}));
