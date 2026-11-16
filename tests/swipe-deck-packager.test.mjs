import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {prepareSwipeItems, packageSwipeDecks} from '../lib/swipe-deck-packager.mjs';
import {currentSnapshot, validateSnapshot, schemaErrors} from '../lib/site-snapshot.mjs';
import {copyGate, honestyGate} from '../lib/copy-gate.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {sampleCoupon} from '../fixtures/final-price.sample.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

// Synthetic offline sources only; no network and no publication artifacts.
async function fixture() {
 const input = await snapshotSample();
 for (const row of input.catalog.records) {
  row.category = 'Đồ dùng kiểm thử';
  row.brand = 'TEST';
  row.model = 'TESTMODEL-' + row.id.split('-').at(-1);
  row.image_url = 'https://salt.tikicdn.com/TESTONLY.jpg';
 }
 input.imageRegistry = {schema: 'jayt-image-registry-v1', images: [{
  url: input.catalog.records[0].image_url, sourceUrl: input.links[0].destination_url,
  observedAt: new Date(now).toISOString(), license: 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY', aiGenerated: false,
  quality: {width: 720, height: 720, whiteRatio: .5, topBandRatio: 0, sharpness: 100,
   contentHash: 'a'.repeat(64), perceptualHash: '0123456789abcdef'}
 }]};
 const seed = input.catalog.records.find(row => row.platform === 'shopee');
 input.feeds.coupons.records = [sampleCoupon(seed, {title: 'Mã kiểm thử', terms: 'Áp dụng mọi ngành hàng cho đơn từ 0 đồng.'})];
 return input;
}
const build = input => buildSnapshot(input, {now, allowFixtures: true});
const pool = snapshot => [...snapshot.swipeDecks.dailyQuickSwipe, ...snapshot.swipeDecks.swapCandidates];
const options = input => ({now, links: input.links, allowFixtures: true});

function addVenues(snapshot, links) {
 const original = snapshot.shelves.find(s => s.id === 'deals').items.find(row => row.goPath);
 const target = snapshot.shelves.find(s => s.id === 'danang-coffee');
 target.items.push(...[0, 1, 2].map(i => ({...Object.fromEntries(Object.entries(structuredClone(original)).filter(([key]) => key !== 'marketplaceEvidence')), id: 'TESTONLY-venue-' + i, rank: target.items.length + i + 1,
  title: 'Điểm hẹn kiểm thử ' + i, title_short: 'Điểm hẹn kiểm thử ' + i, priceVnd: 100000 + i * 1000,
  ...(original.best_coupon ? {price_after_coupon: 100000 + i * 1000 - original.best_coupon.discount_vnd} : {}),
  ...(original.saving_vnd ? {saving_vnd: original.price_original - (100000 + i * 1000)} : {}),
  openingHours: {schedule: {week: Object.fromEntries(Array.from({length: 7}, (_, d) => [d, [['08:00', '12:00']]]))},
   checkedAt: original.source.checkedAt, expiresAt: original.expiresAt}, isOpenNow: true})));
 target.status = 'READY'; target.emptyReason = null;
 snapshot.swipeDecks = packageSwipeDecks(snapshot, {now, links});
}

