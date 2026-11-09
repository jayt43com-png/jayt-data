import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/index.js';
import {resolverFetch} from '../src/resolver.js';
import {expandLink, productIdentity, verifyAffiliate} from '../lib/link-resolver.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {resolverSample, now} from '../fixtures/link-resolver.sample.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const req = value => new Request('https://jayt.local/studio-api/resolve?url=' + encodeURIComponent(value));
const options = sample => ({...sample, now, fixtureOnly: true});

test('25 full and short links across five platforms: verified /go plus primary and two live backups within 1500ms', async () => {
 const sample = resolverSample(), started = performance.now();
 assert.equal(sample.cases.length, 25);
 for (const row of sample.cases) {
  const at = performance.now(), response = await resolverFetch(req(row.input), {}, options(sample));
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(result.platform, row.platform); assert.equal(result.goPath, row.goPath);
  assert.ok(result.itemId); assert.equal(result.primaryCoupon.code, 'TESTONLY3');
  assert.equal(result.backupCoupons.length, 2); assert.equal(result.priceVnd, null);
  for (const coupon of [result.primaryCoupon, ...result.backupCoupons]) {
   assert.ok(Date.parse(coupon.expiresAt) > now); assert.match(coupon.goPath, /^\/go\//);
   assert.equal(coupon.discountVnd, null); assert.equal(coupon.requiresConditions, true);
   for (const text of [coupon.title, coupon.terms, coupon.code]) assert.ok(copyGate(text));
  }
  assert.ok(copyGate(result.message)); assert.ok(performance.now() - at < 1500);
 }
 assert.ok(performance.now() - started < 1500);
});

test('identity preserves product and shop; validates short-link hosts before fetching', async () => {
 assert.deepEqual(Object.values(productIdentity('https://shopee.vn/name-i.12.34')).slice(0, 3), ['shopee', '34', '12']);
 assert.equal(productIdentity('https://www.tiktok.com/view/product/345?shop_id=12').itemId, '345');
 for (const input of ['https://evil.invalid/x', 'http://s.shopee.vn/x', 'https://s.shopee.vn.evil.invalid/x',
  'https://user:pass@s.shopee.vn/x', 'https://127.0.0.1/x', 'https://s.shopee.vn:444/x', 'https://shopee.vn/api/x']) {
  await assert.rejects(expandLink(input), /INVALID_LINK/);
 }
});

test('25 links outside public inventory mint verified purchase paths with live backups, including native LazAffiliate', async () => {
 const sample = resolverSample(), db = new DatabaseSync(':memory:');
 try {
  db.exec(await readFile(new URL('../migrations/v2-278-resolver.sql', import.meta.url), 'utf8'));
  const env = {TRAFFIC_DISABLED: '1', JAYT_DATA_DB: {prepare(sql) { return {bind(...args) { const stmt = db.prepare(sql); return {
   first: async () => stmt.get(...args), run: async () => stmt.run(...args)}; }}; }}};
  const products = sample.bundle.routes.filter(link => sample.cases.some(row => row.goPath === link.goPath));
  sample.bundle.routes = sample.bundle.routes.filter(link => !products.includes(link));
  // LazAffiliate requires a native issued link; never infer permission from an AccessTrade template.
  sample.bundle.resolver.links = products.filter(link => link.platform === 'lazada');
  sample.bundle.resolver.templates = Object.fromEntries(['shopee', 'tiktokshop', 'tiki', 'cellphones'].map(platform => [platform, {
   url: 'https://go.isclix.com/deep_link/{publisherId}/{campaignId}?url={url}', verified: true,
   fixtureOnly: true, source: 'TESTONLY template, not production permission'}]));
  for (const link of products) {
   // No direct product request is needed to expand an input; only affiliate verification loads the tracked final page.
   sample.responses.delete(link.destination_url);
   const final = link.destination_url + '?af_siteid=' + permissions.publisherId;
   sample.responses.set(link.aff_link, {status: 302, headers: {location: final}});
   sample.responses.set(final, {status: 200, headers: {'content-type': 'text/html'}});
  }
  const started = performance.now();
  for (const row of sample.cases) {
   const at = performance.now(), response = await resolverFetch(req(row.input), env, options(sample));
   assert.equal(response.status, 200, await response.clone().text());
   const result = await response.json();
   assert.equal(result.platform, row.platform); assert.ok(result.itemId);
   assert.match(result.goPath, /^\/go\/resolver-[a-f0-9-]{36}$/);
   assert.equal(result.priceVnd, null); assert.equal(result.backupCoupons.length, 2);
   for (const coupon of [result.primaryCoupon, ...result.backupCoupons]) {
    assert.ok(Date.parse(coupon.expiresAt) > now); assert.match(coupon.goPath, /^\/go\//);
    assert.ok(copyGate(coupon.title) && copyGate(coupon.terms) && copyGate(coupon.code));
   }
   assert.ok(copyGate(result.message));
   const purchase = await resolverFetch(new Request('https://jayt.local' + result.goPath), env, options(sample));
   assert.equal(purchase.status, 302);
   const entry = products.find(link => link.goPath === row.goPath);
   assert.equal(purchase.headers.get('location'), entry.aff_link);
   assert.ok(performance.now() - at < 1500);
  }
  assert.ok(performance.now() - started < 1500);
 } finally { db.close(); }
});

test('multi-hop redirects terminate at product; loops, cross-platform and private redirects fail closed', async () => {
 const {fetchImpl, responses} = resolverSample(), start = 'https://s.shopee.vn/TESTONLY1';
 responses.set(start, {status: 302, headers: {location: '/SECOND'}});
 responses.set('https://s.shopee.vn/SECOND', {status: 302, headers: {location: 'https://shopee.vn/product/123/1'}});
 assert.equal((await expandLink(start, {fetchImpl})).itemId, '1');
 responses.set('https://s.shopee.vn/SECOND', {status: 302, headers: {location: 'https://shopee.vn/share/SECOND'}});
 responses.set('https://shopee.vn/share/SECOND', {status: 302, headers: {location: '/product/123/1'}});
 responses.delete('https://shopee.vn/product/123/1');
 assert.equal((await expandLink(start, {fetchImpl})).itemId, '1');
 for (const location of ['http://127.0.0.1/', 'https://tiki.vn/x-p1.html', start]) {
  responses.set(start, {status: 302, headers: {location}});
  await assert.rejects(expandLink(start, {fetchImpl}), /INVALID_LINK|MISMATCH|LOOP/);
 }
});

test('no fixture leakage, expired codes, duplicate backups, or unverified tracking; missing inventory is explicit', async () => {
 const sample = resolverSample();
 assert.equal((await resolverFetch(req(sample.cases[0].input), {}, {...sample, now})).status, 503);
 sample.bundle.resolver.coupons[2].stop_display_at = new Date(now - 1).toISOString();
 const result = await (await resolverFetch(req(sample.cases[0].input), {}, options(sample))).json();
 assert.equal(result.primaryCoupon.code, 'TESTONLY2'); assert.equal(result.backupCoupons.length, 1);
 const broken = resolverSample();
 broken.bundle.routes[0].redirect_report.results[0].final_url = broken.bundle.routes[0].destination_url;
 const held = await resolverFetch(req(broken.cases[0].input), {}, options(broken));
 assert.equal(held.status, 422); assert.equal((await held.json()).goPath, null);
 const absent = resolverSample(); absent.bundle.resolver.coupons = [];
 const empty = await (await resolverFetch(req(absent.cases[0].input), {}, options(absent))).json();
 assert.equal(empty.primaryCoupon, null); assert.deepEqual(empty.backupCoupons, []); assert.ok(empty.goPath);
});

test('default enabled, explicit rollback, POST limit and shared worker dispatch', async () => {
 const sample = resolverSample();
 assert.equal((await resolverFetch(req('x'), {STUDIO_RESOLVER_ENABLED: 'false'}, options(sample))).status, 503);
 assert.equal((await resolverFetch(new Request('https://jayt.local/studio-api/resolve', {method: 'POST', body: JSON.stringify({url: sample.cases[0].input})}), {}, options(sample))).status, 200);
 assert.equal((await resolverFetch(new Request('https://jayt.local/studio-api/resolve', {method: 'POST', body: ' '.repeat(8200)}), {}, options(sample))).status, 413);
 assert.equal((await worker.fetch(req('x'), {STUDIO_RESOLVER_ENABLED: 'false'})).status, 503);
 assert.equal((await worker.fetch(req('x'), {})).status, 422);
 assert.equal(await resolverFetch(new Request('https://jayt.local/unrelated')), null);
});

test('known published variant ranks actual savings; unknown price never claims the same saving', async () => {
 const sample = resolverSample(), url = 'https://shopee.vn/product/123/1';
 const row = sample.bundle.resolver.coupons[0];
 row.classification = {...row.classification, kind: 'PERCENT', discount_value: null, discount_percentage: 20, max_value: 90000};
 const link = sample.bundle.routes.find(entry => entry.destination_url === url);
 const base = sample.bundle.snapshot.shelves.find(shelf => shelf.id === 'vouchers-shopee').items[0];
 const shelf = sample.bundle.snapshot.shelves.find(shelf => shelf.id === 'deals');
 shelf.status = 'READY'; shelf.emptyReason = null;
 shelf.items = [{...base, id: 'shopee:1', rank: 1,
  goPath: link.goPath, source: {...base.source, goPath: link.goPath}, priceVnd: 300000, code: null, terms: null}];
 sample.bundle.resolver.products = [{id: '1', platform: 'shopee', fixtureOnly: true, product_url: url,
  price_vnd: 300000, observed_at: new Date(now - 60000).toISOString()}];
 const result = await (await resolverFetch(req(url), {}, options(sample))).json();
 assert.equal(result.priceVnd, 300000); assert.equal(result.primaryCoupon.code, 'TESTONLY1');
 assert.equal(result.primaryCoupon.discountVnd, 60000); assert.equal(result.primaryCoupon.requiresConditions, false);
 sample.bundle.resolver.products[0].price_vnd = 200000;
 const unmatched = await (await resolverFetch(req(url), {}, options(sample))).json();
 assert.equal(unmatched.priceVnd, null); assert.equal(unmatched.primaryCoupon.discountVnd, null);
});

test('total timeout returns before 1500ms and aborts transport', async () => {
 let signal;
 const sample = resolverSample(), started = performance.now();
 const response = await resolverFetch(req(sample.cases[0].input), {}, {...options(sample), fetchImpl: (_url, opt) => {
  signal = opt.signal; return new Promise(() => {});
 }});
 assert.equal(response.status, 504); assert.ok(signal.aborted); assert.ok(performance.now() - started < 1500);
});

test('new issued template requires final merchant tracking, persists /go, expires and cannot redirect to arbitrary URLs', async () => {
 const sample = resolverSample(), target = productIdentity('https://shopee.vn/product/123/999');
 const candidate = 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=' + encodeURIComponent(target.url);
 const final = target.url + '?af_siteid=7056405346456083290';
 sample.responses.set(candidate, {status: 302, headers: {location: final}});
 sample.responses.set(final, {status: 200, headers: {'content-type': 'text/html'}});
 sample.responses.set(target.url, {status: 200, headers: {'content-type': 'text/html'}});
 const proof = await verifyAffiliate(target, candidate, {...options(sample)});
 assert.equal(proof.results[0].final_url, final);
 sample.responses.set(candidate, {status: 302, headers: {location: target.url}});
 await assert.rejects(verifyAffiliate(target, candidate, options(sample)), /FINAL_TRACKING/);
 sample.responses.set(candidate, {status: 302, headers: {location: final}});
 sample.bundle.resolver.templates = {shopee: {url: 'https://go.isclix.com/deep_link/{publisherId}/{campaignId}?url={url}',
  verified: true, fixtureOnly: true, source: 'TESTONLY template, not production permission'}};
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(await readFile(new URL('../migrations/v2-278-resolver.sql', import.meta.url), 'utf8'));
  const env = {TRAFFIC_DISABLED: '1', JAYT_DATA_DB: {prepare(sql) { return {bind(...args) { const stmt = db.prepare(sql); return {
   first: async () => stmt.get(...args), run: async () => stmt.run(...args)}; }}; }}};
  const response = await resolverFetch(req(target.url), env, options(sample));
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json(); assert.match(result.goPath, /^\/go\/resolver-/);
  const go = new Request('https://jayt.local' + result.goPath);
  assert.equal((await resolverFetch(go, env, options(sample))).headers.get('location'), candidate);
  const nativeCase = sample.cases.find(row => row.platform === 'lazada');
  const native = sample.bundle.routes.find(link => link.goPath === nativeCase.goPath);
  sample.bundle.resolver.links = [native];
  sample.bundle.routes = sample.bundle.routes.filter(link => link !== native);
  const outside = await (await resolverFetch(req(nativeCase.input), env, options(sample))).json();
  assert.match(outside.goPath, /^\/go\/resolver-/);
  assert.equal((await resolverFetch(new Request('https://jayt.local' + outside.goPath), env, options(sample))).headers.get('location'), native.aff_link);
  assert.equal((await resolverFetch(go, env, {...options(sample), now: now + 3600001})).status, 410);
  db.prepare('UPDATE resolver_links SET payload = ?').run(JSON.stringify({goPath: result.goPath, destination_url: 'https://evil.invalid'}));
  assert.equal((await resolverFetch(go, env, options(sample))).status, 410);
 } finally { db.close(); }
});
