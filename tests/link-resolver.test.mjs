import test from 'node:test';
import assert from 'node:assert/strict';
{
const {readFile, mkdtemp, rm} = await import('node:fs/promises');
const {tmpdir} = await import('node:os');
const {join} = await import('node:path');
const {DatabaseSync} = await import('node:sqlite');
const {resolverSample, now} = await import('../fixtures/link-resolver.sample.mjs');
const {identifyProduct, expandProduct, resolveProduct, selectResolverCoupons} = await import('../lib/link-resolver.mjs');
const {resolverFetch} = await import('../src/resolve.js');
const {resolverFetch: productionResolverFetch} = await import('../src/resolver.js');
const {snapshotFetch} = await import('../src/snapshot.js');
const {copyGate} = await import('../lib/copy-gate.mjs');
const {redirectResultPass} = await import('../lib/truth-and-affiliate-guard.mjs');
const {SNAPSHOT_TABLE, SNAPSHOT_WRITE, SNAPSHOT_READ} = await import('../lib/snapshot-store.mjs');
const {runBuildSnapshot, buildSnapshot, buildResolverBundle} = await import('../scripts/build-snapshot.mjs');
const {mergeSnapshotFeeds} = await import('../scripts/cloud-feed-jobs.mjs');
const {default: worker} = await import('../src/index.js');

async function database(sample) {
 const entries = new Map();
 sample.linkCache = {entries, async match(key) { return entries.get(key)?.clone(); },
  async put(key, response) { entries.set(key, response.clone()); }};
 const sql = new DatabaseSync(':memory:');
 sql.exec(SNAPSHOT_TABLE);
 sql.exec(await readFile(new URL('../migrations/0278_resolver_links.sql', import.meta.url), 'utf8'));
 sql.exec(await readFile(new URL('../migrations/v2-278-resolver.sql', import.meta.url), 'utf8'));
 sql.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), JSON.stringify({snapshot: {generatedAt: new Date(now).toISOString(), fixtureOnly: true}, resolver: sample.bundle}));
 return {sql, prepare(query) {
  let params = []; const statement = sql.prepare(query);
  return {bind(...args) { params = args; return this; }, async first() { return statement.get(...params) ?? null; },
   async run() { return statement.run(...params); }};
 }};
}
const request = value => new Request('https://jayt.local/studio-api/resolve?url=' + encodeURIComponent(value));
const options = sample => ({now, fetchImpl: sample.fetchImpl, fixtureOnly: true, linkCache: sample.linkCache});

// Synthetic HOST-shaped evidence is confined to this test's in-memory database.
function hostSample() {
 const sample = resolverSample();
 sample.bundle = JSON.parse(JSON.stringify(sample.bundle), (key, value) => key === 'fixtureOnly' ? false : key === 'mode' && value === 'FIXTURE' ? 'HOST' : value);
 return sample;
}

test('off-shelf live coupons keep their private registry and every returned coupon /go works', async () => {
 const sample = hostSample();
 // No title means these are valid resolver codes, independently of shelf copy.
 const input = {feeds: {coupons: sample.bundle.coupons}, links: sample.bundle.links,
  deeplinks: {templates: sample.bundle.templates, issuedLinks: sample.bundle.issuedLinks}};
 const dir = await mkdtemp(join(tmpdir(), 'jayt-private-coupons-')), writes = [];
 try {
  await runBuildSnapshot({input, now, root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'),
   publish: async (...values) => writes.push(values)});
  const payload = JSON.parse(writes.find(([sql]) => sql === SNAPSHOT_WRITE)[1][1]);
  assert.equal(payload.snapshot.shelves.flatMap(shelf => shelf.items).length, 0);
  assert.equal(payload.routes.length, 0);
  assert.equal(payload.resolver.coupons.length, 15);
  assert.equal(payload.resolver.links.length, 15);
  assert.equal(JSON.parse(await readFile(join(dir, 'state/out/brand-safety-audit.json'), 'utf8')).checked, 15);
  assert.equal(payload.snapshot.resolver, undefined);
  const db = await database(sample);
  try {
   db.sql.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), JSON.stringify(payload));
   for (const [platform, url] of Object.entries(sample.products)) {
    const response = await productionResolverFetch(request(url), {TRAFFIC_DISABLED: '1', JAYT_DATA_DB: db}, {...options(sample), fixtureOnly: false});
    assert.equal(response.status, 200, platform + await response.clone().text());
    const result = await response.json(), selected = [result.primaryCoupon, ...result.backupCoupons];
    assert.equal(selected.length, 3, platform);
    assert.equal(result.couponStatus, 'READY');
    for (const coupon of selected) {
     const request = new Request('https://jayt.local' + coupon.goPath);
     const go = await snapshotFetch(request, {db, now});
     assert.equal(go.status, 302, platform);
     assert.equal(go.headers.get('Location'), payload.resolver.links.find(link => link.goPath === coupon.goPath).aff_link);
     assert.equal((await snapshotFetch(request, {db, now: now + 3600000})).status, 410);
    }
   }
   payload.resolver.links[0].aff_link = 'https://evil.test/';
   db.sql.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), JSON.stringify(payload));
   assert.equal((await snapshotFetch(new Request('https://jayt.local' + payload.resolver.links[0].goPath), {db, now})).status, 410);
  } finally { db.sql.close(); }
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('private registry excludes expired, dead and mismatched coupon receipts', () => {
 const sample = resolverSample(), seed = sample.bundle.coupons[0];
 const invalid = [{expires_at: new Date(now).toISOString()}, {optimizerStatus: 'RECHECK_REQUIRED'},
  {aff_link: sample.bundle.links[1].aff_link}];
 for (const change of invalid) {
  const bundle = buildResolverBundle({links: sample.bundle.links}, {coupons: [{...seed, ...change}]}, {now, fixtureOnly: true});
  assert.equal(bundle.coupons.length, 0);
 }
});

