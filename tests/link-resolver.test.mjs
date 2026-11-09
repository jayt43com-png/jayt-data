import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {resolverSample, now} from '../fixtures/link-resolver.sample.mjs';
import {identifyProduct, expandProduct, resolveProduct, selectResolverCoupons} from '../lib/link-resolver.mjs';
import {resolverFetch} from '../src/resolve.js';
import {snapshotFetch} from '../src/snapshot.js';
import {copyGate} from '../lib/copy-gate.mjs';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';
import {SNAPSHOT_TABLE, SNAPSHOT_WRITE, SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {runBuildSnapshot, buildSnapshot} from '../scripts/build-snapshot.mjs';
import worker from '../src/index.js';

async function database(sample) {
 const sql = new DatabaseSync(':memory:');
 sql.exec(SNAPSHOT_TABLE);
 sql.exec(await readFile(new URL('../migrations/0278_resolver_links.sql', import.meta.url), 'utf8'));
 sql.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), JSON.stringify({snapshot: {generatedAt: new Date(now).toISOString(), fixtureOnly: true}, resolver: sample.bundle}));
 return {sql, prepare(query) {
  let params = []; const statement = sql.prepare(query);
  return {bind(...args) { params = args; return this; }, async first() { return statement.get(...params) ?? null; },
   async run() { statement.run(...params); return {success: true}; }};
 }};
}
const request = value => new Request('https://jayt.local/studio-api/resolve?url=' + encodeURIComponent(value));
const options = sample => ({now, fetchImpl: sample.fetchImpl, fixtureOnly: true});

test('25 links / five platforms: tracked /go, one primary and two backups within 1500ms', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  assert.equal(sample.cases.length, 25);
  for (const row of sample.cases) {
   const start = performance.now();
   const response = await resolverFetch(request(row.input), {JAYT_DATA_DB: db}, options(sample));
   const result = await response.json();
   assert.equal(response.status, 200, JSON.stringify(result));
   assert.ok(performance.now() - start <= 1500);
   assert.equal(result.platform, row.platform); assert.ok(result.itemId);
   assert.match(result.goPath, /^\/go\/resolve-[a-f0-9]{40}$/);
   assert.ok(result.primaryCoupon, row.input); assert.equal(result.backupCoupons.length, 2);
   assert.equal(result.couponStatus, 'READY'); assert.ok(copyGate(result.message));
   assert.equal(result.source.goPath, result.goPath);
   for (const coupon of [result.primaryCoupon, ...result.backupCoupons]) {
    assert.ok(copyGate(coupon.code) && copyGate(coupon.terms));
    assert.ok(Date.parse(coupon.expiresAt) > now); assert.match(coupon.source.goPath, /^\/go\/snapshot-/);
    assert.equal(coupon.conditional, true); assert.equal(coupon.discountVnd, null);
   }
   assert.ok(!JSON.stringify(result).includes('https:'));
   const go = await resolverFetch(new Request('https://jayt.local' + result.goPath), {JAYT_DATA_DB: db}, options(sample));
   assert.equal(go.status, 302);
   const stored = JSON.parse(db.sql.prepare('SELECT payload FROM resolver_links WHERE id = ?').get(result.goPath.slice('/go/resolve-'.length)).payload);
   assert.equal(go.headers.get('Location'), stored.aff_link);
   assert.ok(redirectResultPass(stored.redirect_report.results[0], row.platform));
  }
  assert.equal(sample.calls.some(call => call.options.redirect !== 'manual' || call.options.credentials !== 'omit'), false);
 } finally { db.sql.close(); }
});

