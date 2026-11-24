import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {compactHistory} from '../lib/price-history-compact.mjs';

const DAY = 86400000, start = Date.parse('2026-01-01T01:00:00Z');
const point = (day = 0, extra = {}) => ({platform: 'shopee', item_id: 'a', price_vnd: 1000,
 source: 'fixture', observed_at: new Date(start + day * DAY).toISOString(), ...extra});
const days = count => Array.from({length: count}, (_, day) => point(day));

test('daily capture: several prices -> latest instant, not cheapest or last input', () => {
 const early = point(0, {price_vnd: 500});
 const late = point(0, {observed_at: '2026-01-01T12:00:00Z', price_vnd: 2000, note: 'giữ nguyên'});
 const result = compactHistory([late, early, point()]);
 assert.deepEqual(result.kept, [late]);
 assert.equal(result.kept[0], late);
 assert.equal(result.dropped, 2);
 assert.equal(result.skus_touched, 1);
});

test('retention: 91 consecutive days -> oldest removed, latest 90 survive', () => {
 const rows = days(91), result = compactHistory(rows);
 assert.deepEqual(result.kept, rows.slice(1));
 assert.equal(result.dropped, 1);
 assert.equal(result.skus_touched, 1);
});

test('retention boundary: exactly 90 days -> every row retained', () => {
 const rows = days(90), result = compactHistory(rows, {maxDays: 90, tz: 'Asia/Ho_Chi_Minh'});
 assert.deepEqual(result.kept, rows);
 assert.equal(result.dropped, 0);
 assert.equal(result.skus_touched, 0);
 assert.equal(result.bytes_before, result.bytes_after);
});

test('singleton: old SKU alongside fresh SKU -> only observation survives', () => {
 const old = point(-10000, {item_id: 'old'}), fresh = point(1000);
 assert.deepEqual(new Set(compactHistory([fresh, old]).kept), new Set([fresh, old]));
 assert.equal(compactHistory([old]).dropped, 0);
});

test('VN midnight: one millisecond either side -> two observed days', () => {
 const rows = [point(0, {observed_at: '2026-01-01T16:59:59.999Z'}),
  point(0, {observed_at: '2026-01-01T17:00:00.000Z'})];
 assert.deepEqual(compactHistory(rows).kept, rows);
});

test('VN day: different UTC dates on same VN day -> latest only', () => {
 const rows = [point(0, {observed_at: '2026-01-01T18:00:00Z'}), point(1)];
 assert.deepEqual(compactHistory(rows).kept, [rows[1]]);
 assert.deepEqual(compactHistory(rows, {tz: 'UTC'}).kept, rows);
});

test('empty: no observations -> no fabricated days or bytes saved', () => {
 assert.deepEqual(compactHistory([]), {kept: [], dropped: 0, bytes_before: 2, bytes_after: 2, skus_touched: 0});
});

test('ordering: shuffled rows -> same captures and stable output order', () => {
 const rows = [...days(100), point(40, {observed_at: new Date(start + 40 * DAY + 3600000).toISOString()})];
 const shuffled = [...rows.filter((_, i) => i % 2), ...rows.filter((_, i) => !(i % 2)).reverse()];
 assert.deepEqual(compactHistory(shuffled), compactHistory(rows));
});

test('idempotence: second compaction -> identical retained data, no removals', () => {
 const first = compactHistory([...days(110), point(1)]), second = compactHistory(first.kept);
 assert.deepEqual(second.kept, first.kept);
 assert.equal(second.dropped, 0);
 assert.equal(second.skus_touched, 0);
 assert.equal(second.bytes_before, first.bytes_after);
 assert.equal(second.bytes_after, first.bytes_after);
});

test('sparse days: calendar cutoff inclusive -> gaps stay empty', () => {
 const rows = [point(0), point(10), point(99)];
 assert.deepEqual(compactHistory(rows).kept, rows.slice(1));
 assert.equal(compactHistory(rows).dropped, 1);
});

test('per-SKU window: another SKU latest day -> no effect on old series', () => {
 const rows = [point(0), point(1), point(1000, {item_id: 'b'})];
 assert.deepEqual(compactHistory(rows).kept, rows);
});

test('identity: platforms, variants and sellers -> distinct series retained', () => {
 const rows = [point(), point(0, {platform: 'tiki'}), point(0, {variant_key: '128gb'}),
  point(0, {variant_key: '256gb'}), point(0, {seller_key: 'seller,1'}), point(0, {seller_key: 'seller,2'})];
 const result = compactHistory(rows);
 assert.deepEqual(new Set(result.kept), new Set(rows));
 assert.equal(result.dropped, 0);
});

test('SKU field: numeric zero and text zero -> same SKU; nonempty text accepted', () => {
 const first = point(0, {sku: 0}), latest = point(0, {sku: '0', observed_at: '2026-01-01T12:00:00Z'});
 const other = point(0, {sku: 'món,đồ'});
 assert.deepEqual(new Set(compactHistory([first, latest, other]).kept), new Set([latest, other]));
});

