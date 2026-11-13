import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readShield, mergePeakCoupons, snapshotQuality, retainedSnapshotPlatforms, SHIELD_PLATFORMS} from '../lib/peak-sale-shield.mjs';

const row = (platform, id, status = 'AVAILABLE') => ({platform, id, status});
const shelf = (id, items) => ({id, items});
const snapshot = (...shelves) => ({shelves});

test('readShield: missing, valid and malformed JSON', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'shield-test-'));
 try {
  const file = join(dir, 'shield.json');
  assert.equal(await readShield(file), null);
  await writeFile(file, '{"data":[]}');
  assert.deepEqual(await readShield(file), {data: []});
  await writeFile(file, '{');
  await assert.rejects(readShield(file), SyntaxError);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('mergePeakCoupons: partial scans preserve old rows by merchant and id', () => {
 const old = {observed_at: '2026-01-01', data: [{merchant: 'a', id: 1}, {merchant: 'b', id: 1, observed_at: 'earlier'}]};
 const fresh = {acquisition: {partial: true}, data: [{merchant: 'a', id: '1', value: 5}]};
 assert.deepEqual(mergePeakCoupons(old, fresh).data, [fresh.data[0], old.data[1]]);
 assert.equal(mergePeakCoupons(old, {data: []}).data.length, 0);
 assert.deepEqual(mergePeakCoupons(old, {acquisition: {partial: true}, data: []}).data[0], {...old.data[0], observed_at: old.observed_at});
 assert.deepEqual(mergePeakCoupons(null, {acquisition: {partial: true}, data: []}).data, []);
 assert.throws(() => mergePeakCoupons(old, {acquisition: {partial: true}}), TypeError);
 const many = Array.from({length: 10000}, (_, id) => ({merchant: 'a', id}));
 assert.equal(mergePeakCoupons({data: many}, {acquisition: {partial: true}, data: many}).data.length, many.length);
});

test('snapshotQuality: count available rows in the correct shelves', () => {
 const input = snapshot(shelf('deals', [row('shopee', 'a'), row('shopee', 'b', 'EXPIRED')]),
  shelf('vouchers-shopee', [row('shopee', 'c'), row('tiki', 'd')]),
  shelf('vouchers-tiki', [row('shopee', 'e'), row('tiki', 'f')]), shelf('other', [row('tiki', 'g')]));
 const counts = snapshotQuality(input);
 assert.equal(counts.shopee, 2); assert.equal(counts.tiki, 1);
 assert.ok(SHIELD_PLATFORMS.every(key => Number.isInteger(counts[key])));
 assert.ok(Object.values(snapshotQuality(snapshot())).every(n => n === 0));
 assert.throws(() => snapshotQuality({shelves: null}), TypeError);
 const many = Array.from({length: 10000}, (_, i) => row('tiki', String(i)));
 assert.equal(snapshotQuality(snapshot(shelf('deals', many))).tiki, many.length);
});

test('retainedSnapshotPlatforms: match content and shelf, ignore rank, report failed platforms', () => {
 const old = snapshot(shelf('vouchers-custom', [{...row('tiki', 'a'), rank: 1}]), shelf('other', [row('shopee', 'b')]));
 const current = snapshot(shelf('vouchers-custom', [{...row('tiki', 'a'), rank: 9}, row('tiki', 'x')]), shelf('other', [row('shopee', 'b')]));
 assert.deepEqual(retainedSnapshotPlatforms(old, current, ['tiki', 'shopee']), ['tiki']);
 assert.deepEqual(retainedSnapshotPlatforms(old, current), []);
 assert.deepEqual(retainedSnapshotPlatforms(old, snapshot(shelf('vouchers-custom', [row('tiki', 'a', 'EXPIRED')])), ['tiki']), []);
 assert.deepEqual(retainedSnapshotPlatforms(snapshot(), snapshot(), ['tiki']), []);
 assert.throws(() => retainedSnapshotPlatforms({}, current, ['tiki']), TypeError);
 const many = Array.from({length: 10000}, (_, i) => row('tiki', String(i)));
 assert.deepEqual(retainedSnapshotPlatforms(snapshot(shelf('deals', many)), snapshot(shelf('deals', many)), ['tiki']), ['tiki']);
});

test('mutations: incorrect shelf or status conditions are detected', async () => {
 let source = await readFile(new URL('../lib/peak-sale-shield.mjs', import.meta.url), 'utf8');
 source = source.replaceAll("'./sale-calendar.mjs'", JSON.stringify(new URL('../lib/sale-calendar.mjs', import.meta.url).href))
  .replaceAll("'./site-snapshot.mjs'", JSON.stringify(new URL('../lib/site-snapshot.mjs', import.meta.url).href))
  .replaceAll("'../config/site-snapshot-v1.schema.json'", JSON.stringify(new URL('../config/site-snapshot-v1.schema.json', import.meta.url).href));
 const load = async (before, after) => {
  assert.ok(source.includes(before));
  return import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
 };
 const input = snapshot(shelf('vouchers-tiki', [row('shopee', 'a')]));
 const wrongShelf = await load("shelf.id === 'vouchers-' + key", "shelf.id.startsWith('vouchers-')");
 assert.throws(() => assert.equal(wrongShelf.snapshotQuality(input).shopee, 0), assert.AssertionError);
 const wrongStatus = await load("row.status === 'AVAILABLE').length", "row.status !== 'AVAILABLE').length");
 assert.throws(() => assert.equal(wrongStatus.snapshotQuality(snapshot(shelf('deals', [row('tiki', 'a')]))).tiki, 1), assert.AssertionError);
});
import {runPeakLight, failedFeedPlatforms, peakTransport} from '../lib/peak-sale-shield.mjs';

test('runPeakLight: valid, malformed and boundary prices count only safe positive integers', async () => {
 const values = [1, 0, -1, 1.5, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, null];
 const result = await runPeakLight({scanCoupons: async () => ({status: 'OK'}), skus: values,
  checkPrice: async price_vnd => ({price_vnd})});
 assert.equal(result.coupons.status, 'OK');
 assert.equal(result.selected, values.length);
 assert.equal(result.checked, 2);
 assert.deepEqual(result.prices.map(row => row.price_vnd), values);
});

test('runPeakLight: empty input or failed sources retain errors and continue', async () => {
 const empty = await runPeakLight({scanCoupons: async () => { throw Error('offline'); }, skus: [], checkPrice: async () => { throw Error('unexpected'); }});
 assert.equal(empty.coupons.status, 'HELD');
 assert.equal(empty.checked, 0);
 assert.deepEqual(empty.prices, []);
 const result = await runPeakLight({scanCoupons: async () => ({}), skus: Array.from({length: 105}, (_, i) => i),
  concurrency: 5, checkPrice: async () => { throw Error('offline'); }});
 assert.equal(result.selected, 100);
 assert.equal(result.checked, 0);
 assert.equal(result.prices.length, result.selected);
 assert.ok(result.prices.every(row => row.reason === 'SOURCE_UNAVAILABLE'));
});

test('failedFeedPlatforms: scoped, empty and malformed sources', () => {
 assert.deepEqual(failedFeedPlatforms(['https://api.accesstrade.vn/feed?domain=tiki.vn']), ['tiki']);
 assert.deepEqual(failedFeedPlatforms(['https://shopee.vn', 'https://sub.shopee.vn']), ['shopee']);
 assert.deepEqual(failedFeedPlatforms(['https://unrelated.example']), []);
 assert.deepEqual(failedFeedPlatforms([]), []);
 assert.throws(() => failedFeedPlatforms(['not a URL']), TypeError);
});

 test('peakTransport: deadline and cooldown boundary control calls', async () => {
  let clock = 1000, calls = 0;
  const cooldowns = {'https://tiki.vn': 1001};
  const transport = peakTransport(async () => { calls++; return new Response(null, {status: 204}); },
   {now: () => clock, budgetMs: 10, cooldowns});
  await assert.rejects(transport.fetch('https://tiki.vn/a'), /SHIELD_DEFERRED/);
  assert.equal(calls, 0);
  clock = 1001;
  assert.equal((await transport.fetch('https://tiki.vn/a')).status, 204);
  assert.equal(calls, 1);
  assert.ok(transport.successes.has('https://tiki.vn'));
  clock = 1010;
  await assert.rejects(transport.fetch('https://tiki.vn/a'), /SHIELD_DEFERRED/);
  assert.equal(calls, 1);
 });

 test('peakTransport: 429 and server errors record cooldown and failures', async () => {
  const transport = peakTransport(async url => url.includes('tiki')
   ? new Response(null, {status: 429, headers: {'retry-after': '90'}})
   : new Response(null, {status: 503}), {now: () => 1000});
  assert.equal((await transport.fetch('https://tiki.vn/a')).status, 429);
  assert.equal(transport.cooldowns['https://tiki.vn'], 91000);
  assert.equal((await transport.fetch('https://shopee.vn/a')).status, 503);
  assert.deepEqual([...transport.failures].sort(), ['https://shopee.vn', 'https://tiki.vn']);
  await assert.rejects(transport.fetch('bad url'), TypeError);
 });

test('peakFailedSources: recovery clears only the matching source and retains new failures', async () => {
 const {peakFailedSources, peakFailures} = await import('../lib/peak-sale-shield.mjs');
 const transport = {successes: new Set(['https://sub.shopee.vn/feed']), failures: new Set(['https://tiki.vn/feed'])};
 assert.deepEqual(peakFailedSources(transport, [], ['https://shopee.vn', 'https://lazada.vn']), ['https://lazada.vn', 'https://tiki.vn']);
 assert.deepEqual(peakFailures(transport, [], ['https://shopee.vn', 'https://lazada.vn']), ['lazada', 'tiki']);
 assert.deepEqual(peakFailedSources({successes: new Set(), failures: new Set()}, []), []);
 assert.throws(() => peakFailedSources({successes: new Set(), failures: new Set(['invalid'])}), TypeError);
 const repeated = Array.from({length: 10000}, () => 'https://sub.shopee.vn/path');
 assert.deepEqual(peakFailedSources({successes: new Set(), failures: new Set(repeated)}), ['https://shopee.vn']);
});

test('peakFailedSources: partner scope and legacy holds survive unrelated recovery', async () => {
 const {peakFailedSources} = await import('../lib/peak-sale-shield.mjs');
 const tiki = 'https://api.accesstrade.vn?domain=tiki.vn';
 const shopee = 'https://api.accesstrade.vn?domain=shopee.vn';
 assert.deepEqual(peakFailedSources({successes: new Set([tiki]), failures: new Set()}, [], [tiki, shopee]), [shopee]);
 assert.deepEqual(peakFailedSources({successes: new Set(['https://api.accesstrade.vn']), failures: new Set()}, ['tiki', 'shopee']), ['https://tiki.vn', 'https://shopee.vn']);
});

test('peakLightEnabled: Vietnam sale day boundaries and explicit override', async () => {
 const {peakLightEnabled} = await import('../lib/peak-sale-shield.mjs');
 const start = Date.parse('2026-11-10T17:00:00Z');
 assert.equal(peakLightEnabled(null, {now: start - 1}), false);
 assert.equal(peakLightEnabled(null, {now: start}), true);
 assert.equal(peakLightEnabled(null, {now: start + 86400000 - 1}), true);
 assert.equal(peakLightEnabled(null, {now: start + 86400000}), false);
 assert.equal(peakLightEnabled(null, {now: start - 1, explicit: true}), true);
});

test('validGolden: missing, malformed and oversized data cannot validate', async () => {
 const {validGolden} = await import('../lib/peak-sale-shield.mjs');
 for (const value of [null, {}, {schema: 'jayt-golden-snapshot-v1', input: {}, window: {start: 0, end: 0}},
  {schema: 'jayt-golden-snapshot-v1', input: {}, window: {start: 0, end: 1}, snapshot: {generatedAt: 'invalid'}},
  {schema: 'jayt-golden-snapshot-v1', input: {}, window: {start: 0, end: 1}, snapshot: {generatedAt: '2026-01-01T00:00:00Z', shelves: Array(10000).fill(null)}}]) {
  assert.equal(Boolean(validGolden(value)), false);
 }
});

test('failedFeedPlatforms: partner scope, unscoped source and deceptive host', () => {
 assert.deepEqual(failedFeedPlatforms(['https://datafeed.accesstrade.me/tiktok']), ['tiktokshop']);
 assert.deepEqual(failedFeedPlatforms(['https://api.accesstrade.vn']), SHIELD_PLATFORMS);
 assert.deepEqual(failedFeedPlatforms(['https://shopee.vn.example.com']), []);
 assert.deepEqual(failedFeedPlatforms(Array(10000).fill('https://tiki.vn')), ['tiki']);
});
