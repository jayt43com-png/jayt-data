import {unpackPayload} from '../lib/payload-compact.mjs';
import assert from 'node:assert/strict';
import {test, beforeEach} from 'node:test';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {CLOUD_JOBS, runCloudJobs, runLive, publicationGate as strictPublicationGate, redirectHttp, mergeSnapshotFeeds, retainedInput} from '../scripts/cloud-feed-jobs.mjs';
// Existing small writer fixtures isolate their own baseline rules from the cloud feed floor.
const publicationGate = (feed, options) => strictPublicationGate(feed, {minimumRecords: 1, wait: async () => {}, ...options});
// Small writer fixtures isolate their original minima; the live 282/141 source
// contract is exercised without overrides in nguon-hang-contract.test.mjs.
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {compactPayloadBody} from '../lib/payload-compact.mjs';
const compact = snapshot => compactPayloadBody({snapshot}).snapshot;
import {runSnapshotGate} from '../scripts/snapshot-gate.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {couponMultiSample, sampleNow as couponNow} from '../fixtures/coupon-multi.sample.mjs';
import {SNAPSHOT_TABLE, SNAPSHOT_READ, SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';
import {runCouponJob} from '../scripts/coupon-job.mjs';
import {runDealJob} from '../scripts/deal-feed-job.mjs';
import {runFeedJob, d1Client} from '../scripts/price-feed-job.mjs';
import {couponRows, dealRows, publisherId, observedAt} from './fixtures/local-delta-sync.mjs';
import {D1Sim} from '../test/d1-sim.mjs';
process.env.JAYT_REPAIR_WAIT_SCALE = '0'; // offline tests: no real pauses between page-repair passes

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse(observedAt) + 3600000;
// Keep baseline live tests on their fixture day, independently of real sale days.
beforeEach(t => t.mock.timers.enable({apis: ['Date'], now}));
const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000268', ['CLOUDFLARE_API_TOKEN_V3']: 'fixture-not-a-secret'};
const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8') +
 await readFile(new URL('../migrations/v2-279-coupon-votes.sql', import.meta.url), 'utf8');
const pages = rows => [{rows, evidence: {observed_at: observedAt,
 endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false'}}];
async function workspace(run) {
 const dir = await mkdtemp(new URL('../.tmp-cloud-test-', import.meta.url));
 try { await run(dir); } finally { await rm(dir, {recursive: true, force: true}); }
}
const http = pass => ({async get(url) {
 const parsed = new URL(url);
 if (parsed.hostname === 'go.isclix.com') {
  const target = new URL(parsed.searchParams.get('url'));
  if (pass) target.searchParams.set('af_siteid', publisherId);
  return {status: 302, headers: {location: target.href}};
 }
 return {status: 200, page_check: 'URL_REACHED'};
}});

for (const [name, cached, peakLight] of [['absent', undefined, true], ['empty', {}, true], ['null catalog', {catalog: null}, true],
 ['empty catalog', {catalog: {records: []}}, false]]) test(`cold peak start: ${name} -> full collectors, no invented catalog`, async () => workspace(async root => {
 if (cached !== undefined) await writeFile(join(root, 'snapshot-input.json'), JSON.stringify(cached));
 const sim = new D1Sim({schema});
 const domains = new Set();
 try {
  const result = await runLive({root, peakLight,
   env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf', CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
    SALE_CALENDAR_SOURCES: '[]'},
   fetchImpl: async (url, request) => {
    const parsed = new URL(url);
    if (parsed.hostname === 'api.cloudflare.com') return sim.fetch(url, request);
    domains.add(parsed.hostname);
    return new Response('', {status: 403});
   }});
  assert.equal(result.status, 'HELD');
  assert.equal(result.reason, 'CLOUD_NO_ACCEPTED_SNAPSHOT_INPUT');
  assert.ok(domains.has('api.accesstrade.vn'));
  const snapshot = JSON.parse(await readFile(join(root, 'site-snapshot.json'), 'utf8'));
  assert.ok(snapshot.shelves.every(shelf => shelf.items.length === 0));
 } finally { sim.close(); }
}));

test('truth, honesty and every redirect can independently hold publication', async () => {
 const row = {observed_at: observedAt, product_url: 'https://cellphones.com.vn/fixture.html',
  aff_link: 'https://go.isclix.com/deep_link/' + publisherId + '/6259155740535091857?url=https%3A%2F%2Fcellphones.com.vn%2Ffixture.html'};
 const feed = {records: [row, {...row}], guard: {status: 'AVAILABLE'}, total_rows: 2};
 const pass = await publicationGate(feed, {http: http(true), now});
 assert.equal(pass.redirectChecked, 2);
 await assert.rejects(publicationGate(feed, {http: http(false), now}), /REDIRECT_HELD/);
 await assert.rejects(publicationGate(feed, {http: {async get() { return {status: 404}; }}, now}), /REDIRECT_HELD/);
 await assert.rejects(publicationGate({...feed, guard: {status: 'HELD'}}, {http: http(true), now}), /TRUTH_GUARD_HELD/);
 await assert.rejects(publicationGate({...feed, records: [{...row, fixtureOnly: true}]}, {http: http(true), now}), /HONESTY_GATE_HELD/);
 await assert.rejects(publicationGate(feed, {http: http(true), now: now + 73 * 3600000}), /HONESTY_GATE_HELD/);
});

test('HTML challenge and non-HTML responses are held rather than counted as arrival', async () => {
 const input = {records: [{product_url: 'https://cellphones.com.vn/fixture.html',
  aff_link: 'https://go.isclix.com/deep_link/' + publisherId + '/6259155740535091857?url=https%3A%2F%2Fcellphones.com.vn%2Ffixture.html', observed_at: observedAt}],
  guard: {status: 'AVAILABLE'}, total_rows: 1};
 for (const [contentType, body] of [
  ['application/json', '{}'], ...['captcha', 'cf-chl-', 'verify you are human', 'access denied',
   'sign in to continue', 'log in to continue', 'đăng nhập để tiếp tục', '<title>login</title>',
   '<title>đăng nhập</title>'].map(body => ['text/html', body])
 ]) {
  const transport = async url => new URL(url).hostname === 'go.isclix.com'
   ? new Response(null, {status: 302, headers: {location: 'https://cellphones.com.vn/fixture.html?af_siteid=' + publisherId}})
   : new Response(body, {headers: {'content-type': contentType}});
  await assert.rejects(publicationGate(input, {http: redirectHttp(transport), now}), /REDIRECT_HELD/);
 }
});

test('redirect verification is bounded at eight and verifies every link in feed order', async () => {
 let active = 0, peak = 0, calls = 0;
 const records = dealRows(25).map(row => ({...row, observed_at: observedAt}));
 const transport = http(true);
 const gates = await publicationGate({records, guard: {status: 'AVAILABLE'}, total_rows: 25}, {now, http: {async get(...args) {
  active++; peak = Math.max(peak, active); calls++;
  try { await new Promise(resolve => setTimeout(resolve, 1)); return await transport.get(...args); }
  finally { active--; }
 }}});
 assert.equal(peak, 8); assert.equal(active, 0); assert.equal(calls, 50);
 assert.equal(gates.redirectChecked, 25);
 assert.deepEqual(gates.snapshotLinks.map(row => row.aff_link), records.map(row => row.aff_link));
});

test('browser headers and previous-hop Referer reach transport; tracker HTTP 200 stays unverified after three retries', async () => {
 const record = {...dealRows(1)[0], observed_at: observedAt};
 let attempts = 0;
 const tracker = 'https://click.accesstrade.vn/fixture';
 const transport = redirectHttp(async (url, options) => {
  assert.match(options.headers['user-agent'], /Mozilla\/5/);
  assert.match(options.headers.accept, /text\/html/);
  if (new URL(url).hostname === 'go.isclix.com') {
   attempts++; assert.equal(options.headers.referer, 'https://jayt43.com/');
   return new Response(null, {status: 302, headers: {location: tracker}});
  }
  assert.equal(options.headers.referer, record.aff_link);
  return new Response('<html>tracker interstitial</html>', {headers: {'content-type': 'text/html'}});
 });
 const feed = {records: [record], guard: {status: 'AVAILABLE'}, total_rows: 1};
 await assert.rejects(publicationGate(feed, {now, http: transport}), error => {
  assert.equal(error.detail.reason, 'DESTINATION_OR_TRACKING_UNCONFIRMED');
  assert.equal(error.detail.last_step_host, 'click.accesstrade.vn');
  assert.equal(error.detail.attempts, 4); return true;
 });
 assert.equal(attempts, 4);
 let tries = 0;
 const recovered = await publicationGate(feed, {now, http: {async get(url) {
  if (new URL(url).hostname === 'go.isclix.com' && ++tries < 3) return {status: 503};
  return http(true).get(url);
 }}});
 assert.equal(tries, 3); assert.equal(recovered.redirectChecked, 1);
});

test('Shopee rechecks retained rows and still holds empty or below-floor feeds', async () => workspace(async dir => {
 for (const mode of ['partial', 'empty', 'below-floor']) {
  const rows = couponRows(1000);
  for (const row of mode === 'empty' ? rows : rows.slice(0, 1)) row.end_time = '2099/11/10 00:00';
  const sim = new D1Sim({schema}); let gate;
  try {
   const result = await runCouponJob({execute: true, publisherId, previousRows: 1000,
    minFirstRun: mode === 'below-floor' ? 1000 : 1, pagesOverride: pages(rows)}, {
    env, now: () => now, stateDir: join(dir, mode), query: d1Client(env, sim.fetch),
    async beforePublish(feed) { gate = feed; await publicationGate(feed, {now, http: http(true)}); }
   });
   if (mode === 'partial') {
    assert.equal(result.status, 'PUBLISHED'); assert.equal(result.records, 999);
    assert.equal(gate.guard.status, 'AVAILABLE'); assert.equal(gate.guard.removed, 1);
    assert.equal(gate.records.some(row => row.id === '0'), false);
   } else {
    assert.equal(result.status, 'HELD');
    assert.equal(result.reason, mode === 'empty' ? 'AFFILIATE_AND_TRUTH_GUARD' : 'COUPON_FIRST_RUN_TOO_SMALL');
   }
  } finally { sim.close(); }
 }
}));

test('Tiki drops four price mismatches, rechecks the retained guard and enforces the unchanged minimum', async () => workspace(async dir => {
 for (const count of [104, 100]) {
  const rows = dealRows(count).map((row, i) => ({...row, domain: 'tiki.vn', product_id: String(100000 + i),
   aff_link: row.aff_link.replace('6259155740535091857', '4348614231480407268')
    .replace(/cellphones\.com\.vn%2Foffline-fixture-\d+\.html/, 'tiki.vn%2Ffixture-p' + (100000 + i) + '.html%3Fspid%3D201')}));
  const sim = new D1Sim({schema}); let gate;
  try {
   const result = await runDealJob({execute: true, domain: 'tiki.vn', pagesOverride: pages(rows), historyDir: join(dir, 'history')}, {
    env, now: () => now, sourceMedian: 2, stateDir: join(dir, String(count)), query: d1Client(env, sim.fetch),
    fetchImpl: async url => {
     const id = Number(new URL(url).pathname.split('/').pop()), price = id < 100004 ? 500000 : 350000;
     return new Response(JSON.stringify({id, price, current_seller: {product_id: '201', price}, inventory_status: 'available'}),
      {headers: {'content-type': 'application/json', date: new Date(now).toUTCString()}});
    },
    async beforePublish(feed) { gate = feed; await publicationGate(feed, {now, http: http(true)}); }
   });
   assert.equal(result.price_check.held, 4); assert.equal(result.price_check.matched, 26);
   assert.equal(gate.guard.status, 'AVAILABLE'); assert.equal(gate.guard.checked, count - 4);
   assert.equal(gate.guard.removed, 4);
   assert.equal(gate.records.some(row => Number(row.product_id) < 100004), false);
   if (count === 104) {
    assert.equal(result.status, 'PUBLISHED'); assert.equal(result.records, 100);
    assert.equal(sim.db.prepare('SELECT count(*) AS n FROM deal_feed').get().n, 100);
   } else {
    assert.equal(result.status, 'HELD'); assert.equal(result.reason, 'DEAL_FIRST_RUN_TOO_SMALL');
    assert.equal(sim.db.prepare('SELECT count(*) AS n FROM deal_feed').get().n, 0);
   }
  } finally { sim.close(); }
 }
}));

test('Tiki removes a previously published mismatch, retains unseen deals and republishes a revalidated deal', async () => workspace(async dir => {
 const rows = dealRows(4).map((row, i) => ({...row, domain: 'tiki.vn', product_id: String(100000 + i),
  aff_link: row.aff_link.replace('6259155740535091857', '4348614231480407268')
   .replace(/cellphones\.com\.vn%2Foffline-fixture-\d+\.html/, 'tiki.vn%2Ffixture-p' + (100000 + i) + '.html%3Fspid%3D201')}));
 const sim = new D1Sim({schema}); let mismatch = false, block = false;
 const cachePath = join(dir, 'deal-tiki.vn.json');
 const publish = (selected, execute = true) => runDealJob({execute, domain: 'tiki.vn', minFirstRun: 1,
  pagesOverride: pages(selected), historyDir: join(dir, 'history')}, {
  env, now: () => now, sourceMedian: 2, stateDir: dir, query: d1Client(env, sim.fetch),
  fetchImpl: async url => {
   const id = Number(new URL(url).pathname.split('/').pop()), price = mismatch && id === 100002 ? 500000 : 350000;
   return new Response(JSON.stringify({id, price, current_seller: {product_id: '201', price}, inventory_status: 'available'}),
    {headers: {'content-type': 'application/json', date: new Date(now).toUTCString()}});
  },
  async beforePublish(feed) { await publicationGate(feed, {now, http: http(!block)}); }
 });
 const ids = () => sim.db.prepare("SELECT product_id FROM deal_feed WHERE domain = 'tiki.vn' ORDER BY product_id").all().map(row => row.product_id);
 try {
  assert.equal((await publish(rows)).status, 'PUBLISHED');
  const originalCache = await readFile(cachePath, 'utf8');
  sim.db.exec("INSERT INTO deal_feed SELECT 'cellphones.com.vn', product_id, merchant, name, category, price_vnd, listing_price_vnd, discount_rate, campaign, promotion, image, affiliate_url, source_updated_at, observed_at, run_id FROM deal_feed WHERE product_id = '100002'");
  const otherDomain = sim.db.prepare("SELECT * FROM deal_feed WHERE domain = 'cellphones.com.vn'").all();
  mismatch = true;
  assert.equal((await publish(rows.slice(0, 3), false)).status, 'DRY_RUN');
  block = true;
  assert.equal((await publish(rows.slice(0, 3))).status, 'HELD');
  assert.deepEqual(ids(), ['100000', '100001', '100002', '100003']);
  assert.equal(await readFile(cachePath, 'utf8'), originalCache, 'dry and held runs preserve cache');
  block = false;
  const second = await publish(rows.slice(0, 3));
  assert.equal(second.status, 'PUBLISHED'); assert.equal(second.price_check.reasons.TIKI_PRICE_MISMATCH, 1);
  assert.equal(second.removed_records, 1);
  assert.deepEqual(ids(), ['100000', '100001', '100003']);
  assert.deepEqual(sim.db.prepare("SELECT * FROM deal_feed WHERE domain = 'cellphones.com.vn'").all(), otherDomain);
  const cache = JSON.parse(await readFile(cachePath, 'utf8'));
  assert.equal(Object.hasOwn(cache.entries, '100002'), false);
  assert.equal(Object.hasOwn(cache.entries, '100003'), true);
  assert.equal((await publish(rows.slice(0, 3))).status, 'PUBLISHED', 'repeat deletion is safe');
  mismatch = false;
  const restored = await publish(rows.slice(0, 3));
  assert.equal(restored.status, 'PUBLISHED'); assert.equal(restored.changed_records, 1, 'unchanged revalidated deal is republished');
  assert.deepEqual(ids(), ['100000', '100001', '100002', '100003']);
 } finally { sim.close(); }
}));

test('Tiki delete followed by a failed write cannot suppress revalidation on retry', async () => workspace(async dir => {
 const rows = dealRows(4).map((row, i) => ({...row, domain: 'tiki.vn', product_id: String(100000 + i),
  aff_link: row.aff_link.replace('6259155740535091857', '4348614231480407268')
   .replace(/cellphones\.com\.vn%2Foffline-fixture-\d+\.html/, 'tiki.vn%2Ffixture-p' + (100000 + i) + '.html%3Fspid%3D201')}));
 const sim = new D1Sim({schema}); let mismatch = false, fail = false, deletes = 0;
 const cachePath = join(dir, 'deal-tiki.vn.json'), query = d1Client(env, sim.fetch);
 const publish = selected => runDealJob({execute: true, domain: 'tiki.vn', minFirstRun: 1,
  pagesOverride: pages(selected), historyDir: join(dir, 'history')}, {
  env, now: () => now, sourceMedian: 2, stateDir: dir,
  query: async (sql, params) => {
   if (fail && deletes && sql.startsWith('INSERT INTO deal_feed (')) throw Error('D1_REQUEST_FAILED');
   if (sql.startsWith('DELETE FROM deal_feed ')) {
    const cache = JSON.parse(await readFile(cachePath, 'utf8'));
    assert.equal(Object.hasOwn(cache.entries, String(params[1])), false, 'invalidate cache before sending DELETE');
   }
   const result = await query(sql, params);
   if (sql.startsWith('DELETE FROM deal_feed ')) deletes++;
   return result;
  },
  fetchImpl: async url => {
   const id = Number(new URL(url).pathname.split('/').pop()), price = mismatch && id === 100002 ? 500000 : 350000;
   return new Response(JSON.stringify({id, price, current_seller: {product_id: '201', price}, inventory_status: 'available'}),
    {headers: {'content-type': 'application/json', date: new Date(now).toUTCString()}});
  },
  async beforePublish(feed) { await publicationGate(feed, {now, http: http(true)}); }
 });
 try {
  assert.equal((await publish(rows)).status, 'PUBLISHED');
  const original = JSON.parse(await readFile(cachePath, 'utf8'));
  const changed = structuredClone(rows.slice(0, 3)); changed[0].name += ' updated';
  mismatch = true; fail = true;
  const held = await publish(changed);
  assert.equal(held.reason, 'D1_REQUEST_FAILED'); assert.equal(deletes, 1);
  assert.equal(sim.db.prepare("SELECT count(*) n FROM deal_feed WHERE product_id = '100002'").get().n, 0);
  const invalidated = JSON.parse(await readFile(cachePath, 'utf8'));
  assert.equal(Object.hasOwn(invalidated.entries, '100002'), false, 'deleted deal must leave cache even if a later query fails');
  const expected = structuredClone(original); delete expected.entries['100002'];
  assert.deepEqual(invalidated, expected, 'failed publication must not advance other hashes or baselines');
  mismatch = false; fail = false;
  const restored = await publish(rows.slice(0, 3));
  assert.equal(restored.status, 'PUBLISHED'); assert.equal(restored.changed_records, 1);
  assert.equal(sim.db.prepare("SELECT count(*) n FROM deal_feed WHERE product_id = '100002'").get().n, 1);
  assert.equal(sim.db.prepare("SELECT count(*) n FROM deal_feed WHERE product_id = '100003'").get().n, 1, 'unseen deal remains');
 } finally { sim.close(); }
}));

test('CellphoneS cloud redirect failure is LOCAL_ONLY with no database writes and still alerts', async () => workspace(async dir => {
 let queries = 0;
 const result = await runDealJob({execute: true, domain: 'cellphones.com.vn', pagesOverride: pages(dealRows(10)), historyDir: join(dir, 'history')}, {
  now: () => now, env, query: async () => { queries++; throw Error('MUST_NOT_WRITE'); },
  async beforePublish(feed) { await publicationGate(feed, {now, http: http(false)}); }
 });
 assert.equal(result.status, 'LOCAL_ONLY'); assert.equal(result.writes, 0); assert.equal(queries, 0);
 assert.equal(result.detail.attempts, 4);
 const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => job === 'deal-cellphones' ? result : {status: 'READY_OFFLINE'}]));
 await runCloudJobs(handlers, {root: dir, now});
 const second = await runCloudJobs(handlers, {root: dir, now});
 assert.deepEqual(second.jobs['deal-cellphones'], {status: 'LOCAL_ONLY', consecutiveFailures: 2, failed: true});
 assert.deepEqual(await readdir(join(dir, 'outbox')), ['deal-cellphones.json']);
}));

