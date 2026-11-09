import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {runBuildSnapshot, buildSnapshot} from '../scripts/build-snapshot.mjs';
import {CLOUD_JOBS, runCloudJobs, mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {buildDashboardData} from '../scripts/build-dashboard.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {buildSaleCalendar} from '../lib/sale-calendar.mjs';
import {peakWindow, peakTransport, peakPriceSkus, peakLightEnabled, snapshotQuality, antiDropMerge, readShield, validGolden, captureGolden, retainedSnapshotPlatforms} from '../lib/peak-sale-shield.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const shift = 4 * 86400000, now = sampleNow + shift;
function move(value) {
 if (typeof value === 'string' && /^2026-\d\d-\d\dT/.test(value)) return new Date(Date.parse(value) + shift).toISOString();
 if (Array.isArray(value)) return value.map(move);
 if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, move(child)]));
 return value;
}
async function workspace(run) {
 const dir = await mkdtemp(new URL('../.tmp-peak-test-', import.meta.url));
 try { await run(dir); } finally { await rm(dir, {recursive: true, force: true}); }
}

test('11.11: three simultaneous 503 APIs rebuild a valid five-platform snapshot and OPC flag from golden', async () => workspace(async dir => {
 const input = move(await snapshotSample());
 const coupon = input.feeds.coupons.records[0];
 input.feeds.coupons.records.push({...coupon, id: 'TESTONLY-expiring', code: 'EXPIRES', expires_at: new Date(now + 60000).toISOString()});
 const options = {goldenFile: join(dir, 'golden-snapshot.json'), shieldStatusFile: join(dir, 'peak-shield.json'),
  outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'), allowFixtures: true};
 const original = await runBuildSnapshot({...options, input, now});
 assert.ok(Object.values(snapshotQuality(original)).every(count => count > 0));
 const goldenBytes = await readFile(options.goldenFile, 'utf8');
 const transport = peakTransport(async () => new Response('', {status: 503}), {now: () => now});
 for (const url of ['https://open-api.affiliate.shopee.vn/', 'https://api.tiki.vn/', 'https://api.accesstrade.vn/']) {
  assert.equal((await transport.fetch(url)).status, 503);
 }
 const later = now + 45 * 60000;
 let accepted;
 const protectedSnapshot = await runBuildSnapshot({...options, input: {fixtureOnly: true}, now: later,
  shieldFailures: [...transport.failures], onShieldInput: value => { accepted = value; }});
 const routes = JSON.parse(await readFile(options.routesFile, 'utf8'));
 assert.deepEqual(validateSnapshot(protectedSnapshot, schema, {now: later, links: routes, allowFixtures: true}), {status: 'PASS', errors: []});
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  assert.ok(protectedSnapshot.shelves.find(shelf => shelf.id === 'vouchers-' + platform).items.length, platform);
 }
 for (const shelf of original.shelves.filter(shelf => shelf.id === 'deals' || shelf.id.startsWith('vouchers-'))) {
  assert.deepEqual(protectedSnapshot.shelves.find(row => row.id === shelf.id).items.map(row => row.id).sort(),
   shelf.items.filter(row => Date.parse(row.expiresAt) > later).map(row => row.id).sort(), 'retain every unexpired market item');
 }
 assert.ok(!protectedSnapshot.shelves.flatMap(shelf => shelf.items).some(row => row.code === 'EXPIRES'));
 assert.equal(JSON.stringify(buildSnapshot(accepted, {now: later, allowFixtures: true})), JSON.stringify(protectedSnapshot));
 assert.equal(await readFile(options.goldenFile, 'utf8'), goldenBytes, 'outage cannot replace golden');
 const shield = await readShield(options.shieldStatusFile);
 assert.equal(shield.flag, 'SHIELD_FALLBACK_ACTIVE');
 const dashboard = buildDashboardData({status: {jobs: {}, shield}, snapshot: protectedSnapshot, now: later});
 assert.ok(dashboard.runs.jobs.some(row => row.status === 'SHIELD_FALLBACK_ACTIVE'));
 await runBuildSnapshot({...options, input, now: later, shieldFailures: []});
 assert.equal((await readShield(options.shieldStatusFile)).flag, 'SHIELD_READY', 'healthy feeds restore automatically');
 assert.equal(await readFile(options.goldenFile, 'utf8'), goldenBytes, 'campaign locks golden');
}));