test('ties: equivalent offsets and exact replays -> deterministic single capture', () => {
 const rows = [point(), point(0, {observed_at: '2026-01-01T08:00:00+07:00'}), point()];
 const result = compactHistory(rows);
 assert.equal(result.dropped, rows.length - 1);
 assert.deepEqual(result.kept, [rows[1]]);
 assert.deepEqual(compactHistory([...rows].reverse()), result);
});

test('bytes: Vietnamese metadata -> actual UTF-8 sizes before and after', () => {
 const rows = [point(0, {note: 'đáng tiền'}), point(0, {observed_at: '2026-01-01T12:00:00Z', note: 'còn nguồn'})];
 const result = compactHistory(rows);
 assert.equal(result.bytes_before, Buffer.byteLength(JSON.stringify(rows), 'utf8'));
 assert.equal(result.bytes_after, Buffer.byteLength(JSON.stringify([rows[1]]), 'utf8'));
 assert.ok(result.bytes_before > result.bytes_after);
});

test('immutability: frozen array and rows -> original data and metadata untouched', () => {
 const metadata = Object.freeze({name: 'nguồn'});
 const rows = Object.freeze([Object.freeze(point(0, {metadata})), Object.freeze(point(1))]);
 const before = JSON.stringify(rows), result = compactHistory(rows);
 assert.equal(JSON.stringify(rows), before);
 assert.notEqual(result.kept, rows);
 assert.equal(result.kept[0], rows[0]);
 assert.equal(result.kept[0].metadata, metadata);
});

test('maxDays: one-day boundary -> latest local day only', () => {
 const rows = days(2), result = compactHistory(rows, {maxDays: 1});
 assert.deepEqual(result.kept, rows.slice(1));
 assert.equal(result.dropped, 1);
});

test('maxDays: zero, over cap, fractional or missing type -> explicit rejection', () => {
 for (const maxDays of [0, -1, 91, 1.5, '90', null, NaN, Infinity])
  assert.throws(() => compactHistory([point()], {maxDays}), /HISTORY_MAX_DAYS/);
 assert.throws(() => compactHistory([], {tz: 'invalid-zone'}), RangeError);
});

test('required fields: missing identity, platform, source or time -> reject without data loss', () => {
 const invalid = [null, {}, point(0, {item_id: undefined}), point(0, {item_id: ''}),
  point(0, {platform: ''}), point(0, {source: undefined}), point(0, {observed_at: undefined})];
 for (const row of invalid) assert.throws(() => compactHistory([point(), row]), /HISTORY_ID_PLATFORM_SOURCE_TIME_REQUIRED/);
 for (const value of [null, {}, '']) assert.throws(() => compactHistory(value), /HISTORY_ARRAY_REQUIRED/);
});

test('time validation: impossible dates, missing zone or invalid offset -> rejection', () => {
 for (const observed_at of ['bad', '2026-01-01', '2026-01-01T01:00:00', '2026-02-30T01:00:00Z',
  '2026-01-01T24:00:00Z', '2026-01-01T01:00:00+99:00', null])
  assert.throws(() => compactHistory([point(0, {observed_at})]), /HISTORY_ID_PLATFORM_SOURCE_TIME_REQUIRED/);
 const leap = point(0, {observed_at: '2024-02-29T12:00:00+07:00'});
 assert.deepEqual(compactHistory([leap]).kept, [leap]);
});

test('load: many SKUs over limit -> bounded per SKU, all removals counted', () => {
 const rows = Array.from({length: 20}, (_, sku) => days(110).map(row => ({...row, item_id: `sku-${sku}`}))).flat();
 const result = compactHistory(rows);
 for (const sku of new Set(rows.map(row => row.item_id)))
  assert.deepEqual(result.kept.filter(row => row.item_id === sku), rows.filter(row => row.item_id === sku).slice(-90));
 assert.equal(result.dropped, rows.length - result.kept.length);
 assert.equal(result.skus_touched, new Set(rows.map(row => row.item_id)).size);
});

test('mutation: wrong cutoff, earliest capture or UTC day -> contract catches each error', async () => {
 const source = (await readFile(new URL('../lib/price-history-compact.mjs', import.meta.url), 'utf8'))
  .replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href));
 const cases = [
  ['group.latest - maxDays + 1', 'group.latest - maxDays', days(91), rows => rows.slice(1)],
  ['at > previous.at', 'at < previous.at', [point(), point(0, {observed_at: '2026-01-01T12:00:00Z'})], rows => [rows[1]]],
  ["tz = 'Asia/Ho_Chi_Minh'", "tz = 'UTC'", [point(0, {observed_at: '2026-01-01T16:59:59.999Z'}),
   point(0, {observed_at: '2026-01-01T17:00:00.000Z'})], rows => rows]
 ];
 for (const [condition, replacement, rows, expected] of cases) {
  assert.ok(source.includes(condition));
  const mutated = source.replace(condition, replacement);
  const {compactHistory: broken} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  assert.deepEqual(compactHistory(rows).kept, expected(rows));
  assert.throws(() => assert.deepEqual(broken(rows).kept, expected(rows)), assert.AssertionError);
 }
});