test('snapshot feed issues only its exact supplied affiliate URL, without deriving a template', async () => {
 const sample = hostSample(), url = sample.products.shopee;
 const aff_link = [...sample.redirects.keys()].find(value => value.includes(encodeURIComponent(url)));
 const row = {id: 'feed-product', platform: 'shopee', product_url: url, source_url: url, aff_link,
  observed_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 3600000).toISOString()};
 const bundle = buildResolverBundle({catalog: {records: [row]}}, {coupons: []}, {now});
 assert.deepEqual(bundle.templates, {});
 assert.equal(bundle.issuedLinks.length, 1);
 assert.equal(bundle.issuedLinks[0].aff_link, aff_link);
 const result = await resolveProduct(url, {bundle, now, fetchImpl: sample.fetchImpl});
 assert.equal(result.entry.aff_link, aff_link);
 assert.equal(result.status, 'PURCHASE_ONLY');
 const other = url.replace('987654321', '111111111');
 sample.finals.set(other, '<html>Product</html>');
 await assert.rejects(resolveProduct(other, {bundle, now, fetchImpl: sample.fetchImpl}), /MISSING_LINK_TEMPLATE/);
 for (const change of [{expires_at: new Date(now).toISOString()}, {observed_at: new Date(now + 1).toISOString()},
  {fixtureOnly: true}, {aff_link: 'https://evil.invalid/'}]) {
  assert.equal(buildResolverBundle({catalog: {records: [{...row, ...change}]}}, {coupons: []}, {now}).issuedLinks.length, 0);
 }
});

test('missing issuance authority never substitutes a coupon route for the pasted product', async () => {
 const sample = hostSample(), dir = await mkdtemp(join(tmpdir(), 'jayt-resolver-fallback-'));
 const db = await database(sample), writes = [];
 try {
  await runBuildSnapshot({input: {feeds: {coupons: sample.bundle.coupons}, links: sample.bundle.links}, now, root: dir,
   outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'), publish: async (...args) => writes.push(args)});
  const payload = JSON.parse(writes.find(([sql]) => sql === SNAPSHOT_WRITE)[1][1]);
  db.sql.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), JSON.stringify(payload));
  for (const [platform, url] of Object.entries(sample.products)) {
   const response = await productionResolverFetch(request(url), {JAYT_DATA_DB: db}, {now, fetchImpl: sample.fetchImpl});
   assert.equal(response.status, 422, await response.clone().text());
   const result = await response.json();
   assert.equal(result.platform, platform);
   assert.equal(result.status, 'HELD');
   assert.equal(result.dataStatus, 'NEEDS_DATA');
   assert.deepEqual(result.needsData, ['PRODUCT_AFFILIATE_SOURCE']);
   assert.equal(result.purchaseTarget, null);
   assert.equal(result.priceVnd, null);
   assert.equal(result.goPath, null);
   assert.equal(result.backupCoupons.length, 2);
   assert.ok(copyGate(result.message));
   const go = await snapshotFetch(new Request('https://jayt.local' + result.primaryCoupon.goPath), {db, now});
   assert.equal(go.status, 302);
   assert.equal(go.headers.get('location'), sample.bundle.links.find(link => link.goPath === result.primaryCoupon.goPath).aff_link);
  }
  payload.resolver.coupons = [];
  db.sql.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), JSON.stringify(payload));
  const held = await productionResolverFetch(request(sample.products.shopee), {JAYT_DATA_DB: db}, {now, fetchImpl: sample.fetchImpl});
  assert.equal(held.status, 422);
  const missing = await held.json();
  assert.equal(missing.goPath, null);
  assert.deepEqual(missing.needsData, ['PRODUCT_AFFILIATE_SOURCE', 'PRIMARY_COUPON_SOURCE', 'BACKUP_COUPON_SOURCE']);
 } finally { db.sql.close(); await rm(dir, {recursive: true, force: true}); }
});

test('unknown price uses verified conditions without assuming a different basket per code', () => {
 const sample = resolverSample(), product = identifyProduct(sample.products.shopee);
 const rows = sample.bundle.coupons.filter(row => row.platform === 'shopee');
 rows[0].classification = {...rows[0].classification, kind: 'PERCENT', discount_value: null, discount_percentage: 1, max_value: 1000000};
 rows[1].classification.minimum_spend = 0;
 const ranked = selectResolverCoupons(product, {coupons: rows, links: sample.bundle.links, ...options(sample)});
 assert.equal(ranked[0].id, rows[1].id);
 assert.ok(ranked.every(row => row.rankingBasis === 'CONDITIONS_ONLY' && row.discountVnd === null && row.conditional));
 const priced = selectResolverCoupons({...product, observedPrice: 100000}, {coupons: rows, links: sample.bundle.links, ...options(sample)});
 assert.equal(priced[0].id, rows[1].id);
 assert.equal(priced[0].discountVnd, 20000);
});