test('503 retained publications activate OPC fallback without a count drop and clear after recovery', async () => workspace(async dir => {
 const input = move(await snapshotSample());
 const before = buildSnapshot(input, {now, allowFixtures: true});
 const transport = peakTransport(async () => new Response('', {status: 503}), {now: () => now});
 for (const url of ['https://open-api.affiliate.shopee.vn/', 'https://api.tiki.vn/', 'https://api.accesstrade.vn/']) await transport.fetch(url);
 const jobs = Object.fromEntries(CLOUD_JOBS.map(job => [job, {status: 'HELD'}]));
 const merged = mergeSnapshotFeeds({}, input, {}, jobs, {now});
 const current = buildSnapshot(merged, {now, allowFixtures: true});
 assert.deepEqual(snapshotQuality(current), snapshotQuality(before));
 const failures = [...transport.failures];
 const retained = retainedSnapshotPlatforms(before, current, failures);
 assert.equal(retained.length, 5);
 const options = {input: merged, now, allowFixtures: true, goldenFile: join(dir, 'golden.json'),
  shieldStatusFile: join(dir, 'status.json'), outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json')};
 await runBuildSnapshot({...options, shieldFailures: failures, shieldRetainedPlatforms: retained});
 const shield = await readShield(options.shieldStatusFile);
 assert.equal(shield.flag, 'SHIELD_FALLBACK_ACTIVE');
 assert.deepEqual(shield.platforms.sort(), retained.sort());
 assert.ok(buildDashboardData({status: {jobs, shield}, snapshot: current, now}).runs.jobs.some(row => row.status === 'SHIELD_FALLBACK_ACTIVE'));
 await runBuildSnapshot({...options, shieldFailures: []});
 assert.equal((await readShield(options.shieldStatusFile)).flag, 'SHIELD_READY');
 assert.deepEqual(retainedSnapshotPlatforms(before, current, []), []);
 const expired = buildSnapshot(merged, {now: now + 80 * 3600000, allowFixtures: true});
 assert.deepEqual(retainedSnapshotPlatforms(before, expired, failures), []);
}));

test('invalid same-ID rows cannot block unexpired golden deals or coupons; healthy rows stay authoritative', async () => {
 const input = move(await snapshotSample());
 for (const row of input.catalog.records) row.expires_at ??= new Date(Date.parse(row.observed_at ?? row.observedAt) + 72 * 3600000).toISOString();
 const build = value => buildSnapshot(value, {now, allowFixtures: true});
 const golden = {input, window: peakWindow(input.saleCalendar, {now, allowFixtures: true})};
 const expected = snapshotQuality(build(input));
 for (const change of [row => { row.status = 'HELD'; }, row => { row.expires_at = new Date(now - 1).toISOString(); },
  row => { row.aff_link = 'https://invalid.test/TESTONLY'; }]) {
  const fresh = structuredClone(input);
  for (const row of [...fresh.catalog.records, ...fresh.feeds.coupons.records]) change(row);
  const untouched = structuredClone(fresh);
  const result = antiDropMerge(fresh, golden, {now, window: golden.window, failures: Object.keys(expected), build});
  assert.deepEqual(snapshotQuality(build(result.input)), expected);
  for (const rows of [result.input.catalog.records, result.input.feeds.coupons.records]) {
   assert.equal(new Set(rows.map(row => JSON.stringify([row.platform, row.id, row.code]))).size, rows.length);
  }
  assert.deepEqual(fresh, untouched, 'merge does not mutate current input');
 }
 const fresh = structuredClone(input), keep = fresh.catalog.records[0];
 keep.title = 'TESTONLY current title';
 const key = keep.platform;
 fresh.catalog.records = [keep, ...fresh.catalog.records.filter(row => row.platform !== key)];
 fresh.feeds.coupons.records = fresh.feeds.coupons.records.filter(row => row.platform !== key);
 const result = antiDropMerge(fresh, golden, {now, window: golden.window, failures: [key], build});
 assert.equal(result.input.catalog.records.find(row => row.id === keep.id && row.platform === key).title, keep.title);
});

test('builder-valid current coupons without expires_at keep their latest terms during a platform drop', async () => {
 const input = move(await snapshotSample());
 const build = value => buildSnapshot(value, {now, allowFixtures: true});
 const golden = {input, window: peakWindow(input.saleCalendar, {now, allowFixtures: true})};
 for (const field of ['stop_display_at', 'conservative_time_window']) {
  const fresh = structuredClone(input), keep = fresh.feeds.coupons.records[0], key = keep.platform;
  const expiry = keep.expires_at;
  delete keep.expires_at;
  if (field === 'conservative_time_window') keep[field] = {stop_display_at: expiry};
  else keep[field] = expiry;
  keep.terms = 'TESTONLY updated coupon conditions';
  fresh.catalog.records = fresh.catalog.records.filter(row => row.platform !== key);
  fresh.feeds.coupons.records = fresh.feeds.coupons.records.filter(row => row === keep || row.platform !== key);
  const before = build(fresh).shelves.find(shelf => shelf.id === 'vouchers-' + key).items.find(row => row.id === key + ':' + keep.id);
  assert.equal(before?.terms, keep.terms, field + ': builder accepts current coupon');
  const untouched = structuredClone(fresh);
  const result = antiDropMerge(fresh, golden, {now, window: golden.window, failures: [key], build});
  assert.deepEqual(result.platforms, [key], 'drop exceeds 20%');
  const retained = result.input.feeds.coupons.records.filter(row => row.platform === key && row.id === keep.id && row.code === keep.code);
  assert.deepEqual(retained, [keep], field + ': golden cannot overwrite current conditions');
  assert.deepEqual(build(result.input).shelves.find(shelf => shelf.id === 'vouchers-' + key).items.find(row => row.id === before.id), before);
  assert.deepEqual(fresh, untouched);
 }
});

test('golden coupons use builder expiry aliases and never revive an explicit expired coupon', async () => {
 const input = move(await snapshotSample());
 const build = value => buildSnapshot(value, {now, allowFixtures: true});
 for (const field of ['stop_display_at', 'conservative_time_window']) {
  const saved = structuredClone(input), coupon = saved.feeds.coupons.records[0], key = coupon.platform;
  const expiry = coupon.expires_at;
  delete coupon.expires_at;
  if (field === 'conservative_time_window') coupon[field] = {stop_display_at: expiry};
  else coupon[field] = expiry;
  const golden = {input: saved, window: peakWindow(saved.saleCalendar, {now, allowFixtures: true})};
  const fresh = structuredClone(input);
  fresh.catalog.records = fresh.catalog.records.filter(row => row.platform !== key);
  fresh.feeds.coupons.records = fresh.feeds.coupons.records.filter(row => row.platform !== key);
  const merge = () => antiDropMerge(fresh, golden, {now, window: golden.window, failures: [key], build});
  const restored = merge();
  assert.deepEqual(restored.input.feeds.coupons.records.find(row => row.id === coupon.id && row.platform === key), coupon, field);
  assert.deepEqual(build(restored.input).shelves.find(shelf => shelf.id === 'vouchers-' + key).items,
   build(input).shelves.find(shelf => shelf.id === 'vouchers-' + key).items);
  coupon.expires_at = new Date(now).toISOString();
  assert.ok(!merge().input.feeds.coupons.records.some(row => row.id === coupon.id && row.platform === key), 'explicit expiry wins at the boundary');
 }
});

test('strict >20% threshold, source isolation, healthy empty feed and end-of-window', () => {
 const window = {key: 'test', start: now - 1, end: now + 3600000};
 const row = index => ({id: index, platform: 'shopee', expires_at: new Date(now + 3600000).toISOString()});
 const input = {catalog: {records: Array.from({length: 10}, (_, i) => row(i))}};
 const golden = {input, window};
 const build = value => ({shelves: [{id: 'deals', items: (value.catalog?.records ?? []).map(row => ({...row, status: 'AVAILABLE'}))}]});
 const merge = (count, failures = ['shopee'], active = window) => antiDropMerge({catalog: {records: input.catalog.records.slice(0, count)}}, golden, {now, window: active, failures, build});
 assert.deepEqual(merge(8).platforms, []);
 assert.equal(merge(7).input.catalog.records.length, 10);
 assert.deepEqual(merge(0, ['tiki']).platforms, []);
 assert.deepEqual(merge(0, []).platforms, []);
 assert.deepEqual(merge(0, ['shopee'], null).platforms, []);
 assert.equal(merge(0, ['shopee'], {...window, key: 'remaining-campaign', start: now}).input.catalog.records.length, 10);
 assert.deepEqual(merge(0, ['shopee'], {...window, start: window.end, end: window.end + 3600000}).platforms, []);
});

test('golden evidence is validated and overlapping campaigns cannot unlock the backup', async () => workspace(async dir => {
 const input = move(await snapshotSample()), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const file = join(dir, 'golden.json'), window = peakWindow(input.saleCalendar, {now, allowFixtures: true});
 await captureGolden({file, input, snapshot, window, now, allowFixtures: true});
 const golden = await readShield(file), bytes = await readFile(file, 'utf8');
 assert.ok(validGolden(golden, {allowFixtures: true}));
 assert.ok(!validGolden(golden), 'fixture backup cannot enter production');
 const tampered = structuredClone(golden);
 tampered.input.links = [];
 assert.ok(!validGolden(tampered, {allowFixtures: true}), 'missing affiliate witnesses invalidate backup');
 await captureGolden({file, input, snapshot, window: {...window, key: 'overlapping-campaign', start: now + 45 * 60000},
  now: window.start + 1, allowFixtures: true});
 assert.equal(await readFile(file, 'utf8'), bytes, 'campaign identity changes cannot rotate a locked backup');
}));

test('peak SKU cap follows shelf order, excludes disabled identities and fills remaining slots', () => {
 const rows = Array.from({length: 5000}, (_, i) => ({spid: String(i)}));
 const selected = peakPriceSkus(rows, true, ['4999', 'disabled', '4000', '4999']);
 assert.equal(selected.length, 100);
 assert.deepEqual(selected.slice(0, 3).map(row => row.spid), ['4999', '4000', '0']);
 assert.equal(new Set(selected.map(row => row.spid)).size, 100);
 assert.equal(peakPriceSkus(rows, false), rows);
});

test('window starts twelve hours before verified sale; no invented window; Vietnam 11.11 auto light', async () => {
 const input = move(await snapshotSample());
 const start = Date.parse(input.saleCalendar.records[0].start);
 assert.equal(peakWindow(input.saleCalendar, {now: start - 12 * 3600000, allowFixtures: true}), null, 'future verification cannot activate shield');
 const event = input.saleCalendar.records[0];
 input.saleCalendar = buildSaleCalendar({fixtureOnly: true, events: [event],
  notices: [{...event.evidence, verified_at: new Date(start - 13 * 3600000).toISOString()}]}, {now: start - 12 * 3600000});
 assert.equal(peakWindow(input.saleCalendar, {now: start - 12 * 3600000 - 1, allowFixtures: true}), null);
 assert.ok(peakWindow(input.saleCalendar, {now: start - 12 * 3600000, allowFixtures: true}));
 assert.equal(peakWindow(input.saleCalendar, {now}), null, 'fixtures cannot activate production');
 assert.equal(peakWindow(undefined, {now}), null);
 assert.equal(peakLightEnabled(Date.parse('2026-11-10T17:00:00Z')), true);
 assert.equal(peakLightEnabled(Date.parse('2026-11-11T17:00:00Z')), false);
});

test('429 Retry-After survives restart, supports HTTP date, and deadline blocks new requests', async () => {
 for (const header of ['120', new Date(now + 120000).toUTCString()]) {
  let clock = now, requests = 0;
  const upstream = async () => { requests++; return new Response('', {status: 429, headers: {'retry-after': header}}); };
  const first = peakTransport(upstream, {now: () => clock, light: true});
  await first.fetch('https://api.accesstrade.vn/coupons');
  const second = peakTransport(upstream, {now: () => clock, light: true, cooldowns: JSON.parse(JSON.stringify(first.cooldowns))});
  await assert.rejects(second.fetch('https://api.accesstrade.vn/products'), /RETRY_AFTER/);
  clock += 119999;
  await assert.rejects(second.fetch('https://api.accesstrade.vn/products'), /RETRY_AFTER/);
  assert.equal(requests, 1);
  clock += 1;
  const third = peakTransport(upstream, {now: () => clock, light: true, cooldowns: second.cooldowns});
  await third.fetch('https://api.accesstrade.vn/coupons');
  assert.equal(requests, 2);
 }
 let clock = now, requests = 0;
 const transport = peakTransport(async () => { requests++; return new Response(''); }, {now: () => clock, light: true});
 clock += 44000;
 await assert.rejects(transport.fetch('https://api.tiki.vn/'), /DEADLINE/);
 assert.equal(requests, 0);
});

test('peak-light fixture scans coupons first, caps price SKUs at 100 and uses <10% normal requests in <45 seconds', async () => workspace(async dir => {
 const counts = [];
 for (const light of [false, true]) {
  let requests = 0;
  const order = [], transport = peakTransport(async () => { requests++; return new Response('{}'); }, {light});
  const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => {
   order.push(job);
   const rows = job === 'price-job' ? peakPriceSkus(Array.from({length: 5000}, (_, i) => ({spid: String(i)})), light) : [null];
   for (const row of rows) await transport.fetch('https://api.tiki.vn/fixture');
   return {status: 'PUBLISHED'};
  }]));
  const started = performance.now();
  await runCloudJobs(handlers, {root: join(dir, String(light)), peakLight: light, now});
  assert.ok(performance.now() - started < 45000);
  if (light) assert.deepEqual(order, ['coupon-snapshot', 'coupon-shopee', 'price-job']);
  counts.push(requests);
 }
 assert.ok(counts[1] < counts[0] * 0.1, counts.join('/'));
}));
