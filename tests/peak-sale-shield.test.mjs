import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {runBuildSnapshot, buildSnapshot} from '../scripts/build-snapshot.mjs';
import {CLOUD_JOBS, runCloudJobs, runLive, mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {runFeedJob, csvRows, d1Client} from '../scripts/price-feed-job.mjs';
import {runCouponSnapshotJob} from '../scripts/coupon-snapshot-job.mjs';
import {D1Sim} from '../test/d1-sim.mjs';
import {Readable} from 'node:stream';
import {couponRows} from './fixtures/local-delta-sync.mjs';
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

test('a partner body timing out after successful headers marks the affected platforms', async () => {
 const transport = peakTransport(async () => new Response(new ReadableStream({
  pull(controller) { controller.error(new DOMException('fixture body timeout', 'TimeoutError')); }
 })), {light: true});
 const response = await transport.fetch('https://datafeed.accesstrade.me/tiki.vn.csv');
 assert.equal(response.status, 200);
 await assert.rejects(response.text(), /fixture body timeout/);
 assert.deepEqual([...transport.failures], ['tiki']);
});

test('a scoped AccessTrade 503 protects only its merchant, while the shared coupon feed protects all five', async () => {
 for (const [url, expected] of [
  ['https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn', ['tiki']],
  ['https://api.accesstrade.vn/v1/datafeeds?domain=cellphones.com.vn', ['cellphones']],
  ['https://api.accesstrade.vn/v1/offers_informations/coupon', ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']]
 ]) {
  const transport = peakTransport(async () => new Response('', {status: 503}));
  await transport.fetch(url);
  assert.deepEqual([...transport.failures], expected);
 }
});

test('peak-light schedules coupons before prices and defers duplicate and heavy scans', async () => workspace(async dir => {
 const order = [];
 const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => {
  order.push(job); return {status: 'PUBLISHED'};
 }]));
 const result = await runCloudJobs(handlers, {root: dir, peakLight: true, now});
 assert.deepEqual(order, ['coupon-snapshot', 'price-job']);
 for (const job of CLOUD_JOBS.filter(job => !order.includes(job))) assert.equal(result.jobs[job].status, 'DEFERRED');
}));

test('partial coupon capture preserves absent rows and original clocks; complete recovery replaces them', async () => workspace(async dir => {
 const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
 const seed = sample.accessTrade.data[0], checked = Date.parse(sample.accessTrade.observed_at);
 const envFile = join(dir, 'collector.env'), outputFile = join(dir, 'partial.json');
 await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=offline-fixture\n');
 const first = Array.from({length: 50}, (_, i) => ({...seed, id: 'partial-' + i}));
 first[1] = {...couponRows(1)[0], id: 'ordinary-shopee'};
 let requests = 0;
 const result = await runCouponSnapshotJob({fetch: true, peakLight: true, outputFile}, {
  env: {ACCESSTRADE_ENV_FILE: envFile}, now: () => checked,
  fetchImpl: async () => { requests++; return new Response(JSON.stringify({data: first, count: 5000}), {headers: {'content-type': 'application/json'}}); }
 });
 assert.equal(result.status, 'SNAPSHOT_WRITTEN');
 assert.equal(requests, 1);
 const fresh = await readShield(outputFile);
 assert.equal(fresh.acquisition.partial, true);
 assert.equal(fresh.acquisition.stop, 'MAX_PAGES_REACHED');
 assert.ok(fresh.data.some(row => row.id === 'ordinary-shopee'), 'light acquisition includes ordinary Shopee codes as well as freeship');
 const old = {...fresh, observed_at: new Date(checked - 3600000).toISOString(), acquisition: {stop: 'SHORT_PAGE'},
  data: [{...first[0], name: 'old conditions'}, {...seed, id: 'absent-from-first-page', observed_at: new Date(checked - 3600000).toISOString()},
   {...seed, id: 'uses-envelope-clock'}]};
 delete old.data[2].observed_at;
 const previous = {couponInput: {snapshots: [old]}};
 const jobs = {'coupon-snapshot': {status: 'SNAPSHOT_WRITTEN'}};
 const merged = mergeSnapshotFeeds({}, previous, {'coupon-snapshot': fresh}, jobs, {now: checked});
 const retained = merged.couponInput.snapshots[0];
 assert.equal(retained.data.length, 52);
 assert.deepEqual(retained.data.find(row => row.id === old.data[1].id), old.data[1]);
 assert.equal(retained.data.find(row => row.id === first[0].id).name, first[0].name);
 assert.equal(retained.data.find(row => row.id === 'uses-envelope-clock').observed_at, old.observed_at, 'partial scans cannot refresh unseen rows');
 const recovered = mergeSnapshotFeeds({}, merged, {'coupon-snapshot': {...fresh, acquisition: {stop: 'SHORT_PAGE'}}}, jobs, {now: checked});
 assert.deepEqual(recovered.couponInput.snapshots[0].data, fresh.data);
 await assert.rejects(runCouponSnapshotJob({fetch: true, peakLight: true}, {}), /SEPARATE_OUTPUT_REQUIRED/);
}));