test('unsafe inputs, cross-platform redirects, loops and non-product pages never issue /go', async () => {
 const sample = resolverSample();
 for (const url of ['http://shopee.vn/product/1/2', 'https://s.shopee.vn.evil.test/x', 'https://127.0.0.1/',
  'https://user:pass@s.shopee.vn/x', 'https://s.shopee.vn:444/x', 'https://shopee.vn/api/x', 'file:///etc/passwd'])
  await assert.rejects(expandProduct(url, options(sample)));
 assert.equal(sample.calls.length, 0);
 for (const next of ['https://127.0.0.1/secret', 'https://tiki.vn/test-p123.html', 'https://s.shopee.vn/TESTONLY']) {
  sample.redirects.set('https://s.shopee.vn/TESTONLY', next);
  await assert.rejects(expandProduct('https://s.shopee.vn/TESTONLY', options(sample)));
  assert.ok(sample.calls.every(call => !call.url.includes('127.0.0.1')));
 }
});

test('tracking, exact destination and real page content are required', async () => {
 for (const kind of ['tracking', 'path', 'blocked', 'content']) {
  const sample = resolverSample(), url = sample.products.shopee;
  const start = [...sample.redirects.keys()].find(key => key.startsWith('https://go.isclix.com') && sample.redirects.get(key).startsWith(url));
  const original = sample.redirects.get(start);
  if (kind === 'tracking') { sample.redirects.set(start, url); sample.finals.set(url, '<html>TESTONLY</html>'); }
  if (kind === 'path') { const other = original.replace('/987654321', '/999999999'); sample.redirects.set(start, other); sample.finals.set(other, '<html>TESTONLY</html>'); }
  if (kind === 'blocked') sample.finals.set(original, '<html>captcha</html>');
  if (kind === 'content') sample.fetchImpl = async () => new Response('{}', {headers: {'content-type': 'application/json'}});
  await assert.rejects(resolveProduct(url, {bundle: sample.bundle, ...options(sample)}));
 }
});

test('expired, future, stale, wrong shop/category, dead and unverified coupons are excluded', () => {
 const sample = resolverSample(), product = identifyProduct(sample.products.shopee);
 const seed = sample.bundle.coupons.find(row => row.platform === 'shopee');
 const changes = [{expires_at: new Date(now).toISOString()}, {stop_display_at: new Date(now).toISOString()},
  {not_before: new Date(now + 1).toISOString()}, {observed_at: new Date(now - 72 * 3600000).toISOString()},
  {scope: 'shop', shop_id: 'other'}, {item_id: 'other'}, {optimizerStatus: 'RECHECK_REQUIRED'},
  {classification: {...seed.classification, all_categories: false, categories: ['Sách']}},
  {classification: {...seed.classification, new_customer_only: true}}, {payment_method: 'MoMo'}, {validation: 'HELD'},
  {terms: 'Chưa có dữ liệu'}, {code: 'https://evil.test'}, {source_url: 'https://evil.test'}];
 for (const change of changes) assert.equal(selectResolverCoupons(product, {coupons: [{...seed, ...change}], links: sample.bundle.links, ...options(sample)}).length, 0, JSON.stringify(change));
});

test('verified catalog price ranks actual discounts and rejects a minimum above the price', async () => {
 const sample = resolverSample(), product = identifyProduct(sample.products.shopee);
 const rows = sample.bundle.coupons.filter(row => row.platform === 'shopee');
 rows[0].classification.minimum_spend = 300000;
 const ranked = selectResolverCoupons({...product, observedPrice: 150000}, {coupons: rows, links: sample.bundle.links, ...options(sample)});
 assert.equal(ranked.length, 2); assert.equal(ranked[0].discountVnd, 20000); assert.equal(ranked[0].conditional, false);
 const record = {platform: 'shopee', product_url: product.url, aff_link: [...sample.redirects.keys()].find(key => key.startsWith('https://go.isclix.com') && sample.redirects.get(key).startsWith(product.url)),
  observed_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 1000).toISOString(), price_vnd: 150000};
 sample.bundle.catalog = [record];
 const result = await resolveProduct(product.url, {bundle: sample.bundle, ...options(sample)});
 assert.equal(result.primaryCoupon.discountVnd, 20000);
});