test('four existing writers reach the gate; failure makes zero mutations; passing fixtures use SQLite', async () => workspace(async dir => {
 const spidsFile = join(dir, 'spids.json');
 await writeFile(spidsFile, '["201","202"]');
 for (const pass of [false, true]) for (const job of CLOUD_JOBS.slice(0, 4)) {
  const sim = new D1Sim({schema}); let gateCalls = 0;
  const query = d1Client(env, sim.fetch, {sleep: async () => {}});
  const deps = {env, now: () => now, query, stateDir: join(dir, job + pass),
   async beforePublish(feed) {
    gateCalls++;
    if (!pass) throw Error('CLOUD_TRUTH_GUARD_HELD');
    await publicationGate(feed, {now, http: http(true)});
   }};
  let result;
  try {
   if (job === 'coupon-shopee') result = await runCouponJob({execute: true, publisherId, previousRows: 1000, pagesOverride: pages(couponRows(1000))}, deps);
   else if (job === 'price-job') result = await runFeedJob({execute: true, spidsFile,
    feedFile: new URL('../test/fixtures/price-feed.csv', import.meta.url), lastModified: observedAt, previousRows: 6}, deps);
   else {
    const domain = job === 'deal-tiki' ? 'tiki.vn' : 'cellphones.com.vn';
    const rows = dealRows(job === 'deal-tiki' ? 100 : 10).map((row, i) => ({...row, domain,
     product_id: String(100000 + i), aff_link: row.aff_link.replace('6259155740535091857', domain === 'tiki.vn' ? '4348614231480407268' : '6259155740535091857')
      .replace(/cellphones\.com\.vn%2Foffline-fixture-\d+\.html/, domain === 'tiki.vn' ? 'tiki.vn%2Ffixture-p' + (100000 + i) + '.html%3Fspid%3D201' : 'cellphones.com.vn%2Ffixture-' + i + '.html')}));
    result = await runDealJob({execute: true, domain, pagesOverride: pages(rows)}, {...deps, sourceMedian: 2,
     fetchImpl: async url => new Response(JSON.stringify({id: Number(new URL(url).pathname.split('/').pop()), price: 350000,
      current_seller: {product_id: '201', price: 350000}, inventory_status: 'available'}),
     {headers: {'content-type': 'application/json', date: new Date(now).toUTCString()}})});
   }
   assert.equal(gateCalls, 1, job + ': gate must actually run');
   assert.equal(result.status, pass ? 'PUBLISHED' : 'HELD', job + ': ' + result.reason);
   assert.equal(sim.metrics.rows_written > 0, pass, job + ': real local SQLite writes');
  } finally { sim.close(); }
 }
}));

