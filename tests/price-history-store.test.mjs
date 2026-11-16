import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {appendPriceHistory, getPriceHistory, lookupHistoricalBaseline} from '../lib/price-history-store.mjs';
import {appendFeedPriceHistory, readFeedPriceHistory} from '../lib/feed-price-history.mjs';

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
  ['at <= time - WINDOW', 'at < time - WINDOW']]) {
  assert.ok(original.includes(before));
  const source = original.replace(before, after).replace("new URL('../state/price-history/', import.meta.url)",
   `new URL(${JSON.stringify(new URL('../state/price-history/', import.meta.url).href)})`);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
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
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const invalid = row(1, 200000, {product_id: 'other-product', item_id: 'shopee:history-334'});
 await writeFile(join(directory, 'shopee.jsonl'), [row(2), invalid, row(0, 90000)].map(JSON.stringify).join('\n') + '\n');
 const expected = proof(row(2));
 assert.deepEqual(await baseline(directory, 90000), expected);
 const wrong = await mutant.lookupHistoricalBaseline('shopee', 'history-334', 90000, now, {directory});
 assert.throws(() => assert.deepEqual(wrong, expected), assert.AssertionError);
}));