test('unknown price ranks fixed savings at the same threshold independently of IDs and input order', () => {
 const sample = resolverSample();
 for (const [platform, url] of Object.entries(sample.products)) {
  const rows = sample.bundle.coupons.filter(row => row.platform === platform);
  // IDs favor the weakest offer, while the feed arrives in a different order.
  for (let i = 0; i < rows.length; i++) rows[i].classification.discount_value = (i + 1) * 10000;
  const select = coupons => selectResolverCoupons(identifyProduct(url), {coupons, links: sample.bundle.links, ...options(sample)});
  const expected = [rows[2].id, rows[1].id, rows[0].id];
  for (const input of [rows, [...rows].reverse(), [rows[1], rows[2], rows[0]]]) {
   const ranked = select(input);
   assert.deepEqual(ranked.map(row => row.id), expected, platform);
   assert.ok(ranked.every(row => row.conditional && row.discountVnd === null && row.rankingBasis === 'CONDITIONS_ONLY'));
   assert.ok(ranked.every(row => !Object.hasOwn(row, 'rankValue')));
  }
  // A larger headline discount can be weaker after its cap.
  rows[2].classification.max_value = 5000;
  assert.deepEqual(select(rows).map(row => row.id), [rows[1].id, rows[0].id, rows[2].id]);
  // A lower threshold still wins; no basket amount is assumed.
  rows[2].classification.minimum_spend = 0;
  assert.equal(select(rows)[0].id, rows[2].id);
 }
});

test('unknown price leaves incomparable percentages stable while ordering fixed savings', () => {
 const sample = resolverSample(), rows = sample.bundle.coupons.filter(row => row.platform === 'shopee');
 rows[0].classification.discount_value = 10000;
 rows[1].classification = {...rows[1].classification, kind: 'PERCENT', discount_value: null, discount_percentage: 50, max_value: 100000};
 rows[2].classification.discount_value = 30000;
 const ranked = selectResolverCoupons(identifyProduct(sample.products.shopee), {coupons: rows, links: sample.bundle.links, ...options(sample)});
 assert.deepEqual(ranked.map(row => row.id), [rows[2].id, rows[1].id, rows[0].id]);
 assert.ok(ranked.every(row => row.discountVnd === null));
});

test('cloud refresh retains and provisions real issued-source configuration without minting defaults', () => {
 const source = {templates: {shopee: {verified: true, source: 'provider-issued template receipt',
  url: 'https://go.isclix.com/deep_link/{publisherId}/{campaignId}?url={url}'}}, issuedLinks: []};
 const previous = {deeplinks: source};
 assert.deepEqual(mergeSnapshotFeeds({}, previous, {}, {}, {now}).deeplinks, source);
 assert.deepEqual(mergeSnapshotFeeds({deeplinks: source}, {}, {}, {}, {now}).deeplinks, source);
 const bad = structuredClone(source); bad.templates.shopee.fixtureOnly = true;
 assert.deepEqual(mergeSnapshotFeeds({deeplinks: bad}, previous, {}, {}, {now}).deeplinks, source);
 assert.deepEqual(buildResolverBundle({}, {coupons: []}, {now}).templates, {});
});

test('invalid Actions resolver JSON retains validated sources and continues feed merging', () => {
 const source = {templates: {shopee: {verified: true, source: 'TESTONLY provider receipt',
  url: 'https://go.isclix.com/deep_link/{publisherId}/{campaignId}?url={url}'}}, issuedLinks: []};
 const previous = {deeplinks: source};
 for (const resolverSources of ['{bad', 'null', '[]', '{"templates":null}', '{"issuedLinks":[null]}']) {
  const merged = mergeSnapshotFeeds({quickPicks: []}, previous, {}, {}, {now, resolverSources});
  assert.deepEqual(merged.deeplinks, source, resolverSources);
  assert.deepEqual(merged.quickPicks, []);
 }
 assert.deepEqual(mergeSnapshotFeeds({deeplinks: source}, {}, {}, {}, {now, resolverSources: '{bad'}).deeplinks, source);
 assert.deepEqual(mergeSnapshotFeeds({}, {}, {}, {}, {now, resolverSources: JSON.stringify(source)}).deeplinks, source);
 assert.deepEqual(previous, {deeplinks: source});
});

test('Lazada catalog prices and product-bound coupons require the exact variant', async () => {
 const sample = resolverSample(), url = sample.products.lazada, product = identifyProduct(url);
 assert.equal(product.variantId, '123456789');
 const witness = sample.bundle.issuedLinks[0];
 const seed = sample.bundle.coupons.find(row => row.platform === 'lazada');
 for (const [bound, matches] of [[url.replace('TESTONLY-', 'another-title-'), true],
  [url.replace('-s123456789', '-s222222222'), false], [url.replace('-s123456789', ''), false]]) {
  sample.bundle.catalog = [{platform: 'lazada', product_url: bound, aff_link: witness.aff_link,
   affiliateEvidence: witness.affiliateEvidence, observed_at: new Date(now - 1000).toISOString(),
   expires_at: new Date(now + 1000).toISOString(), price_vnd: 150000}];
  const result = await resolveProduct(url, {bundle: sample.bundle, ...options(sample)});
  assert.equal(result.primaryCoupon.discountVnd, matches ? 30000 : null, bound);
  const selected = selectResolverCoupons(product, {coupons: [{...seed, product_url: bound}],
   links: sample.bundle.links, ...options(sample)});
  assert.equal(selected.length, matches ? 1 : 0, bound);
 }
 const noVariant = identifyProduct(url.replace('-s123456789', ''));
 assert.equal(noVariant.variantId, null);
 assert.equal(selectResolverCoupons(noVariant, {coupons: [{...seed, product_url: url}],
  links: sample.bundle.links, ...options(sample)}).length, 0);
});

