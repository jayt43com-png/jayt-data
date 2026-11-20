import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {tagObservation, countHistoryDays} from '../lib/price-observation-source-tag.mjs';

const point = (patch = {}) => ({source: 'fixture', source_kind: 'feed', item_id: 'sku-1', shop_id: 'shop-1',
 observed_at: '2026-11-18T08:00:00Z', ...patch});
const candidate = (patch = {}) => point({source_file: 'state/out/shopee-history-candidates.json', ...patch});

test('feed: recorded feed kind and item identity -> feed', () => {
 for (const source_kind of ['feed', 'ACCESSTRADE_DATAFEED', 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED',
  'ACCESSTRADE_TIKTOK_FEED_ORIGINAL_PRICE_OBSERVED', 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEED', 'LAZADA_OPEN_API_PRICE_OBSERVED'])
  assert.equal(tagObservation(point({source_kind})), 'feed');
 assert.equal(tagObservation(point({source: 'feed', source_kind: undefined})), 'feed');
});

test('feed: missing identity or provenance -> UNKNOWN', () => {
 for (const item_id of [undefined, null, '', ' ', {}, [], -1, NaN])
  assert.equal(tagObservation(point({item_id})), 'UNKNOWN');
 assert.equal(tagObservation(point({source_kind: undefined})), 'UNKNOWN');
 assert.equal(tagObservation(point({source: 'feed', source_kind: undefined, shop_id: undefined})), 'UNKNOWN');
 assert.equal(tagObservation(point({source_kind: 'unverified-feed'})), 'UNKNOWN');
});

test('feed: numeric zero and nonempty Vietnamese identifiers -> preserved without guessing', () => {
 for (const item_id of [0, '0', 'món,đáng tiền']) assert.equal(tagObservation(point({item_id})), 'feed');
 // Existing persisted feed rows carry item_id but no shop_id.
 assert.equal(tagObservation(point({source_kind: 'ACCESSTRADE_DATAFEED', shop_id: undefined})), 'feed');
});

test('candidate: file provenance wins over feed and manual labels -> candidate', () => {
 for (const field of ['source', 'source_file', 'source_path', 'source_url']) {
  for (const path of ['state/out/shopee-history-candidates.json', './state/out/tiktok-history-candidates.json',
   'C:\\repo\\state\\out\\lazada-history-candidates.json']) {
   assert.equal(tagObservation(point({[field]: path})), 'candidate');
   assert.equal(tagObservation(point({[field]: path, source_kind: 'manual'})), 'candidate');
  }
 }
 for (const field of ['source', 'source_kind']) assert.equal(tagObservation(point({[field]: 'candidate'})), 'candidate');
});

test('candidate: unrelated or incomplete path -> UNKNOWN without feed evidence', () => {
 for (const source_file of ['other/shopee-history-candidates.json', 'state/out/shopee-history-candidates.json.bak',
  'state/out/shopee-history-candidates.json/extra', 'state/out/shopee.json', null, {}])
  assert.equal(tagObservation({source_file}), 'UNKNOWN');
});

test('manual: explicit recorded manual provenance -> manual; missing provenance -> UNKNOWN', () => {
 assert.equal(tagObservation(point({source_kind: 'manual'})), 'manual');
 assert.equal(tagObservation({source: 'manual'}), 'manual');
 assert.equal(tagObservation({manual: true}), 'UNKNOWN');
 assert.equal(tagObservation({source_kind: 'MANUAL_UNVERIFIED'}), 'UNKNOWN');
});

test('UNKNOWN: null, malformed and identity-only rows -> UNKNOWN and zero days', () => {
 const rows = [null, undefined, [], 'feed', 0, true, {}, {item_id: '1', shop_id: '2'},
  {source: 'fixture', observed_at: '2026-11-18T08:00:00Z'}];
 for (const row of rows) assert.equal(tagObservation(row), 'UNKNOWN');
 assert.equal(countHistoryDays(rows), 0);
});

test('history days: candidate-only day -> zero; feed and manual days -> two', () => {
 assert.equal(countHistoryDays([candidate()]), 0);
 assert.equal(countHistoryDays([point(), point({source_kind: 'manual', observed_at: '2026-11-19T08:00:00Z'})]), 2);
});

test('history days: mixed labels on same day and replays -> one real day', () => {
 const rows = [candidate(), point({source_kind: 'manual'}), point(), point(),
  candidate({observed_at: '2026-11-19T08:00:00Z'}), point({source_kind: undefined})];
 assert.equal(countHistoryDays(rows), 1);
 assert.equal(countHistoryDays(rows.toReversed()), 1);
});

test('history days: six real days and seventh candidate -> six; seventh manual -> seven', () => {
 const rows = Array.from({length: 6}, (_, index) => point({observed_at: `2026-11-${10 + index}T08:00:00Z`}));
 assert.equal(countHistoryDays([...rows, candidate({observed_at: '2026-11-16T08:00:00Z'})]), 6);
 assert.equal(countHistoryDays([...rows, point({source_kind: 'manual', observed_at: '2026-11-16T08:00:00Z'})]), 7);
});

test('history days: Vietnam midnight and equivalent offsets -> two distinct days', () => {
 const rows = ['2026-11-17T16:59:59.999Z', '2026-11-17T17:00:00Z', '2026-11-18T00:00:00+07:00']
  .map(observed_at => point({observed_at}));
 assert.equal(countHistoryDays(rows), 2);
 assert.equal(countHistoryDays(rows.slice(1)), 1);
});

test('history days: missing, impossible or zoneless time -> zero; leap day -> one', () => {
 for (const observed_at of [undefined, null, '', 0, {}, 'invalid', '2026-11-18', '2026-11-18T08:00:00',
  '2026-02-29T08:00:00Z', '2026-02-30T08:00:00Z', '2026-13-01T08:00:00Z', '2026-11-18T24:00:00Z'])
  assert.equal(countHistoryDays([point({observed_at})]), 0);
 assert.equal(countHistoryDays([point({observed_at: '2024-02-29T08:00:00Z'})]), 1);
});

test('history days: empty array -> zero; non-array input -> explicit error', () => {
 assert.equal(countHistoryDays([]), 0);
 for (const rows of [undefined, null, {}, 'feed', 0]) assert.throws(() => countHistoryDays(rows), TypeError);
});

test('purity and load: frozen rows, many replays and all candidates -> stable counts', () => {
 const rows = Object.freeze([Object.freeze(point()), Object.freeze(candidate())]);
 assert.equal(countHistoryDays(rows), 1);
 assert.equal(rows[1].source_file, 'state/out/shopee-history-candidates.json');
 assert.equal(countHistoryDays(Array.from({length: 10000}, () => rows[0])), 1);
 assert.equal(countHistoryDays(Array.from({length: 10000}, () => rows[1])), 0);
});

test('mutation: admitting candidates or UNKNOWN days -> contract detects each error', async () => {
 const code = await readFile(new URL('../lib/price-observation-source-tag.mjs', import.meta.url), 'utf8');
 for (const [label, row] of [['candidate', candidate()], ['UNKNOWN', point({source_kind: undefined})]]) {
  const changed = code.replace("if (tag !== 'feed' && tag !== 'manual') continue;",
   `if (tag !== 'feed' && tag !== 'manual' && tag !== '${label}') continue;`);
  assert.notEqual(changed, code);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
  assert.throws(() => assert.equal(mutant.countHistoryDays([row]), 0), assert.AssertionError);
 }
});

// Explicit read-only audit so concurrent full-suite jobs cannot alter its inputs.
test('existing store: SKU with at least seven days before/after candidate exclusion -> reported offline',
 {skip: !process.argv.includes('--audit-store')}, async t => {
 const groups = new Map(), kinds = {}, now = Date.now(), windowStart = now - 30 * 86400000;
 let rows = 0, candidates = 0, historyFiles = 0, candidateFiles = 0;
 const collect = row => {
  const at = Date.parse(row?.observed_at), id = row?.item_id ?? row?.id;
  if (!id || row.fixtureOnly === true || !Number.isFinite(at) || at <= windowStart || at > now) return;
  const key = JSON.stringify([row.platform, id]);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(row);
  rows++;
  const tag = tagObservation(row);
  kinds[tag] = (kinds[tag] ?? 0) + 1;
  if (tag === 'candidate') candidates++;
 };
 for (const file of await readdir('state/price-history')) {
  if (!/^[a-z][a-z0-9_-]*\.jsonl$/.test(file) || file.includes('.fixture')) continue;
  historyFiles++;
  const lines = createInterface({input: createReadStream(join('state/price-history', file)), crlfDelay: Infinity});
  for await (const line of lines) if (line.trim()) collect(JSON.parse(line));
 }
 for (const file of await readdir('state/out')) {
  if (!file.endsWith('-history-candidates.json')) continue;
  candidateFiles++;
  const source_file = join('state/out', file);
  const input = JSON.parse((await readFile(source_file, 'utf8')).replace(/^\uFEFF/, ''));
  for (const row of input.records ?? []) collect({...row, source_file});
 }
 let before = 0, after = 0;
 for (const points of groups.values()) {
  const daysBefore = new Set(points.map(row => Math.floor((Date.parse(row.observed_at) + 7 * 3600000) / 86400000))).size;
  const daysAfter = countHistoryDays(points);
  assert.ok(daysAfter <= daysBefore);
  if (daysBefore >= 7) before++;
  if (daysAfter >= 7) after++;
 }
 assert.ok(after <= before);
 t.diagnostic(JSON.stringify({history_files: historyFiles, candidate_files: candidateFiles, rows, candidates,
  source_tags: kinds, sku_at_least_7_days_before: before, sku_at_least_7_days_after: after,
  window_end: new Date(now).toISOString()}));
});
