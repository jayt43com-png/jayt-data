import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {runLive, mergeSnapshotFeeds, runCloudJobs, CLOUD_JOBS} from '../scripts/cloud-feed-jobs.mjs';
import {tikiBooksBundle} from '../fixtures/tiki-books.sample.mjs';
import {collectTikiDealPrice} from '../src/tiki.js';
import {checkPeakPrice} from '../lib/peak-price-check.mjs';
import {runCouponSnapshotJob} from '../scripts/coupon-snapshot-job.mjs';
import {couponRows} from './fixtures/local-delta-sync.mjs';
import {buildDashboardData} from '../scripts/build-dashboard.mjs';
import {D1Sim} from '../test/d1-sim.mjs';
import {SNAPSHOT_TABLE, SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';
import {peakWindow, peakLightEnabled, captureGolden, readShield, shieldInput, antiDropMerge,
 peakTransport, validGolden, snapshotQuality, retainedSnapshotPlatforms, failedFeedPlatforms, peakFailures, peakFailedSources, runPeakLight, shieldStatus} from '../lib/peak-sale-shield.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = sampleNow + 4 * 86400000;
const shift = value => typeof value === 'string' && /^2026-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
 ? new Date(Date.parse(value) + 4 * 86400000).toISOString()
 : Array.isArray(value) ? value.map(shift) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shift(child)])) : value;
const sample = async () => shift(await snapshotSample());
const options = {now, allowFixtures: true};
async function workspace(run) {
 const root = await mkdtemp(new URL('../.tmp-peak-shield-', import.meta.url));
 const cwd = process.cwd();
 try {
  // runLive also reads/writes cwd-relative feeds: keep checked-in data out of fixture publications.
  // Share only the configuration and renderer required by the real publication gate.
  for (const file of ['wrangler.toml', 'snapshot-render-demo.html', 'snapshot-render-demo.js'])
   await writeFile(join(root, file), await readFile(new URL('../' + file, import.meta.url)));
  process.chdir(root);
  await run(root);
 } finally {
  process.chdir(cwd);
  await rm(root, {recursive: true, force: true});
 }
}

test('shield status: concurrent unequal writes -> complete JSON for every reader', async () => workspace(async root => {
 const lights = Array.from({length: 32}, (_, index) => ({selected: index, detail: 'x'.repeat(index * 127)}));
 const results = await Promise.allSettled(lights.map(async light => {
  await shieldStatus({}, {root, now, light});
  const stored = await readShield(join(root, 'state/V2-300.status.json'));
  assert.equal(stored.status, 'READY');
  assert.deepEqual(stored.peakLight, lights[stored.peakLight.selected]);
 }));
 for (const result of results) assert.equal(result.status, 'fulfilled', result.reason?.stack);
 const stored = await readShield(join(root, 'state/V2-300.status.json'));
 assert.deepEqual(stored.peakLight, lights[stored.peakLight.selected]);
}));

test('shield status: 128 concurrent writers with readers -> complete JSON without Windows rename contention', async () => workspace(async root => {
 for (let round = 0; round < 5; round++) {
  const lights = Array.from({length: 128}, (_, selected) => ({selected, detail: 'x'.repeat(selected * 127)}));
  await Promise.all(lights.map(async light => {
   await shieldStatus({}, {root, now, light});
   const stored = await readShield(join(root, 'state/V2-300.status.json'));
   assert.equal(stored.status, 'READY');
   assert.deepEqual(stored.peakLight, lights[stored.peakLight.selected]);
  }));
 }
}));

test('shield status: failed write -> rejects caller and permits the next write after recovery', async () => workspace(async root => {
 await writeFile(join(root, 'state'), 'not a directory');
 await assert.rejects(shieldStatus({}, {root, now}), {code: 'EEXIST'});
 await rm(join(root, 'state'));
 await shieldStatus({}, {root, now});
 assert.equal((await readShield(join(root, 'state/V2-300.status.json'))).status, 'READY');
}));

test('shield file queue: open reader -> same-file write waits while another file progresses', async t => workspace(async root => {
 const file = join(root, 'state/V2-300.status.json'), light = {selected: 0};
 await shieldStatus({}, {root, now, light});
 let release, started, reading = false, overlaps = 0;
 const gate = new Promise(resolve => { release = resolve; });
 const entered = new Promise(resolve => { started = resolve; });
 const originalRead = fs.readFile, originalMkdir = fs.mkdir;
 const readerMock = t.mock.method(fs, 'readFile', async (...args) => {
  const value = await originalRead(...args);
  if (args[0] === file && !reading) {
   reading = true; started();
   await gate;
  }
  return value;
 });
 const mkdirMock = t.mock.method(fs, 'mkdir', async (...args) => {
  if (args[0] === join(root, 'state') && reading) overlaps++;
  return originalMkdir(...args);
 });
 syncBuiltinESMExports();
 const reader = readShield(file);
 let writer;
 try {
  await entered;
  // Use the equivalent relative path too: it must share the same file queue.
  writer = shieldStatus({}, {root: '.', now, light: {selected: 1}});
  await new Promise(resolve => setImmediate(resolve));
  await shieldStatus({}, {root: join(root, 'other'), now, light: {selected: 2}});
  assert.equal(overlaps, 0, 'a reader must close before a same-file write starts');
 } finally {
  reading = false; release();
  await Promise.allSettled([reader, writer]);
  readerMock.mock.restore(); mkdirMock.mock.restore(); syncBuiltinESMExports();
 }
 assert.deepEqual((await reader).peakLight, light);
 assert.equal((await readShield(file)).peakLight.selected, 1);
 assert.equal((await readShield(join(root, 'other/state/V2-300.status.json'))).peakLight.selected, 2);
}));

test('shield file queue: malformed JSON -> rejects read without blocking the next writer', async () => workspace(async root => {
 await shieldStatus({}, {root, now});
 const file = join(root, 'state/V2-300.status.json');
 await writeFile(file, '{');
 const [reader, writer] = await Promise.allSettled([readShield(file), shieldStatus({}, {root, now, light: {selected: 3}})]);
 assert.equal(reader.status, 'rejected');
 assert.ok(reader.reason instanceof SyntaxError);
 assert.equal(writer.status, 'fulfilled');
 assert.equal((await readShield(file)).peakLight.selected, 3);
}));

test('shield file queue: missing file before first write -> null then complete status', async () => workspace(async root => {
 const file = join(root, 'state/V2-300.status.json');
 const [missing] = await Promise.all([readShield(file), shieldStatus({}, {root, now})]);
 assert.equal(missing, null);
 assert.equal((await readShield(file)).status, 'READY');
}));

