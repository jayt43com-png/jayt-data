import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, writeFile, unlink, rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {matchCoupons} from '../lib/coupon-matcher.mjs';
import {calculateFinalPrice, compareFinalPrices} from '../lib/final-price.mjs';
import {packageCatalog, packagePdp} from '../lib/pdp-packager.mjs';
import {canonicalGroupKey, matchCanonicalProducts} from '../lib/canonical-matcher.mjs';
import {finalPriceSample, sampleCoupon, sampleWallet, now} from '../fixtures/final-price.sample.mjs';
import {collectFinalPrices, validatePricePayload, runFinalPriceJob} from '../scripts/final-price-job.mjs';
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';
import {collectTikTokShopProducts} from '../scripts/tiktokshop-feed-job.mjs';
import {collectLazadaProducts} from '../scripts/lazada-feed-job.mjs';
import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
import {couponMultiSample, sampleNow} from '../fixtures/coupon-multi.sample.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const sample = await finalPriceSample(), item = {...sample.records[0], shop_id: '800001'};
const coupon = sampleCoupon(item), classified = patch => ({classification: {...coupon.classification, ...patch}});
const payment = (patch, offerPatch) => ({sourceWalletOffers: sampleWallet(item, patch, offerPatch)});
const paymentOptions = {paymentMethod: 'TESTONLY-WALLET'};
const cases = [
 ['no coupon', {}, [], {}, 100000],
 ['amount', {}, [coupon], {}, 80000],
 ['percent', {}, [sampleCoupon(item, classified({kind: 'PERCENT', discount_value: null, discount_percentage: 10, max_value: 40000}))], {}, 90000],
 ['percent cap', {}, [sampleCoupon(item, classified({kind: 'PERCENT', discount_value: null, discount_percentage: 10, max_value: 5000}))], {}, 95000],
 ['amount cap', {}, [sampleCoupon(item, classified({max_value: 5000}))], {}, 95000],
 ['discount clamps to item', {}, [sampleCoupon(item, classified({discount_value: 200000}))], {}, 0],
 ['expired', {}, [sampleCoupon(item, {expires_at: '2026-11-06T00:00:00Z'})], {}, 100000],
 ['expiry boundary', {}, [sampleCoupon(item, {expires_at: new Date(now).toISOString()})], {}, 100000],
 ['display window boundary', {}, [sampleCoupon(item, {stop_display_at: new Date(now).toISOString()})], {}, 100000],
 ['not started', {}, [sampleCoupon(item, {not_before: '2026-11-07T05:00:00Z'})], {}, 100000],
 ['unknown start', {}, [sampleCoupon(item, {not_before: null})], {}, 100000],
 ['invalid calendar date', {}, [sampleCoupon(item, {expires_at: '2026-11-31T00:00:00Z'})], {}, 100000],
 ['minimum not met', {}, [sampleCoupon(item, classified({minimum_spend: 100001}))], {}, 100000],
 ['minimum equal to item', {}, [sampleCoupon(item, classified({minimum_spend: 100000}))], {}, 80000],
 ['unknown minimum', {}, [sampleCoupon(item, classified({minimum_spend: null}))], {}, 100000],
 ['wrong shop', {}, [sampleCoupon(item, {scope: 'shop', shop_id: 'other'})], {}, 100000],
 ['matching shop', {}, [sampleCoupon(item, {scope: 'shop', shop_id: item.shop_id})], {}, 80000],
 ['missing shop', {}, [sampleCoupon(item, {scope: 'shop', shop_id: null})], {}, 100000],
 ['wrong platform', {}, [sampleCoupon(item, {platform: 'shopee'})], {}, 100000],
 ['wrong category', {}, [sampleCoupon(item, classified({all_categories: false, categories: ['Sách']}))], {}, 100000],
 ['matching category', {}, [sampleCoupon(item, classified({all_categories: false, categories: [item.category]}))], {}, 80000],
 ['unknown category', {}, [sampleCoupon(item, classified({all_categories: null}))], {}, 100000],
 ['new customer unconfirmed', {}, [sampleCoupon(item, classified({new_customer_only: true}))], {}, 100000],
 ['new customer confirmed', {}, [sampleCoupon(item, classified({new_customer_only: true}))], {is_new_customer: true}, 80000],
 ['existing customer', {}, [sampleCoupon(item, classified({new_customer_only: true}))], {is_new_customer: false}, 100000],
 ['unknown percent cap', {}, [sampleCoupon(item, classified({kind: 'PERCENT', discount_value: null, discount_percentage: 10}))], {}, 100000],
 ['percent over 100', {}, [sampleCoupon(item, classified({kind: 'PERCENT', discount_value: null, discount_percentage: 101, max_value: 40000}))], {}, 100000],
 ['negative amount', {}, [sampleCoupon(item, classified({discount_value: -1}))], {}, 100000],
 ['fractional amount', {}, [sampleCoupon(item, classified({discount_value: 1.5}))], {}, 100000],
 ['zero benefit', {}, [sampleCoupon(item, classified({discount_value: 0}))], {}, 100000],
 ['freeship is not item discount', {}, [sampleCoupon(item, classified({kind: 'FREESHIP'}))], {}, 100000],
 ['coins are not cash', {}, [sampleCoupon(item, classified({kind: 'COINS'}))], {}, 100000],
 ['manual payment stacks', payment(), [coupon], paymentOptions, 70000],
 ['payment review expired', payment({reviewUntil: new Date(now).toISOString()}), [coupon], paymentOptions, 80000],
 ['payment not manual', payment({entryMode: 'FEED'}), [coupon], paymentOptions, 80000],
 ['payment source missing', payment({sourceUrl: null}), [coupon], paymentOptions, 80000],
 ['payment wrong product', payment({productId: 'other'}), [coupon], paymentOptions, 80000],
 ['payment does not stack', payment({}, {stackableWithCoupons: false}), [coupon], paymentOptions, 80000],
 ['payment method unconfirmed', payment(), [coupon], {}, 80000],
 ['payment percent uses after-coupon amount', payment({}, {kind: 'PERCENT', discount_value: null, discount_percentage: 10, max_value: 40000}), [coupon], paymentOptions, 72000]
];
assert.equal(cases.length, 40);
for (const [name, patch, coupons, extra, expected] of cases) test('price oracle: ' + name, () => {
 const input = {...item, ...patch}, before = structuredClone(input);
 const result = calculateFinalPrice(input, {now, coupons, ...extra});
 assert.equal(result.finalPrice, expected);
 assert.equal(result.price - result.couponDiscount - result.paymentDiscount, expected);
 assert.equal(result.steps.at(-1).balance, expected);
 assert.deepEqual(input, before);
 for (const step of result.steps) assert.ok(step.sourceUrl.startsWith('https://go.isclix.com/'));
});