test('job log retains removed counts and fixed reasons without exposing raw source errors', async () => workspace(async root => {
 const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () =>
  job === 'coupon-shopee' ? {status: 'PUBLISHED', guard: {removed: 3}} :
  job === 'deal-tiki' ? {status: 'PUBLISHED', price_check: {held: 4}} :
  job === 'deal-cellphones' ? {status: 'LOCAL_ONLY', reason: 'DESTINATION_OR_TRACKING_UNCONFIRMED'} :
  {status: 'HELD', reason: 'raw source error with fixture secret'}]));
 await runCloudJobs(handlers, {root, now});
 const log = await readFile(join(root, 'jobs.log'), 'utf8');
 const rows = log.trim().split('\n').map(JSON.parse);
 assert.equal(rows.find(row => row.job === 'coupon-shopee').removed, 3);
 assert.equal(rows.find(row => row.job === 'deal-tiki').removed, 4);
 assert.equal(rows.find(row => row.job === 'deal-cellphones').reason, 'DESTINATION_OR_TRACKING_UNCONFIRMED');
 assert.ok(!log.includes('fixture secret'));
}));

test('restart restores failure streak, second failure creates outbox, success resets only that job', async () => workspace(async root => {
 let healthy = false;
 const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => {
  if (job === 'coupon-shopee' && !healthy) throw Error('exception containing fixture secret');
  return {status: job === 'coupon-snapshot' ? 'SNAPSHOT_WRITTEN' : 'READY_OFFLINE'};
 }]));
 const first = await runCloudJobs(handlers, {root, now});
 assert.deepEqual(Object.keys(first.jobs), CLOUD_JOBS);
 assert.equal(first.jobs['coupon-shopee'].consecutiveFailures, 1);
 assert.deepEqual(await readdir(join(root, 'outbox')), []);
 const second = await runCloudJobs(handlers, {root, now});
 assert.equal(second.jobs['coupon-shopee'].consecutiveFailures, 2);
 assert.deepEqual(await readdir(join(root, 'outbox')), ['coupon-shopee.json']);
 healthy = true;
 const third = await runCloudJobs(handlers, {root, now});
 assert.equal(third.jobs['coupon-shopee'].consecutiveFailures, 0);
 assert.equal(third.status, 'READY');
 assert.ok(!(await readFile(join(root, 'jobs.log'), 'utf8')).includes('fixture secret'));
}));