test('verified calendar enables the shield exactly 12 hours before sale and closes at its real end', async () => {
 const input = await sample(), calendar = input.saleCalendar;
 const start = Date.parse(calendar.studio.events[0].start), end = Date.parse(calendar.studio.events[0].end);
 // The original evidence must already exist at the detection clock.
 assert.equal(peakWindow(calendar, {now: start - 12 * 3600000 - 1, allowFixtures: true}), null);
 assert.ok(peakWindow(calendar, options));
 assert.equal(peakWindow(calendar, {now: end, allowFixtures: true}), null);
 assert.equal(peakWindow(calendar, {now}), null, 'fixtures never activate the production shield');
 assert.equal(peakLightEnabled(null, {now}), true, '11 November in Vietnam auto-enables light scanning');
 assert.equal(peakLightEnabled(null, {now: now + 86400000}), false);
 assert.equal(peakLightEnabled(null, {now: now + 86400000, explicit: true}), true);
});

test('Golden Snapshot locks at event start; degraded and failed feeds cannot replace its quality peak', async () => workspace(async root => {
 const input = await sample(), snapshot = buildSnapshot(input, options);
 await captureGolden(input, snapshot, {...options, root});
 const file = join(root, 'state/snapshots/golden-snapshot.json'), original = await readFile(file, 'utf8');
 const poorer = structuredClone(input); poorer.feeds.coupons.records = [];
 await captureGolden(poorer, buildSnapshot(poorer, options), {...options, root});
 assert.equal(await readFile(file, 'utf8'), original);
 await captureGolden(input, snapshot, {...options, root, failedPlatforms: ['shopee']});
 assert.equal(await readFile(file, 'utf8'), original);
 await captureGolden(input, buildSnapshot(input, {...options, now: now + 1800001}), {...options, now: now + 1800001, root});
 assert.equal(await readFile(file, 'utf8'), original);
}));

test('11.11: simultaneous Shopee/Tiki/AccessTrade 503 keeps five shelves, expires only real elapsed items and resets on recovery', async () => workspace(async root => {
 const input = await sample();
 input.feeds.coupons.records.find(row => row.platform === 'shopee').expires_at = new Date(now + 1000).toISOString();
 const original = buildSnapshot(input, options);
 await captureGolden(input, original, {...options, root});
 const golden = await readShield(join(root, 'state/snapshots/golden-snapshot.json'));
 const transport = peakTransport(async () => new Response(null, {status: 503}));
 await Promise.all(['https://shopee.vn/api', 'https://tiki.vn/api', 'https://api.accesstrade.vn/v1/datafeeds'].map(url => transport.fetch(url)));
 const failedPlatforms = failedFeedPlatforms(transport.failures);
 assert.equal(failedPlatforms.length, 5);
 const clock = now + 2000, empty = {fixtureOnly: true, saleCalendar: input.saleCalendar};
 const prepared = shieldInput(empty, golden, {now: clock, allowFixtures: true, failedPlatforms});
 const outputFile = join(root, 'snapshot.json'), routesFile = join(root, 'routes.json');
 const result = await runBuildSnapshot({input: empty, outputFile, routesFile, root, now: clock, allowFixtures: true, failedPlatforms,
  inputOutputFile: join(root, 'accepted-input.json')});
 const routes = JSON.parse(await readFile(routesFile, 'utf8'));
 assert.equal(validateSnapshot(result, schema, {now: clock, links: routes, allowFixtures: true}).status, 'PASS');
 for (const key of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  assert.ok(result.shelves.find(shelf => shelf.id === 'deals').items.some(item => item.id.startsWith(key + ':')), key);
  const actual = result.shelves.find(shelf => shelf.id === 'vouchers-' + key).items;
  const expected = original.shelves.find(shelf => shelf.id === 'vouchers-' + key).items.filter(item => Date.parse(item.expiresAt) > clock)
   // applies_to/applies_count are derived from the deals of the same build; a restored shelf has none (13/11).
   .map(({applies_to, applies_count, ...rest}) => rest);
  assert.deepEqual(actual, expected);
 }
 assert.equal((await readShield(join(root, 'state/V2-300.status.json'))).status, 'SHIELD_FALLBACK_ACTIVE');
 const accepted = await readShield(join(root, 'accepted-input.json'));
 assert.deepEqual(buildSnapshot(accepted, {now: clock, allowFixtures: true}), result, 'retained provenance reproduces the snapshot');
 assert.deepEqual(buildSnapshot(prepared, {now: clock, allowFixtures: true}), result);
 assert.ok(result.shelves.flatMap(s => s.items).every(item => Date.parse(item.expiresAt) > clock));
 await runBuildSnapshot({input, outputFile, routesFile, root, now: clock, allowFixtures: true, failedPlatforms: []});
 assert.equal((await readShield(join(root, 'state/V2-300.status.json'))).SHIELD_FALLBACK_ACTIVE, false);
}));

test('Anti-Drop affects only the failed platform, only above twenty percent, never overrides a fresh item or a recheck', async () => workspace(async root => {
 const input = await sample(), snapshot = buildSnapshot(input, options);
 await captureGolden(input, snapshot, {...options, root});
 const golden = await readShield(join(root, 'state/snapshots/golden-snapshot.json'));
 const prepared = shieldInput(input, golden, {...options, failedPlatforms: ['tiki']});
 const shelves = structuredClone(snapshot.shelves), allTiki = shelves.filter(s => s.id === 'deals' || s.id.startsWith('vouchers-')).flatMap(s => s.items).filter(item => item.id.startsWith('tiki:'));
 const removed = allTiki.slice(0, Math.floor(allTiki.length * .2));
 for (const shelf of shelves) shelf.items = shelf.items.filter(item => !removed.some(old => old.id === item.id));
 assert.deepEqual(antiDropMerge(shelves, prepared, options), []);
 const extra = allTiki.find(item => !removed.includes(item));
 for (const shelf of shelves) shelf.items = shelf.items.filter(item => item.id !== extra.id && !item.id.startsWith('shopee:'));
 prepared.couponRechecks = {recheckQueue: [{platform: 'tiki', id: removed[0].id.slice(5)}]};
 assert.deepEqual(antiDropMerge(shelves, prepared, options), ['tiki']);
 assert.ok(!shelves.flatMap(s => s.items).some(item => item.id === removed[0].id));
 assert.ok(!shelves.flatMap(s => s.items).some(item => item.id.startsWith('shopee:')));
}));