test('matcher returns eligible codes with reasons and rejects stale, bare, unrelated and fixture sources', () => {
 const result = matchCoupons(item, [coupon, sampleCoupon(item, {id: 'wrong-shop', scope: 'shop', shop_id: 'other'})], {now});
 assert.equal(result.applicable.length, 1); assert.match(result.applicable[0].reason, /20\.000đ/);
 assert.ok(result.rejected[0].reasons.includes('SHOP_MISMATCH'));
 for (const patch of [{observed_at: '2026-11-01T00:00:00Z'}, {observed_at: '2026-11-08T00:00:00Z'},
  {affiliate_url: item.product_url}, {item_id: 'other'}, {product_url: 'https://shopee.vn/other'},
  {validation: 'HELD'}, {source_url: null}, {source_url: 'invalid-source'}, {scope: null}, {code: 123},
  classified({discount_percentage: -1}), classified({all_categories: false, categories: 'Sách'})]) {
  assert.equal(matchCoupons(item, [sampleCoupon(item, patch)], {now}).applicable.length, 0, JSON.stringify(patch));
 }
 assert.equal(matchCoupons({...item, fixtureOnly: false}, [coupon], {now}).applicable.length, 0);
});

test('best code maximizes capped cash saving without stacking incompatible codes', () => {
 const smaller = sampleCoupon(item, {id: 'small', code: 'SMALL', ...classified({discount_value: 10000})});
 const result = calculateFinalPrice(item, {now, coupons: [smaller, coupon]});
 assert.equal(result.finalPrice, 80000); assert.equal(result.applicableCoupons.length, 2);
 assert.equal(result.steps[1].code, coupon.code);
 assert.deepEqual(result, calculateFinalPrice(item, {now, coupons: [coupon, smaller]}));
 const routed = sampleCoupon(item, {affiliate_url: null, goPath: '/go/TESTONLY'});
 const projected = calculateFinalPrice(item, {now, coupons: [routed], goRoutes: {'/go/TESTONLY': item.aff_link}});
 assert.equal(projected.finalPrice, 80000); assert.equal(projected.steps[1].sourceUrl, item.aff_link);
});