test('known missing venue source resets failure streak without hiding real venue errors', async () => workspace(async root => {
 let venue = {status: 'HELD'};
 const handlers = Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => job === 'venue-source' ? venue : {status: 'READY_OFFLINE'}]));
 await runCloudJobs(handlers, {root, now});
 venue = {status: 'NEEDS_DATA', reason: 'VENUE_SOURCE_MISSING', publication: 'HELD', writes: 0};
 for (let i = 0; i < 2; i++) {
  const result = await runCloudJobs(handlers, {root, now});
  assert.equal(result.status, 'READY');
  assert.deepEqual(result.jobs['venue-source'], {status: 'NEEDS_DATA', consecutiveFailures: 0, failed: false});
  assert.deepEqual(await readdir(join(root, 'outbox')), []);
 }
 venue = {status: 'NEEDS_DATA', reason: 'INVALID_SOURCE'};
 await runCloudJobs(handlers, {root, now});
 const failed = await runCloudJobs(handlers, {root, now});
 assert.equal(failed.status, 'HELD');
 assert.equal(failed.jobs['venue-source'].consecutiveFailures, 2);
 assert.deepEqual(await readdir(join(root, 'outbox')), ['venue-source.json']);
}));

test('live price discovery includes new and HELD enabled products and excludes disabled ones', async () => workspace(async root => {
 const sim = new D1Sim({schema});
 try {
  const spidsFile = join(root, 'seed-spids.json');
  await writeFile(spidsFile, '["202"]');
  const seeded = await runFeedJob({execute: true, spidsFile,
   feedFile: new URL('../test/fixtures/price-feed.csv', import.meta.url), lastModified: observedAt, previousRows: 6},
  {env, now: () => now, query: d1Client(env, sim.fetch)});
  assert.equal(seeded.status, 'PUBLISHED');
  sim.db.exec("UPDATE prices SET status = 'HELD', reason = 'FIXTURE_REFRESH_FAILED', price_vnd = NULL, listing_price_vnd = NULL");
  for (const [id, spid, enabled] of [['101', '201', 1], ['102', '202', 1], ['104', '204', 0]]) {
   sim.db.prepare('INSERT INTO tiki_products (product_id, spid, baseline, enabled) VALUES (?, ?, ?, ?)').run(id, spid, '{}', enabled);
  }
  const csv = await readFile(new URL('../test/fixtures/price-feed.csv', import.meta.url), 'utf8');
  const run = () => runLive({root, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf', CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID, SALE_CALENDAR_SOURCES: '[]'},
   fetchImpl: async (url, request) => {
    const parsed = new URL(url);
    if (parsed.hostname === 'api.cloudflare.com') return sim.fetch(url, request);
    if (parsed.hostname === 'datafeed.accesstrade.me') return new Response(csv, {headers: {'last-modified': new Date(now).toUTCString()}});
    return new Response('', {status: 403});
   }});
  const result = await run();
  assert.equal(result.jobs['price-job'].status, 'PUBLISHED', await readFile(join(root, 'results/price-job.json'), 'utf8'));
  assert.equal(sim.db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name = 'site_snapshot_current'").get().count, 0,
   'price-only success must never create or replace a public snapshot');
  assert.deepEqual(sim.db.prepare("SELECT spid, status FROM prices ORDER BY spid").all().map(row => ({...row})),
   ['201', '202', '203', '206'].map(spid => ({spid, status: 'PUBLISHED'})));
  assert.equal(sim.db.prepare("SELECT price_vnd FROM prices WHERE spid = '201'").get().price_vnd, 95000);
  assert.equal(sim.db.prepare("SELECT price_vnd FROM prices WHERE spid = '202'").get().price_vnd, 180000);
  sim.db.exec(SNAPSHOT_TABLE);
  const previous = JSON.stringify({fixtureOnly: true, snapshot: {shelves: [{items: [{id: 'TESTONLY-previous'}]}]}, routes: [{goPath: '/go/snapshot-TESTONLY-old'}]});
  sim.db.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), previous);
  await run();
  assert.equal(sim.db.prepare(SNAPSHOT_READ).get().payload, previous, 'price-only retry must preserve the last publication byte for byte');
 } finally { sim.close(); }
}));

test('partial publication retains held feed records, timestamps and matching registry across restart', async () => {
 const previous = await snapshotSample(), before = buildSnapshot(previous, {now: snapshotNow, allowFixtures: true});
 const jobs = Object.fromEntries(CLOUD_JOBS.map(job => [job, {status: 'HELD'}]));
 jobs['price-job'].status = 'PUBLISHED';
 const failedStage = {'deal-tiki': {records: [], links: []}, 'coupon-shopee': {records: [], links: []}};
 let input = mergeSnapshotFeeds({}, previous, failedStage, jobs);
 assert.deepEqual(buildSnapshot(input, {now: snapshotNow, allowFixtures: true}), before);
 const fresh = previous.catalog.records.filter(row => row.platform === 'cellphones').slice(0, 1).map(row => ({...row, id: 'TESTONLY-new-cellphones'}));
 const staged = {'deal-cellphones': {records: fresh, links: previous.links.filter(link => link.platform === 'cellphones')}};
 jobs['deal-cellphones'].status = 'PUBLISHED';
 input = mergeSnapshotFeeds({}, JSON.parse(JSON.stringify(input)), staged, jobs);
 const next = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 assert.ok(next.shelves[0].items.some(item => item.id === 'cellphones:TESTONLY-new-cellphones'));
 assert.deepEqual(next.shelves.find(s => s.id === 'vouchers-shopee'), before.shelves.find(s => s.id === 'vouchers-shopee'));
 const tiki = before.shelves[0].items.filter(item => item.platform === 'tiki');
 assert.ok(tiki.length);
 assert.deepEqual(next.shelves[0].items.filter(item => item.platform === 'tiki').map(({rank, ...item}) => item), tiki.map(({rank, ...item}) => item));
 for (const item of tiki) assert.deepEqual(input.links.find(link => link.goPath === item.goPath), JSON.parse(JSON.stringify(previous.links.find(link => link.goPath === item.goPath))));
 assert.ok(buildSnapshot(input, {now: snapshotNow + 80 * 3600000, allowFixtures: true}).shelves.every(s => !s.items.length));
});