test('25 links / five platforms: tracked /go, one primary and two backups within 1500ms', async () => {
 const sample = resolverSample(), db = await database(sample);
 const issued = new Set();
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
   issued.add(result.goPath);
   assert.ok(result.primaryCoupon, row.input); assert.equal(result.backupCoupons.length, 2);
   assert.equal(result.couponStatus, 'READY'); assert.ok(copyGate(result.message));
   assert.equal(result.status, 'READY');
   assert.equal(result.source.goPath, result.goPath);
   for (const coupon of [result.primaryCoupon, ...result.backupCoupons]) {
    assert.ok(copyGate(coupon.code) && copyGate(coupon.terms));
    assert.ok(Date.parse(coupon.expiresAt) > now); assert.match(coupon.source.goPath, /^\/go\/snapshot-/);
    assert.equal(coupon.conditional, true); assert.equal(coupon.discountVnd, null);
   }
   assert.ok(!JSON.stringify(result).includes('https:'));
   const go = await resolverFetch(new Request('https://jayt.local' + result.goPath), {JAYT_DATA_DB: db}, options(sample));
   assert.equal(go.status, 302);
   const stored = (await (await sample.linkCache.match('https://jayt.local/_resolver/' + result.goPath.slice('/go/resolve-'.length))).json()).entry;
   assert.equal(go.headers.get('Location'), stored.aff_link);
   assert.ok(redirectResultPass(stored.redirect_report.results[0], row.platform));
   const cold = await resolverFetch(new Request('https://jayt.local' + result.goPath),
    {JAYT_DATA_DB: db}, {...options(sample), linkCache: null});
   assert.equal(cold.status, 302);
   assert.equal(cold.headers.get('Location'), stored.aff_link);
  }
  assert.equal(sample.calls.some(call => call.options.redirect !== 'manual' || call.options.credentials !== 'omit'), false);
  assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM resolver_links').get().n, issued.size);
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

test('product-shaped URLs follow every redirect before choosing the final identity', async () => {
 const sample = resolverSample();
 for (const [platform, start] of Object.entries(sample.products)) {
  const final = platform === 'cellphones' ? start.replace('testonly-phone', 'testonly-other') :
   start.replace('987654321', '888888888');
  sample.redirects.set(start, final);
  sample.finals.set(final, '<html>TESTONLY final product</html>');
  const product = await expandProduct(start, options(sample));
  assert.deepEqual(product, identifyProduct(final), platform);
  assert.notEqual(product.itemId, identifyProduct(start).itemId, platform);
 }
 for (const status of [401, 403, 429]) {
  assert.deepEqual(await expandProduct(sample.products.tiki, {
   fetchImpl: async () => new Response(null, {status})
  }), identifyProduct(sample.products.tiki));
 }
 for (const status of [404, 500]) {
  await assert.rejects(expandProduct(sample.products.tiki, {
   fetchImpl: async () => new Response(null, {status})
  }), /PRODUCT_REDIRECT_REQUIRED/);
 }
 sample.redirects.set(sample.products.tiki, sample.products.tiki);
 await assert.rejects(expandProduct(sample.products.tiki, options(sample)), /REDIRECT_LOOP/);
 sample.redirects.set(sample.products.tiki, 'https://127.0.0.1/secret');
 await assert.rejects(expandProduct(sample.products.tiki, options(sample)), /UNSAFE_URL/);
 assert.ok(sample.calls.every(call => !call.url.includes('127.0.0.1')));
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

test('short-link title URLs match catalog IDs and bound category codes without crossing shops or variants', async () => {
 const sample = resolverSample(), canonical = sample.products.shopee;
 const title = 'https://shopee.vn/TESTONLY-book-i.123456789.987654321';
 sample.redirects.set('https://shope.ee/TESTONLY', title);
 sample.finals.set(title, '<html>TESTONLY book</html>');
 const affiliate = [...sample.redirects.keys()].find(key => key.startsWith('https://go.isclix.com') && sample.redirects.get(key).startsWith(canonical));
 sample.bundle.catalog = [{platform: 'shopee', product_url: canonical, aff_link: affiliate, category: 'Sách',
  observed_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 1000).toISOString(), price_vnd: 150000}];
 const coupon = sample.bundle.coupons.find(row => row.platform === 'shopee');
 coupon.product_url = canonical; coupon.source_url = canonical; coupon.aff_link = affiliate;
 const link = sample.bundle.links.find(row => row.platform === 'shopee');
 link.destination_url = canonical; link.aff_link = affiliate;
 const tracked = sample.redirects.get(affiliate);
 link.redirect_report.results = [{source_url: canonical, start_url: affiliate, final_url: tracked, status: 'PASS', http_status: 200,
  steps: [{url: affiliate, status: 302, location: tracked}, {url: tracked, status: 200, location: null}]}];
 coupon.classification = {...coupon.classification, all_categories: false, categories: ['Sách']};
 const final = title + '?af_siteid=7056405346456083290';
 const titleAffiliate = affiliate.replace(encodeURIComponent(canonical), encodeURIComponent(title));
 sample.redirects.set(titleAffiliate, final); sample.finals.set(final, '<html>TESTONLY book</html>');
 const result = await resolveProduct('https://s.shopee.vn/TESTONLY', {bundle: sample.bundle, ...options(sample)});
 assert.equal(result.primaryCoupon.id, coupon.id);
 assert.equal(result.primaryCoupon.discountVnd, 30000);
 assert.equal(result.primaryCoupon.rankingBasis, 'VERIFIED_PRICE');
 assert.equal(result.backupCoupons.length, 2);
 const selection = product => selectResolverCoupons(product, {coupons: [coupon], links: sample.bundle.links, ...options(sample)});
 assert.equal(selection({...identifyProduct(title), category: 'Sách'}).length, 1);
 for (const url of [title.replace('123456789.', '111111111.'), title.replace('.987654321', '.999999999'), title + '?variation=2'])
  assert.equal(selection({...identifyProduct(url), category: 'Sách'}).length, 0, url);
 coupon.product_url = 'https://evil.test/book';
 assert.equal(selection({...identifyProduct(title), category: 'Sách'}).length, 0);
});

test('missing codes preserve the tracked purchase action without fabricating backups', async () => {
 const sample = resolverSample(); sample.bundle.coupons = [];
 const db = await database(sample);
 try {
  const result = await (await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, options(sample))).json();
  assert.match(result.goPath, /^\/go\/resolve-/); assert.equal(result.primaryCoupon, null); assert.deepEqual(result.backupCoupons, []);
  assert.equal(result.couponStatus, 'SOURCE_REFRESH_REQUIRED'); assert.ok(copyGate(result.message));
  assert.equal(result.status, 'PURCHASE_ONLY');
 } finally { db.sql.close(); }
});

test('READY requires both a usable primary and a distinct unexpired backup', async () => {
 for (const count of [0, 1, 2, 3]) {
  const sample = resolverSample();
  sample.bundle.coupons = sample.bundle.coupons.filter(row => row.platform === 'tiki');
  sample.bundle.coupons.forEach((row, index) => {
   if (index >= count) row.expires_at = new Date(now).toISOString();
  });
  const db = await database(sample);
  try {
   const response = await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, options(sample));
   assert.equal(response.status, 200);
   const result = await response.json();
   assert.equal(result.status, count >= 2 ? 'READY' : 'PURCHASE_ONLY');
   assert.equal(result.backupCoupons.length, Math.max(0, count - 1));
   assert.equal(Boolean(result.primaryCoupon), count > 0);
   assert.equal((await resolverFetch(new Request('https://jayt.local' + result.goPath), {JAYT_DATA_DB: db}, options(sample))).status, 302);
  } finally { db.sql.close(); }
 }
});

