// Offline regression gate, run by cloud-feed-jobs --fixtures before publication.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolverSample, resolverMainSample, now, mainNow} from '../fixtures/link-resolver.sample.mjs';
import {identifyProduct, expandProduct, selectResolverCoupons, verifyIssuedAffiliate} from '../lib/link-resolver.mjs';
import {buildDashboardData} from './build-dashboard.mjs';
import {buildResolverBundle} from './build-snapshot.mjs';
import {mergeSnapshotFeeds} from './cloud-feed-jobs.mjs';
import {checkManifest} from './check-env-manifest.mjs';
import manifest from '../config/secrets-manifest.json' with {type: 'json'};

test('resolver wiring: fixture redirects -> exact product and tracked affiliate output', async () => {
 const sample = resolverSample();
 for (const row of sample.cases) {
  const product = await expandProduct(row.input, {fetchImpl: sample.fetchImpl});
  assert.deepEqual(product, identifyProduct(row.url));
 }
 const main = resolverMainSample();
 for (const row of main.cases) {
  const entry = main.bundle.routes.find(link => link.goPath === row.goPath);
  const product = identifyProduct(entry.destination_url);
  const fetchImpl = async url => {
   const step = entry.redirect_report.results[0].steps.find(hop => hop.url === url);
   assert.ok(step, 'Only recorded fixture hops may be fetched');
   return new Response(step.location ? null : '<html>TESTONLY product</html>', {status: step.status,
    headers: step.location ? {location: step.location} : {'content-type': 'text/html'}});
  };
  const report = await verifyIssuedAffiliate(product, entry.aff_link, {fetchImpl,
   now: mainNow, fixtureOnly: true, affiliateEvidence: entry.affiliateEvidence});
  assert.equal(report.results[0].status, 'PASS');
  assert.match(report.results[0].final_url, /af_siteid=/);
 }
});

test('resolver wiring: missing, expired and repeated coupons -> safe bounded selection', () => {
 const sample = resolverSample(), product = identifyProduct(sample.products.shopee);
 const options = {...sample.bundle, now, fixtureOnly: true};
 const selected = selectResolverCoupons(product, options);
 assert.ok(selected.length > 0);
 assert.ok(selected.every(coupon => coupon.goPath.startsWith('/go/')));
 assert.deepEqual(selectResolverCoupons(product, {...options, coupons: []}), []);
 assert.deepEqual(selectResolverCoupons(product, {...options, now: now + 72 * 3600000}), []);
 assert.deepEqual(selectResolverCoupons(product, {...options, coupons: Array.from({length: 100}, () => sample.bundle.coupons).flat()}), selected);
 assert.throws(() => identifyProduct('https://example.invalid/product/1/2'));
});

test('resolver wiring: bundle -> dashboard; empty feeds -> empty private resolver', () => {
 const sample = resolverMainSample();
 const dashboard = buildDashboardData({snapshot: sample.bundle.snapshot, now: mainNow, fixtureOnly: true});
 for (const platform of new Set(sample.cases.map(row => row.platform))) assert.ok(dashboard.byPlatform[platform] > 0);
 const input = {links: sample.bundle.routes, feeds: {coupons: {records: sample.bundle.resolver.coupons}}};
 const merged = mergeSnapshotFeeds({}, input, {}, {}, {now: mainNow});
 const bundle = buildResolverBundle(merged, {coupons: sample.bundle.resolver.coupons}, {now: mainNow, fixtureOnly: true});
 assert.ok(bundle.coupons.length > 0);
 assert.ok(bundle.links.every(link => link.goPath.startsWith('/go/')));
 const empty = mergeSnapshotFeeds({}, null, {}, {}, {now: mainNow});
 assert.deepEqual(buildResolverBundle(empty, {coupons: []}, {now: mainNow}).coupons, []);
 assert.equal(buildDashboardData({now: mainNow}).go.clicks, null);
});

test('resolver wiring: environment contract -> pass only with all required names', () => {
 const names = manifest.jobs['feed-jobs'].required;
 const env = Object.fromEntries(names.map(name => [name, 'fixture']));
 assert.equal(checkManifest(manifest, 'feed-jobs', env).status, 'PASS');
 for (const name of names) {
  const missing = {...env}; delete missing[name];
  assert.deepEqual(checkManifest(manifest, 'feed-jobs', missing).missing, [name]);
  assert.equal(checkManifest(manifest, 'feed-jobs', {...env, [name]: ' '}).status, 'FAIL');
 }
 assert.equal(checkManifest(manifest, 'unknown', env).error, 'JOB_NOT_IN_MANIFEST');
});