test('coupon snapshot publication replaces only its source and retains multi-platform vouchers across restart', async () => {
 const sample = couponMultiSample();
 const captures = sample.snapshots.map(capture => ({...capture, data: capture.data.slice(0, 1)}));
 const old = {...captures[0], endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false'};
 delete old.merchant;
 const fresh = structuredClone(old);
 fresh.data[0].id = 'TESTONLY_fresh';
 fresh.data[0].coupons[0].coupon_code = 'TESTONLY_FRESH';
 const jobs = {'coupon-snapshot': {status: 'SNAPSHOT_WRITTEN'}};
 for (const shape of ['snapshots', 'accessTrade', 'couponSnapshot']) {
  const previous = {fixtureOnly: true, links: [], couponInput: {fixtureOnly: true,
   snapshots: captures.slice(1), lazAffiliateCsv: sample.lazAffiliateCsv}};
  if (shape === 'snapshots') previous.couponInput.snapshots.push(old);
  if (shape === 'accessTrade') {
   previous.couponInput.accessTrade = old;
   delete previous.couponInput.snapshots;
  }
  if (shape === 'couponSnapshot') previous.couponSnapshot = old;
  const original = structuredClone(previous), staged = {'coupon-snapshot': fresh};
  const next = mergeSnapshotFeeds({}, previous, staged, jobs, {now: couponNow});
  assert.deepEqual(previous, original, shape + ': previous input is immutable');
  assert.deepEqual(staged['coupon-snapshot'], fresh);
  assert.equal(next.couponInput.lazAffiliateCsv, sample.lazAffiliateCsv);
  assert.equal(next.couponInput.snapshots.filter(capture => capture.endpoint === fresh.endpoint).length, 1);
  assert.deepEqual(next.couponInput.snapshots.at(-1), fresh);
  assert.equal(next.couponInput.accessTrade, undefined);
  assert.equal(next.couponSnapshot, undefined);
  const rendered = buildSnapshot(next, {now: couponNow, allowFixtures: true});
  const shopee = rendered.shelves.find(shelf => shelf.id === 'vouchers-shopee').items;
  assert.ok(shopee.some(item => item.code === 'TESTONLY_FRESH'));
  assert.ok(!shopee.some(item => item.code === old.data[0].coupons[0].coupon_code));
  for (const capture of shape === 'accessTrade' ? [] : captures.slice(1)) {
   assert.ok(rendered.shelves.find(shelf => shelf.id === 'vouchers-' + capture.merchant).items
    .some(item => item.code === capture.data[0].coupons[0].coupon_code), capture.merchant);
   assert.deepEqual(next.couponInput.snapshots.find(item => item.endpoint === capture.endpoint), capture);
  }
  const restart = JSON.parse(JSON.stringify(next));
  // The inbox still holds the pre-publication capture with the same timestamp.
  const base = {couponInput: {fixtureOnly: true, snapshots: [...captures.slice(1), old], lazAffiliateCsv: sample.lazAffiliateCsv}};
  const held = mergeSnapshotFeeds(base, restart, {'coupon-snapshot': {...fresh, data: []}},
   {'coupon-snapshot': {status: 'HELD'}}, {now: couponNow});
  assert.deepEqual(held.couponInput.snapshots.find(capture => capture.endpoint === fresh.endpoint), fresh);
  assert.ok(buildSnapshot(held, {now: couponNow, allowFixtures: true}).shelves
   .find(shelf => shelf.id === 'vouchers-shopee').items.some(item => item.code === 'TESTONLY_FRESH'));
  assert.deepEqual(mergeSnapshotFeeds(base, JSON.parse(JSON.stringify(held)), {},
   {'coupon-snapshot': {status: 'HELD'}}, {now: couponNow}).couponInput, held.couponInput);
  const cleared = mergeSnapshotFeeds({}, restart, {'coupon-snapshot': {...fresh, data: []}}, jobs, {now: couponNow});
  assert.equal(cleared.couponInput.snapshots.at(-1).data.length, 0);
  assert.deepEqual(cleared.couponInput.snapshots.slice(0, -1), next.couponInput.snapshots.slice(0, -1));
  assert.equal(cleared.couponInput.lazAffiliateCsv, sample.lazAffiliateCsv);
 }
});

test('coupon inbox refreshes valid sources and retains absent, invalid and newer captures independently', () => {
 const sample = couponMultiSample();
 const captures = sample.snapshots.map(capture => ({...capture, data: capture.data.slice(0, 1)}));
 const previous = {fixtureOnly: true, couponInput: {fixtureOnly: true, snapshots: captures, lazAffiliateCsv: sample.lazAffiliateCsv}};
 const valid = structuredClone(captures[0]);
 valid.observed_at = new Date(Date.parse(valid.observed_at) + 1).toISOString();
 valid.data[0].coupons[0].coupon_code = 'TESTONLY_REFRESHED';
 const invalid = {...captures[1], success: false, data: []};
 const stale = {...captures[2], observed_at: '2026-11-08T08:00:00Z', data: []};
 const base = {couponInput: {fixtureOnly: true, snapshots: [valid, invalid, stale], lazAffiliateCsv: 'invalid'}};
 const original = structuredClone({base, previous});
 const jobs = {'coupon-snapshot': {status: 'HELD'}};
 const next = mergeSnapshotFeeds(base, previous, {}, jobs, {now: couponNow});
 assert.deepEqual(next.couponInput.snapshots, [valid, ...captures.slice(1)]);
 assert.equal(next.couponInput.lazAffiliateCsv, sample.lazAffiliateCsv);
 const alias = mergeSnapshotFeeds({couponInput: {fixtureOnly: true, accessTrade: valid}}, previous, {}, jobs, {now: couponNow});
 assert.deepEqual(alias.couponInput.snapshots, next.couponInput.snapshots);
 assert.deepEqual({base, previous}, original);
 const newerEmpty = {...valid, observed_at: new Date(Date.parse(valid.observed_at) + 1).toISOString(), data: []};
 const empty = mergeSnapshotFeeds({couponInput: {snapshots: [newerEmpty]}}, next, {}, jobs, {now: couponNow});
 assert.deepEqual(empty.couponInput.snapshots, [newerEmpty, ...captures.slice(1)]);
});

test('every file-backed source refreshes after first publication while failed sources keep their own data', async () => {
 const previous = await snapshotSample(), fresh = structuredClone(previous);
 const jobs = Object.fromEntries(CLOUD_JOBS.map(job => [job, {status: 'HELD'}]));
 fresh.books.publication = 'HELD_REDIRECT_NOT_CHECKED';
 fresh.entertainment.publication = 'HELD_REDIRECT_NOT_CHECKED';
 fresh.feeds.publication = 'HELD_REDIRECT_NOT_CHECKED';
 for (const row of fresh.books.records) row.title = 'TESTONLY new book';
 for (const row of fresh.entertainment.films) row.title = 'TESTONLY new film';
 for (const row of fresh.entertainment.events) row.title = 'TESTONLY new event';
 for (const row of fresh.venues.records) row.title = 'TESTONLY new place';
 for (const row of fresh.quickPicks.records) row.title = 'TESTONLY new pick';
 for (const row of fresh.feeds.records) row.title = 'TESTONLY new coffee';
 for (const row of fresh.saleCalendar.records) row.title = 'TESTONLY new 11.11';
 for (const row of fresh.saleCalendar.studio.events) row.title = 'TESTONLY new 11.11';
 const next = mergeSnapshotFeeds(fresh, previous, {}, jobs, {now: snapshotNow});
 const snapshot = buildSnapshot(next, {now: snapshotNow, allowFixtures: true});
 for (const [id, title] of Object.entries({books: 'TESTONLY new book', 'danang-cinemas': 'TESTONLY new film',
  'danang-events': 'TESTONLY new event', 'danang-places': 'TESTONLY new place', 'quick-picks': 'TESTONLY new pick',
  'danang-coffee': 'TESTONLY new coffee', countdown11: 'TESTONLY new 11.11'})) {
  assert.ok(snapshot.shelves.find(s => s.id === id).items.some(item => item.title === title), id);
 }
 const failed = structuredClone(fresh);
 failed.books = {status: 'HELD', records: []};
 failed.entertainment.events = {status: 'ERROR', records: []};
 failed.venues = {records: 'broken'};
 failed.saleCalendar = {records: []};
 failed.quickPicks = null;
 failed.links = fresh.links.map(link => ({...link, aff_link: 'https://invalid.test/TESTONLY'}));
 const retained = mergeSnapshotFeeds(failed, previous, {}, jobs, {now: snapshotNow});
 for (const key of ['books', 'venues', 'saleCalendar', 'quickPicks']) assert.deepEqual(retained[key], previous[key], key);
 assert.deepEqual(retained.entertainment.events, previous.entertainment.events);
 assert.deepEqual(retained.entertainment.films, fresh.entertainment.films);
 assert.deepEqual(retained.links, previous.links);
 const badSale = structuredClone(fresh);
 badSale.saleCalendar.records.find(row => row.status === 'verified').evidence = null;
 assert.deepEqual(mergeSnapshotFeeds(badSale, previous, {}, jobs, {now: snapshotNow}).saleCalendar, previous.saleCalendar);
 assert.deepEqual(previous, await snapshotSample(), 'merge must not mutate the previous publication');
 assert.ok(buildSnapshot(retained, {now: snapshotNow + 80 * 3600000, allowFixtures: true}).shelves.every(s => !s.items.length));
 const cleared = mergeSnapshotFeeds({books: {records: []}, entertainment: {events: []}}, next, {}, jobs);
 assert.deepEqual(cleared.books.records, []);
 assert.deepEqual(cleared.entertainment.events, []);
 assert.deepEqual(cleared.entertainment.films, fresh.entertainment.films);
});

test('live selector with published reference rows and no eligible deals needs data', async () => workspace(async root => {
 const catalogSchema = await readFile(new URL('../migrations/v2-49-pdp-and-indexes.sql', import.meta.url), 'utf8');
 const sim = new D1Sim({schema: schema + catalogSchema, limits: {restSingleEnvelope: false}});
 try {
  const updated = new Date().toISOString().slice(0, 10).split('-').reverse().join('-');
  const rows = dealRows(20).map(row => ({...row, discount: row.price, update_time: updated}));
  const result = await runLive({root, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf', CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID},
   fetchImpl: async (url, request) => {
    const parsed = new URL(url);
    if (parsed.hostname === 'api.cloudflare.com') return sim.fetch(url, request);
    if (parsed.hostname === 'api.accesstrade.vn' && parsed.searchParams.get('domain') === 'cellphones.com.vn') return new Response(JSON.stringify({data: rows}), {headers: {'content-type': 'application/json'}});
    if (parsed.hostname === 'go.isclix.com') return new Response(null, {status: 302,
     headers: {location: parsed.searchParams.get('url') + '?af_siteid=' + publisherId}});
    if (parsed.hostname === 'cellphones.com.vn') return new Response('<title>Fixture product</title>', {headers: {'content-type': 'text/html'}});
    return new Response('', {status: 403});
   }});
  assert.equal(result.jobs['deal-cellphones'].status, 'PUBLISHED', await readFile(join(root, 'results/deal-cellphones.json'), 'utf8'));
  const stored = JSON.parse(sim.db.prepare('SELECT payload FROM site_snapshot_current WHERE id = 1').get().payload);
  assert.deepEqual(stored.snapshot, compact(JSON.parse(await readFile(join(root, 'site-snapshot.json'), 'utf8'))));
  assert.deepEqual(stored.routes, JSON.parse(await readFile(join(root, 'snapshot-routes.json'), 'utf8')));
  const ranking = JSON.parse(await readFile(join(root, 'deal-ranking.json'), 'utf8'));
  assert.equal(ranking.metrics.inputCount, rows.length);
  assert.equal(ranking.ranking.length, 0);
  assert.equal(result.jobs['deal-selector'].status, 'HELD');
  assert.equal(JSON.parse(await readFile(join(root, 'results/deal-selector.json'), 'utf8')).status, 'NEEDS_DATA');
 } finally { sim.close(); }
}));

test('live feed uses optional Gemini and retains reproducible copy choices without persisting the key', async () => {
 for (const apiKey of ['', 'offline-gemini-275']) await workspace(async root => {
  const catalogSchema = await readFile(new URL('../migrations/v2-49-pdp-and-indexes.sql', import.meta.url), 'utf8');
  const sim = new D1Sim({schema: schema + catalogSchema, limits: {restSingleEnvelope: false}});
  let calls = 0;
  try {
   const updated = new Date().toISOString().slice(0, 10).split('-').reverse().join('-');
   const rows = dealRows(20).map(row => ({...row, update_time: updated}));
   const result = await runLive({root, local: Boolean(apiKey), env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
    CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID, GEMINI_API_KEY: apiKey},
    fetchImpl: async (url, request) => {
     const parsed = new URL(url);
     if (parsed.hostname === 'generativelanguage.googleapis.com') {
      calls++;
      assert.equal(request.headers['x-goog-api-key'], apiKey);
      const prompt = JSON.parse(request.body).contents[0].parts[0].text;
      const alternatives = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
      return new Response(JSON.stringify({candidates: [{content: {parts: [{text: alternatives[0]}]}}]}));
     }
     if (parsed.hostname === 'api.cloudflare.com') return sim.fetch(url, request);
     if (parsed.hostname === 'api.accesstrade.vn' && parsed.searchParams.get('domain') === 'cellphones.com.vn') return new Response(JSON.stringify({data: rows}), {headers: {'content-type': 'application/json'}});
     if (parsed.hostname === 'go.isclix.com') return new Response(null, {status: 302,
      headers: {location: parsed.searchParams.get('url') + '?af_siteid=' + publisherId}});
     if (parsed.hostname === 'cellphones.com.vn') return new Response('<title>Fixture product</title>', {headers: {'content-type': 'text/html'}});
     return new Response('', {status: 403});
    }});
   assert.equal(result.jobs['deal-cellphones'].status, 'PUBLISHED', await readFile(join(root, 'results/deal-cellphones.json'), 'utf8'));
   const redirectCache = JSON.parse(await readFile(join(root, apiKey ? 'redirect-verified-local.json' : 'redirect-verified.json'), 'utf8'));
   assert.equal(Object.keys(redirectCache).length, rows.length);
   const stored = unpackPayload(JSON.parse(sim.db.prepare(SNAPSHOT_READ).get().payload));
   const entries = [...stored.snapshot.copy.tips, ...Object.values(stored.snapshot.copy.blockLeads)];
   assert.ok(entries.length > 0);
   assert.equal(calls > 0, Boolean(apiKey));
   if (apiKey) assert.ok(entries.every(entry => entry.variant === 0));
   const cached = JSON.parse(await readFile(join(root, 'snapshot-input.json'), 'utf8'));
   // The retained input reattaches resolver links, rebuilds price history and reloads images from files to stay under the D1 value limit.
   // 08/12: book reviews (data/review-jayt/sach.json) are re-read from the repo every run, so the D1 row does not carry them either.
   assert.equal(Object.hasOwn(stored.input, 'shopeeLive'), false, 'reload schedule from the source on each run');
   assert.deepEqual(JSON.parse(JSON.stringify({...cached, imageRegistry: undefined, imageHarvest: undefined, imagesFromFiles: true, bookJaytReviews: undefined, shopeeLive: undefined, links: undefined, linksFromResolver: true, catalog: {...cached.catalog, priceObservations: [], records: undefined, batches: undefined, recordsFromResolver: true}})), stored.input);
   // 14/11: the catalog rows are stored once, in resolver.catalog, and re-attached on read.
   assert.equal(retainedInput(stored).catalog.records.length, stored.resolver.catalog.length);
   assert.ok(stored.resolver.links.every(link => cached.links.some(row => row.goPath === link.goPath)));
   assert.deepEqual(compact(buildSnapshot(cached, {now: Date.parse(stored.snapshot.generatedAt)})), stored.snapshot);
   assert.ok(!apiKey || !JSON.stringify(stored).includes(apiKey));
   assert.ok(!apiKey || !(await readFile(join(root, 'jobs.log'), 'utf8')).includes(apiKey));
  } finally { sim.close(); }
 });
});