test('peak-light checks the first 100 fixture SKUs using fewer than ten percent of full-scan requests', async t => {
 const fixture = tikiBooksBundle();
 const captured = Object.values(fixture.responses).find(row => row.status === 200 && row.body.inventory_status === 'available');
 const clock = Date.parse(fixture.now), measurements = {normal: [], light: []};
 const skus = Array.from({length: 2000}, (_, index) => ({id: String(index + 1000), platform: 'tiki',
  affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/offline-fixture-p' + (index + 1000) + '.html')}));
 for (let iteration = 0; iteration < 3; iteration++) for (const light of [false, true]) {
  let requests = 0;
  const fetchImpl = async url => {
   requests++;
   const id = Number(new URL(url).pathname.split('/').at(-1));
   return new Response(JSON.stringify({...captured.body, id}), {headers: {...captured.headers, date: new Date(clock).toUTCString()}});
  };
  const checkPrice = row => collectTikiDealPrice(row, {fetchImpl, now: () => clock});
  const scanCoupons = async () => { requests++; return {status: 'READY_OFFLINE'}; };
  const started = performance.now();
  if (light) {
   const result = await runPeakLight({skus, checkPrice, scanCoupons});
   assert.equal(result.checked, 100);
   assert.ok(result.prices.every(row => row.reason === null));
  } else {
   await scanCoupons();
   for (const row of skus) assert.equal((await checkPrice(row)).reason, null);
  }
  measurements[light ? 'light' : 'normal'].push({requests, elapsedMs: performance.now() - started});
 }
 for (let i = 0; i < 3; i++) {
  assert.equal(measurements.light[i].requests, 101);
  assert.ok(measurements.light[i].requests < measurements.normal[i].requests * .1);
  assert.ok(measurements.light[i].elapsedMs < 45000);
 }
 const median = key => Math.round(measurements[key].map(row => row.elapsedMs).sort((a, b) => a - b)[1]);
 t.diagnostic(JSON.stringify({normalRequests: measurements.normal[0].requests, lightRequests: measurements.light[0].requests,
  normalMedianMs: median('normal'), lightMedianMs: median('light')}));
});

test('peak-light keeps shelf priority and rotates more than 100 retained rejections through repeated 503s and recovery', async () => workspace(async root => {
 const sim = new D1Sim({schema: await readFile(new URL('../schema.sql', import.meta.url), 'utf8') +
  await readFile(new URL('../migrations/v2-279-coupon-votes.sql', import.meta.url), 'utf8')});
 const record = id => ({id: String(id), platform: 'tiki', price_vnd: 100000,
  affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/offline-fixture-p' + id + '.html')});
 const records = Array.from({length: 800}, (_, index) => record(1000 + index));
 const holds = Array.from({length: 125}, (_, index) => ({platform: 'tiki', id: String(9000 + index),
  reason: 'OUT_OF_STOCK', record: record(9000 + index)}));
 const input = {catalog: {records}, peakPriceRejections: holds};
 await writeFile(join(root, 'snapshot-input.json'), JSON.stringify(input));
 const previous = buildSnapshot();
 previous.shelves.find(shelf => shelf.id === 'deals').items = records.slice(0, 100).reverse().map(row => ({id: 'tiki:' + row.id}));
 await writeFile(join(root, 'site-snapshot.json'), JSON.stringify(previous));
 sim.db.exec(SNAPSHOT_TABLE);
 sim.db.prepare(SNAPSHOT_WRITE).run(previous.generatedAt, JSON.stringify({snapshot: previous, routes: [], input}));
 const retried = new Set(), everChecked = new Set();
 try {
  for (let run = 0; run < 7; run++) {
   const checked = [];
   await runLive({root, peakLight: true, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)}, fetchImpl: async (url, options) => {
     const target = new URL(url);
     if (target.hostname === 'api.cloudflare.com') return sim.fetch(url, options);
     if (target.hostname === 'api.accesstrade.vn') return Response.json({data: []});
     assert.equal(target.hostname, 'tiki.vn');
     const id = target.pathname.split('/').at(-1); checked.push(id);
     if (Number(id) >= 9000) {
      retried.add(id);
      if (run < 6 || id !== '9124') return new Response(null, {status: 503});
     }
     return Response.json({id: Number(id), price: 100000, current_seller: {price: 100000}, inventory_status: 'available'},
      {headers: {date: new Date().toUTCString()}});
    }});
   checked.forEach(id => everChecked.add(id));
   assert.equal(checked.length, 100, 'head and retry checks share the same 100-request budget');
   assert.equal(checked.filter(id => Number(id) < 9000).length, 80, 'repeated failures cannot consume shelf slots');
   if (run === 0) assert.deepEqual(checked.slice(0, 80), records.slice(0, 100).reverse().slice(0, 80).map(row => row.id),
    'current shelf order takes precedence over catalog order');
   const accepted = await readShield(join(root, 'snapshot-input.json'));
   assert.equal(accepted.peakPriceRejections.length, run < 6 ? 125 : 124);
   assert.equal(accepted.catalog.records.some(row => row.id === '9124'), run === 6,
    'a later rejection returns only after a confirmed matching price');
   assert.ok(accepted.peakPriceRejections.every(row => row.record), 'failed probes keep their original SKU sources');
  }
  assert.equal(retried.size, 125, 'persisted queue reaches holds beyond the first 100 across restarts');
  assert.ok(records.slice(0, 100).every(row => everChecked.has(row.id)), 'shelf SKUs 81-100 are checked too: the head window advances by a persisted cursor even while 20 retry slots are reserved');
 } finally { sim.close(); }
}));

test('live peak-light wiring checks 100 actual Tiki fixture responses and never downloads the full product feed', async () => workspace(async root => {
 const sim = new D1Sim({schema: await readFile(new URL('../schema.sql', import.meta.url), 'utf8') +
  await readFile(new URL('../migrations/v2-279-coupon-votes.sql', import.meta.url), 'utf8')});
 let coupons = 0, products = 0;
 const records = Array.from({length: 1100}, (_, index) => ({id: String(index + 1000), platform: 'tiki', price_vnd: index === 2 ? 90000 : 100000,
  affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/offline-fixture-p' + (index + 1000) + '.html')}));
 const rejected = {platform: 'tiki', id: '999', reason: 'OUT_OF_STOCK'};
 const acceptedInput = {catalog: {records}, peakShield: {failedPlatforms: ['tiki']}, peakPriceRejections: [rejected,
  {platform: 'tiki', id: '1000', reason: 'OUT_OF_STOCK'}, {platform: 'tiki', id: '1001', reason: 'SELLER_PRICE_MISMATCH'},
  {platform: 'shopee', id: '1000', reason: 'OUT_OF_STOCK'}]};
 await writeFile(join(root, 'snapshot-input.json'), JSON.stringify(acceptedInput));
 const previous = buildSnapshot();
 sim.db.exec(SNAPSHOT_TABLE);
 sim.db.prepare(SNAPSHOT_WRITE).run(previous.generatedAt, JSON.stringify({snapshot: previous, routes: [], input: acceptedInput}));
 try {
  const started = performance.now();
  const result = await runLive({root, peakLight: true, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
   CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)}, fetchImpl: async (url, options) => {
    const target = new URL(url);
    if (target.hostname === 'api.cloudflare.com') return sim.fetch(url, options);
    if (target.hostname === 'api.accesstrade.vn') {
     assert.match(target.pathname, /coupon$/); coupons++;
     return new Response('{"data":[]}', {headers: {'content-type': 'application/json'}});
    }
    assert.equal(target.hostname, 'tiki.vn');
    assert.match(target.pathname, /^\/api\/v2\/products\//);
    const id = Number(target.pathname.split('/').at(-1));
    assert.ok(id >= 1000 && id < 1100, 'only the first 100 SKUs are checked'); products++;
    return new Response(JSON.stringify({id, price: 100000, current_seller: {price: 100000}, inventory_status: 'available'}),
     {headers: {'content-type': 'application/json', date: new Date().toUTCString()}});
   }});
  assert.equal(coupons, 1); assert.equal(products, 100);
  assert.deepEqual(result.failedPlatforms, [], 'successful scans clear cached failures in the live pipeline');
  const accepted = JSON.parse(await readFile(join(root, 'snapshot-input.json'), 'utf8'));
  assert.ok(accepted.peakPriceRejections.some(row => row.id === rejected.id && row.reason === rejected.reason),
   'a price rejection absent from this scan must still block golden restoration');
  assert.ok(!accepted.peakPriceRejections.some(row => row.platform === 'tiki' && ['1000', '1001'].includes(row.id)),
   'confirmed matching prices clear old stock and price holds');
  assert.ok(accepted.catalog.records.some(row => row.id === '1000'));
  assert.ok(accepted.catalog.records.some(row => row.id === '1001'));
  assert.ok(accepted.peakPriceRejections.some(row => row.platform === 'shopee' && row.id === '1000'));
  assert.ok(accepted.peakPriceRejections.some(row => row.platform === 'tiki' && row.id === '1002'));
  assert.ok(!accepted.catalog.records.some(row => row.id === '1002'), 'a new price mismatch still blocks the SKU');
  assert.ok(coupons + products < records.length * .1);
  assert.ok(performance.now() - started < 45000);
  // Restart from the accepted D1 input: the rejected SKU is no longer in catalog.
  for (const healthy of [false, true]) {
   const checked = [];
   await runLive({root, peakLight: true, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)}, fetchImpl: async (url, options) => {
     const target = new URL(url);
     if (target.hostname === 'api.cloudflare.com') return sim.fetch(url, options);
     if (target.hostname === 'api.accesstrade.vn') return Response.json({data: []});
     assert.equal(target.hostname, 'tiki.vn');
     const id = target.pathname.split('/').at(-1); checked.push(id);
     if (!healthy && id === '1002') return new Response(null, {status: 503});
     const price = id === '1002' ? 90000 : 100000;
     return Response.json({id: Number(id), price, current_seller: {price}, inventory_status: 'available'},
      {headers: {date: new Date().toUTCString()}});
    }});
   const restarted = await readShield(join(root, 'snapshot-input.json'));
   assert.ok(checked.includes('1002'), 'a removed SKU must remain available for the next price check');
   assert.equal(checked.length, 100, 'rechecks stay inside the light request budget');
   assert.equal(restarted.peakPriceRejections.some(row => row.platform === 'tiki' && row.id === '1002'), !healthy);
   assert.equal(restarted.catalog.records.some(row => row.platform === 'tiki' && row.id === '1002'), healthy,
    'only a confirmed matching price restores a rejected SKU to the catalog');
   assert.ok(restarted.peakPriceRejections.some(row => row.platform === 'shopee' && row.id === '1000'));
  }
 } finally { sim.close(); }
}));

// GIẢ ĐỊNH: the public page exposes the Product/Offer shape already read by
// source-audit. Identities/prices below come from repository feed captures;
// the HTML envelope is a contract fixture, not evidence of live availability.
async function publicPriceRecords() {
 const records = [];
 for (const [file, platform] of [['at-datafeed-shopee.sample.json', 'shopee'], ['at-datafeed-lazada.sample.json', 'lazada'],
  ['tiktokshop-product-feeds.sample.json', 'tiktokshop']]) {
  const feed = JSON.parse(await readFile(new URL('../fixtures/' + file, import.meta.url), 'utf8')), row = feed.data[0];
  records.push({id: row.product_id, platform, aff_link: row.aff_link, product_url: row.url ?? row.product_url,
   price_vnd: row.discount ?? row.sales_price});
 }
 const input = await sample();
 records.push(input.catalog.records.find(row => row.platform === 'cellphones'));
 return records;
}
function productPage(record, change = value => value) {
 const url = record.product_url ?? new URL(record.aff_link ?? record.affiliate_url).searchParams.get('url');
 const product = change({'@type': 'Product', url, offers: {'@type': 'Offer', priceCurrency: 'VND',
  price: record.price_vnd ?? record.salePrice, availability: 'https://schema.org/InStock'}});
 return new Response('<script type="application/ld+json">' + JSON.stringify(product) + '</script>',
  {headers: {'content-type': 'text/html', date: new Date().toUTCString()}});
}

test('public price adapters verify all non-Tiki platforms and reject a different SKU, range, stale page or missing price', async () => {
 for (const record of await publicPriceRecords()) {
  assert.ok(record);
  const result = await checkPeakPrice(record, {fetchImpl: async url => {
   assert.equal(url, record.product_url ?? new URL(record.aff_link ?? record.affiliate_url).searchParams.get('url'));
   return productPage(record);
  }});
  assert.equal(result.reason, null, record.platform);
  assert.equal(result.price_vnd, record.price_vnd ?? record.salePrice);
  assert.ok(result.observed_at);
  for (const change of [value => ({...value, url: value.url + '/wrong-sku'}), value => ({...value, offers: undefined}),
   value => ({...value, offers: {...value.offers, '@type': 'AggregateOffer'}})]) {
   assert.equal((await checkPeakPrice(record, {fetchImpl: async () => productPage(record, change)})).reason, 'PRODUCT_PRICE_UNCONFIRMED');
  }
  const stale = productPage(record); stale.headers.set('age', '7200');
  assert.equal((await checkPeakPrice(record, {fetchImpl: async () => stale})).reason, 'SOURCE_CLOCK_STALE_OR_INVALID');
 }
});

test('live mixed shelves check 100 SKUs across all five platforms with no missing adapter', async () => workspace(async root => {
 const sim = new D1Sim({schema: await readFile(new URL('../schema.sql', import.meta.url), 'utf8') +
  await readFile(new URL('../migrations/v2-279-coupon-votes.sql', import.meta.url), 'utf8')});
 const products = await publicPriceRecords();
 products.push({id: '1000', platform: 'tiki', price_vnd: 100000,
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/offline-fixture-p1000.html')});
 const records = Array.from({length: 2000}, (_, index) => ({...products[index % products.length], id: String(index)}));
 await writeFile(join(root, 'snapshot-input.json'), JSON.stringify({catalog: {records}}));
 let requests = 0;
 try {
  await runLive({root, peakLight: true, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
   CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)}, fetchImpl: async (url, options) => {
   const target = new URL(url);
   if (target.hostname === 'api.cloudflare.com') return sim.fetch(url, options);
   requests++;
   if (target.hostname === 'api.accesstrade.vn') return new Response('{"data":[]}', {headers: {'content-type': 'application/json'}});
   if (target.hostname === 'tiki.vn') return new Response(JSON.stringify({id: 1000, price: 100000,
    current_seller: {price: 100000}, inventory_status: 'available'}), {headers: {'content-type': 'application/json', date: new Date().toUTCString()}});
   const record = products.find(row => (row.product_url ?? new URL(row.aff_link ?? row.affiliate_url).searchParams.get('url')) === url);
   assert.ok(record, url); return productPage(record);
  }});
  const status = await readShield('state/V2-300.status.json');
  assert.equal(status.peakLight.checked, 100);
  assert.equal(status.peakLight.missingAdapters, 0);
  assert.equal(requests, 101);
  assert.ok(requests < records.length * .1);
 } finally { sim.close(); }
}));

test('public price checks respect persisted 429 cooldowns and unavailable checks do not count as verified prices', async () => {
 const record = (await publicPriceRecords())[0], cooldowns = {};
 let requests = 0;
 const transport = peakTransport(async () => {
  requests++;
  return new Response('{"retry_after":180}', {status: 429, headers: {'content-type': 'application/json'}});
 }, {now: () => now, cooldowns});
 assert.equal((await checkPeakPrice(record, {fetchImpl: transport.fetch})).reason, 'PRODUCT_HTTP');
 assert.equal(cooldowns['https://shopee.vn'], now + 180000);
 const restarted = peakTransport(async () => { requests++; return productPage(record); }, {now: () => now,
  cooldowns: JSON.parse(JSON.stringify(cooldowns))});
 const light = await runPeakLight({skus: [record], scanCoupons: async () => ({status: 'READY_OFFLINE'}),
  checkPrice: row => checkPeakPrice(row, {fetchImpl: restarted.fetch})});
 assert.equal(requests, 1);
 assert.equal(light.checked, 0);
 assert.equal(light.selected, 1);
 for (const [source, platform] of [['https://www.lazada.vn', 'lazada'], ['https://www.tiktok.com', 'tiktokshop'], ['https://cellphones.com.vn', 'cellphones']]) {
  assert.deepEqual(failedFeedPlatforms([source]), [platform]);
  assert.deepEqual(peakFailures({successes: new Set([source]), failures: new Set()}, [], [source]), []);
 }
});

test('live light mode probes the Shopee feed despite healthy product pages and accepts only validated recovery data', async () => workspace(async root => {
 const sim = new D1Sim({schema: await readFile(new URL('../schema.sql', import.meta.url), 'utf8') +
  await readFile(new URL('../migrations/v2-279-coupon-votes.sql', import.meta.url), 'utf8')});
 const shopee = (await publicPriceRecords())[0];
 const tiki = {id: '1000', platform: 'tiki', aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' +
  encodeURIComponent('https://tiki.vn/offline-fixture-p1000.html')};
 const acceptedInput = {catalog: {records: [shopee, ...Array.from({length: 100}, () => tiki)]}};
 const feedRow = JSON.parse(await readFile(new URL('../fixtures/partner-sync.sample.json', import.meta.url), 'utf8')).shopee[0];
 // GIẢ ĐỊNH: the existing captured feed contract with a fresh provider timestamp.
 feedRow.update_time = new Date(Date.now() + 7 * 3600000 - 60000).toISOString().replace(/^(\d{4})-(\d{2})-(\d{2})T(.{8}).*$/, '$3-$2-$1T$4');
 await writeFile(join(root, 'snapshot-input.json'), JSON.stringify(acceptedInput));
 sim.db.exec(SNAPSHOT_TABLE);
 const snapshot = buildSnapshot();
 sim.db.prepare(SNAPSHOT_WRITE).run(snapshot.generatedAt, JSON.stringify({snapshot, routes: [], input: acceptedInput}));
 const feedSource = 'https://api.accesstrade.vn?domain=shopee.vn';
 await writeFile(join(root, 'status.json'), JSON.stringify({jobs: {}, failedSources: [feedSource, 'https://shopee.vn'], failedPlatforms: ['shopee']}));
 try {
  for (const mode of ['503', 'invalid', 'empty', 'redirect-held', 'recovered']) {
   let probes = 0, productChecks = 0;
   const result = await runLive({root, peakLight: true, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)}, fetchImpl: async (url, options) => {
    const target = new URL(url);
    if (target.hostname === 'api.cloudflare.com') return sim.fetch(url, options);
    if (target.hostname === 'api.accesstrade.vn') {
     if (target.pathname.endsWith('/coupon')) return Response.json({data: []});
     assert.equal(target.pathname, '/v1/datafeeds');
     assert.equal(target.searchParams.get('domain'), 'shopee.vn');
     assert.equal(target.searchParams.get('limit'), '50'); probes++;
     if (mode === '503') return new Response(null, {status: 503});
     return Response.json({data: mode === 'empty' ? [] : [mode === 'invalid' ? {...feedRow, aff_link: 'https://shopee.vn/'} : feedRow]});
    }
    if (target.hostname === 'go.isclix.com') {
     const destination = new URL(target.searchParams.get('url'));
     destination.searchParams.set('af_siteid', '7056405346456083290');
     return new Response(null, {status: mode === 'redirect-held' ? 403 : 302, headers: {location: destination.href}});
    }
    if (target.hostname === 'shopee.vn') {
     productChecks++;
     return productPage(shopee);
    }
    assert.equal(target.hostname, 'tiki.vn');
    return new Response(JSON.stringify({id: 1000, price: 100000, current_seller: {price: 100000}, inventory_status: 'available'}),
     {headers: {'content-type': 'application/json', date: new Date().toUTCString()}});
   }});
   assert.equal(probes, 1, mode);
   assert.ok(productChecks > 0, 'healthy product pages cannot clear a failed feed');
   assert.deepEqual(result.failedPlatforms, mode === 'recovered' ? [] : ['shopee']);
   assert.deepEqual(result.failedSources, mode === 'recovered' ? [] : [feedSource, 'https://shopee.vn']);
   const accepted = await readShield(join(root, 'snapshot-input.json'));
   assert.ok(accepted.catalog.records.some(row => row.platform === 'shopee'), 'the feed remains accepted after recovery');
   assert.equal(accepted.catalog.records.some(row => row.id === 'shopee-' + feedRow.shop_id + '-' + feedRow.product_id), mode === 'recovered',
    'only normalized, truth-checked and affiliate-checked feed records enter the next snapshot');
   if (mode === 'recovered') assert.ok(accepted.links.some(link => link.platform === 'shopee' && link.redirect_report));
  }
 } finally { sim.close(); }
}));

test('429 Retry-After seconds and dates survive restart and never trigger an early request; deadline defers work', async () => {
 for (const retry of ['120', new Date(now + 120000).toUTCString()]) {
  let clock = now, requests = 0;
  const cooldowns = {};
  const fetch = async () => { requests++; return new Response(null, {status: 429, headers: {'retry-after': retry}}); };
  const first = peakTransport(fetch, {now: () => clock, cooldowns});
  await first.fetch('https://api.accesstrade.vn/a');
  assert.equal(cooldowns['https://api.accesstrade.vn'], now + 120000);
  const restarted = peakTransport(fetch, {now: () => clock, cooldowns: JSON.parse(JSON.stringify(cooldowns))});
  await assert.rejects(restarted.fetch('https://api.accesstrade.vn/b'), /SHIELD_DEFERRED/);
  assert.equal(requests, 1);
  clock += 45000;
  await assert.rejects(restarted.fetch('https://tiki.vn/a'), /SHIELD_DEFERRED/);
  assert.equal(requests, 1);
 }
 const bodyBackoff = peakTransport(async () => new Response('{"retry_after":180}', {status: 429, headers: {'content-type': 'application/json'}}), {now: () => now});
 await bodyBackoff.fetch('https://api.accesstrade.vn/a');
 assert.equal(bodyBackoff.cooldowns['https://api.accesstrade.vn'], now + 180000);
});

test('peak-light releases old failure flags only on recovery; a current failure always wins', async () => {
 const transport = peakTransport(async url => new Response(null, {status: new URL(url).hostname === 'tiki.vn' ? 503 : 200}));
 const old = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 assert.deepEqual(peakFailures(transport, old), old, 'an unprobed feed is still held');
 await transport.fetch('https://api.accesstrade.vn/v1/offers_informations/coupon');
 assert.deepEqual(peakFailures(transport, old).sort(), ['shopee', 'tiki'], 'coupon recovery cannot clear unprobed Shopee or Tiki failures');
 await transport.fetch('https://tiki.vn/api/v2/products/1');
 assert.deepEqual(peakFailures(transport, old).sort(), ['shopee', 'tiki'], 'AccessTrade recovery cannot hide a current Tiki failure');
 await transport.fetch('https://api.accesstrade.vn/v1/offers_informations/datafeeds');
 assert.deepEqual(peakFailures(transport, old).sort(), ['shopee', 'tiki']);
});

test('source holds survive restart and clear only when the same feed recovers', () => {
 const origins = ['https://api.accesstrade.vn', 'https://datafeed.accesstrade.me', 'https://shopee.vn', 'https://tiki.vn'];
 const transport = {failures: new Set(), successes: new Set(['https://api.accesstrade.vn'])};
 let sources = peakFailedSources(transport, [], origins);
 assert.deepEqual(sources, origins.slice(1), 'coupon API success cannot clear the separate datafeed');
 assert.equal(peakFailures(transport, [], origins).length, 5);
 sources = JSON.parse(JSON.stringify(sources));
 transport.successes = new Set(['https://datafeed.accesstrade.me']);
 assert.deepEqual(peakFailures(transport, [], sources).sort(), ['shopee', 'tiki']);
 sources = peakFailedSources(transport, [], sources);
 transport.successes = new Set(['https://www.shopee.vn', 'https://tiki.vn']);
 transport.failures.add('https://tiki.vn');
 assert.deepEqual(peakFailures(transport, [], sources), ['tiki'], 'failure wins over success for the same source');
 sources = peakFailedSources(transport, [], sources);
 transport.failures.clear();
 assert.deepEqual(peakFailures(transport, [], sources), []);
});

test('live coupon recovery and an empty Shopee feed preserve persisted Shopee/Tiki failures', async () => workspace(async root => {
 const sim = new D1Sim({schema: await readFile(new URL('../schema.sql', import.meta.url), 'utf8') +
  await readFile(new URL('../migrations/v2-279-coupon-votes.sql', import.meta.url), 'utf8')});
 const failedSources = ['https://api.accesstrade.vn', 'https://shopee.vn', 'https://tiki.vn'];
 await writeFile(join(root, 'status.json'), JSON.stringify({jobs: {}, failedSources, failedPlatforms: failedFeedPlatforms(failedSources)}));
 await writeFile(join(root, 'snapshot-input.json'), JSON.stringify({catalog: {records: []}}));
 try {
  for (let run = 0; run < 2; run++) {
   const result = await runLive({root, peakLight: true, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)}, fetchImpl: async (url, options) => {
     const target = new URL(url);
     if (target.hostname === 'api.cloudflare.com') return sim.fetch(url, options);
     assert.equal(target.hostname, 'api.accesstrade.vn');
     assert.ok(target.pathname.endsWith('/coupon') || target.pathname === '/v1/datafeeds');
     return new Response('{"data":[]}', {headers: {'content-type': 'application/json'}});
    }});
   assert.deepEqual(result.failedPlatforms.sort(), ['shopee', 'tiki']);
   const stored = JSON.parse(await readFile(join(root, 'status.json'), 'utf8'));
   assert.deepEqual(stored.failedSources, failedSources.slice(1));
  }
 } finally { sim.close(); }
}));

