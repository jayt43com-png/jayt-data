import test from 'node:test';
import assert from 'node:assert/strict';
import {buildListingOffers, listingOfferErrors, LISTING_LABEL} from '../lib/listing-offers.mjs';
import {catalogRejection} from '../lib/catalog-hygiene-and-diversity.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot, currentSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const HOUR = 3600000;
const listing = (extra = {}) => ({id: 'shopee-800001-900001', platform: 'shopee', merchant: 'shopee', shop_id: '800001', name: 'Remote tivi niêm yết', category: 'Công nghệ',
 product_url: 'https://shopee.vn/product/800001/900001', priceKind: 'LISTING', listingPrice: 120000, checked_at: new Date(now - HOUR).toISOString(), dealEligible: false, ...extra});
test('catalogRejection: món LISTING hoặc dealEligible=false không bao giờ vào catalog xếp hạng', () => {
 assert.equal(catalogRejection({priceKind: 'LISTING'}), 'LISTING_NOT_DEAL');
 assert.equal(catalogRejection({dealEligible: false}), 'LISTING_NOT_DEAL');
 assert.equal(catalogRejection({price: 1}), null);
});
test('buildListingOffers: có link đã kiểm -> thẻ nhãn niêm yết; không có link, quá hạn, sai loại -> loại và đếm', () => {
 const action = url => url.endsWith('/900001') ? '/go/snapshot-x' : null;
 const out = buildListingOffers([listing(), listing({id: 'b', product_url: 'https://shopee.vn/product/1/2'}), listing({checked_at: new Date(now - 100 * HOUR).toISOString()}),
  {...listing({id: 'c'}), priceKind: 'DEAL'}, listing({id: 'd', dealEligible: true})], {action, now});
 assert.equal(out.offers.length, 1); assert.equal(out.offers[0].price_label, LISTING_LABEL); assert.equal(out.offers[0].price_kind, 'LISTING');
 assert.deepEqual(out.dropped, {NO_VERIFIED_LINK: 1, STALE_OR_FUTURE: 1, NOT_A_LISTING: 2});
 for (const key of ['price_original', 'saving_vnd', 'sparkline', 'evidence_level']) assert.equal(key in out.offers[0], false);
});
test('listingOfferErrors bắt gạch giá/tiết kiệm, nhãn sai, giá sau mã sai công thức hoặc không đánh dấu ước tính', () => {
 const ok = {id: 'a', title: 't', platform: 'shopee', priceVnd: 100000, price_kind: 'LISTING', price_label: LISTING_LABEL, goPath: '/go/x'};
 assert.deepEqual(listingOfferErrors([ok]), []);
 for (const bad of [{saving_vnd: 5}, {price_original: 200000}, {price_label: 'Giá sốc'}, {price_kind: 'DEAL'}, {price_after_coupon: 90000},
  {best_coupon: {discount_vnd: 10000}, price_after_coupon: 90000}, {best_coupon: {discount_vnd: 10000}, price_after_coupon: 80000, price_after_coupon_estimated: true}])
  assert.deepEqual(listingOfferErrors([{...ok, ...bad}]), ['LISTING_OFFER_INVALID'], JSON.stringify(bad));
 assert.deepEqual(listingOfferErrors([{...ok, best_coupon: {discount_vnd: 10000}, price_after_coupon: 90000, price_after_coupon_estimated: true}]), []);
});
async function withListing() {
 const input = await snapshotSample(); const row = input.catalog.records.find(r => r.platform === 'shopee');
 input.listings = {listings: [listing({product_url: row.product_url ?? row.priceSource.source_url, id: 'shopee-' + row.id})]};
 return input;
}
test('build-snapshot: listing có link đã kiểm -> listingOffers; kệ deals/quick-picks KHÔNG đổi; qua schema và cổng', async () => {
 const base = buildSnapshot(await snapshotSample(), {now, allowFixtures: true}), input = await withListing(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.ok(snapshot.listingOffers?.length === 1, 'có thẻ niêm yết');
 const o = snapshot.listingOffers[0]; assert.equal(o.price_kind, 'LISTING'); assert.equal(o.priceVnd, 120000);
 for (const id of ['deals', 'quick-picks', 'books']) assert.deepEqual(snapshot.shelves.find(s => s.id === id).items.map(i => i.id), base.shelves.find(s => s.id === id).items.map(i => i.id));
 assert.equal(snapshot.shelves.flatMap(s => s.items).some(i => i.id === o.id), false);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 if (o.best_coupon) assert.equal(o.price_after_coupon, o.priceVnd - o.best_coupon.discount_vnd);
});
test('đột biến: sửa thẻ thành có saving_vnd -> schema chặn; không có input.listings -> không có khối', async () => {
 const input = await withListing(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 snapshot.listingOffers[0].saving_vnd = 5000;
 assert.ok(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).errors.length > 0);
 assert.equal(Object.hasOwn(buildSnapshot(await snapshotSample(), {now, allowFixtures: true}), 'listingOffers'), false);
});
test('đọc snapshot: quá 72 giờ -> thẻ biến mất', async () => {
 const input = await withListing(), snapshot = buildSnapshot(input, {now, allowFixtures: true}); snapshot.fixtureOnly = false;
 const links = input.links.map(link => ({...link, fixtureOnly: false, redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 assert.equal(currentSnapshot(snapshot, {links, now}).listingOffers?.length, 1);
 assert.equal(currentSnapshot(snapshot, {links, now: now + 80 * HOUR}).listingOffers?.length ?? 0, 0);
});