test('live wiring on simulated forbidden APIs runs all jobs, holds safely and never leaks the three secrets', async () => workspace(async root => {
 const fakeEnv = {['ACCESSTRADE_API_TOKEN']: 'offline-at-268', CLOUDFLARE_API_TOKEN: 'offline-cf-268', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)};
 let selects = 0, metricReads = 0, retainedReads = 0;
 const fetchImpl = async (url, request) => {
  if (new URL(url).hostname === 'api.cloudflare.com') {
   assert.equal(request.headers.Authorization, 'Bearer ' + fakeEnv.CLOUDFLARE_API_TOKEN);
   assert.match(JSON.parse(request.body).sql, /^SELECT /, 'HELD feed must not write real or simulated D1');
   // V2-10562 adds one read-only daily telemetry lookup per feed run.
   if (JSON.parse(request.body).sql.includes('AS retained_records')) retainedReads++;
   else if (JSON.parse(request.body).sql.includes('unknown_link_metrics')) metricReads++;
   else selects++;
   return new Response(JSON.stringify({success: true, result: [{success: true, results: []}]}));
  }
  return new Response('', {status: 403});
 };
 for (let attempt = 1; attempt <= 2; attempt++) {
  const result = await runLive({env: {...fakeEnv, SALE_CALENDAR_SOURCES: '[]'}, fetchImpl, root});
  assert.equal(result.status, 'HELD');
  assert.equal(result.reason, 'CLOUD_NO_ACCEPTED_SNAPSHOT_INPUT');
  const gateOptions = {inputFile: join(root, 'snapshot-input.json'), snapshotFile: join(root, 'site-snapshot.json'), routesFile: join(root, 'snapshot-routes.json')};
  assert.equal((await runSnapshotGate(gateOptions)).schema, 'PASS');
  assert.ok(JSON.parse(await readFile(gateOptions.snapshotFile, 'utf8')).shelves.every(shelf => !shelf.items.length));
  await writeFile(gateOptions.routesFile, '[{}]');
  await assert.rejects(runSnapshotGate(gateOptions), /SNAPSHOT_GATE_FAILED/);
  assert.deepEqual(Object.keys(result.jobs), CLOUD_JOBS);
  assert.ok(Object.entries(result.jobs).filter(([name]) => !['venue-source', 'sale-source'].includes(name)).every(([, job]) => job.failed && job.consecutiveFailures === attempt));
  assert.deepEqual(result.jobs['venue-source'], {status: 'NEEDS_DATA', consecutiveFailures: 0, failed: false});
  assert.deepEqual(result.jobs['sale-source'], {status: 'NEEDS_DATA', consecutiveFailures: 0, failed: false});
  const health = JSON.parse(await readFile(join(root, 'source-health-report.json'), 'utf8'));
  assert.equal(health.metrics_status, 'UNAVAILABLE');
  assert.equal(health.coupons_by_platform.shopee.count, null);
  assert.deepEqual(health.alerts, []);
 }
 assert.equal(selects, 4);
 assert.equal(retainedReads, 2);
 assert.equal(metricReads, 2);
 assert.equal((await readdir(join(root, 'outbox'))).length, 6);
 // Each run owns its private directories; parallel runs cannot affect cleanup.
 const left = (await readdir(root)).filter(name => name.startsWith('.tmp-cloud-private-'));
 assert.deepEqual(left, []);
 for (const file of await readdir(join(root, 'results'))) {
  const text = await readFile(join(root, 'results', file), 'utf8');
  assert.ok(!text.includes(fakeEnv.ACCESSTRADE_API_TOKEN) && !text.includes(fakeEnv.CLOUDFLARE_API_TOKEN));
 }
}));