test('a newly published product clears only its own previous price rejection', async () => {
 const input = await sample(), fresh = input.catalog.records.find(row => row.platform === 'tiki');
 input.peakPriceRejections = [{platform: 'tiki', id: fresh.id}, {platform: 'tiki', id: 'absent'}, {platform: 'shopee', id: fresh.id}];
 const staged = {'deal-tiki': {records: [fresh], links: []}};
 const held = mergeSnapshotFeeds({}, input, staged, {'deal-tiki': {status: 'HELD'}}, options);
 assert.deepEqual(held.peakPriceRejections, input.peakPriceRejections);
 const recovered = mergeSnapshotFeeds({}, held, staged, {'deal-tiki': {status: 'PUBLISHED'}}, options);
 assert.deepEqual(recovered.peakPriceRejections, input.peakPriceRejections.slice(1));
});

test('peak-light bounds stalled coupons and price callbacks, aborts work and stops scheduling SKUs', async () => {
 let started = 0, couponSignal;
 const start = performance.now();
 const result = await runPeakLight({budgetMs: 30, concurrency: 4, skus: Array.from({length: 2000}, (_, id) => ({id})),
  scanCoupons: ({signal}) => { couponSignal = signal; return new Promise(() => {}); },
  checkPrice: () => { started++; return new Promise(() => {}); }});
 assert.equal(result.coupons.status, 'HELD');
 assert.equal(started, 4);
 assert.equal(result.prices.length, 4);
 assert.equal(couponSignal.aborted, true);
 assert.ok(performance.now() - start < 1000);
});