test('wallet offer expiry, future starts, unknown minimum, absent method and unknown percentages never reduce price', () => {
 for (const patch of [{expires_at: new Date(now).toISOString()}, {starts_at: '2026-11-07T05:00:00Z'},
  {minimum_spend: null}, {minimum_spend: 80001}, {kind: 'PERCENT', discount_value: null, discount_percentage: 10},
  {paymentMethod: null}, {platform: 'shopee'}]) {
  assert.equal(calculateFinalPrice({...item, ...payment({}, patch)}, {now, coupons: [coupon], ...paymentOptions}).finalPrice, 80000);
 }
 assert.equal(calculateFinalPrice({...item, ...payment({offers: {}})}, {now, ...paymentOptions}).finalPrice, 100000);
});

test('comparison has ten synthetic groups, five platforms and no merged capacity, plug or edition', () => {
 const groups = matchCanonicalProducts(sample.records);
 assert.equal(groups.length, 10);
 for (const group of groups) {
  const comparison = compareFinalPrices(group.records, {now});
  assert.equal(comparison.finalPriceTable.length, 5);
  assert.equal(comparison.crossPlatform.platforms.length, 5);
  assert.equal(comparison.crossPlatform.lowestObserved[0].platform, 'tiki');
  const base = group.records[0];
  for (const change of [{capacity: '256GB'}, {capacity: '512GB'}, {plug: 'US'}, {plug: 'EU'}, {edition: '2024'}, {edition: '2025'}]) {
   assert.notEqual(canonicalGroupKey(base), canonicalGroupKey({...base, ...change}));
  }
 }
});

test('one platform, ranges and missing exact variant prices never claim lowest', () => {
 for (const records of [[item], [item, {...item, id: 'second-shop'}]]) {
  assert.deepEqual(compareFinalPrices(records, {now}).crossPlatform.lowestObserved, []);
 }
 const ranged = {...item, priceKind: 'VARIANT_RANGE', priceMin: 80000, priceMax: 120000};
 const result = calculateFinalPrice(ranged, {now, coupons: [coupon]});
 assert.equal(result.finalPrice, null); assert.deepEqual(result.steps, []);
 assert.deepEqual(compareFinalPrices([ranged], {now}).crossPlatform.lowestObserved, []);
 assert.throws(() => compareFinalPrices([item, {...item, model: 'DIFFERENT'}], {now}), /MIXED_CANONICAL_GROUPS/);
 assert.deepEqual(compareFinalPrices([item, {...item, platform: 'shopee', aff_link: item.product_url}], {now}).crossPlatform.lowestObserved, []);
});

test('PDP embeds validated calculations, retains actions, and reads a complete page from one SQLite row', async () => {
 const result = packageCatalog(sample.records, {now});
 assert.equal(result.writes, 0); assert.equal(result.publication, 'HELD_FIXTURE');
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(await readFile(new URL('../migrations/v2-49-pdp-and-indexes.sql', import.meta.url), 'utf8'));
  const insert = db.prepare('INSERT INTO catalog_items (id,platform,status,pdp_payload_json,updated_at) VALUES (?,?,?,?,?)');
  for (const record of result.records) {
   // The existing stress fixture deliberately shares ids across platforms.
   const key = record.platform + ':' + record.id;
   insert.run(key, record.platform, 'HELD', record.pdp_payload_json, record.observed_at);
   const payload = JSON.parse(db.prepare('SELECT pdp_payload_json FROM catalog_items WHERE id=?').get(key).pdp_payload_json);
   assert.equal(payload.schema, 'jayt-pdp-v1'); assert.equal(payload.finalPriceTable.length, 5);
   assert.equal(validatePricePayload(payload), true);
   assert.equal(payload.crossPlatform.status, 'COMPARED');
   assert.equal(payload.offer.aff_link, record.aff_link); assert.equal(payload.offer.publicLinks.source, record.aff_link);
   assert.equal(payload.alternatives.length, 3);
   assert.ok(payload.alternatives.every(other => other.offer.platform !== record.platform));
   assert.equal(new Set(payload.alternatives.map(other => other.id)).size, 3);
   for (const price of payload.finalPriceTable) {
    assert.equal(price.finalPrice, price.price - price.couponDiscount - price.paymentDiscount);
    assert.ok(Number.isSafeInteger(price.finalPrice) && price.finalPrice >= 0);
   }
  }
 } finally { db.close(); }
});

