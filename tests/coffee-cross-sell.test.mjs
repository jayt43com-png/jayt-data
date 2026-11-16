import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {runPartnerOffersJob} from '../scripts/partner-offers-job.mjs';
import {collectDiscovery, publishDiscovery} from '../scripts/book-deals-sync.mjs';
import {fixtureHttp} from '../lib/fixture-http.mjs';
import {readCampaignStatus, campaignStatusReason} from '../lib/partner-campaign-status.mjs';
import {selectCrossSell, readCrossSellPicks, CROSS_SELL_CONTEXTS} from '../lib/cross-sell.mjs';
import {coffeeVouchers, coffeeGoods, coffeeInventoryStatus} from '../lib/coffee-inventory.mjs';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {discoveryReason} from '../src/discovery.js';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {sampleNow as now, observed_at, sampleMarketplaceFeed, sampleDeal} from '../fixtures/coffee-cross-sell.sample.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const partners = JSON.parse(await readFile(new URL('../fixtures/partner-offers.sample.json', import.meta.url), 'utf8'));
const partnerInput = () => ({...structuredClone(partners), now, http: fixtureHttp(partners.responses)});

test('campaign gate: API approval cannot replace approved status and a followed, tracked sample', async () => {
 const mutations = [
  gate => { gate.campaigns[0].status = 'pending'; },
  gate => { gate.campaigns[0].status = 'paused'; },
  gate => { gate.campaigns[0].checked_at = '2026-11-06T03:00:00Z'; },
  gate => { gate.campaigns[0].checked_at = '2026-11-08T03:00:00Z'; },
  gate => { gate.campaigns[0].redirect.final_url = gate.campaigns[0].source_url; },
  gate => { gate.campaigns[0].sample_link = gate.campaigns[0].source_url; },
  gate => { gate.campaigns[0].redirect.steps[0].location = 'https://example.invalid/'; },
  gate => { gate.campaigns[0].redirect.http_status = 403; },
  gate => { gate.campaigns[0].redirect.page_check = 'BLOCKED_OR_LOGIN'; },
  gate => { gate.campaigns.push(structuredClone(gate.campaigns[0])); }
 ];
 for (const mutate of mutations) {
  const input = partnerInput(); mutate(input.campaignStatus);
  const result = await runPartnerOffersJob(input);
  assert.equal(result.records.length, 2);
  assert.ok(result.records.every(row => row.partner !== 'highlands'));
  assert.match(result.held[0].reason, /^CAMPAIGN_/);
  assert.equal(result.publication, 'HELD_FIXTURE');
 }
 for (const campaignStatus of [null, {}, {schema: 'jayt-at-campaign-status-v1', campaigns: []}]) {
  assert.equal((await runPartnerOffersJob({...partnerInput(), campaignStatus})).records.length, 0);
 }
 const campaign = partners.campaigns.data[0];
 assert.equal(campaignStatusReason(partners.campaignStatus, campaign, 'highlandscoffee.com.vn', {now}), 'CAMPAIGN_STATUS_FIXTURE');
});