test('builder packages five platforms, preloaded equivalent swaps, exact coupons and three sourced facts', async () => {
 const input = await fixture(), snapshot = build(input);
 const deck = snapshot.swipeDecks;
 assert.equal(deck.dailyQuickSwipe.length, 10);
 assert.equal(new Set(deck.dailyQuickSwipe.map(card => card.platform)).size, 5);
 assert.deepEqual(deck.coverage, {status: 'PARTIAL', missingReasons: ['OPEN_VENUES_BELOW_2']});
 assert.ok(deck.headToHeadPairs.length);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 for (const card of pool(snapshot)) {
  assert.ok(card.image && card.goPath.startsWith('/go/snapshot-'));
  assert.equal(card.threeSecondSummary.length, 3);
  for (const entry of card.threeSecondSummary) {
   assert.ok(copyGate(entry.text));
   assert.ok(honestyGate(entry, {snapshot, ...options(input)}));
  }
  assert.ok(card.swapCandidateIds.length >= 1 && card.swapCandidateIds.length <= 2);
  for (const id of card.swapCandidateIds) {
   const other = pool(snapshot).find(row => row.id === id);
   assert.ok(other);
   assert.equal(other.groupKey, card.groupKey);
   assert.notEqual(other.platform, card.platform);
   assert.ok(Math.max(other.priceVnd, card.priceVnd) <= Math.min(other.priceVnd, card.priceVnd) * 1.25);
  }
 }
 const coupon = pool(snapshot).find(row => row.bestCouponInline)?.bestCouponInline;
 assert.ok(coupon);
 assert.equal(coupon.code, 'TESTONLY20');
 assert.equal(coupon.discountVnd, 20000);
 assert.ok(coupon.source.goPath.startsWith('/go/snapshot-'));
 for (const pair of deck.headToHeadPairs) {
  const cards = pair.itemIds.map(id => pool(snapshot).find(row => row.id === id));
  assert.ok(cards.length >= 2 && cards.length <= 3);
  assert.equal(new Set(cards.map(row => row.platform)).size, cards.length);
  assert.ok(cards.every(row => row.groupKey === pair.groupKey && row.priceVnd <= pair.budgetVnd));
 }
});

test('broad categories and nearby prices never substitute for sourced equivalent needs', async () => {
 const input = await fixture();
 for (const row of input.catalog.records) {
  row.subType = ['shopee', 'lazada'].includes(row.platform) ? 'Cáp sạc' : 'Bình giữ nhiệt';
 }
 const snapshot = build(input), cards = pool(snapshot);
 assert.ok(cards.length);
 assert.equal(new Set(cards.map(card => card.groupKey)).size, 2);
 for (const card of cards) for (const id of card.swapCandidateIds) {
  const other = cards.find(row => row.id === id);
  assert.equal(['shopee', 'lazada'].includes(card.platform), ['shopee', 'lazada'].includes(other.platform));
 }
 assert.ok(snapshot.swipeDecks.headToHeadPairs.length);
 for (const pair of snapshot.swipeDecks.headToHeadPairs) {
  const offers = pair.itemIds.map(id => cards.find(row => row.id === id));
  assert.ok(offers.every(row => row.groupKey === pair.groupKey));
 }
 // Reprepare from category-only source records, clearing previously trusted groups.
 const sources = new Map(snapshot.shelves.flatMap(shelf => shelf.items.map(item => [item.id, {category: 'Đồ dùng kiểm thử'}])));
 prepareSwipeItems(snapshot, {sources, now});
 const unproven = packageSwipeDecks(snapshot, {now, links: input.links});
 assert.equal(unproven.dailyQuickSwipe.length, 0);
 assert.equal(unproven.swapCandidates.length, 0);
 assert.equal(unproven.headToHeadPairs.length, 0);
 for (const shelf of snapshot.shelves) for (const item of shelf.items) item.swipeGroup = 'category:legacy';
 const legacy = packageSwipeDecks(snapshot, {now, links: input.links});
 assert.equal(legacy.dailyQuickSwipe.length, 0);
 assert.equal(legacy.headToHeadPairs.length, 0);
});