test('duplicate feed codes cannot masquerade as backups; strongest eligible receipt wins', async () => {
 const sample = resolverSample(), product = identifyProduct(sample.products.shopee);
 const rows = sample.bundle.coupons.filter(row => row.platform === 'shopee');
 rows[1].code = ' ' + rows[0].code.toLowerCase() + ' ';
 rows[1].classification.discount_value = 40000;
 const ranked = selectResolverCoupons({...product, observedPrice: 150000},
  {coupons: rows, links: sample.bundle.links, ...options(sample)});
 assert.equal(ranked.length, 2);
 assert.equal(ranked[0].id, rows[1].id);
 assert.equal(ranked[0].discountVnd, 40000);
 assert.equal(ranked[1].id, rows[2].id);
 // With only duplicate receipts, preserve purchase and primary but do not claim READY.
 rows[2].code = rows[0].code.toLowerCase();
 const db = await database(sample);
 try {
  const response = await resolverFetch(request(product.url), {JAYT_DATA_DB: db}, options(sample));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.status, 'PURCHASE_ONLY');
  assert.equal(result.couponStatus, 'PRIMARY_ONLY');
  assert.deepEqual(result.backupCoupons, []);
  assert.match(result.goPath, /^\/go\/resolve-/);
 } finally { db.sql.close(); }
});

test('outside-catalog destinations require their own issuance authority on every platform', async () => {
 const sample = resolverSample();
 sample.bundle.templates = {};
 for (const [platform, start] of Object.entries(sample.products)) {
  const target = platform === 'cellphones' ? start.replace('testonly-phone', 'testonly-outside') :
   start.replace('987654321', '777777777');
  sample.finals.set(target, '<html>TESTONLY outside catalog</html>');
  await assert.rejects(resolveProduct(target, {bundle: sample.bundle, ...options(sample)}),
   // 14/11: Lazada campaign approved (AccessTrade 143): every platform now needs its own link template.
   /MISSING_LINK_TEMPLATE/, platform);
 }
});

test('fixtures cannot escape to production; missing issued templates do not mint links', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  assert.equal((await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, {...options(sample), fixtureOnly: false})).status, 503);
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
  assert.equal((await worker.fetch(request('https://127.0.0.1/'), {})).status, 422);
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
  const key = 'https://jayt.local/_resolver/' + result.goPath.slice('/go/resolve-'.length);
  const binding = await (await sample.linkCache.match(key)).json();
  binding.entry.aff_link = 'https://evil.test';
  await sample.linkCache.put(key, new Response(JSON.stringify(binding)));
  assert.equal((await resolverFetch(go, {JAYT_DATA_DB: db}, options(sample))).status, 410);
  sample.linkCache.entries.clear();
  db.sql.prepare('UPDATE resolver_links SET payload = ?').run(JSON.stringify(binding.entry));
  assert.equal((await resolverFetch(go, {JAYT_DATA_DB: db}, options(sample))).status, 410);
 } finally { db.sql.close(); }
});