test('transport times out even if fetch ignores abort, and a stalled 429 body preserves backoff', async () => {
 const stalled = peakTransport(() => new Promise(() => {}), {budgetMs: 30});
 await assert.rejects(stalled.fetch('https://tiki.vn/api'), /SHIELD_TIMEOUT/);
 assert.deepEqual(failedFeedPlatforms(stalled.failures), ['tiki']);
 const body = new ReadableStream({start() {}});
 const throttled = peakTransport(async () => new Response(body, {status: 429, headers: {'content-type': 'application/json'}}),
  {budgetMs: 30, now: () => now});
 const response = await throttled.fetch('https://api.accesstrade.vn/api');
 assert.equal(response.status, 429);
 assert.equal(throttled.cooldowns['https://api.accesstrade.vn'], now + 60000);
 await assert.rejects(throttled.fetch('https://api.accesstrade.vn/api'), /SHIELD_DEFERRED/);
 void response.body.cancel();
});

test('retained publications activate OPC fallback without a count drop and clear on recovery', async () => workspace(async root => {
 const input = await sample(), before = buildSnapshot(input, options);
 const failures = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const jobs = Object.fromEntries(CLOUD_JOBS.map(job => [job, {status: 'HELD'}]));
 const merged = mergeSnapshotFeeds({}, input, {}, jobs, options), current = buildSnapshot(merged, options);
 assert.deepEqual(snapshotQuality(current), snapshotQuality(before));
 const retainedPlatforms = retainedSnapshotPlatforms(before, current, failures);
 assert.equal(retainedPlatforms.length, 5);
 const buildOptions = {...options, root, input: merged, outputFile: join(root, 'snapshot.json'), routesFile: join(root, 'routes.json'), retainedPlatforms};
 await runBuildSnapshot({...buildOptions, failedPlatforms: failures});
 const shield = await readShield(join(root, 'state/V2-300.status.json'));
 assert.equal(shield.status, 'SHIELD_FALLBACK_ACTIVE');
 const cloud = {jobs: {'peak-sale-shield': {status: shield.status, failed: false}}};
 assert.ok(buildDashboardData({status: cloud, snapshot: current, now}).runs.jobs.some(row => row.status === shield.status));
 await runBuildSnapshot({...buildOptions, failedPlatforms: []});
 assert.equal((await readShield(join(root, 'state/V2-300.status.json'))).SHIELD_FALLBACK_ACTIVE, false);
 assert.deepEqual(retainedSnapshotPlatforms(before, current, []), []);
 assert.deepEqual(retainedSnapshotPlatforms(before, buildSnapshot(merged, {...options, now: now + 80 * 3600000}), failures), []);
}));