test('source subtypes or exact product variants provide grouping evidence, never generic category aliases', () => {
 const records = [
  {category: 'Điện tử'},
  {category: 'Điện tử', subType: 'Điện tử'},
  {category: 'Điện tử', subType: '  Cáp sạc  '},
  {category: 'Điện tử', sub_type: 'cáp sạc'},
  {category: 'Điện tử', brand: 'TEST', model: 'MODEL-1', capacity: '10000mAh'},
  {category: 'Điện tử', brand: 'TEST', model: 'MODEL-1', capacity: '10000mAh'},
  {category: 'Điện tử', brand: 'TEST', model: 'MODEL-1', capacity: '20000mAh'},
  {category: 'Điện tử', brand: 'TEST'},
  {category: 'Điện tử', subType: 'Rẻ nhất'}
 ];
 const items = records.map((_, i) => ({id: String(i), swipeGroup: 'category:stale'}));
 prepareSwipeItems({shelves: [{id: 'deals', items}]}, {sources: new Map(records.map((row, i) => [String(i), row])), now});
 for (const i of [0, 1, 7, 8]) assert.equal(items[i].swipeGroup, undefined);
 assert.ok(items[2].swipeGroup.startsWith('subtype:'));
 assert.equal(items[2].swipeGroup, items[3].swipeGroup);
 assert.ok(items[4].swipeGroup.startsWith('identity:'));
 assert.equal(items[4].swipeGroup, items[5].swipeGroup);
 assert.notEqual(items[4].swipeGroup, items[6].swipeGroup);
});