test('dry-run job emits a comparison table but never calls synthetic groups real-feed acceptance', () => {
 const result = collectFinalPrices({batches: [sample], coupons: {records: [coupon], fixtureOnly: true}}, {now});
 assert.equal(result.groups.length, 10); assert.equal(result.records.length, 50);
 assert.equal(result.honestyGate.status, 'PASS'); assert.equal(result.writes, 0);
 assert.equal(result.acceptance.realGroups, 0); assert.equal(result.acceptance.status, 'MISSING_REAL_COMPARISONS');
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.affiliateGate.redirectVerification, 'NOT_CHECKED_OFFLINE');
 const bad = JSON.parse(result.records[0].pdp_payload_json);
 bad.finalPriceTable[0].finalPrice++;
 assert.throws(() => validatePricePayload(bad), /ARITHMETIC/);
 const single = JSON.parse(packagePdp(item, {now}).pdp_payload_json);
 single.crossPlatform.lowestObserved = [{id: item.id, platform: item.platform, finalPrice: 100000}];
 assert.throws(() => validatePricePayload(single), /LOWEST_CLAIM/);
 const empty = collectFinalPrices({}, {now});
 assert.equal(empty.honestyGate.status, 'NO_DATA'); assert.equal(empty.acceptance.realGroups, 0);
 assert.throws(() => collectFinalPrices({batches: [{}]}, {now}), /BATCHES/);
 assert.throws(() => collectFinalPrices({}, {now: NaN}), /CLOCK/);
});

test('actual job parsers feed the projection without inventing canonical identity for their samples', async () => {
 const read = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
 const shopee = collectShopeeProducts(await read('fixtures/at-datafeed-shopee.sample.json'), {now});
 const tiktokshop = collectTikTokShopProducts(await read('fixtures/tiktokshop-product-feeds.sample.json'), {now});
 const lazada = collectLazadaProducts({csv: await readFile(new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url), 'utf8')}, {now});
 const result = collectFinalPrices({fixtureOnly: true, batches: [shopee, tiktokshop, lazada]}, {now});
 assert.ok(result.records.length > 0); assert.equal(result.honestyGate.status, 'PASS');
 assert.ok(result.groups.every(group => group.status === 'INSUFFICIENT_PLATFORMS'));
 assert.equal(result.acceptance.realGroups, 0);
 assert.equal(result.publication, 'HELD_FIXTURE');
 await assert.rejects(runFinalPriceJob({now}), /INPUT_REQUIRED/);
});

test('alternatives and calculations ignore commission and preserve input order independence', () => {
 const a = packageCatalog(sample.records, {now});
 const b = packageCatalog([...sample.records].reverse().map(row => ({...row, commission: Infinity})), {now});
 for (const record of a.records) {
  const other = b.records.find(row => row.id === record.id && row.platform === record.platform);
  assert.deepEqual(JSON.parse(record.pdp_payload_json).alternatives, JSON.parse(other.pdp_payload_json).alternatives);
 }
 const payload = JSON.parse(packagePdp(item, {now, coupons: [coupon]}).pdp_payload_json);
 assert.equal(payload.finalPriceTable[0].finalPrice, 80000);
});

