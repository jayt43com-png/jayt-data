import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runDeeplinkQueue, readDeeplinkRoutes} from '../scripts/deeplink-queue-job.mjs';
import {buildResolverBundle} from '../scripts/build-snapshot.mjs';
import {createDeeplinkFactory} from '../lib/deeplink-factory.mjs';
import {resolveProduct} from '../lib/link-resolver.mjs';

const now = Date.parse('2026-11-17T05:00:00Z'), day = Math.floor((now + 7 * 3600000) / 86400000);
const url = id => 'https://shopee.vn/product/1/' + id;
const link = (url, campaign = '4751584435713464237') =>
 'https://go.isclix.com/deep_link/7056405346456083290/' + campaign + '?url=' + encodeURIComponent(url);
const success = body => ({status: 200, json: {data: {success_link: body.urls.map(url =>
 ({url_origin: url, aff_link: link(url, body.campaign_id)}))}}});
async function setup(t, rows = [{product_url: url(2)}]) {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-deeplink-queue-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const calls = [], bodies = [];
 const options = {execute: true, env: {JAYT_CLOUD_FEED_ENABLED: 'true'}, rowsToday: 0, now,
  stateFile: join(directory, 'state.json'), routesFile: join(directory, 'routes.json'),
  query: async (sql, params) => {
   calls.push({sql, params});
   return {results: sql.startsWith('SELECT') ? rows : sql.startsWith('UPDATE') ? [{day: '2026-11-17'}] : []};
  }, transport: async body => { bodies.push(body); return success(body); }};
 return {options, calls, bodies, state: async () => JSON.parse(await readFile(options.stateFile, 'utf8')),
  routes: async () => JSON.parse(await readFile(options.routesFile, 'utf8'))};
}