test('two open venues are interleaved; closing hours are reevaluated on read without stale deck cards', async () => {
 const input = await fixture(), snapshot = build(input);
 addVenues(snapshot, input.links);
 assert.equal(snapshot.swipeDecks.dailyQuickSwipe.length, 12);
 assert.equal(snapshot.swipeDecks.coverage.status, 'READY');
 assert.equal(snapshot.swipeDecks.dailyQuickSwipe.filter(row => row.kind === 'venue').length, 2);
 assert.deepEqual(validateSnapshot(snapshot, schema, options(input)).errors, []);
 for (const card of pool(snapshot)) {
  assert.ok(card.threeSecondSummary.every(entry => Date.parse(card.expiresAt) <= Date.parse(entry.expiresAt)));
  if (card.kind === 'venue') assert.equal(card.expiresAt, '2026-11-07T05:00:00.000Z');
 }
 const shortHours = structuredClone(snapshot);
 const hoursExpiry = new Date(now + 600000).toISOString();
 for (const shelf of shortHours.shelves) for (const item of shelf.items)
  if (item.openingHours) item.openingHours.expiresAt = hoursExpiry;
 const shortDeck = packageSwipeDecks(shortHours, options(input));
 assert.ok(shortDeck.dailyQuickSwipe.filter(card => card.kind === 'venue').every(card => card.expiresAt === hoursExpiry));
 const afterClosing = packageSwipeDecks(snapshot, {links: input.links, now: now + 3600000});
 assert.ok(afterClosing.dailyQuickSwipe.every(row => row.kind === 'product'));
 assert.ok(afterClosing.coverage.missingReasons.includes('OPEN_VENUES_BELOW_2'));
 const production = structuredClone(snapshot); production.fixtureOnly = false;
 const routes = input.links.map(link => ({...link, fixtureOnly: false,
  redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 assert.equal(currentSnapshot(production, {now, links: routes}).swipeDecks.coverage.status, 'READY');
 const closed = currentSnapshot(production, {now: now + 3600000, links: routes});
 assert.ok(closed.swipeDecks.dailyQuickSwipe.every(row => row.kind === 'product'));
 const stopped = structuredClone(production);
 for (const shelf of stopped.shelves) for (const item of shelf.items) if (item.bestCouponInline)
  item.bestCouponInline.expiresAt = new Date(now + 1800000).toISOString();
 const afterCoupon = currentSnapshot(stopped, {now: now + 1800000, links: routes});
 assert.ok(pool(afterCoupon).every(card => card.bestCouponInline === null));
 assert.ok(afterCoupon.shelves.every(shelf => shelf.items.every(item => !item.bestCouponInline)));
 // A fixture snapshot must never expose its synthetic deck at the public reader.
 assert.equal(currentSnapshot(snapshot, options(input)).swipeDecks.dailyQuickSwipe.length, 0);
});

test('swaps prefer two different marketplaces and comparisons keep every offer in the same price range', async () => {
 const input = await fixture(), snapshot = build(input);
 const shelf = snapshot.shelves.find(row => row.id === 'deals');
 const seeds = ['shopee', 'lazada', 'tiki'].map(platform => structuredClone(shelf.items.find(row => row.platform === platform)));
 for (const row of snapshot.shelves) if (['deals', 'books', 'quick-picks'].includes(row.id)) row.items = [];
 shelf.items = [seeds[0], seeds[1], {...structuredClone(seeds[1]), id: seeds[1].id + '-second'}, seeds[2]];
 shelf.items.forEach((row, i) => { row.priceVnd = 100000 + i * 1000; });
 let deck = packageSwipeDecks(snapshot, options(input));
 const cards = [...deck.dailyQuickSwipe, ...deck.swapCandidates];
 const anchor = cards.find(row => row.id === seeds[0].id);
 assert.deepEqual(anchor.swapCandidateIds.map(id => cards.find(row => row.id === id).platform), ['lazada', 'tiki']);
 assert.ok(deck.headToHeadPairs.some(pair => pair.itemIds.length === 3));
 // Both extremes fit the anchor's range, but do not fit each other's range.
 shelf.items = seeds;
 seeds.forEach((row, i) => { row.priceVnd = [100000, 80000, 125000][i]; });
 deck = packageSwipeDecks(snapshot, options(input));
 const compared = [...deck.dailyQuickSwipe, ...deck.swapCandidates];
 assert.ok(deck.headToHeadPairs.length);
 for (const pair of deck.headToHeadPairs) {
  const prices = pair.itemIds.map(id => compared.find(row => row.id === id).priceVnd);
  assert.ok(Math.max(...prices) <= Math.min(...prices) * 1.25);
 }
});

test('missing feeds, images, category, comparable prices and tracked redirects never get invented', async () => {
 const input = await fixture();
 for (const row of input.catalog.records) {
  if (row.platform === 'shopee') delete row.category;
  if (row.platform === 'lazada') row.image_url = 'javascript:bad';
 }
 const snapshot = build(input);
 assert.ok(snapshot.swipeDecks.coverage.missingReasons.includes('MISSING_PLATFORM:shopee'));
 assert.ok(snapshot.swipeDecks.coverage.missingReasons.includes('MISSING_PLATFORM:lazada'));
 assert.ok(pool(snapshot).every(card => !['shopee', 'lazada'].includes(card.platform)));
 const changed = structuredClone(snapshot);
 for (const shelf of changed.shelves) for (const row of shelf.items) if (row.platform !== 'tiki') row.priceVnd = 1000000;
 const narrow = packageSwipeDecks(changed, {now, links: input.links});
 assert.ok([...narrow.dailyQuickSwipe, ...narrow.swapCandidates].every(row => row.platform !== 'tiki'));
 const links = structuredClone(input.links);
 for (const link of links) link.redirect_report.results[0].final_url = link.destination_url;
 assert.equal(packageSwipeDecks(snapshot, {now, links}).dailyQuickSwipe.length, 0);
 assert.equal(buildSnapshot({}, {now}).swipeDecks.coverage.status, 'EMPTY');
});

test('coupon matching rejects wrong shop, minimum, customer, payment, dead reports and expiry', async () => {
 for (const patch of [
  {scope: 'shop', shop_id: 'WRONG-SHOP'},
  {classification: {kind: 'AMOUNT', discount_value: 20000, minimum_spend: 10000000, all_categories: true, new_customer_only: false}},
  {classification: {kind: 'AMOUNT', discount_value: 20000, minimum_spend: 0, all_categories: true, new_customer_only: true}},
  {payment_method: 'MoMo'}, {expires_at: new Date(now - 1).toISOString()}
 ]) {
  const input = await fixture(); Object.assign(input.feeds.coupons.records[0], patch);
  assert.ok(pool(build(input)).every(card => card.bestCouponInline === null));
 }
 const input = await fixture(), coupon = input.feeds.coupons.records[0];
 input.couponVotes = {events: Array.from({length: 3}, (_, i) => ({id: 'report-' + i, platform: coupon.platform,
  coupon_id: coupon.id, type: 'report_dead', created_at: new Date(now - 1000).toISOString()}))};
 assert.ok(pool(build(input)).every(card => card.bestCouponInline === null));
});

test('inline coupons keep a positive payable price and label shop-only conditions', async () => {
 const input = await fixture(), seed = input.catalog.records.find(row => row.platform === 'shopee');
 const coupon = input.feeds.coupons.records[0];
 coupon.classification = {...coupon.classification, kind: 'PERCENT', discount_value: null, discount_percentage: 100, max_value: 10000000};
 const free = build(input);
 assert.ok(pool(free).every(card => card.bestCouponInline === null));
 // A lower-ranked valid code must survive rejection of a zero-payable match.
 input.feeds.coupons.records.push(sampleCoupon(seed, {id: 'TESTONLY-BACKUP', code: 'TESTBACKUP',
  title: 'Mã dự phòng kiểm thử', terms: 'Áp dụng mọi ngành hàng cho đơn từ 0 đồng.'}));
 const backup = pool(build(input)).find(card => card.bestCouponInline)?.bestCouponInline;
 assert.equal(backup?.code, 'TESTBACKUP');
 assert.ok(backup.remainingVnd > 0);
 input.feeds.coupons.records = [sampleCoupon(seed, {scope: 'shop', shop_id: 'TESTSHOP',
  title: 'Mã shop kiểm thử', terms: 'Đơn từ 0 đồng.'})];
 for (const row of input.catalog.records.filter(row => row.platform === 'shopee')) row.shop_id = 'TESTSHOP';
 const shop = build(input), inline = pool(shop).find(card => card.bestCouponInline)?.bestCouponInline;
 assert.ok(inline?.terms.includes('Chỉ áp cho shop này'));
 assert.deepEqual(validateSnapshot(shop, schema, options(input)).errors, []);
});

test('schema and snapshot gates reject changed copy, images, swaps, coupon amounts and pair references', async () => {
 const input = await fixture(), snapshot = build(input);
 for (const mutate of [
  s => { s.swipeDecks.dailyQuickSwipe[0].image = 'javascript:bad'; },
  s => { s.swipeDecks.dailyQuickSwipe[0].goPath = 'https://shopee.vn'; },
  s => { s.swipeDecks.dailyQuickSwipe[0].threeSecondSummary[0].text = 'Rẻ nhất'; },
  s => { s.swipeDecks.dailyQuickSwipe[0].threeSecondSummary[1].values.price = '1đ'; },
  s => { s.swipeDecks.dailyQuickSwipe[0].swapCandidateIds = ['unknown']; },
  s => { pool(s).find(row => row.bestCouponInline).bestCouponInline.discountVnd++; },
  s => { s.swipeDecks.headToHeadPairs[0].itemIds = ['unknown', 'other']; }
 ]) {
  const changed = structuredClone(snapshot); mutate(changed);
  assert.equal(validateSnapshot(changed, schema, options(input)).status, 'FAIL');
 }
 const entry = structuredClone(snapshot.swipeDecks.dailyQuickSwipe[0].threeSecondSummary[0]);
 entry.values.title = 'Tên tự bịa'; entry.text = 'Tên tự bịa';
 assert.equal(honestyGate(entry, {snapshot, ...options(input)}), false);
 assert.equal(packageSwipeDecks(snapshot, {links: input.links, now: now + 80 * 3600000}).dailyQuickSwipe.length, 0);
 const workflow = await readFile('.github/workflows/feed-jobs.yml', 'utf8');
 assert.ok(workflow.includes("cron: '0 */2 * * *'"));
 assert.ok(workflow.includes('tests/swipe-deck-packager.test.mjs'));
});