test('cached GET/HEAD need zero D1 reads; shared bindings survive eviction and another region until expiry', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  const result = await (await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, options(sample))).json();
  const key = 'https://jayt.local/_resolver/' + result.goPath.slice('/go/resolve-'.length);
  const binding = await (await sample.linkCache.match(key)).json();
  const readForbidden = {prepare() { throw Error('D1_READ_FORBIDDEN'); }};
  for (const method of ['GET', 'HEAD']) {
   const response = await resolverFetch(new Request('https://jayt.local' + result.goPath, {method}),
    {JAYT_DATA_DB: readForbidden}, options(sample));
   assert.equal(response.status, 302);
   assert.equal(response.headers.get('Location'), binding.entry.aff_link);
   assert.equal(await response.text(), '');
  }
  sample.linkCache.entries.clear();
  const go = new Request('https://jayt.local' + result.goPath);
  const stored = db.sql.prepare('SELECT * FROM resolver_links WHERE id = ?').get(result.goPath.slice('/go/resolve-'.length));
  assert.equal(stored?.expires_at, result.expiresAt);
  for (const linkCache of [sample.linkCache, {async match() { return undefined; }}, null]) {
   for (const method of ['GET', 'HEAD']) {
    const response = await resolverFetch(new Request(go, {method}), {JAYT_DATA_DB: db},
     {...options(sample), linkCache, now: Date.parse(result.expiresAt) - 1});
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('Location'), binding.entry.aff_link);
    assert.equal(await response.text(), '');
   }
  }
  assert.equal((await resolverFetch(go, {JAYT_DATA_DB: db},
   {...options(sample), now: Date.parse(result.expiresAt)})).status, 410);
 } finally { db.sql.close(); }
});

test('missing edge cache never fetches or writes a new binding', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  const response = await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: db}, {...options(sample), linkCache: null});
  assert.equal(response.status, 503);
  assert.equal(sample.calls.length, 0);
  assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM resolver_links').get().n, 0);
 } finally { db.sql.close(); }
});