test('queue: valid product -> persisted exact affiliate route and daily state', async t => {
 const f = await setup(t), result = await runDeeplinkQueue(f.options);
 assert.equal(result.created, 1); assert.equal(result.scanned, 1);
 assert.equal((await f.state()).count, 1); assert.equal((await f.routes())[url(2)], link(url(2)));
 assert.match(f.calls.at(-1).sql, /LIMIT 500$/);
 assert.ok(!/WHERE last_checked_at/.test(f.calls.at(-1).sql));
});
test('queue: missing product URL and invalid campaigns -> no API calls', async t => {
 const f = await setup(t, [{}, {product_url: 'https://evil.example/x'}, {product_url: 'http://shopee.vn/product/1/2'},
  {product_url: 'https://shopee.vn/account/name@example.com'}, {product_url: 'https://www.lazada.vn/products/pdp-i2.html'}]);
 assert.equal((await runDeeplinkQueue(f.options)).created, 0);
 assert.equal(f.bodies.length, 0); assert.deepEqual(await f.routes(), {});
});
test('queue: duplicates and PII in pasted slug/query -> one canonical request, no PII stored', async t => {
 const f = await setup(t, [url(2), url(2) + '?email=fixture%40example.com',
  'https://shopee.vn/fixture-name-i.1.2?spid=fixture@example.com#private'].map(product_url => ({product_url})));
 const result = await runDeeplinkQueue(f.options);
 assert.equal(result.created, 1); assert.deepEqual(f.bodies[0].urls, [url(2)]);
 assert.ok(!JSON.stringify([await f.state(), await f.routes(), f.bodies]).includes('example.com'));
});
test('queue: more than 500 rows returned -> only first 500 processed in batches of 50', async t => {
 const f = await setup(t, Array.from({length: 520}, (_, i) => ({product_url: url(i + 1)})));
 const result = await runDeeplinkQueue(f.options);
 assert.equal(result.scanned, 500); assert.equal(result.createdToday, 500);
 assert.equal(f.bodies.flatMap(body => body.urls).length, 500);
 assert.ok(f.bodies.every(body => body.urls.length <= 50)); assert.ok(!(url(520) in await f.routes()));
});
test('state: repeat run -> reuse saved links without issuing again', async t => {
 const f = await setup(t); await runDeeplinkQueue(f.options);
 const result = await runDeeplinkQueue(f.options);
 assert.equal(result.created, 0); assert.equal(result.createdToday, 1); assert.equal(f.bodies.length, 1);
});
test('state: 499 already created -> one new link; next Vietnam day resets allowance', async t => {
 const f = await setup(t, [{product_url: url(2)}, {product_url: url(3)}]);
 await writeFile(f.options.stateFile, JSON.stringify({day, count: 499, done: {}}));
 const first = await runDeeplinkQueue(f.options);
 assert.equal(first.created, 1); assert.equal(first.createdToday, 500); assert.equal(first.held.DAILY_CAP, 1);
 const next = await runDeeplinkQueue({...f.options, now: now + 86400000});
 assert.equal(next.created, 1); assert.equal(next.createdToday, 1);
 assert.equal((await f.routes())[url(2)], link(url(2))); assert.equal((await f.routes())[url(3)], link(url(3)));
});
test('state: damaged JSON or invalid counter -> held without D1 or overwrite', async t => {
 const f = await setup(t);
 for (const text of ['{', JSON.stringify({day, count: -1, done: {}}), JSON.stringify({day, count: 0})]) {
  await writeFile(f.options.stateFile, text);
  assert.equal((await runDeeplinkQueue(f.options)).reason, 'DEEPLINK_STATE_INVALID');
  assert.equal(await readFile(f.options.stateFile, 'utf8'), text);
 }
 assert.equal(f.calls.length, 0); assert.equal(f.bodies.length, 0);
});
test('state: broken route artifact -> hold and retain bytes', async t => {
 const f = await setup(t); await writeFile(f.options.routesFile, '{');
 assert.equal((await runDeeplinkQueue(f.options)).reason, 'DEEPLINK_STATE_INVALID');
 assert.equal(await readFile(f.options.routesFile, 'utf8'), '{'); assert.equal(f.calls.length, 0);
});
test('API: throws after successful batch -> save earlier links and continue later batches', async t => {
 const f = await setup(t, Array.from({length: 120}, (_, i) => ({product_url: url(i + 1)})));
 let batches = 0;
 const result = await runDeeplinkQueue({...f.options, transport: async body => {
  if (++batches === 2) throw Error('private original URL must not escape'); return success(body);
 }});
 assert.equal(result.created, 70); assert.equal(result.held.API_0, 50); assert.equal(batches, 3);
 assert.equal((await f.routes())[url(120)], link(url(120))); assert.ok(!(url(51) in await f.routes()));
});
test('API: 429, malformed result and wrong publisher -> no route; retry can succeed', async t => {
 const f = await setup(t);
 for (const response of [{status: 429}, {status: 200, json: {data: {success_link: {}}}},
  {status: 200, json: {data: {success_link: [{url: url(2), aff_link: link(url(2)).replace('7056405346456083290', '999')}]}}}]) {
  assert.equal((await runDeeplinkQueue({...f.options, transport: async () => response})).created, 0);
  assert.deepEqual(await f.routes(), {});
 }
 assert.equal((await runDeeplinkQueue(f.options)).created, 1);
});
test('API: default transport -> authenticated batch with fixed sub id and canonical URLs only', async t => {
 const f = await setup(t, [{product_url: url(2) + '?email=fixture@example.com'}]);
 let requested = 0;
 const result = await runDeeplinkQueue({...f.options, transport: undefined,
  env: {...f.options.env, ACCESSTRADE_API_TOKEN: 'fixture'}, fetchImpl: async (endpoint, options) => {
   requested++;
   assert.equal(endpoint, 'https://api.accesstrade.vn/v1/product_link/create');
   assert.equal(options.headers.Authorization, 'token fixture'); assert.equal(options.redirect, 'error');
   const body = JSON.parse(options.body);
   assert.deepEqual(body.urls, [url(2)]); assert.equal(body.sub1, 'jayt');
   assert.equal(body.create_shorten_link, false);
   return new Response(JSON.stringify(success(body).json), {status: 200});
  }});
 assert.equal(requested, 1); assert.equal(result.created, 1);
});
test('API: independent approved campaigns -> each batch uses its own campaign', async t => {
 const f = await setup(t, [url(2), 'https://tiki.vn/product-p3.html',
  'https://www.tiktok.com/view/product/4'].map(product_url => ({product_url})));
 assert.equal((await runDeeplinkQueue(f.options)).created, 3);
 assert.deepEqual(new Set(f.bodies.map(body => body.campaign_id)),
  new Set(['4751584435713464237', '4348614231480407268', '6648523843406889655']));
 assert.ok((await readDeeplinkRoutes(f.options)).every(row => row.verified === true));
});
test('budget: exhausted, unknown rows or disabled -> no queue query or issuer call', async t => {
 const f = await setup(t);
 for (const [extra, reason] of [[{rowsToday: 3000000}, 'DAILY_BUDGET'],
  [{rowsToday: NaN}, 'ROWS_UNKNOWN'], [{env: {}}, 'KILL_SWITCH_OFF']]) {
  assert.equal((await runDeeplinkQueue({...f.options, ...extra})).reason, reason);
 }
 assert.equal(f.calls.length, 0); assert.equal(f.bodies.length, 0);
});
test('budget: exact daily boundary permits run; shared reservation denial stops selection', async t => {
 const f = await setup(t);
 assert.equal((await runDeeplinkQueue({...f.options, now: Date.parse('2026-11-17T23:00:00Z'), rowsToday: 2980000})).created, 1);
 let reads = 0;
 const result = await runDeeplinkQueue({...f.options, query: async sql => {
  if (sql.startsWith('SELECT')) reads++; return {results: []};
 }});
 assert.equal(result.reason, 'DAILY_BUDGET'); assert.equal(reads, 0);
});
test('D1: rejected initialization, reservation or selection -> held without leaking error or changing artifacts', async t => {
 for (const stage of ['INSERT', 'UPDATE', 'SELECT']) {
  const f = await setup(t);
  await runDeeplinkQueue(f.options);
  const before = await Promise.all([f.state(), f.routes()]);
  const calls = [];
  const result = await runDeeplinkQueue({...f.options, query: async (sql, params) => {
   calls.push(sql);
   if (sql.startsWith(stage)) throw Error('private pasted URL: ' + url(99) + '?email=fixture@example.com');
   return f.options.query(sql, params);
  }});
  assert.deepEqual(result, {status: 'HELD', reason: 'D1_QUERY_FAILED', scanned: 0, created: 0});
  assert.ok(calls.at(-1).startsWith(stage));
  assert.deepEqual(await Promise.all([f.state(), f.routes()]), before);
  assert.equal(f.bodies.length, 1);
 }
});