test('golden validates source affiliate witnesses, supports the earlier cache format and locks overlapping windows', async () => workspace(async root => {
 const input = await sample(), snapshot = buildSnapshot(input, options);
 await captureGolden(input, snapshot, {...options, root});
 const file = join(root, 'state/snapshots/golden-snapshot.json'), bytes = await readFile(file, 'utf8'), golden = JSON.parse(bytes);
 assert.equal(validGolden(golden, options), true);
 assert.equal(validGolden(golden), false);
 const tampered = structuredClone(golden); tampered.input.links = [];
 assert.equal(validGolden(tampered, options), false);
 const legacy = structuredClone(golden); delete legacy.links;
 assert.equal(validGolden(legacy, options), true);
 const prepared = shieldInput({fixtureOnly: true}, legacy, {...options, failedPlatforms: ['tiki']});
 assert.ok(buildSnapshot(prepared, options).shelves.find(shelf => shelf.id === 'deals').items.some(row => row.platform === 'tiki'));
 // A later overlapping event may never unlock the previous campaign's backup.
 golden.window.start = now - 1; golden.locked = true;
 await writeFile(file, JSON.stringify(golden));
 const locked = await readFile(file, 'utf8');
 await captureGolden(input, snapshot, {...options, root});
 assert.equal(await readFile(file, 'utf8'), locked);
}));