test('failed shared persistence never returns an edge-only purchase link', async () => {
 const sample = resolverSample(), db = await database(sample);
 try {
  for (const fail of [() => { throw Error('LINK_STORE_UNAVAILABLE'); }, () => ({success: false})]) {
   const unavailable = {prepare(query) {
    const statement = db.prepare(query);
    if (query.startsWith('INSERT INTO resolver_links')) statement.run = async () => fail();
    return statement;
   }};
   const response = await resolverFetch(request(sample.products.tiki), {JAYT_DATA_DB: unavailable}, options(sample));
   assert.notEqual(response.status, 200);
   assert.equal((await response.json()).goPath, undefined);
   assert.equal(sample.linkCache.entries.size, 0);
   assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM resolver_links').get().n, 0);
  }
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
  const input = {}, args = {input, now, root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'),
   publish: async (...values) => writes.push(values)};
  await runBuildSnapshot(args);
  assert.equal(JSON.parse(await readFile(join(dir, 'state/out/brand-safety-audit.json'), 'utf8')).checked, 0);
  const payload = JSON.parse(writes.find(([sql]) => sql === SNAPSHOT_WRITE)[1][1]);
  assert.deepEqual(payload.resolver.coupons, []); assert.deepEqual(payload.resolver.templates, {});
  assert.equal(payload.snapshot.resolver, undefined); assert.ok(!('input' in payload));
  const count = writes.length;
  await assert.rejects(runBuildSnapshot({...args, htmlFile: join(dir, 'missing.html')}));
  assert.equal(writes.length, count);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

}
{
const {readFile} = await import('node:fs/promises');
const {DatabaseSync} = await import('node:sqlite');
const {default: worker} = await import('../src/index.js');
const {resolverFetch} = await import('../src/resolver.js');
const {snapshotFetch} = await import('../src/snapshot.js');
const {expandLink, productIdentity, verifyIssuedAffiliate: verifyAffiliate} = await import('../lib/link-resolver.mjs');
const {copyGate} = await import('../lib/copy-gate.mjs');
const {resolverMainSample: resolverSample, mainNow: now} = await import('../fixtures/link-resolver.sample.mjs');
const {redirectResultPass} = await import('../lib/truth-and-affiliate-guard.mjs');
const {default: permissions} = await import('../config/campaign-permissions.json', {with: {type: 'json'}});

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

test('registered products removed from shelves mint resolver bindings that still redirect', async () => {
 const sample = resolverSample(), db = new DatabaseSync(':memory:');
 sample.bundle = JSON.parse(JSON.stringify(sample.bundle), (key, value) =>
  key === 'fixtureOnly' ? false : key === 'mode' && value === 'FIXTURE' ? 'HOST' : value);
 const shelf = sample.bundle.snapshot.shelves.find(row => row.id === 'deals');
 const env = {TRAFFIC_DISABLED: '1', JAYT_DATA_DB: {prepare(sql) { return {bind(...args) {
  const stmt = db.prepare(sql); return {first: async () => stmt.get(...args), run: async () => stmt.run(...args)};
 }}; }}};
 try {
  db.exec(await readFile(new URL('../migrations/v2-278-resolver.sql', import.meta.url), 'utf8'));
  // Leave routes intact: both removed and expired shelf entries must stop reusing snapshot paths.
  shelf.items = shelf.items.slice(0, 1).map(item => ({...item, expiresAt: new Date(now - 1).toISOString()}));
  for (const row of sample.cases) {
   const opts = {...options(sample), fixtureOnly: false}, started = performance.now();
   const old = await snapshotFetch(new Request('https://jayt.local' + row.goPath),
    {now, data: sample.bundle.snapshot, routes: sample.bundle.routes});
   assert.equal(old.status, 410);
   const response = await resolverFetch(req(row.input), env, opts);
   assert.equal(response.status, 200, await response.clone().text());
   const result = await response.json();
   assert.match(result.goPath, /^\/go\/resolver-[a-f0-9-]{36}$/);
   assert.equal(result.backupCoupons.length, 2); assert.ok(result.primaryCoupon);
   const purchase = await resolverFetch(new Request('https://jayt.local' + result.goPath), env, opts);
   assert.equal(purchase.status, 302);
   assert.equal(purchase.headers.get('location'), sample.bundle.routes.find(link => link.goPath === row.goPath).aff_link);
   assert.ok(performance.now() - started < 1500);
  }
 } finally { db.close(); }
});

test('identity preserves product and shop; validates short-link hosts before fetching', async () => {
 assert.deepEqual(Object.values(productIdentity('https://shopee.vn/name-i.12.34')).slice(0, 3), ['shopee', '34', '12']);
 assert.equal(productIdentity('https://www.tiktok.com/view/product/345?shop_id=12').itemId, '345');
 for (const input of ['https://evil.invalid/x', 'http://s.shopee.vn/x', 'https://s.shopee.vn.evil.invalid/x',
  'https://user:pass@s.shopee.vn/x', 'https://127.0.0.1/x', 'https://s.shopee.vn:444/x', 'https://shopee.vn/api/x']) {
  await assert.rejects(expandLink(input), /INVALID_LINK/);
 }
});

test('25 links outside public inventory mint verified purchase paths with live backups, including native LazAffiliate', async (t) => {
 const sample = resolverSample(), db = new DatabaseSync(':memory:');
 try {
  db.exec(await readFile(new URL('../migrations/v2-278-resolver.sql', import.meta.url), 'utf8'));
  db.exec(await readFile(new URL('../migrations/0278_resolver_links.sql', import.meta.url), 'utf8'));
  const env = {TRAFFIC_DISABLED: '1', JAYT_DATA_DB: {prepare(sql) { return {bind(...args) { const stmt = db.prepare(sql); return {
   first: async () => stmt.get(...args), run: async () => stmt.run(...args)}; }}; }}};
  const products = sample.bundle.routes.filter(link => sample.cases.some(row => row.goPath === link.goPath));
  sample.bundle.routes = sample.bundle.routes.filter(link => !products.includes(link));
  const shelf = sample.bundle.snapshot.shelves.find(row => row.id === 'deals');
  shelf.items = []; shelf.status = 'EMPTY'; shelf.emptyReason = 'Đang chọn món đáng tiền';
  // Exercise the issued-source contract for every exact product, without any template or catalog match.
  sample.bundle.resolver.issuedLinks = products.map(link => ({url: link.destination_url, aff_link: link.aff_link,
   affiliateEvidence: link.affiliateEvidence, verified: true, fixtureOnly: true, source: 'TESTONLY provider receipt'}));
  for (const link of products) {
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
   assert.equal(result.status, 'READY'); assert.equal(result.dataStatus, 'READY');
   assert.deepEqual(result.needsData, []); assert.equal(result.purchaseTarget, 'PRODUCT');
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
   const saved = JSON.parse(db.prepare('SELECT payload FROM resolver_links WHERE id = ?').get(result.goPath.slice('/go/resolver-'.length)).payload);
   assert.equal(saved.destination_url, productIdentity(entry.destination_url).url);
   assert.ok(redirectResultPass(saved.redirect_report.results[0], row.platform));
   assert.ok(performance.now() - at < 1500);
  }
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1500);
  t.diagnostic(`25 off-inventory links + affiliate /go: ${elapsed.toFixed(2)}ms total`);
 } finally { db.close(); }
});

test('multi-hop redirects terminate at product; loops, cross-platform and private redirects fail closed', async () => {
 const {fetchImpl, responses} = resolverSample(), start = 'https://s.shopee.vn/TESTONLY1';
 responses.set(start, {status: 302, headers: {location: '/SECOND'}});
 responses.set('https://s.shopee.vn/SECOND', {status: 302, headers: {location: 'https://shopee.vn/product/123/1'}});
 assert.equal((await expandLink(start, {fetchImpl})).itemId, '1');
 responses.set('https://s.shopee.vn/SECOND', {status: 302, headers: {location: 'https://shopee.vn/share/SECOND'}});
 responses.set('https://shopee.vn/share/SECOND', {status: 302, headers: {location: '/product/123/1'}});
 assert.equal((await expandLink(start, {fetchImpl})).itemId, '1');
 for (const location of ['http://127.0.0.1/', 'https://tiki.vn/x-p1.html', start]) {
  responses.set(start, {status: 302, headers: {location}});
  await assert.rejects(expandLink(start, {fetchImpl}), /INVALID_LINK|MISMATCH|LOOP/);
 }
});

test('production API follows product-shaped redirects before matching purchase links and coupons', async () => {
 const sample = resolverSample(), first = 'https://shopee.vn/product/123/1', final = 'https://shopee.vn/product/123/2';
 const calls = [], fetchImpl = async (url, options) => {
  calls.push(url);
  return sample.fetchImpl(url, options);
 };
 sample.responses.set(first, {status: 302, headers: {location: final}});
 for (const input of ['https://s.shopee.vn/TESTONLY1', first]) {
  calls.length = 0;
  const response = await resolverFetch(req(input), {}, {...options(sample), fetchImpl});
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(result.itemId, '2');
  assert.equal(result.goPath, sample.cases.find(row => row.input === final).goPath);
  assert.equal(result.backupCoupons.length, 2);
  assert.ok(calls.includes(first) && calls.includes(final));
 }
 for (const destination of ['https://127.0.0.1/product/123/2', 'https://tiki.vn/testonly-p2.html', first]) {
  sample.responses.set(final, {status: 302, headers: {location: destination}});
  calls.length = 0;
  const response = await resolverFetch(req(first), {}, {...options(sample), fetchImpl});
  assert.equal(response.status, 422);
  assert.equal((await response.json()).goPath, undefined);
  assert.ok(calls.every(url => url === first || url === final));
 }
 sample.responses.set(final, {status: 403});
 const blocked = await resolverFetch(req(first), {}, {...options(sample), fetchImpl});
 assert.equal(blocked.status, 200);
 assert.equal((await blocked.json()).itemId, '2');
});

test('no fixture leakage, expired codes, duplicate backups, or unverified tracking; missing inventory is explicit', async () => {
 const sample = resolverSample();
 assert.equal((await resolverFetch(req(sample.cases[0].input), {}, {...sample, now})).status, 503);
 sample.bundle.resolver.coupons[2].stop_display_at = new Date(now - 1).toISOString();
 const result = await (await resolverFetch(req(sample.cases[0].input), {}, options(sample))).json();
 assert.equal(result.primaryCoupon.code, 'TESTONLY2'); assert.equal(result.backupCoupons.length, 1);
 const broken = resolverSample();
 const shelf = broken.bundle.snapshot.shelves.find(row => row.id === 'deals');
 shelf.items = []; shelf.status = 'EMPTY'; shelf.emptyReason = 'Đang chọn món đáng tiền';
 broken.bundle.routes[0].redirect_report.results[0].final_url = broken.bundle.routes[0].destination_url;
 const held = await resolverFetch(req(broken.cases[0].input), {}, options(broken));
 assert.equal(held.status, 422);
 const fallback = await held.json();
 assert.equal(fallback.status, 'HELD');
 assert.equal(fallback.dataStatus, 'NEEDS_DATA');
 assert.deepEqual(fallback.needsData, ['PRODUCT_AFFILIATE_SOURCE']);
 assert.equal(fallback.purchaseTarget, null); assert.equal(fallback.goPath, null);
 assert.ok(fallback.primaryCoupon.goPath);
 const absent = resolverSample(); absent.bundle.resolver.coupons = [];
 const empty = await (await resolverFetch(req(absent.cases[0].input), {}, options(absent))).json();
 assert.equal(empty.primaryCoupon, null); assert.deepEqual(empty.backupCoupons, []); assert.ok(empty.goPath);
 assert.equal(empty.dataStatus, 'NEEDS_DATA');
 assert.deepEqual(empty.needsData, ['PRIMARY_COUPON_SOURCE', 'BACKUP_COUPON_SOURCE']);
});

test('coupon source gaps across five platforms preserve product actions and never claim READY', async () => {
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  for (const count of [0, 1, 2, 3]) {
   const sample = resolverSample(), row = sample.cases.find(row => row.platform === platform);
   const coupons = sample.bundle.resolver.coupons.filter(row => row.platform === platform);
   sample.bundle.resolver.coupons = coupons.slice(0, count);
   // Expired and aliased codes cannot fill the missing independent backup slot.
   if (count === 1) sample.bundle.resolver.coupons.push({...coupons[1], code: coupons[0].code},
    {...coupons[2], expires_at: new Date(now).toISOString()});
   const response = await resolverFetch(req(row.input), {}, options(sample)), result = await response.json();
   assert.equal(response.status, 200); assert.equal(result.goPath, row.goPath);
   assert.equal(result.purchaseTarget, 'PRODUCT'); assert.ok(copyGate(result.message));
   assert.equal(result.status, count >= 2 ? 'READY' : 'PURCHASE_ONLY');
   assert.equal(result.dataStatus, count >= 2 ? 'READY' : 'NEEDS_DATA');
   assert.deepEqual(result.needsData, count >= 2 ? [] : count ? ['BACKUP_COUPON_SOURCE'] : ['PRIMARY_COUPON_SOURCE', 'BACKUP_COUPON_SOURCE']);
   const selected = [result.primaryCoupon, ...result.backupCoupons].filter(Boolean);
   assert.equal(selected.length, count);
   assert.equal(new Set(selected.map(coupon => coupon.code)).size, count);
   assert.ok(selected.every(coupon => Date.parse(coupon.expiresAt) > now));
  }
 }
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
  db.exec(await readFile(new URL('../migrations/0278_resolver_links.sql', import.meta.url), 'utf8'));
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

}