test('missing codes preserve the tracked purchase action without fabricating backups', async () => {
 const sample = resolverSample(); sample.bundle.coupons = [];
 const db = await database(sample);
 try {
  const result = await (await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, options(sample))).json();
  assert.match(result.goPath, /^\/go\/resolve-/); assert.equal(result.primaryCoupon, null); assert.deepEqual(result.backupCoupons, []);
  assert.equal(result.couponStatus, 'SOURCE_REFRESH_REQUIRED'); assert.ok(copyGate(result.message));
 } finally { db.sql.close(); }
});

test('fixtures cannot escape to production; missing issued templates do not mint links', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  assert.equal((await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, {now, fetchImpl: sample.fetchImpl})).status, 503);
  sample.bundle.templates = {};
  await assert.rejects(resolveProduct(sample.products.tiki, {bundle: sample.bundle, ...options(sample)}), /MISSING_LINK_TEMPLATE/);
 } finally { db.sql.close(); }
});

test('GET/POST, worker routing, default-on and rollback flag', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  const post = new Request('https://jayt.local/studio-api/resolve', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({url: sample.products.tiki})});
  assert.equal((await resolverFetch(post, {JAYT_DATA_DB: db}, options(sample))).status, 200);
  assert.equal((await resolverFetch(new Request('https://jayt.local/studio-api/resolve', {method: 'DELETE'}), {}, options(sample))).status, 405);
  assert.equal((await worker.fetch(request(sample.products.tiki), {STUDIO_RESOLVER_ENABLED: 'false'})).status, 503);
  assert.equal((await worker.fetch(request('https://127.0.0.1/'), {})).status, 503);
  const data = buildSnapshot({}, {now});
  assert.equal((await (await snapshotFetch(new Request('https://jayt.local/studio-api/snapshot'), {data, routes: [], now})).json()).resolverEnabled, true);
  assert.equal((await (await snapshotFetch(new Request('https://jayt.local/studio-api/snapshot'), {data, routes: [], now, resolverEnabled: false})).json()).resolverEnabled, false);
 } finally { db.sql.close(); }
});

test('links expire and tampered ownership never redirects', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  const result = await (await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, options(sample))).json();
  const go = new Request('https://jayt.local' + result.goPath);
  assert.equal((await resolverFetch(go, {JAYT_DATA_DB: db}, {...options(sample), now: now + 3600001})).status, 410);
  db.sql.exec("UPDATE resolver_links SET payload = json_set(payload, '$.aff_link', 'https://evil.test')");
  assert.equal((await resolverFetch(go, {JAYT_DATA_DB: db}, options(sample))).status, 410);
 } finally { db.sql.close(); }
});

test('hung redirect returns inside 1500ms without writing a link', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  const start = performance.now();
  const response = await resolverFetch(request('https://ti.ki/TESTONLY'), {JAYT_DATA_DB: db}, {...options(sample), fetchImpl: () => new Promise(() => {})});
  assert.equal(response.status, 504); assert.ok(performance.now() - start < 1500);
  assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM resolver_links').get().n, 0);
 } finally { db.sql.close(); }
});

test('snapshot publication atomically includes private resolver sources; failed gate keeps previous data', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-resolver-'));
 const writes = [];
 try {
  const input = {}, args = {input, now, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'),
   publish: async (...values) => writes.push(values)};
  await runBuildSnapshot(args);
  const payload = JSON.parse(writes.find(([sql]) => sql === SNAPSHOT_WRITE)[1][1]);
  assert.deepEqual(payload.resolver.coupons, []); assert.deepEqual(payload.resolver.templates, {});
  assert.equal(payload.snapshot.resolver, undefined); assert.ok(!('input' in payload));
  const count = writes.length;
  await assert.rejects(runBuildSnapshot({...args, htmlFile: join(dir, 'missing.html')}));
  assert.equal(writes.length, count);
 } finally { await rm(dir, {recursive: true, force: true}); }
});