test('real cloud collectors: three fixture runs use <10% requests, refresh 100 prices and meet the light budget', async t => workspace(async dir => {
 // Replicate existing captured CSV fields; only the scenario identities/counts vary.
 // Local SQLite and fake HTTP are the only services used by the actual live wiring.
 t.mock.method(Date, 'now', () => sampleNow);
 const sql = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
 const csv = await readFile(new URL('../test/fixtures/price-feed.csv', import.meta.url), 'utf8');
 const parsed = [];
 for await (const row of csvRows(Readable.from([Buffer.from(csv)]))) parsed.push(row);
 const products = Array.from({length: 200}, (_, i) => {
  const row = [...parsed[1]], id = String(10000 + i);
  row[0] = id; row[2] = 'https://tiki.vn/mau-p' + id + '.html?spid=' + id;
  return row;
 });
 const encode = row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(',');
 const feed = [parsed[0], ...products].map(encode).join('\n') + '\n';
 const env = {ACCESSTRADE_API_TOKEN: 'offline-fixture', CLOUDFLARE_API_TOKEN: 'offline-fixture',
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000268',
  CLOUDFLARE_API_TOKEN_V3: 'offline-fixture', SALE_CALENDAR_SOURCES: '[]'};
 const measurements = {normal: [], light: []};
 for (let iteration = 0; iteration < 3; iteration++) for (const peakLight of [false, true]) {
  const sim = new D1Sim({schema: sql});
  try {
   const root = join(dir, iteration + '-' + peakLight), spidsFile = join(dir, 'seed-spids.json');
   await writeFile(spidsFile, '["201","202"]');
   assert.equal((await runFeedJob({execute: true, spidsFile, feedFile: new URL('../test/fixtures/price-feed.csv', import.meta.url),
    lastModified: new Date(sampleNow).toISOString(), previousRows: 6, historyDir: join(dir, 'history')},
    {env, now: () => sampleNow, query: d1Client(env, sim.fetch)})).status, 'PUBLISHED');
   const insert = sim.db.prepare('INSERT INTO tiki_products (product_id, spid, baseline, enabled) VALUES (?, ?, ?, ?)');
   for (const row of products) insert.run(row[0], row[0], '{}', 1);
   let requests = 0, couponPages = 0;
   const started = performance.now();
   const result = await runLive({env, root, peakLight, fetchImpl: async (url, options) => {
    requests++;
    const u = new URL(url);
    if (u.hostname === 'api.cloudflare.com') return sim.fetch(url, options);
    if (u.hostname === 'datafeed.accesstrade.me') return new Response(feed, {headers: {'last-modified': new Date(sampleNow).toUTCString()}});
    if (u.pathname === '/v1/offers_informations/coupon') {
     couponPages++;
     const page = Number(u.searchParams.get('page'));
     const data = Array.from({length: 50}, (_, i) => ({id: String((page - 1) * 50 + i), merchant: 'other'}));
     return new Response(JSON.stringify({data, count: 5000}), {headers: {'content-type': 'application/json'}});
    }
    return new Response('', {status: 503});
   }});
   const elapsed = performance.now() - started;
   assert.equal(result.jobs['price-job'].status, 'PUBLISHED', await readFile(join(root, 'results/price-job.json'), 'utf8'));
   assert.equal(JSON.parse(await readFile(join(root, 'results/price-job.json'), 'utf8')).records, peakLight ? 100 : 200);
   assert.equal(couponPages, peakLight ? 1 : 200);
   assert.ok(elapsed < 45000, String(elapsed));
   measurements[peakLight ? 'light' : 'normal'].push({requests, elapsed});
  } finally { sim.close(); }
 }
 for (let i = 0; i < 3; i++) assert.ok(measurements.light[i].requests < measurements.normal[i].requests * 0.1, JSON.stringify(measurements));
 const median = kind => measurements[kind].map(row => row.elapsed).sort((a, b) => a - b)[1];
 t.diagnostic(JSON.stringify({normalRequests: measurements.normal[0].requests, lightRequests: measurements.light[0].requests,
  normalMedianMs: Math.round(median('normal')), lightMedianMs: Math.round(median('light'))}));
}));
