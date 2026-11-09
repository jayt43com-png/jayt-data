import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {CLOUD_JOBS, runCloudJobs, runLive, publicationGate, redirectHttp} from '../scripts/cloud-feed-jobs.mjs';
import {runCouponJob} from '../scripts/coupon-job.mjs';
import {runDealJob} from '../scripts/deal-feed-job.mjs';
import {runFeedJob, d1Client} from '../scripts/price-feed-job.mjs';
import {couponRows, dealRows, publisherId, observedAt} from './fixtures/local-delta-sync.mjs';
import {D1Sim} from '../test/d1-sim.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse(observedAt) + 3600000;
const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000268', ['CLOUDFLARE_API_TOKEN_V3']: 'fixture-not-a-secret'};
const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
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

test('truth, honesty and every redirect can independently hold publication', async () => {
 const row = {observed_at: observedAt, product_url: 'https://cellphones.com.vn/fixture.html',
  aff_link: 'https://go.isclix.com/deep_link/' + publisherId + '/6259155740535091857?url=https%3A%2F%2Fcellphones.com.vn%2Ffixture.html'};
 const feed = {records: [row, {...row}], guard: {status: 'AVAILABLE'}, total_rows: 2};
 const pass = await publicationGate(feed, {http: http(true), now});
 assert.equal(pass.redirectChecked, 2);
 await assert.rejects(publicationGate(feed, {http: http(false), now}), /REDIRECT_HELD/);
 await assert.rejects(publicationGate({...feed, guard: {status: 'HELD'}}, {http: http(true), now}), /TRUTH_GUARD_HELD/);
 await assert.rejects(publicationGate({...feed, records: [{...row, fixtureOnly: true}]}, {http: http(true), now}), /HONESTY_GATE_HELD/);
 await assert.rejects(publicationGate(feed, {http: http(true), now: now + 73 * 3600000}), /HONESTY_GATE_HELD/);
});

test('HTML challenge and non-HTML responses are held rather than counted as arrival', async () => {
 const input = {records: [{product_url: 'https://cellphones.com.vn/fixture.html',
  aff_link: 'https://go.isclix.com/deep_link/' + publisherId + '/6259155740535091857?url=https%3A%2F%2Fcellphones.com.vn%2Ffixture.html', observed_at: observedAt}],
  guard: {status: 'AVAILABLE'}, total_rows: 1};
 for (const contentType of ['application/json', 'text/html']) {
  const transport = async url => new URL(url).hostname === 'go.isclix.com'
   ? new Response(null, {status: 302, headers: {location: 'https://cellphones.com.vn/fixture.html?af_siteid=' + publisherId}})
   : new Response('captcha', {headers: {'content-type': contentType}});
  await assert.rejects(publicationGate(input, {http: redirectHttp(transport), now}), /REDIRECT_HELD/);
 }
});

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
    result = await runDealJob({execute: true, domain, pagesOverride: pages(rows)}, {...deps,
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

test('live wiring on simulated forbidden APIs runs seven jobs, holds safely and never leaks the three secrets', async () => workspace(async root => {
 const fakeEnv = {['ACCESSTRADE_API_TOKEN']: 'offline-at-268', CLOUDFLARE_API_TOKEN: 'offline-cf-268', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32)};
 const before = (await readdir('.')).filter(name => name.startsWith('.tmp-cloud-private-'));
 let selects = 0;
 const fetchImpl = async (url, request) => {
  if (new URL(url).hostname === 'api.cloudflare.com') {
   assert.equal(request.headers.Authorization, 'Bearer ' + fakeEnv.CLOUDFLARE_API_TOKEN);
   assert.match(JSON.parse(request.body).sql, /^SELECT /, 'HELD feed must not write real or simulated D1');
   selects++;
   return new Response(JSON.stringify({success: true, result: [{success: true, results: []}]}));
  }
  return new Response('', {status: 403});
 };
 for (let attempt = 1; attempt <= 2; attempt++) {
  const result = await runLive({env: fakeEnv, fetchImpl, root});
  assert.deepEqual(Object.keys(result.jobs), CLOUD_JOBS);
  assert.ok(Object.values(result.jobs).every(job => job.failed && job.consecutiveFailures === attempt));
 }
 assert.equal(selects, 2);
 assert.equal((await readdir(join(root, 'outbox'))).length, 7);
 assert.deepEqual((await readdir('.')).filter(name => name.startsWith('.tmp-cloud-private-')), before);
 for (const file of await readdir(join(root, 'results'))) {
  const text = await readFile(join(root, 'results', file), 'utf8');
  assert.ok(!text.includes(fakeEnv.ACCESSTRADE_API_TOKEN) && !text.includes(fakeEnv.CLOUDFLARE_API_TOKEN));
 }
}));

test('workflow keeps seven jobs on Ubuntu, dispatch, two-hour cron, secrets and always artifacts', async () => {
 const yaml = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(yaml, /cron: '17 \*\/2 \* \* \*'/);
 assert.match(yaml, /workflow_dispatch:/); assert.match(yaml, /runs-on: ubuntu-latest/);
 assert.match(yaml, /cancel-in-progress: false/); assert.match(yaml, /if: always\(\)/);
 assert.deepEqual([...yaml.matchAll(/secrets\.([A-Z_]+)/g)].map(match => match[1]).sort(),
  ['ACCESSTRADE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']);
 assert.match(yaml, /actions\/cache\/restore@v4/); assert.match(yaml, /actions\/cache\/save@v4/);
 assert.match(yaml, /actions\/upload-artifact@v4/);
 assert.ok(!yaml.includes('npm install') && !yaml.includes('git push'));
});