test('live dispatch with FIXTURES=false and empty sale sources uses checked-in Lazada campaigns and passes the artifact gate', async t => workspace(async root => {
  t.mock.timers.setTime(Date.parse('2026-11-10T09:00:00+07:00'));
 const sim = new D1Sim({schema});
 try {
  const result = await runLive({root, env: {FIXTURES: 'false', SALE_CALENDAR_SOURCES: '',
   ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf', CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID},
   fetchImpl: (url, request) => new URL(url).hostname === 'api.cloudflare.com' ? sim.fetch(url, request) : new Response('', {status: 403})});
  assert.equal(result.jobs['sale-source'].status, 'READY_OFFLINE');
  assert.equal(result.publication, 'PUBLISHED');
  const inputFile = join(root, 'snapshot-input.json'), snapshotFile = join(root, 'site-snapshot.json'), routesFile = join(root, 'snapshot-routes.json');
  assert.equal((await runSnapshotGate({inputFile, snapshotFile, routesFile})).schema, 'PASS');
  const stored = unpackPayload(JSON.parse(sim.db.prepare(SNAPSHOT_READ).get().payload));
  assert.deepEqual(stored.snapshot, compact(JSON.parse(await readFile(snapshotFile, 'utf8'))));
  const calendar = JSON.parse(await readFile(inputFile, 'utf8')).saleCalendar;
  assert.ok(calendar.records.some(row => row.status === 'verified' && /11[.]11/.test(row.title)));
  assert.ok(calendar.records.every(row => row.evidence.source_url === 'https://adsense.lazada.vn/' && row.datePrecision === 'day'));
  assert.equal(stored.snapshot.rolling14DayJourney.length, 14);
  const log = (await readFile(join(root, 'jobs.log'), 'utf8')).trim().split('\n').map(JSON.parse);
  // Jobs now finish concurrently; all jobs must still appear exactly once.
  assert.deepEqual(log.map(row => row.job).sort(), [...CLOUD_JOBS].sort());
  assert.ok(log.every(row => typeof row.status === 'string'));
 } finally { sim.close(); }
}));

test('live cloud schedule fetches configured sale pages, publishes through D1 gates and retains dates on source failure', async () => workspace(async root => {
 const sim = new D1Sim({schema}); let blocked = false, reads = 0;
 const start = new Date(Date.now() + 24 * 3600000).toISOString(), end = new Date(Date.now() + 48 * 3600000).toISOString();
 try {
  const run = () => runLive({root, env: {ACCESSTRADE_API_TOKEN: 'fixture-at', CLOUDFLARE_API_TOKEN: 'fixture-cf',
   CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
   SALE_CALENDAR_SOURCES: JSON.stringify([{platform: 'shopee', url: 'https://shopee.vn/sale-listing'}])},
   fetchImpl: async (url, request) => {
    const host = new URL(url).hostname;
    if (host === 'api.cloudflare.com') return sim.fetch(url, request);
    if (host === 'shopee.vn') {
     reads++;
     return blocked ? new Response('', {status: 403}) : new Response('<script type="application/ld+json">' +
      JSON.stringify({'@type': 'Event', name: 'Sale đã công bố', startDate: start, endDate: end}) + '</script>', {headers: {'content-type': 'text/html'}});
    }
    return new Response('', {status: 403});
   }});
  const first = await run();
  assert.equal(first.jobs['sale-source'].status, 'READY_OFFLINE');
  const accepted = unpackPayload(JSON.parse(sim.db.prepare(SNAPSHOT_READ).get().payload));
  assert.equal(accepted.snapshot.rolling14DayJourney[0].verifiedExpiresAt, start);
  assert.equal(accepted.snapshot.rolling14DayJourney.length, 14);
  blocked = true;
  const failed = await run();
  assert.equal(failed.jobs['sale-source'].status, 'HELD');
  const retained = unpackPayload(JSON.parse(sim.db.prepare(SNAPSHOT_READ).get().payload));
  assert.deepEqual(retained.input.saleCalendar, accepted.input.saleCalendar);
  assert.equal(retained.snapshot.rolling14DayJourney[0].verifiedExpiresAt, start);
  assert.equal(reads, 2);
  assert.deepEqual(retained.input.couponVotes, {events: []}, 'cloud publication reads the real vote table');
  const lastAccepted = sim.db.prepare(SNAPSHOT_READ).get().payload;
  sim.db.exec('DROP TABLE coupon_votes');
  await assert.rejects(run(), /D1_REQUEST_FAILED/);
  assert.equal(sim.db.prepare(SNAPSHOT_READ).get().payload, lastAccepted, 'vote read failure preserves the accepted snapshot');
 } finally { sim.close(); }
}));

test('workflow keeps cloud jobs on Ubuntu, dispatch, hourly cron, optional Gemini secret and always artifacts', async () => {
 const yaml = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 const schedules = [...yaml.matchAll(/cron: '([^']+)'/g)].map(match => match[1]);
 assert.equal(schedules.length, 2);
 const hours = schedules.flatMap(schedule => {
  const [minute, hour, day, month, weekday] = schedule.split(' ');
  assert.deepEqual([minute, day, month, weekday], ['0', '*', '*', '*']);
  const range = /^(?:\*|(\d+)-(\d+))\/(\d+)$/.exec(hour);
  assert.ok(range, 'hourly coverage must use even/odd hour ranges');
  const start = Number(range[1] ?? 0), end = Number(range[2] ?? 23), step = Number(range[3]);
  assert.equal(step, 2);
  return Array.from({length: Math.floor((end - start) / step) + 1}, (_, i) => start + i * step);
 });
 assert.deepEqual(hours.sort((a, b) => a - b), Array.from({length: 24}, (_, hour) => hour),
  'even and odd schedules must cover each UTC hour exactly once');
 assert.match(yaml, /workflow_dispatch:/); assert.match(yaml, /runs-on: ubuntu-latest/);
 const sourceDefault = yaml.match(/vars\.SALE_CALENDAR_SOURCES \|\| '([^']+)'/);
 assert.deepEqual(JSON.parse(sourceDefault[1]), JSON.parse(await readFile('config/sale-calendar-sources.json', 'utf8')));
 assert.match(yaml, /FEED_EVENT: \$\{\{ github.event_name \}\}/);
 assert.match(yaml, /FEED_SCHEDULE: \$\{\{ github.event.schedule \}\}/);
 assert.match(yaml, /cancel-in-progress: false/); assert.match(yaml, /if: always\(\)/);
 assert.deepEqual([...yaml.matchAll(/secrets\.([A-Z_]+)/g)].map(match => match[1]).sort(),
  // The same secret NAMES, also read by manifest check, community-deals job, at-campaigns-promos job, and D1 budget guard (no new secret name).
  ['ACCESSTRADE_API_TOKEN', 'ACCESSTRADE_API_TOKEN', 'ACCESSTRADE_API_TOKEN', 'ACCESSTRADE_API_TOKEN', 'ACCESSTRADE_API_TOKEN', 'ACCESSTRADE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'GEMINI_API_KEY',
   'LAZAFFILIATE_EXPORT_TOKEN', 'LAZAFFILIATE_EXPORT_URL', 'SHOPEE_AFFILIATE_EXPORT_TOKEN', 'SHOPEE_AFFILIATE_EXPORT_URL', 'SHOPEE_OPENAPI_STATUS_URL']);
 assert.match(yaml, /actions\/cache\/restore@v4/); assert.match(yaml, /actions\/cache\/save@v4/);
 assert.match(yaml, /\.\/(?:v2\/jayt-data\/)?\.github\/actions\/nop-artifact/);
 assert.ok(!yaml.includes('npm install') && !yaml.includes('git push'));
 assert.match(yaml, /--snapshot state\/cloud\/site-snapshot\.json --routes state\/cloud\/snapshot-routes\.json/);
 assert.ok(!yaml.includes('build-snapshot.mjs --input state/cloud/snapshot-input.json'));
 assert.ok(yaml.indexOf('node --test tests/copy-engine.test.mjs tests/site-snapshot.test.mjs tests/cloud-feed-jobs.test.mjs') < yaml.indexOf('run: node scripts/cloud-feed-jobs.mjs --live'));
});


const {parseCouponEnvelope, parseCouponRow, couponSourceOutput, SOURCE_MEDIAN_RECORDS} = await import('../scripts/coupon-job.mjs');
const {spawnSync: spawnCouponCli} = await import('node:child_process');
const v211593Fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11593/source.json', import.meta.url), 'utf8'));

for (const [count, status] of [[3770, 'PASS'], [1885, 'PASS'], [1884, 'HELD'], [0, 'HELD'], [undefined, 'HELD'], [-1, 'HELD']]) {
 test(`V2-11593 output-contract nguồn-mã: ${count} bản ghi -> ${status} tại nửa trung vị ${SOURCE_MEDIAN_RECORDS}`, () => {
  const result = couponSourceOutput(count);
  assert.equal(result.status, status);
  assert.equal(result.layer, 'nguon-ma');
  assert.equal(result.median_records, 3770);
  assert.equal(result.minimum_records, 1885);
 });
}

test('V2-11593 output-contract nguồn-mã: đủ số nhưng nguồn lỗi -> HELD', () => {
 assert.equal(couponSourceOutput(3770, {failed: true}).status, 'HELD');
});

