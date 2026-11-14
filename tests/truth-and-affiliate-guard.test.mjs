import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {test} from 'node:test';
import {join} from 'node:path';
import {guardFeed, guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {runDealJob} from '../scripts/deal-feed-job.mjs';
import {runCouponJob} from '../scripts/coupon-job.mjs';
import {runFeedJob} from '../scripts/price-feed-job.mjs';
import {runTikTokJob} from '../scripts/tiktok-feed-job.mjs';
import {runShopItemsJob} from '../scripts/shopee-shop-items-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const fixture = JSON.parse(await readFile(new URL('./fixtures/affiliate-and-truth-guard.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.now), options = {now};
const good = fixture.valid[0];
const proof = value => ({value, source_url: 'https://api.accesstrade.vn/v1/datafeeds', product_url: 'https://shopee.vn/fixture', observed_at: fixture.now});
const noWrite = () => { throw Error('D1_ACCESS_FORBIDDEN'); };

test('five channels pass offline; no metrics or tracking are manufactured', () => {
 const original = JSON.stringify(fixture.valid);
 for (const record of fixture.valid) assert.equal(guardRecord(record, options).status, 'AVAILABLE', record.id);
 assert.equal(JSON.stringify(fixture.valid), original);
 for (const channel of Object.values(permissions.channels)) for (const right of ['campaign', 'api', 'link', 'image', 'publication']) assert.ok(channel[right]);
});
test('declared held channels cannot inherit a domain approval, with or without campaign IDs', () => {
 for (const [base, merchant, domain] of [[0, 'shopee-direct', 'shopee.vn'], [1, 'tiktok-creator', 'tiktok.com']]) {
  const record = {...fixture.valid[base], merchant, domain};
  assert.ok(guardRecord(record, options).reasons.includes('CAMPAIGN_NOT_APPROVED'));
  assert.ok(guardRecord({...record, platform: merchant}, options).reasons.includes('CAMPAIGN_NOT_APPROVED'));
  assert.equal(guardRecord({...record, merchant: undefined, platform: merchant}, options).status, 'HELD');
 }
 assert.equal(guardRecord({...fixture.valid[1], platform: 'TikTok Shop', domain: 'tiktok.com'}, options).status, 'AVAILABLE');
});

test('customer platform labels agree with internal merchant keys without bypassing held channels', () => {
 for (const [index, platform] of [[0, 'Shopee'], [1, 'TikTok Shop'], [2, 'Tiki'], [3, 'CellphoneS'], [4, 'Lazada']]) {
  const record = {...fixture.valid[index], platform};
  assert.equal(guardRecord(record, options).status, 'AVAILABLE', platform);
 }
 assert.equal(guardRecord({...fixture.valid[2], platform: 'Tiki', merchant: 'tikivn'}, options).status, 'AVAILABLE');
 assert.ok(guardRecord({...good, platform: 'Shopee', merchant: 'shopee-direct'}, options).reasons.includes('CHANNEL_DECLARATION_MISMATCH'));
});