test('current coupon expiry aliases and updated terms remain authoritative during a drop', async () => workspace(async root => {
 const input = await sample();
 await captureGolden(input, buildSnapshot(input, options), {...options, root});
 const golden = await readShield(join(root, 'state/snapshots/golden-snapshot.json'));
 for (const field of ['stop_display_at', 'conservative_time_window']) {
  const fresh = structuredClone(input), keep = fresh.feeds.coupons.records[0], key = keep.platform, expiry = keep.expires_at;
  delete keep.expires_at;
  keep[field] = field === 'conservative_time_window' ? {stop_display_at: expiry} : expiry;
  keep.terms = 'TESTONLY updated coupon conditions';
  fresh.catalog.records = fresh.catalog.records.filter(row => row.platform !== key);
  fresh.feeds.coupons.records = fresh.feeds.coupons.records.filter(row => row === keep || row.platform !== key);
  const before = buildSnapshot(fresh, options).shelves.find(shelf => shelf.id === 'vouchers-' + key).items.find(row => row.id === key + ':' + keep.id);
  assert.equal(before.terms, keep.terms);
  const prepared = shieldInput(fresh, golden, {...options, failedPlatforms: [key]});
  const actual = buildSnapshot(prepared, options).shelves.find(shelf => shelf.id === 'vouchers-' + key).items;
  assert.deepEqual(actual.find(row => row.id === before.id), before);
  assert.equal(new Set(actual.map(row => row.id)).size, actual.length);
 }
}));