test('legacy HELD_FIXTURE producer envelopes and rows never become real comparison evidence', () => {
 const unmarked = sample.records.map(({fixtureOnly, ...row}) => row);
 for (const input of [
  {publication: 'HELD_FIXTURE', records: unmarked},
  {batches: [{publication: 'HELD_FIXTURE', records: unmarked}]},
  {records: unmarked.map(row => ({...row, publication: 'HELD_FIXTURE'}))}
 ]) {
  const result = collectFinalPrices(input, {now});
  assert.equal(result.fixtureOnly, true); assert.equal(result.groups.length, 10);
  assert.equal(result.acceptance.realGroups, 0); assert.equal(result.publication, 'HELD_FIXTURE');
 }
 assert.throws(() => collectFinalPrices({schema: 'unknown'}, {now}), /INPUT_SCHEMA/);
 for (const input of [{schema: sample.schema, records: []}, {fixtureOnly: 'true'},
  {batches: [{fixtureOnly: 1, records: [item]}]}, {records: [{...item, fixtureOnly: 'true'}]},
  {records: [item], coupons: {fixtureOnly: 'true', records: [coupon]}}]) {
  assert.throws(() => collectFinalPrices(input, {now}), /FIXTURE_FLAG/);
 }
});

test('fixture peers and alternatives cannot affect a nonfixture page or its lowest claim', () => {
 // Simulate a production flag only to exercise isolation; these remain synthetic test values.
 const result = collectFinalPrices({batches: [{records: [{...item, fixtureOnly: false}]}, sample]}, {now});
 const row = result.records.find(row => !row.fixtureOnly), payload = JSON.parse(row.pdp_payload_json);
 assert.equal(payload.comparison.length, 1); assert.equal(payload.finalPriceTable.length, 1);
 assert.deepEqual(payload.crossPlatform.lowestObserved, []); assert.deepEqual(payload.alternatives, []);
 assert.equal(result.acceptance.realGroups, 0);
 assert.equal(result.groups.filter(group => group.fixtureOnly).length, 10);
 const peers = sample.records.filter(row => row.model === item.model && row.platform !== item.platform);
 assert.throws(() => compareFinalPrices([{...item, fixtureOnly: false}, ...peers], {now}), /MIXED_FIXTURE/);
});

test('legacy fixture coupons and manual payment layers never discount a nonfixture item', () => {
 const realFlag = {...item, fixtureOnly: false};
 const heldCoupon = {...coupon, fixtureOnly: false, publication: 'HELD_FIXTURE'};
 assert.equal(matchCoupons(realFlag, [heldCoupon], {now}).applicable.length, 0);
 for (const sourceWalletOffers of [sampleWallet(item, {publication: 'HELD_FIXTURE'}),
  sampleWallet(item, {}, {publication: 'HELD_FIXTURE'})]) {
  assert.equal(calculateFinalPrice({...realFlag, sourceWalletOffers}, {now, ...paymentOptions}).finalPrice, 100000);
 }
 const result = collectFinalPrices({records: [realFlag], coupons: {publication: 'HELD_FIXTURE', records: [{...coupon, fixtureOnly: false}]}}, {now});
 assert.equal(JSON.parse(result.records[0].pdp_payload_json).finalPriceTable[0].couponDiscount, 0);
});

test('validated go routes resolve to affiliate sources for sale, coupon and manual payment steps', () => {
 const goRoutes = {'/go/TESTONLY': item.aff_link};
 const routed = {...item, aff_link: null, goPath: '/go/TESTONLY', ...payment({sourceUrl: item.aff_link})};
 const result = calculateFinalPrice(routed, {now, ...paymentOptions, goRoutes,
  coupons: [{...coupon, affiliate_url: null, aff_link: '/go/TESTONLY'}]});
 assert.equal(result.finalPrice, 70000); assert.equal(result.aff_link, item.aff_link);
 assert.equal(result.steps.length, 3);
 assert.ok(result.steps.every(step => step.sourceUrl === item.aff_link));
});

