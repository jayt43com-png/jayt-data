import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {runLive, mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {D1Sim} from '../test/d1-sim.mjs';
import {SNAPSHOT_TABLE, SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';
import {peakWindow, peakLightEnabled, captureGolden, readShield, shieldInput, antiDropMerge,
 peakTransport, failedFeedPlatforms, peakFailures, peakFailedSources, runPeakLight, shieldStatus} from '../lib/peak-sale-shield.mjs';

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
 try { await run(root); } finally { await rm(root, {recursive: true, force: true}); }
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
  const expected = original.shelves.find(shelf => shelf.id === 'vouchers-' + key).items.filter(item => Date.parse(item.expiresAt) > clock);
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

test('peak-light scans coupons and the first 100 SKUs under ten percent of the normal fixture requests', async () => {
 let requests = 0;
 const skus = Array.from({length: 2000}, (_, id) => ({id}));
 const fetch = async () => { requests++; return new Response('{}'); };
 for (const row of skus) await fetch(row.id);
 const normal = requests; requests = 0;
 const started = performance.now();
 const result = await runPeakLight({skus, scanCoupons: () => fetch('coupons'), checkPrice: row => fetch(row.id)});
 assert.equal(result.checked, 100);
 assert.equal(requests, 101);
 assert.ok(requests < normal * .1);
 assert.ok(performance.now() - started < 45000);
 console.log(`peak-light fixture: ${requests}/${normal} requests; ${Math.ceil(performance.now() - started)} ms`);
});

test('live peak-light wiring checks 100 actual Tiki fixture responses and never downloads the full product feed', async () => workspace(async root => {
 const sim = new D1Sim({schema: await readFile(new URL('../schema.sql', import.meta.url), 'utf8') +
  await readFile(new URL('../migrations/v2-279-coupon-votes.sql', import.meta.url), 'utf8')});
 let coupons = 0, products = 0;
 const records = Array.from({length: 2000}, (_, index) => ({id: String(index + 1000), platform: 'tiki',
  affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/offline-fixture-p' + (index + 1000) + '.html')}));
 const rejected = {platform: 'tiki', id: '999', reason: 'OUT_OF_STOCK'};
 const acceptedInput = {catalog: {records}, peakShield: {failedPlatforms: ['tiki']}, peakPriceRejections: [rejected]};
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
  assert.ok(coupons + products < records.length * .1);
  assert.ok(performance.now() - started < 45000);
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

test('live coupon recovery preserves persisted unprobed Shopee/Tiki failures', async () => workspace(async root => {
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
     assert.match(target.pathname, /coupon$/);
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