test('explicit expiry and stock withdrawal cannot be revived by golden fallback', async () => workspace(async root => {
 const input = await sample();
 await captureGolden(input, buildSnapshot(input, options), {...options, root});
 const golden = await readShield(join(root, 'state/snapshots/golden-snapshot.json'));
 for (const change of [row => { row.expires_at = new Date(now).toISOString(); }, row => { row.stock = 0; }]) {
  const fresh = structuredClone(input), keep = fresh.catalog.records[0], key = keep.platform;
  fresh.catalog.records = [keep, ...fresh.catalog.records.filter(row => row.platform !== key)];
  fresh.feeds.coupons.records = fresh.feeds.coupons.records.filter(row => row.platform !== key);
  change(keep);
  const actual = buildSnapshot(shieldInput(fresh, golden, {...options, failedPlatforms: [key]}), options);
  assert.ok(!actual.shelves.find(shelf => shelf.id === 'deals').items.some(row => row.id === key + ':' + keep.id));
 }
}));

test('explicit coupon expiry aliases cannot revive an elapsed code from golden', async () => workspace(async root => {
 const input = await sample();
 await captureGolden(input, buildSnapshot(input, options), {...options, root});
 const golden = await readShield(join(root, 'state/snapshots/golden-snapshot.json'));
 for (const field of ['stop_display_at', 'conservative_time_window']) {
  const fresh = structuredClone(input), keep = fresh.feeds.coupons.records[0], key = keep.platform;
  fresh.catalog.records = fresh.catalog.records.filter(row => row.platform !== key);
  fresh.feeds.coupons.records = [keep, ...fresh.feeds.coupons.records.filter(row => row.platform !== key)];
  delete keep.expires_at;
  const expiry = new Date(now).toISOString();
  keep[field] = field === 'conservative_time_window' ? {stop_display_at: expiry} : expiry;
  const actual = buildSnapshot(shieldInput(fresh, golden, {...options, failedPlatforms: [key]}), options);
  assert.ok(!actual.shelves.find(shelf => shelf.id === 'vouchers-' + key).items.some(row => row.id === key + ':' + keep.id));
 }
}));

test('scoped AccessTrade failures isolate their merchant; body failure after 200 still holds the source', async () => {
 for (const [url, expected] of [
  ['https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn', ['tiki']],
  ['https://api.accesstrade.vn/v1/datafeeds?domain=cellphones.com.vn', ['cellphones']],
  ['https://api.accesstrade.vn/v1/offers_informations/coupon', ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']]
 ]) {
  const transport = peakTransport(async () => new Response(null, {status: 503}));
  await transport.fetch(url);
  assert.deepEqual(failedFeedPlatforms(transport.failures), expected);
 }
 const transport = peakTransport(async () => new Response(new ReadableStream({
  pull(controller) { controller.error(Error('fixture body timeout')); }
 })));
 const response = await transport.fetch('https://datafeed.accesstrade.me/tiki.vn.csv');
 assert.equal(response.status, 200);
 await assert.rejects(response.text(), /fixture body timeout/);
 assert.deepEqual(peakFailures(transport), ['tiki']);
 assert.equal(transport.successes.size, 0);
 const stalled = peakTransport(async () => new Response(new ReadableStream({start() {}})), {budgetMs: 30});
 const pending = await stalled.fetch('https://tiki.vn/api');
 await assert.rejects(pending.text(), /SHIELD_TIMEOUT/);
 assert.deepEqual(peakFailures(stalled), ['tiki']);
});

test('peak-light schedules coupons before prices and defers duplicate heavy collectors', async () => workspace(async root => {
 const order = [];
 const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => { order.push(job); return {status: 'PUBLISHED'}; }]));
 const result = await runCloudJobs(handlers, {root, peakLight: true, now});
 assert.deepEqual(order, ['coupon-snapshot', 'price-job']);
 for (const job of CLOUD_JOBS.filter(job => !order.includes(job))) assert.equal(result.jobs[job].status, 'DEFERRED');
}));

test('partial coupon capture preserves missing rows and original clocks; a complete scan replaces them', async () => workspace(async root => {
 const captured = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
 const seed = captured.accessTrade.data[0], checked = Date.parse(captured.accessTrade.observed_at);
 const envFile = join(root, 'collector.env'), outputFile = join(root, 'partial.json');
 await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=offline-fixture\n');
 const first = Array.from({length: 50}, (_, i) => ({...seed, id: 'partial-' + i}));
 first[1] = {...couponRows(1)[0], id: 'ordinary-shopee'};
 let requests = 0;
 const result = await runCouponSnapshotJob({fetch: true, peakLight: true, outputFile}, {
  env: {ACCESSTRADE_ENV_FILE: envFile}, now: () => checked,
  fetchImpl: async () => { requests++; return new Response(JSON.stringify({data: first, count: 5000}), {headers: {'content-type': 'application/json'}}); }
 });
 assert.equal(result.status, 'SNAPSHOT_WRITTEN'); assert.equal(requests, 1);
 const fresh = await readShield(outputFile);
 assert.equal(fresh.acquisition.partial, true);
 assert.ok(fresh.data.some(row => row.id === 'ordinary-shopee'));
 const old = {...fresh, observed_at: new Date(checked - 3600000).toISOString(), acquisition: {stop: 'SHORT_PAGE'},
  data: [{...first[0], name: 'old conditions'}, {...seed, id: 'absent-from-first-page', observed_at: new Date(checked - 3600000).toISOString()},
   {...seed, id: 'uses-envelope-clock'}]};
 delete old.data[2].observed_at;
 const jobs = {'coupon-snapshot': {status: 'SNAPSHOT_WRITTEN'}};
 const merged = mergeSnapshotFeeds({}, {couponInput: {snapshots: [old]}}, {'coupon-snapshot': fresh}, jobs, {now: checked});
 const retained = merged.couponInput.snapshots[0];
 assert.equal(retained.data.length, 52);
 assert.deepEqual(retained.data.find(row => row.id === old.data[1].id), old.data[1]);
 assert.equal(retained.data.find(row => row.id === first[0].id).name, first[0].name);
 assert.equal(retained.data.find(row => row.id === 'uses-envelope-clock').observed_at, old.observed_at);
 const recovered = mergeSnapshotFeeds({}, merged, {'coupon-snapshot': {...fresh, acquisition: {stop: 'SHORT_PAGE'}}}, jobs, {now: checked});
 assert.deepEqual(recovered.couponInput.snapshots[0].data, fresh.data);
 await assert.rejects(runCouponSnapshotJob({fetch: true, peakLight: true}, {}), /SEPARATE_OUTPUT_REQUIRED/);
}));