test('dry-run resolves offer go routes consistently before validating price payloads and still gates affiliates', () => {
 const path = '/go/TESTONLY', goRoutes = {[path]: item.aff_link};
 for (const patch of [{aff_link: path}, {aff_link: null, affiliate_url: path}, {aff_link: null, goPath: path}]) {
  const routed = {...item, ...patch, ...payment({sourceUrl: item.aff_link})};
  const result = collectFinalPrices({records: [routed], coupons: [{...coupon, affiliate_url: null, aff_link: path}]},
   {now, ...paymentOptions, goRoutes});
  assert.equal(result.records.length, 1); assert.equal(result.held.length, 0);
  const payload = JSON.parse(result.records[0].pdp_payload_json);
  assert.equal(validatePricePayload(payload), true);
  assert.equal(payload.offer.aff_link, item.aff_link);
  assert.equal(payload.comparison[0].aff_link, payload.finalPriceTable[0].aff_link);
  assert.equal(payload.finalPriceTable[0].finalPrice, 70000);
  assert.ok(payload.finalPriceTable[0].steps.every(step => step.sourceUrl === item.aff_link));
  assert.equal(result.writes, 0); assert.equal(result.affiliateGate.redirectVerification, 'NOT_CHECKED_OFFLINE');
 }
 for (const routes of [{}, {[path]: item.product_url}, {[path]: item.aff_link.replace('/deep_link/', '/invalid/')}]) {
  const result = collectFinalPrices({records: [{...item, aff_link: path}]}, {now, goRoutes: routes});
  assert.equal(result.records.length, 0); assert.equal(result.held.length, 1);
 }
});

test('payload schema rejects swapped discounts, raw step links, duplicate rows and false source clocks', () => {
 const payload = JSON.parse(packagePdp({...item, ...payment()}, {now, coupons: [coupon], ...paymentOptions}).pdp_payload_json);
 assert.equal(validatePricePayload(payload), true);
 const mutations = [
  p => { p.finalPriceTable[0].couponDiscount = 10000; p.finalPriceTable[0].paymentDiscount = 20000; },
  p => { p.finalPriceTable[0].steps[0].sourceUrl = item.product_url; },
  p => { p.finalPriceTable[0].steps[1].sourceUrl = item.product_url; },
  p => { p.finalPriceTable.push(p.finalPriceTable[0]); },
  p => { p.finalPriceTable[0].observedAt = '2026-11-08T00:00:00Z'; },
  p => { p.finalPriceTable[0].steps[2].expiresAt = new Date(now).toISOString(); },
  p => { p.crossPlatform.checkedAt = 'invalid'; }
 ];
 for (const mutate of mutations) {
  const changed = structuredClone(payload); mutate(changed);
  assert.throws(() => validatePricePayload(changed), /PDP_/);
 }
});

test('real multi-coupon parser contract feeds five-platform pricing without promoting its synthetic rows', () => {
 const coupons = collectMultiCoupons(couponMultiSample(), {now: sampleNow});
 assert.ok(coupons.records.length > 0);
 // Match the explicit synthetic source clock, without refreshing any production record.
 const records = sample.records.map(row => ({...row, observed_at: new Date(sampleNow).toISOString(), observedAt: new Date(sampleNow).toISOString()}));
 const result = collectFinalPrices({schema: sample.schema, fixtureOnly: true, records, coupons}, {now: sampleNow});
 assert.equal(result.honestyGate.status, 'PASS'); assert.equal(result.groups.length, 10);
 assert.equal(result.acceptance.realGroups, 0); assert.equal(result.writes, 0);
 for (const row of result.records) assert.equal(validatePricePayload(JSON.parse(row.pdp_payload_json)), true);
});

test('local JSON dry-run and CLI apply a manual payment only when its method is explicitly selected', async () => {
 const directory = await mkdtemp(new URL('../.tmp-final-price-', import.meta.url)), inputFile = join(directory, 'input.json');
 try {
  await writeFile(inputFile, JSON.stringify({...sample, records: [{...item, ...payment()}], coupons: [coupon]}));
  const baseline = await runFinalPriceJob({inputFile, now});
  assert.equal(JSON.parse(baseline.records[0].pdp_payload_json).finalPriceTable[0].finalPrice, 80000);
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/final-price-job.mjs', import.meta.url)),
   '--input', inputFile, '--now', new Date(now).toISOString(), '--dry-run', '--payment-method', paymentOptions.paymentMethod], {encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  const result = JSON.parse(cli.stdout), payload = JSON.parse(result.records[0].pdp_payload_json);
  assert.equal(payload.finalPriceTable[0].finalPrice, 70000);
  assert.equal(result.mode, 'DRY_RUN'); assert.equal(result.writes, 0);
  assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.honestyGate.status, 'PASS');
 } finally {
  await unlink(inputFile); await rmdir(directory);
 }
});