for (const stage of ['INSERT', 'UPDATE', 'SELECT']) test(`D1: ${stage} missing, malformed or failed result -> no issuer call or artifact write`, async t => {
 for (const response of [undefined, null, {}, {results: {}}, {success: false, results: [{day: '2026-11-17', product_url: url(2)}]}]) {
  const f = await setup(t), calls = [];
  const result = await runDeeplinkQueue({...f.options, query: async (sql, params) => {
   calls.push(sql);
   return sql.startsWith(stage) ? response : f.options.query(sql, params);
  }});
  assert.equal(result.reason, 'D1_QUERY_FAILED');
  assert.ok(calls.at(-1).startsWith(stage)); assert.equal(f.bodies.length, 0);
  await assert.rejects(readFile(f.options.stateFile), {code: 'ENOENT'});
  await assert.rejects(readFile(f.options.routesFile), {code: 'ENOENT'});
 }
});

test('execution: default dry run or missing configuration -> no side effects', async t => {
 const f = await setup(t);
 assert.equal((await runDeeplinkQueue({...f.options, execute: false})).status, 'DRY_RUN');
 assert.equal((await runDeeplinkQueue({...f.options, query: undefined})).reason, 'D1_CONFIG_REQUIRED');
 assert.equal((await runDeeplinkQueue({...f.options, transport: undefined})).reason, 'ISSUER_CONFIG_REQUIRED');
 assert.equal(f.calls.length, 0); assert.equal(f.bodies.length, 0);
});
test('queue: empty selection -> retain previous routes and count', async t => {
 const f = await setup(t, []);
 await writeFile(f.options.stateFile, JSON.stringify({day, count: 1, done: {[url(9)]: link(url(9))}}));
 await writeFile(f.options.routesFile, JSON.stringify({[url(8)]: link(url(8))}));
 assert.equal((await runDeeplinkQueue(f.options)).created, 0);
 assert.equal((await f.routes())[url(8)], link(url(8))); assert.equal((await f.routes())[url(9)], link(url(9)));
 assert.equal(f.bodies.length, 0);
});
test('wiring: saved route -> build resolver receipt -> exact factory link', async t => {
 const f = await setup(t); await runDeeplinkQueue(f.options);
 const issuedLinks = await readDeeplinkRoutes(f.options);
 const bundle = buildResolverBundle({deeplinks: {issuedLinks}}, {coupons: []}, {now});
 assert.equal(bundle.issuedLinks[0].url, url(2));
 const factory = createDeeplinkFactory({issuedLinks: bundle.issuedLinks, intervalMs: 0});
 assert.equal((await factory.create(url(2))).aff_link, link(url(2)));
 assert.equal((await factory.create(url(3))).status, 'HELD');
 const result = await resolveProduct(url(2), {bundle, now, fixtureOnly: true, fetchImpl: async value => {
  if (value === link(url(2))) return new Response(null, {status: 302, headers: {location: url(2) + '?uls_trackid=fixture'}});
  return new Response('<html><title>Fixture product</title></html>', {headers: {'Content-Type': 'text/html'}});
 }});
 assert.equal(result.entry.aff_link, link(url(2))); assert.equal(result.entry.status, 'verified');
 assert.equal(result.entry.redirect_report.results[0].final_url, url(2) + '?uls_trackid=fixture');
});
test('wiring: persisted wrong publisher or raw destination -> reader excludes both', async t => {
 const f = await setup(t);
 await writeFile(f.options.routesFile, JSON.stringify({[url(2)]: url(2), [url(3)]: link(url(3)).replace('7056405346456083290', '999')}));
 assert.deepEqual(await readDeeplinkRoutes(f.options), []);
});
test('wiring: live feed calls after price observation, merges receipts, caches state across runs', async () => {
 const cloud = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 assert.ok(cloud.indexOf('await runDeeplinkQueue(') > cloud.indexOf('await runUnknownPriceQueue('));
 assert.match(cloud, /runDeeplinkQueue\(\{execute: true, query, env, fetchImpl: rawFetch\}\)/);
 assert.match(cloud, /const issuedLinks = await readDeeplinkRoutes\(\)/);
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.equal(workflow.match(/state\/out\/deeplinks-state\.json/g)?.length, 2);
 assert.equal(workflow.match(/state\/out\/deeplink-routes\.json/g)?.length, 2);
 assert.match(workflow, /node scripts\/cloud-feed-jobs\.mjs --live/);
});