test('V2-11593 parser coupon-shopee: đọc cấu trúc cũ và cấu trúc mới (data.items, code, coupon_code phẳng) trả >0 mã hợp lệ', async () => {
 const fixtureNow = Date.parse(v211593Fixture.observed_at);
 const ev = {endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false', observed_at: v211593Fixture.observed_at};
 const classicEnv = parseCouponEnvelope(v211593Fixture.classic);
 assert.equal(classicEnv.rows.length, 2);
 assert.equal(classicEnv.count, 2);
 const nestedEnv = parseCouponEnvelope(v211593Fixture.nestedItems);
 assert.equal(nestedEnv.rows.length, 2);
 assert.equal(nestedEnv.count, 2);

 const parsedClassic = classicEnv.rows.map(r => parseCouponRow(r, ev, publisherId, fixtureNow)).filter(r => r.record).map(r => r.record);
 assert.equal(parsedClassic.length, 2);
 assert.equal(parsedClassic[0].code, 'SHPFIX30K');
 assert.equal(parsedClassic[0].scope, 'toan_san');
 assert.equal(parsedClassic[1].scope, 'shop');

 const parsedNested = nestedEnv.rows.map(r => parseCouponRow(r, ev, publisherId, fixtureNow)).filter(r => r.record).map(r => r.record);
 assert.equal(parsedNested.length, 2);
 assert.deepEqual(parsedNested.map(r => r.code), ['SHPNEW20K', 'SHPFLAT10K']);
 assert.equal(parsedNested[0].discount_value, 20000);
 assert.equal(parsedNested[0].minimum_spend, 99000);
 assert.equal(parsedNested[1].discount_value, 10000);

 // Ca thiếu dữ liệu / quá hạn / sai phạm vi / sai sàn bị loại rõ lý do
 const sample = v211593Fixture.nestedItems.data.items[0];
 assert.equal(parseCouponRow({...sample, coupons: [], coupon_code: undefined}, ev, publisherId, fixtureNow).held, 'MISSING_OR_AMBIGUOUS_CODE');
 assert.equal(parseCouponRow({...sample, end_time: '2026/11/07 00:00'}, ev, publisherId, fixtureNow).held, 'EXPIRED');
 assert.equal(parseCouponRow({...sample, merchant: 'lazada'}, ev, publisherId, fixtureNow).held, 'MERCHANT_MISMATCH');
 assert.equal(parseCouponRow({...sample, coupons: [{code: 'FSV-12345'}], description: 'Áp dụng cho một số shop nhất định'}, ev, publisherId, fixtureNow).held, 'RESTRICTED_SCOPE');

 // Chạy runCouponJob qua fetchImpl offline với cấu trúc data.items trả >0 bản ghi hợp lệ
 const envDir = await mkdtemp(new URL('../.tmp-v211593-parse-', import.meta.url));
 try {
  const envFile = join(envDir, 'fixture.env');
  await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
  const out = await runCouponJob({publisherId, previousRows: 2, envFile}, {
   now: () => fixtureNow,
   waitImpl: async () => {},
   fetchImpl: async () => new Response(JSON.stringify(v211593Fixture.nestedItems), {status: 200, headers: {'content-type': 'application/json'}})
  });
  assert.equal(out.status, 'DRY_RUN');
  assert.equal(out.records, 2);
  assert.equal(out.output_contract.status, 'PASS');
  assert.equal(out.exit_code, 0);
 } finally { await rm(envDir, {recursive: true, force: true}); }
});

for (const [name, status, body, expectedReason] of [
 ['rỗng 0 bản ghi', 200, v211593Fixture.empty, 'COUPON_EMPTY'],
 ['HTTP 403', 403, v211593Fixture.error, 'COUPON_SOURCE_FORBIDDEN_403'],
 ['lỗi API success=false', 200, v211593Fixture.error, 'ENVELOPE_REJECTED'],
 ['đổi cấu trúc lạ', 200, v211593Fixture.changed, 'ENVELOPE_REJECTED'],
 ['JSON hỏng', 200, v211593Fixture.malformed, 'COUPON_SOURCE_JSON_INVALID'],
 ['HTTP 500', 500, v211593Fixture.error, 'API_HTTP_OR_CONTENT_TYPE']
]) {
 test(`V2-11593 output-contract: ${name} -> từ chối ghi đè 0 bản ghi, giữ snapshot cũ, báo LEO_THANG`, async () => workspace(async dir => {
  const envFile = join(dir, 'fixture.env');
  await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
  const prior = {
   feeds: {coupons: {records: [{id: 'shopee-prev-1', platform: 'shopee', merchant: 'shopee', code: 'KEEPOLD', observed_at: v211593Fixture.observed_at}]}},
   links: []
  };
  let d1Calls = 0;
  const result = await runCouponJob({execute: true, publisherId, envFile}, {
   now: () => Date.parse(v211593Fixture.observed_at),
   stateDir: dir,
   env: {},
   waitImpl: async () => {},
   fetchImpl: async () => new Response(typeof body === 'string' ? body : JSON.stringify(body),
    {status, headers: {'content-type': 'application/json'}}),
   query: async () => { d1Calls++; throw Error('MUST_NOT_WRITE_ON_HELD'); }
  });
  assert.equal(result.status, 'HELD');
  assert.equal(result.reason, expectedReason);
  assert.equal(result.records, 0);
  assert.equal(result.writes, 0);
  assert.equal(result.output_contract.status, 'HELD');
  assert.equal(result.output_contract.observed_records, 0);
  assert.equal(result.escalation, 'LEO_THANG');
  assert.equal(result.exit_code, 1);
  if (status === 403) assert.equal(result.http_status, 403);
  assert.equal(d1Calls, 0);
  const merged = mergeSnapshotFeeds({}, prior, {}, {'coupon-shopee': result}, {now: Date.parse(v211593Fixture.observed_at)});
  assert.deepEqual(merged.feeds.coupons.records, prior.feeds.coupons.records);
 }));
}

test('V2-11593 output-contract: dưới 50% trung vị 3770 -> HELD trước khi ghi D1 và giữ snapshot cũ', async () => workspace(async dir => {
 const fixtureNow = Date.parse(v211593Fixture.observed_at);
 let d1Calls = 0;
 const result = await runCouponJob({execute: true, publisherId, previousRows: 2, sourceMedian: 3770,
  pagesOverride: [{rows: v211593Fixture.classic.data.data, evidence: {endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false', observed_at: v211593Fixture.observed_at}}]}, {
  now: () => fixtureNow, stateDir: dir, env: {},
  query: async () => { d1Calls++; throw Error('MUST_NOT_WRITE_ON_HELD'); }
 });
 assert.equal(result.status, 'HELD');
 assert.equal(result.reason, 'COUPON_OUTPUT_CONTRACT_BELOW_HALF');
 assert.equal(result.output_contract.status, 'HELD');
 assert.equal(result.output_contract.observed_records, 2);
 assert.equal(result.output_contract.minimum_records, 1885);
 assert.equal(result.escalation, 'LEO_THANG');
 assert.equal(result.exit_code, 1);
 assert.equal(d1Calls, 0);
}));

test('V2-11593 CLI offline: fixture rỗng -> exit 1 + LEO_THANG; fixture cấu trúc mới -> exit 0 + >0 mã', async () => workspace(async dir => {
 const emptyFile = join(dir, 'empty.json');
 await writeFile(emptyFile, JSON.stringify(v211593Fixture.empty));
 const emptyRun = spawnCouponCli(process.execPath, ['scripts/coupon-job.mjs', '--publisher-id', publisherId, '--previous-rows', '2', '--dry-run', '--feed-file', emptyFile], {encoding: 'utf8', timeout: 15000});
 assert.equal(emptyRun.status, 1);
 assert.match(emptyRun.stderr, /LEO_THANG COUPON_EMPTY/);
 const emptyJson = JSON.parse(emptyRun.stdout);
 assert.equal(emptyJson.status, 'HELD');
 assert.equal(emptyJson.output_contract.status, 'HELD');

 const validFile = join(dir, 'valid.json');
 const freshNested = structuredClone(v211593Fixture.nestedItems);
 delete freshNested.observed_at;
 for (const item of freshNested.data.items) {
  delete item.observed_at;
  item.end_time = '2038/01/18 00:00';
 }
 await writeFile(validFile, JSON.stringify(freshNested));
 const okRun = spawnCouponCli(process.execPath, ['scripts/coupon-job.mjs', '--publisher-id', publisherId, '--previous-rows', '2', '--dry-run', '--feed-file', validFile], {encoding: 'utf8', timeout: 15000});
 assert.equal(okRun.status, 0);
 const okJson = JSON.parse(okRun.stdout);
 assert.equal(okJson.status, 'DRY_RUN');
 assert.equal(okJson.records, 2);
 assert.equal(okJson.output_contract.status, 'PASS');
}));