test('campaign approval does not grant link permission', () => {
 for (const link of ['NOT_VERIFIED', 'HELD', undefined]) {
  const config = structuredClone(permissions);
  config.channels.shopee.link = link;
  assert.deepEqual(guardRecord(good, {...options, config}).reasons, ['LINK_NOT_PERMITTED']);
 }
});
// 14/11: the repo config now has Lazada APPROVED; the 'pending AT 143' case keeps its protection by running under a config where the campaign is still pending.
const pendingLazada = structuredClone(permissions); pendingLazada.channels.lazada.campaign = 'PENDING_APPROVAL'; pendingLazada.channels.lazada.publication = 'HELD';
for (const {name, base, patch, reason} of fixture.invalid) test(name, () => {
 const own = name === 'pending AT 143' ? {...options, config: pendingLazada} : options;
 const record = {...fixture.valid[base], ...patch}, result = guardRecord(record, own);
 assert.equal(result.status, 'HELD');
 assert.deepEqual(result.reasons, [reason]);
 assert.equal(guardFeed([good, record], own).status, 'HELD');
});
test('proof binds the exact value, source and observation clock, including real zero stock', () => {
 for (const [field, value] of [['rating', 4.5], ['reviewCount', 0], ['productSold', 42], ['stock', 0]]) {
  assert.equal(guardRecord({...good, [field]: value, fieldEvidence: {[field]: proof(value)}}, options).status, 'AVAILABLE');
  for (const patch of [{value: null}, {source_url: null}, {product_url: null}, {product_url: 'https://shopee.vn/other'},
   {source_url: 'https://evil.invalid/made-up'}, {source_url: 'https://api.accesstrade.vn/unknown'},
   {source_url: 'https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn'}, {source_url: 'https://shopee.vn/other'},
   {observed_at: '2026-11-08T00:00:00Z'}, {observed_at: '2026-10-01T00:00:00Z'}]) {
   assert.equal(guardRecord({...good, [field]: value, fieldEvidence: {[field]: {...proof(value), ...patch}}}, options).status, 'HELD');
  }
 }
 assert.ok(guardRecord({...good, rating: 0, fieldEvidence: {rating: proof(0)}}, options).reasons.includes('INVALID_RATING'));
 assert.ok(guardRecord({...good, marketplaceEvidence: {productSold: 30}}, options).reasons.includes('UNSOURCED_SALES'));
 assert.equal(guardRecord({...good, rating: 4.9, fieldEvidence: {rating: {value: 4.9, source_url: 'https://shopee.vn/fixture', observed_at: fixture.now}}}, options).status, 'AVAILABLE');
});
test('only a sourced exact expiry can drive a timer; stale or made-up seconds fail', () => {
 const record = {...good, countdownSeconds: 60, fieldEvidence: {countdownSeconds: {...proof(60), expires_at: '2026-11-07T10:01:00Z', exact: true}}};
 assert.equal(guardRecord(record, options).status, 'AVAILABLE');
 assert.equal(guardRecord({...record, countdownSeconds: 600}, options).status, 'HELD');
 assert.equal(guardRecord({...good, expires_at: '2026-11-06T00:00:00Z'}, options).reasons[0], 'EXPIRED');
 const offset = {...proof(60), observed_at: '2026-11-07T17:00:00+07:00', expires_at: '2026-11-07T17:01:00+07:00', exact: true};
 assert.equal(guardRecord({...good, countdownSeconds: 60, fieldEvidence: {countdownSeconds: offset}}, options).status, 'AVAILABLE');
});
test('go routes resolve to approved JayT links; aliases cannot hide bad links', () => {
 const go = {...good, aff_link: null, goPath: '/go/fixture'};
 assert.equal(guardRecord(go, {...options, goRoutes: {'/go/fixture': good.aff_link}}).status, 'AVAILABLE');
 assert.equal(guardRecord(go, {...options, goRoutes: {'/go/fixture': 'https://shopee.vn/fixture'}}).status, 'HELD');
 assert.equal(guardRecord({...good, affiliate_url: 'https://shopee.vn/fixture'}, options).status, 'HELD');
 for (const link of [good.aff_link.replace('7056405346456083290', '123'), good.aff_link.replace('shopee.vn', 'evil.invalid'), good.aff_link + '&url=https://shopee.vn/other']) {
  assert.equal(guardRecord({...good, aff_link: link}, options).status, 'HELD');
 }
 assert.equal(guardRecord({...fixture.valid[4], affiliateEvidence: null}, options).status, 'HELD');
 const config = structuredClone(permissions);
 config.channels.lazada.campaign = 'APPROVED'; config.channels.lazada.publication = 'ALLOWED_WITH_GUARD';
 const pending = {...good, ...fixture.invalid.find(row => row.name === 'pending AT 143').patch};
 assert.equal(guardRecord(pending, {...options, config}).status, 'AVAILABLE');
 assert.equal(guardRecord({...good, status: 'HELD'}, options).status, 'HELD');
});