test('local status/picks loaders read supplied files; missing and corrupt input fails closed', async () => {
 const dir = await mkdtemp(join(process.cwd(), '.tmp-coffee-'));
 try {
  const status = join(dir, 'status.json'), picks = join(dir, 'picks.json');
  assert.equal(await readCampaignStatus(status), null);
  assert.equal(await readCrossSellPicks(picks), null);
  await writeFile(status, JSON.stringify(partners.campaignStatus));
  await writeFile(picks, JSON.stringify({schema: 'jayt-cross-sell-picks-v1', contexts: {}}));
  assert.deepEqual(await readCampaignStatus(status), partners.campaignStatus);
  assert.equal((await readCrossSellPicks(picks)).schema, 'jayt-cross-sell-picks-v1');
  await writeFile(status, '{'); await writeFile(picks, '{');
  assert.equal(await readCampaignStatus(status), null);
  assert.equal(await readCrossSellPicks(picks), null);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('coffee shelf: partners, sourced e-vouchers and discounted physical coffee goods retain their own kinds', async () => {
 const feed = sampleMarketplaceFeed();
 feed.records = feed.records.filter(row => !['tiki-204', 'shopee-205'].includes(row.id));
 const result = await collectDiscovery({fixtureOnly: true, partnerOffers: partners, marketplaceFeed: feed}, {now});
 assert.equal(result.records.filter(row => row.bucket === 'coffee_offers').length, 6);
 assert.equal(result.coffeeInventory.fresh_count, 6);
 assert.equal(result.coffeeInventory.total_count, 6);
 assert.equal(result.coffeeInventory.by_source.highlands.fresh, 1);
 assert.equal(result.coffeeInventory.by_source.thecoffeehouse.fresh, 1);
 assert.equal(result.coffeeInventory.by_source.shopee.fresh, 3);
 assert.equal(result.coffeeInventory.by_source.tiki.fresh, 1);
 assert.equal(result.coffeeInventory.status, 'ENOUGH_CANDIDATES');
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(result.honestyGate.status, 'PASS');
 assert.equal(result.affiliateGate.status, 'PASS');
 await assert.rejects(publishDiscovery(result, {}), /PUBLICATION_HELD/);
 const noPartners = await collectDiscovery({fixtureOnly: true, marketplaceFeed: sampleMarketplaceFeed()}, {now});
 assert.equal(noPartners.coffeeInventory.fresh_count, 6);
 assert.equal(noPartners.coffeeInventory.by_source.highlands.fresh, 0);
 assert.equal(coffeeVouchers({records: [sampleDeal(300, 'Ly giữ nhiệt', 'Nhà cửa'), sampleDeal(301, 'Cà phê gói', 'Đồ uống')]}, {now}).records.length, 0);
});

test('physical coffee goods: category, price, affiliate and source clock are required; voucher actions survive', async () => {
 const cup = sampleDeal(300, 'Ly giữ nhiệt', 'Nhà cửa'), coffee = sampleDeal(301, 'Cà phê gói', 'Đồ uống');
 const invalid = [
  {...cup, price_vnd: 80001}, {...cup, affiliate_url: cup.source_url},
  {...cup, source_updated_at: '2026-11-03T02:00:00Z'}, {...cup, in_stock: false},
  {...cup, category: 'Phụ kiện điện thoại'}, {...coffee, title: 'Máy pha cà phê'},
  {...coffee, category: 'Thiết bị điện'}, {...coffee, title: 'Cà phê gói thực phẩm chức năng'}
 ];
 for (const row of invalid) assert.equal(coffeeGoods({records: [row]}, {now}).records.length, 0);
 const result = coffeeGoods({records: [cup, coffee]}, {now});
 assert.equal(result.records.length, 2);
 assert.ok(result.records.every(row => row.kind === 'COFFEE_GOODS' && row.product_deal && row.source_updated_at === observed_at));
 assert.ok(result.records.every(row => row.source_url.includes('shopee.vn') && row.go_path.includes(encodeURIComponent(row.id))));
 const voucher = sampleMarketplaceFeed().records.find(row => row.id === 'shopee-201');
 assert.equal(coffeeVouchers({records: [voucher]}, {now}).records.length, 1);
 assert.equal(coffeeGoods({records: [voucher]}, {now}).records.length, 0);
});

test('coffee inventory reports all tracked vouchers and each source even when offers expire or are held', async () => {
 const feed = sampleMarketplaceFeed();
 feed.records.find(row => row.id === 'shopee-201').expires_at = '2026-11-06T02:00:00Z';
 feed.records.find(row => row.id === 'tiki-202').terms = '';
 const gate = structuredClone(partners); gate.campaignStatus.campaigns[0].status = 'pending';
 const result = await collectDiscovery({fixtureOnly: true, partnerOffers: gate, marketplaceFeed: feed}, {now});
 assert.equal(result.coffeeInventory.total_count, 8);
 assert.equal(result.coffeeInventory.fresh_count, 5);
 assert.deepEqual(result.coffeeInventory.by_source.highlands, {fresh: 0, total: 1});
 assert.deepEqual(result.coffeeInventory.by_source.shopee, {fresh: 3, total: 4});
 assert.deepEqual(result.coffeeInventory.by_source.tiki, {fresh: 1, total: 2});
 const empty = coffeeInventoryStatus([], {now});
 assert.equal(empty.status, 'MISSING_DATA'); assert.equal(empty.fresh_count, 0);
});

test('each context has two to three relevant, distinct, fresh items across at least two storefronts', () => {
 const feed = sampleMarketplaceFeed(), before = structuredClone(feed);
 for (const context of Object.keys(CROSS_SELL_CONTEXTS)) {
  const shelf = selectCrossSell(feed, context, {now});
  assert.equal(shelf.status, 'READY_OFFLINE', context);
  assert.ok(shelf.records.length >= 2 && shelf.records.length <= 3);
  assert.ok(new Set(shelf.records.map(row => row.merchant)).size >= 2);
  assert.equal(new Set(shelf.records.map(row => row.id)).size, shelf.records.length);
  for (const row of shelf.candidates) {
   assert.ok(CROSS_SELL_CONTEXTS[context].includes(row.cross_sell_category));
   assert.ok(now - Date.parse(row.source_updated_at) < 72 * 3600000);
   assert.equal(discoveryReason(row, now), null);
  }
  assert.equal(guardFeed(shelf.candidates, {now}).status, 'AVAILABLE');
  for (const row of shelf.records) {
   assert.equal(row.go_path, '/go/discovery?id=' + encodeURIComponent(row.id));
   assert.equal(row.source_url, row.go_path);
   assert.equal(row.affiliate_url, undefined);
  }
 }
 assert.deepEqual(feed, before);
 const onlyOne = selectCrossSell({records: [feed.records[0]]}, 'cinema_dn', {now});
 assert.equal(onlyOne.status, 'INSUFFICIENT_VERIFIED_DEALS');
 assert.equal(onlyOne.records.length, 1);
});

test('editorial SKU order is respected after category/freshness/discount/affiliate checks', () => {
 const feed = sampleMarketplaceFeed();
 const picks = {schema: 'jayt-cross-sell-picks-v1', contexts: {coffee_work: [{merchant: 'shopee', sku: '106'}, {merchant: 'shopee', sku: '101'}]}};
 assert.equal(selectCrossSell(feed, 'coffee_work', {now, picks}).records[0].id, 'shopee-106');
 feed.records.find(row => row.sku === '106').source_updated_at = '2026-11-04T03:00:00Z';
 assert.ok(selectCrossSell(feed, 'coffee_work', {now, picks}).records.every(row => row.id !== 'shopee-106'));
});

test('truth and affiliate gates reject stale sources, fake discounts, wrong category/owner, raw links while approved Lazada passes', () => {
 const original = sampleMarketplaceFeed().records[0];
 for (const mutate of [
  row => { row.source_updated_at = '2026-11-04T03:00:00Z'; },
  row => { row.source_updated_at = '2026-11-08T03:00:00Z'; },
  row => { delete row.source_updated_at; delete row.priceSource.source_updated_at; },
  row => { row.observed_at = '2026-11-08T03:00:00Z'; },
  row => { row.price_vnd = 80001; }, row => { row.price_vnd = 0; },
  row => { row.affiliate_url = row.source_url; },
  row => { row.affiliate_url = row.affiliate_url.replace('7056405346456083290', '123'); },
  row => { row.affiliate_url = row.affiliate_url.replace('/product/1/101', '/product/1/102'); row.source_url += '?wrong=1'; },
  row => { row.in_stock = false; }, row => { row.category = 'Sách'; },
  row => { row.status = 'HELD'; }, row => { delete row.priceSource; }
 ]) {
  const row = structuredClone(original); mutate(row);
  assert.equal(selectCrossSell({records: [row]}, 'cinema_dn', {now}).records.length, 0, JSON.stringify(row));
 }
 const lazada = {...original, merchant: 'lazada', source_url: 'https://lazada.vn/test-only', affiliate_url:
  'https://go.isclix.com/deep_link/7056405346456083290/5087153089503673507?url=https%3A%2F%2Flazada.vn%2Ftest-only'};
 assert.equal(marketplaceDeals({records: [lazada]}, {now}).records.length, 1);
});

test('raw AT datafeed supplies real listing/sale fields, source clocks, category, voucher terms and expiry', () => {
 const row = sampleDeal(301, 'E-voucher Highlands cà phê', 'Voucher đồ uống');
 const raw = {id: row.id, product_id: row.product_id, domain: 'shopee.vn', name: row.title, cate: row.category,
  price: '100000', discount: '80000', url: row.source_url, aff_link: row.affiliate_url, image: row.image_url,
  update_time: observed_at, inventory_status: 'available', desc: row.terms, end_date: row.expires_at};
 const feed = {fixtureOnly: true, provider: 'ACCESSTRADE_DATAFEED', observed_at, data: [raw]};
 assert.equal(coffeeVouchers(feed, {now}).records.length, 1);
 // Raw feeds may omit all source labels; totals must use the same URL resolver as accepted records.
 delete raw.domain;
 for (const sourceField of ['url', 'product_url', 'source_url', 'affiliate_only']) {
  const input = {...raw}; delete input.url;
  if (sourceField !== 'affiliate_only') input[sourceField] = row.source_url;
  const result = coffeeVouchers({...feed, data: [input]}, {now});
  assert.equal(result.records.length, 1, sourceField);
  const inventory = coffeeInventoryStatus(result.records, {now, tracked: result.tracked});
  assert.deepEqual(inventory.by_source.shopee, {fresh: 1, total: 1}, sourceField);
  assert.equal(inventory.by_source.unknown, undefined, sourceField);
  assert.equal(Object.values(inventory.by_source).reduce((sum, source) => sum + source.total, 0), inventory.total_count);
 }
 const expired = coffeeVouchers({...feed, data: [{...raw, end_date: '2026-11-06T02:00:00Z'}]}, {now});
 assert.deepEqual(coffeeInventoryStatus(expired.records, {now, tracked: expired.tracked}).by_source.shopee, {fresh: 0, total: 1});
 delete raw.end_date;
 assert.equal(coffeeVouchers(feed, {now}).held[0].reason, 'VOUCHER_TERMS_OR_EXPIRY_MISSING');
 raw.expires_at = row.expires_at;
 assert.equal(coffeeVouchers(feed, {now}).records.length, 0, 'a price freshness cutoff is not a voucher redemption expiry');
 raw.url = 'https://shopee.vn/product/1/999';
 assert.equal(marketplaceDeals(feed, {now}).records.length, 0, 'raw source and affiliate destination must match');
});

test('nested fixture campaign proof cannot be promoted by omitting the outer fixture flag', async () => {
 const bundle = structuredClone(partners); delete bundle.fixtureOnly;
 const result = await collectDiscovery({partnerOffers: bundle}, {now});
 assert.equal(result.fixtureOnly, true); assert.equal(result.publication, 'HELD_FIXTURE');
});
