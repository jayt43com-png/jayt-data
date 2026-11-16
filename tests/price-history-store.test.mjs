import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {appendPriceHistory, getPriceHistory, lookupHistoricalBaseline, recordPriceObservations} from '../lib/price-history-store.mjs';
import {appendFeedPriceHistory, readFeedPriceHistory} from '../lib/feed-price-history.mjs';

{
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
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 100, last_observed_price: 100, observations_count: 1, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
}));
test('baseline: price falls -> most recent higher observed price and time', () => withStore(async dir => {
 await add(dir, [row(2, 150), row(1, 120), row(0, 80)]);
 assert.deepEqual(await baseline(dir, 80), proof(row(1, 120)));
 assert.deepEqual(await history(dir), {price_min_30d: 80, price_max_30d: 150, last_observed_price: 80, observations_count: 3, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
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
 assert.deepEqual(await history(dir), {price_min_30d: 80, price_max_30d: 150, last_observed_price: 80, observations_count: 3, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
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
 assert.deepEqual(await history(dir), {price_min_30d: 90, price_max_30d: 130, last_observed_price: 90, observations_count: 2, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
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
 assert.deepEqual(await history(dir), {price_min_30d: 90, price_max_30d: 170, last_observed_price: 90, observations_count: 4, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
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
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 100, last_observed_price: 100, observations_count: 1, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
 assert.equal(await add(dir, []), 0);
 assert.equal(await recordPriceObservations([row(0, 100)], {directory: false, now}), 0);
}));

test('replays: same capture repeated across writes -> count once', () => withStore(async dir => {
 await add(dir, [row(1, 150), row(1, 150), row(0, 100)]);
 await add(dir, [row(1, 150)]);
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 150, last_observed_price: 100, observations_count: 2, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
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
 assert.deepEqual(await history(dir), {price_min_30d: 100, price_max_30d: 119, last_observed_price: 100, observations_count: 20, source: row(0, 0).source, observed_at: row(0, 0).observed_at});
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
}

{
const seed = JSON.parse(await readFile(new URL('./fixtures/V2-334/price.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-16T05:00:00Z'), DAY = 86400000;
const row = (days, price_vnd = 120000, extra = {}) => ({merchant: 'shopee', product_id: 'history-334',
 price_vnd, source: seed.source, source_kind: seed.source_kind, source_url: seed.product_url,
 observed_at: new Date(now - days * DAY).toISOString(), variant_key: seed.variant_key, seller_key: seed.seller_key, ...extra});
async function temporary(run) {
 const directory = await mkdtemp(new URL('../.tmp-V2-10499-', import.meta.url));
 try { return await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
const append = (directory, records) => appendPriceHistory(records, {directory, now});
const history = directory => getPriceHistory('shopee', 'history-334', now, {directory});
const baseline = (directory, price) => lookupHistoricalBaseline('shopee', 'history-334', price, now, {directory});
const proof = point => ({price_vnd: point.price_vnd, observed_at: point.observed_at,
 source: point.source, source_kind: point.source_kind, source_url: point.source_url});

test('baseline: first observation only -> no higher baseline or approval', () => temporary(async directory => {
 await append(directory, [row(0)]);
 assert.equal(await baseline(directory, 120000), null);
 assert.deepEqual(await history(directory), {price_min_30d: 120000, price_max_30d: 120000,
  last_observed_price: 120000, observations_count: 1, source: seed.source, observed_at: row(0).observed_at});
 const stored = JSON.parse(await readFile(join(directory, 'shopee.jsonl'), 'utf8'));
 assert.equal(Object.hasOwn(stored, 'approved'), false);
}));

test('baseline: second observation drops -> exact older price, source and observed_at', () => temporary(async directory => {
 await append(directory, [row(1)]);
 await append(directory, [row(0, 90000)]);
 assert.deepEqual(await baseline(directory, 90000), proof(row(1)));
 assert.deepEqual(await history(directory), {price_min_30d: 90000, price_max_30d: 120000,
  last_observed_price: 90000, observations_count: 2, source: seed.source, observed_at: row(0).observed_at});
}));

test('baseline: price rises or stays equal -> no baseline', () => temporary(async directory => {
 await append(directory, [row(1, 90000), row(0, 120000)]);
 assert.equal(await baseline(directory, 120000), null);
 assert.equal(await baseline(directory, 130000), null);
}));

test('baseline: multiple higher prices -> newest higher price, not historical maximum', () => temporary(async directory => {
 await append(directory, [row(4, 200000), row(2, 110000), row(1, 70000), row(0, 90000)]);
 assert.deepEqual(await baseline(directory, 90000), proof(row(2, 110000)));
}));

test('window: older than or exactly 30 days, future -> excluded; one millisecond inside -> retained', () => temporary(async directory => {
 const inside = row(30 - 1 / DAY, 130000);
 await append(directory, [row(31, 300000), row(30, 200000), inside, row(0, 90000)]);
 await writeFile(join(directory, 'shopee.jsonl'), JSON.stringify({...row(-1, 400000), platform: 'shopee'}) + '\n', {flag: 'a'});
 assert.deepEqual(await baseline(directory, 90000), proof(inside));
 const result = await history(directory);
 assert.equal(result.observations_count, 2);
 assert.equal(result.price_max_30d, 130000);
 assert.equal(result.last_observed_price, 90000);
}));

test('identity: same product on five merchants -> independent histories', () => temporary(async directory => {
 const merchants = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 await append(directory, merchants.flatMap((merchant, index) => [row(1, 120000 + index, {merchant}), row(0, 90000 + index, {merchant})]));
 for (const [index, merchant] of merchants.entries()) {
  const result = await getPriceHistory(merchant, 'history-334', now, {directory});
  assert.equal(result.price_min_30d, 90000 + index);
  assert.equal(result.price_max_30d, 120000 + index);
  assert.equal(result.observations_count, 2);
  assert.equal((await lookupHistoricalBaseline(merchant, 'history-334', 90000 + index, now, {directory})).price_vnd, 120000 + index);
 }
 assert.equal(await getPriceHistory('shopee', 'other-product', now, {directory}), null);
}));

test('chronology: out-of-order arrivals and intraday rise -> last observed value by timestamp', () => temporary(async directory => {
 await append(directory, [row(0, 100000), row(0.5, 80000), row(2, 140000), row(1, 110000)]);
 const result = await history(directory);
 assert.equal(result.last_observed_price, 100000);
 assert.equal(result.price_min_30d, 80000);
 assert.equal(result.price_max_30d, 140000);
 assert.equal(result.observations_count, 4);
 assert.deepEqual(await baseline(directory, 100000), proof(row(1, 110000)));
}));

test('missing data: empty, missing directory or disabled store -> null without invented price', () => temporary(async directory => {
 for (const path of [directory, join(directory, 'missing'), false]) {
  assert.equal(await getPriceHistory('shopee', 'history-334', now, {directory: path}), null);
  assert.equal(await lookupHistoricalBaseline('shopee', 'history-334', 90000, now, {directory: path}), null);
 }
 assert.equal(await appendPriceHistory([row(0)], {directory: false, now}), 0);
 assert.equal(await append(directory, []), 0);
}));

test('validation: missing source, time, identity or valid money -> discarded without losing valid siblings', () => temporary(async directory => {
 const invalid = [{source: undefined}, {source: ''}, {observed_at: undefined}, {observed_at: 'invalid'},
  {source_kind: undefined}, {source_url: undefined}, {source_url: 'http://example.test/item'},
  {source_url: 'https://user:secret@example.test/item'}, {merchant: undefined}, {merchant: '../escape'},
  {product_id: undefined}, {product_id: ''}, {price_vnd: 0}, {price_vnd: -1}, {price_vnd: '120000'},
  {price_vnd: 1.5}, {price_vnd: Number.MAX_SAFE_INTEGER + 1}, {observed_at: row(-1).observed_at}, {conflicted: true}];
 assert.equal(await append(directory, [...invalid.map(extra => row(1, 120000, extra)), null, row(1), row(0, 90000)]), 2);
 assert.equal((await history(directory)).observations_count, 2);
 assert.deepEqual(await baseline(directory, 90000), proof(row(1)));
}));

test('validation: invalid query keys, clock and sale prices -> null', () => temporary(async directory => {
 await append(directory, [row(1)]);
 for (const price of [undefined, null, 0, -1, 1.5, '90000', Infinity, Number.MAX_SAFE_INTEGER + 1])
  assert.equal(await baseline(directory, price), null);
 for (const clock of [null, NaN, Infinity, 'bad-time']) {
  assert.equal(await getPriceHistory('shopee', 'history-334', clock, {directory}), null);
  assert.equal(await lookupHistoricalBaseline('shopee', 'history-334', 90000, clock, {directory}), null);
 }
 for (const [merchant, id] of [['../shopee', 'history-334'], ['', 'history-334'], ['shopee', null], ['shopee', '']])
  assert.equal(await getPriceHistory(merchant, id, now, {directory}), null);
 assert.equal(await appendPriceHistory([row(0)], {directory, now: NaN}), 0);
}));

test('deduplication: replays and equivalent timezone instants -> one observation per instant', () => temporary(async directory => {
 await append(directory, [row(1), row(1), row(1, 120000, {observed_at: '2026-11-15T12:00:00+07:00'}), row(0, 90000)]);
 assert.equal((await history(directory)).observations_count, 2);
 assert.equal((await baseline(directory, 90000)).price_vnd, 120000);
}));

test('conflict: contradictory same-time replay -> timestamp excluded even after another replay', () => temporary(async directory => {
 await append(directory, [row(2, 130000), row(1), row(1, 50000), row(1), row(0, 90000)]);
 assert.equal((await history(directory)).observations_count, 2);
 assert.deepEqual(await baseline(directory, 90000), proof(row(2, 130000)));
}));

test('evidence: changed source, variant or seller -> no blended baseline or statistics', async () => {
 for (const extra of [{source_kind: 'OTHER_API'}, {source_url: 'https://other.test/item'}, {variant_key: 'other'}, {seller_key: 'other'}]) {
  await temporary(async directory => {
   await append(directory, [row(1, 120000, extra), row(0, 90000)]);
   assert.equal(await baseline(directory, 90000), null);
   assert.equal(await history(directory), null);
  });
 }
});

test('fixtures: fixture file and leaked fixture flag -> never a live baseline', () => temporary(async directory => {
 await append(directory, [row(1, 120000, {fixtureOnly: true}), row(0, 90000)]);
 assert.equal(await baseline(directory, 90000), null);
 const fixture = await readFile(join(directory, 'shopee.fixture.jsonl'), 'utf8');
 await writeFile(join(directory, 'shopee.jsonl'), fixture, {flag: 'a'});
 assert.equal((await history(directory)).observations_count, 1);
 assert.equal(await baseline(directory, 90000), null);
}));

test('storage: existing collector rows and new rows -> same JSONL readable by both modules', () => temporary(async directory => {
 await appendFeedPriceHistory([{...seed, observed_at: row(1).observed_at}], {directory, now});
 await append(directory, [row(0, 90000)]);
 assert.deepEqual(await baseline(directory, 90000), {...proof(row(1)), source: seed.product_url});
 const existing = await readFeedPriceHistory({directory, now, minimumDays: 0});
 assert.deepEqual(existing.map(point => point.price_vnd), [120000, 90000]);
 assert.deepEqual(await readdir(directory), ['shopee.jsonl']);
}));

test('storage: domain-prefixed Tiki and CellphoneS IDs -> exact known product keys only', () => temporary(async directory => {
 for (const [merchant, domain] of [['tiki', 'tiki.vn'], ['cellphones', 'cellphones.com.vn']]) {
  const point = {...row(1), merchant: undefined, product_id: undefined, platform: merchant, item_id: domain + ':42'};
  await writeFile(join(directory, merchant + '.jsonl'), JSON.stringify(point) + '\n');
  assert.equal((await getPriceHistory(merchant, '42', now, {directory})).price_min_30d, 120000);
  assert.equal(await getPriceHistory(merchant, '43', now, {directory}), null);
 }
}));

test('identity: conflicting explicit and collector product IDs -> rejected without contaminating either product', () => temporary(async directory => {
 const invalid = [
  row(1, 200000, {item_id: 'shopee:other-product'}),
  row(1, 210000, {item_id: ''}),
  row(1, 220000, {item_id: 42})
 ];
 assert.equal(await append(directory, [...invalid, row(1), row(0, 90000)]), 2);
 await writeFile(join(directory, 'shopee.jsonl'), invalid.map(JSON.stringify).join('\n') + '\n', {flag: 'a'});
 assert.deepEqual(await baseline(directory, 90000), proof(row(1)));
 assert.equal((await history(directory)).observations_count, 2);
 assert.equal(await getPriceHistory('shopee', 'other-product', now, {directory}), null);
}));

test('identity: matching explicit keys and known collector prefixes -> same exact product', () => temporary(async directory => {
 for (const [merchant, prefix] of [['shopee', 'shopee'], ['tiki', 'tiki.vn'], ['cellphones', 'cellphones.com.vn']]) {
  const records = [row(1, 120000, {merchant, product_id: 0, item_id: prefix + ':0'}),
   row(0, 90000, {merchant, product_id: '0', item_id: merchant + ':0'})];
  assert.equal(await append(directory, records), records.length);
  const result = await getPriceHistory(merchant, 0, now, {directory});
  assert.equal(result.observations_count, 2);
  assert.equal(result.last_observed_price, 90000);
  assert.deepEqual(await lookupHistoricalBaseline(merchant, 0, 90000, now, {directory}), proof(records[0]));
 }
}));

test('identity: empty collector suffix or explicit ID at the same instant -> invalid rows cannot erase valid evidence', () => temporary(async directory => {
 const invalid = [row(1, 200000, {item_id: 'shopee:'}), row(1, 200000, {product_id: '', item_id: 'shopee:history-334'})];
 await writeFile(join(directory, 'shopee.jsonl'), [...invalid, row(1), row(0, 90000)].map(JSON.stringify).join('\n') + '\n');
 assert.equal((await history(directory)).observations_count, 2);
 assert.deepEqual(await baseline(directory, 90000), proof(row(1)));
}));

test('storage: legacy final line without newline -> old and new observations remain readable', () => temporary(async directory => {
 await writeFile(join(directory, 'shopee.jsonl'), JSON.stringify(row(1)));
 await append(directory, [row(0, 90000)]);
 assert.equal((await history(directory)).observations_count, 2);
 assert.deepEqual(await baseline(directory, 90000), proof(row(1)));
}));

test('identity and money: numeric zero ID, Vietnamese comma ID and safe maximum -> exact separate values', () => temporary(async directory => {
 for (const product_id of [0, 'món,đỏ:1']) {
  await append(directory, [row(1, Number.MAX_SAFE_INTEGER, {product_id}), row(0, 1, {product_id})]);
  const result = await getPriceHistory('shopee', product_id, new Date(now), {directory});
  assert.equal(result.price_min_30d, 1);
  assert.equal(result.price_max_30d, Number.MAX_SAFE_INTEGER);
  assert.equal(result.observations_count, 2);
  assert.equal((await lookupHistoricalBaseline('shopee', product_id, 1, new Date(now).toISOString(), {directory})).price_vnd, Number.MAX_SAFE_INTEGER);
 }
}));

test('load: invalid batch and 1200 captures -> valid observations survive without spread limits', () => temporary(async directory => {
 const points = Array.from({length: 1200}, (_, index) => row(index / 1200, 100000 + index));
 const invalid = points.flatMap(point => [{...point, source: undefined}, {...point, item_id: 'shopee:other-product'}]);
 assert.equal(await append(directory, invalid), 0);
 assert.equal(await append(directory, [...invalid, ...points]), points.length);
 const result = await history(directory);
 assert.equal(result.observations_count, points.length);
 assert.equal(result.price_min_30d, 100000);
 assert.equal(result.price_max_30d, 101199);
 assert.equal(result.last_observed_price, 100000);
}));

test('storage: concurrent appends and orphaned collector lock -> no lost observations or leftover locks', () => temporary(async directory => {
 const lock = join(directory, 'shopee.jsonl.lock');
 await mkdir(lock);
 const old = new Date(Date.now() - 600000);
 await utimes(lock, old, old);
 await Promise.all(Array.from({length: 12}, (_, index) => append(directory, [row(index / 12, 100000 + index)])));
 assert.equal((await history(directory)).observations_count, 12);
 assert.deepEqual(await readdir(directory), ['shopee.jsonl']);
}));

test('storage: malformed JSONL -> explicit error, no replacement or fabricated prices', () => temporary(async directory => {
 await writeFile(join(directory, 'shopee.jsonl'), '{broken\n');
 await assert.rejects(history(directory), SyntaxError);
 await assert.rejects(baseline(directory, 90000), SyntaxError);
 assert.equal(await readFile(join(directory, 'shopee.jsonl'), 'utf8'), '{broken\n');
}));

test('mutation: allowing equal baseline or expired boundary -> contract detects both wrong results', () => temporary(async directory => {
 const original = await readFile(new URL('../lib/price-history-store.mjs', import.meta.url), 'utf8');
 for (const [before, after] of [['row.price_vnd > currentSalePrice', 'row.price_vnd >= currentSalePrice'],
  ['at > now - WINDOW', 'at >= now - WINDOW']]) {
  assert.ok(original.includes(before));
  const source = original.replace(before, after).replace("new URL('../state/price-history/', import.meta.url)",
   `new URL(${JSON.stringify(new URL('../state/price-history/', import.meta.url).href)})`);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace("'./list-price-evidence.mjs'",
   JSON.stringify(new URL('../lib/list-price-evidence.mjs', import.meta.url).href))).toString('base64'));
  await writeFile(join(directory, 'shopee.jsonl'), [row(30, 200000), row(1, 90000)].map(JSON.stringify).join('\n') + '\n');
  assert.equal(await baseline(directory, 90000), null);
  const wrong = await mutant.lookupHistoricalBaseline('shopee', 'history-334', 90000, now, {directory});
  assert.throws(() => assert.equal(wrong, null), assert.AssertionError);
 }
}));

test('mutation: ignoring contradictory product IDs -> contract detects contaminated baseline', () => temporary(async directory => {
 const original = await readFile(new URL('../lib/price-history-store.mjs', import.meta.url), 'utf8');
 const guard = 'if (point.product_id != null && product !== itemProduct) return null;';
 assert.ok(original.includes(guard));
 const source = original.replace(guard, '').replace("new URL('../state/price-history/', import.meta.url)",
  `new URL(${JSON.stringify(new URL('../state/price-history/', import.meta.url).href)})`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace("'./list-price-evidence.mjs'",
   JSON.stringify(new URL('../lib/list-price-evidence.mjs', import.meta.url).href))).toString('base64'));
 const invalid = row(1, 200000, {product_id: 'other-product', item_id: 'shopee:history-334'});
 await writeFile(join(directory, 'shopee.jsonl'), [row(2), invalid, row(0, 90000)].map(JSON.stringify).join('\n') + '\n');
 const expected = proof(row(2));
 assert.deepEqual(await baseline(directory, 90000), expected);
 const wrong = await mutant.lookupHistoricalBaseline('shopee', 'history-334', 90000, now, {directory});
 assert.throws(() => assert.deepEqual(wrong, expected), assert.AssertionError);
}));
}