test('deal dry-run gates pending Lazada and foreign publisher before any D1 access', async () => {
 const row = {domain: 'cellphones.com.vn', merchant: 'Cửa hàng A', product_id: 'fixture', name: 'Sạc dự phòng', price: 100000, discount: 70000, discount_rate: 0.3, status_discount: 1, update_time: '07-11-2026', aff_link: fixture.valid[3].aff_link};
 const job = {domain: row.domain, pagesOverride: [{rows: [row], evidence: {observed_at: fixture.now}}]};
 const deps = {now: () => now, query: noWrite, fetchImpl: noWrite};
 assert.equal((await runDealJob(job, deps)).status, 'DRY_RUN');
 for (const execute of [false, true]) {
  const result = await runDealJob({...job, execute, pagesOverride: [{rows: [{...row, aff_link: row.aff_link.replace('7056405346456083290', '123')}], evidence: {observed_at: fixture.now}}]}, deps);
  assert.equal(result.status, 'HELD'); assert.equal(result.writes, 0);
  assert.equal(result.guard.held[0].reasons[0], 'AFFILIATE_OWNERSHIP_UNVERIFIED');
 }
 const lazada = {...row, domain: 'lazada.vn', cate: 'fixture', aff_link: fixture.invalid.find(row => row.name === 'pending AT 143').patch.aff_link};
 const directory = await mkdtemp(join(process.cwd(), '.tmp-truth-'));
 try {
  const categoriesFile = join(directory, 'categories.json'); await writeFile(categoriesFile, '["fixture"]');
  const result = await runDealJob({domain: 'lazada.vn', categoriesFile, pagesOverride: [{rows: [lazada], evidence: {observed_at: fixture.now}}]}, deps);
  // Campaign approved (14/11): the campaign gate no longer holds Lazada; every other gate still applies. The still-pending case is covered by the 'pending AT 143' test with an injected config.
  assert.equal((result.guard?.held ?? []).some(entry => entry.reasons?.includes('CAMPAIGN_NOT_APPROVED')), false);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('one captured Tiki price passes only in the private price context', async () => {
 const sample = JSON.parse((await readFile(new URL('../docs-argon/mau-Tiki.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
 const source = new URL(sample.sourceUrl);
 const record = {merchant: 'tiki', product_id: source.pathname.match(/-p(\d+)\.html$/)[1],
  spid: source.searchParams.get('spid'), product_url: sample.sourceUrl,
  price_vnd: sample.observedPrice, listing_price_vnd: sample.discountEvidence.listingPrice};
 const records = [record];
 const privateOptions = {now: Date.parse(sample.observedAt), purpose: 'price-observation'};
 const before = guardFeed(records, {now: privateOptions.now});
 assert.equal(before.checked, 1);
 assert.equal(before.held.length, 1);
 assert.ok(before.held.every(row => row.reasons.length === 1 && row.reasons[0] === 'MISSING_AFF_LINK'));
 const accepted = guardFeed(records, privateOptions);
 assert.equal(accepted.status, 'AVAILABLE'); assert.equal(accepted.checked, 1);
 assert.deepEqual(accepted.held, []);
 // A record cannot grant itself the private writer's exception.
 assert.deepEqual(guardRecord({...record, purpose: 'price-observation'}, {now: privateOptions.now}).reasons, ['MISSING_AFF_LINK']);
 // The writer context cannot exempt an offer without the source price shape.
 for (const patch of [{product_id: null}, {spid: ''}, {price_vnd: null}, {listing_price_vnd: null}, {merchant: 'shopee'}]) {
  assert.ok(guardRecord({...record, ...patch}, privateOptions).reasons.includes('MISSING_AFF_LINK'));
 }
 const invalid = [
  [{aff_link: sample.sourceUrl}, ['UNWRAPPED_AFF_LINK']],
  [{publicLinks: {source: sample.sourceUrl}}, ['MISSING_AFF_LINK', 'UNWRAPPED_AFF_LINK']],
  [{rating: 5}, ['UNSOURCED_RATING']],
  [{listing_price_vnd: sample.observedPrice, discount_rate: 10}, ['FAKE_DISCOUNT_STRIPPED']],
  [{expires_at: sample.observedAt}, ['EXPIRED']]
 ];
 // Deliberate mutations test rejection reasons, not real-feed publication coverage.
 for (const [patch, reasons] of invalid) {
  const after = guardFeed([{...record, ...patch}], privateOptions);
  assert.equal(after.status, 'HELD');
  assert.equal(after.checked, 1);
  assert.equal(after.held.length, 1);
  assert.equal(after.held[0].index, 0);
  assert.deepEqual(after.held[0].reasons, reasons);
 }
});

test('private price CSV needs no affiliate map; invalid supplied links exclude only their rows', async () => {
 const spidsFile = new URL('../test/fixtures/price-feed-spids.json', import.meta.url);
 const feedFile = new URL('../test/fixtures/price-feed.csv', import.meta.url);
 const job = {spidsFile, feedFile, lastModified: fixture.now, previousRows: 6};
 const deps = {now: () => now, query: noWrite, fetchImpl: noWrite};
 assert.equal((await runFeedJob(job, deps)).status, 'DRY_RUN');
 const held = await runFeedJob({...job, affiliateLinks: {'201': 'https://tiki.vn/mau-p101.html?spid=201'}}, deps);
 assert.equal(held.status, 'DRY_RUN'); assert.equal(held.writes, 0); assert.equal(held.records, 3);
 assert.deepEqual(held.guard.held[0].reasons, ['UNWRAPPED_AFF_LINK']);
 const affiliateLinks = Object.fromEntries(['201', '202', '203', '206'].map(spid => [spid,
  fixture.valid[2].aff_link.split('?')[0] + '?url=' + encodeURIComponent('https://tiki.vn/mau-p' + (Number(spid) - 100) + '.html?spid=' + spid)]));
 assert.equal((await runFeedJob({...job, affiliateLinks}, deps)).status, 'DRY_RUN');
});

test('coupon dry-run rejects a 2042 source expiry even when parser hides it', async () => {
 const row = {id: 'fixture', merchant: 'shopee', campaign_id: permissions.channels.shopee.campaignId,
  name: 'Giảm 10%', content: 'Điều kiện thử nghiệm', coupons: [{coupon_code: 'FIXTURE'}], status: 1,
  link: 'https://shopee.vn/fixture', aff_link: good.aff_link, start_time: '2026/11/06 00:00', end_time: '2042/03/31 00:00'};
 const result = await runCouponJob({publisherId: permissions.publisherId, previousRows: 1, pagesOverride: [{rows: [row], evidence: {endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false', observed_at: fixture.now}}]}, {now: () => now, query: noWrite, fetchImpl: noWrite});
 assert.equal(result.status, 'HELD'); assert.equal(result.guard.held[0].reasons[0], 'SUSPICIOUS_EXPIRY');
});

test('TikTok dry-run holds missing affiliate; sourced sales alone do not authorize publication', async () => {
 const directory = await mkdtemp(join(process.cwd(), '.tmp-truth-'));
 try {
  const envFile = join(directory, 'fixture.env'); await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=offline-fixture');
  const row = {title: 'Bình giữ nhiệt', sales_price: 80000, original_price: 100000, units_sold: 50, has_inventory: true, sale_region: 'VN', shop: 'Shop A'};
  const fetchImpl = async () => new Response(JSON.stringify({data: {products: [row], total_count: 1}}), {headers: {'content-type': 'application/json'}});
  const result = await runTikTokJob({dryRun: true, envFile}, {now: () => now, fetchImpl});
  assert.equal(result.accepted, 0); assert.equal(result.reasons.MISSING_AFF_LINK, 1); assert.equal(result.writes, 0);
  row.aff_link = fixture.valid[1].aff_link;
  const unbound = await runTikTokJob({dryRun: true, envFile}, {now: () => now, fetchImpl});
  assert.equal(unbound.accepted, 0); assert.equal(unbound.reasons.UNSOURCED_SALES, 1);
  row.product_url = 'https://www.tiktok.com/fixture';
  assert.equal((await runTikTokJob({dryRun: true, envFile}, {now: () => now, fetchImpl})).accepted, 1);
  row.product_url = 'https://www.tiktok.com/other';
  const mismatch = await runTikTokJob({dryRun: true, envFile}, {now: () => now, fetchImpl});
  assert.equal(mismatch.accepted, 0); assert.equal(mismatch.reasons.AFFILIATE_DESTINATION_MISMATCH, 1);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('shop dry-run rejects a valid-shaped link owned by another publisher', async () => {
 const directory = await mkdtemp(join(process.cwd(), '.tmp-truth-'));
 try {
  const shopsFile = join(directory, 'shops.json'); await writeFile(shopsFile, '["778899"]');
  const source = 'https://shopee.vn/fixture';
  const row = {domain: 'shopee.vn', product_id: 'fixture', shop_id: 778899, shop_name: 'Shop A', name: 'Bình giữ nhiệt', price: 150000,
   image: 'https://cf.shopee.vn/fixture.jpg', url: source, update_time: '07-11-2026T09:00:00',
   aff_link: 'https://go.isclix.com/deep_link/123?url=' + encodeURIComponent(source)};
  const job = {shopsFile, pagesOverride: {stop: 'SHORT_PAGE', pages: [{page: 1, rows: [row], evidence: {endpoint: 'https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=1', observed_at: fixture.now}}]}};
  const deps = {now: () => now, query: noWrite, fetchImpl: noWrite};
  const held = await runShopItemsJob(job, deps);
  assert.equal(held.status, 'HELD'); assert.ok(held.guard, JSON.stringify(held)); assert.equal(held.guard.held[0].reasons[0], 'AFFILIATE_OWNERSHIP_UNVERIFIED');
  row.aff_link = row.aff_link.replace('/123?', '/7056405346456083290?');
  assert.equal((await runShopItemsJob(job, deps)).status, 'DRY_RUN');
 } finally { await rm(directory, {recursive: true, force: true}); }
});
