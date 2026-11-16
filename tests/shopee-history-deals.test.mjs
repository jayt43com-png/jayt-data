import test from 'node:test';
import assert from 'node:assert/strict';
import {shopeeHistoryDeals} from '../lib/shopee-history-deals.mjs';

const now = Date.parse('2026-11-18T05:00:00Z');
const row = (sku, price, extra = {}) => ({sku, product_id: '322_' + sku, price, name: 'SP ' + sku, image: 'https://cf.shopee.vn/file/x', aff_link: 'https://go.isclix.com/deep_link/1?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F1%2F' + sku, ...extra});
const point = (sku, price, iso) => ({item_id: 'shopee:' + sku, price_vnd: price, observed_at: iso, source_url: 'https://shopee.vn/product/1/' + sku, source_kind: 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED'});

test('drop of 20% or more against an earlier-day higher price becomes a deal with historical evidence', () => {
 const out = shopeeHistoryDeals([row('111', 80000)], [point('111', 100000, '2026-11-16T05:00:00Z')], {now});
 assert.equal(out.records.length, 1);
 assert.equal(out.records[0].listing_price_vnd, 100000);
 assert.equal(out.records[0].discountEvidence.basis, 'HISTORICAL_SELF_OBSERVED');
 assert.equal(out.records[0].id, 'shopee:111');
});
test('drop below 20% is held', () => {
 const out = shopeeHistoryDeals([row('111', 85000)], [point('111', 100000, '2026-11-16T05:00:00Z')], {now});
 assert.equal(out.records.length, 0);
});
test('a higher price seen the same Vietnam day is not a baseline', () => {
 const out = shopeeHistoryDeals([row('111', 70000)], [point('111', 100000, '2026-11-18T01:00:00Z')], {now});
 assert.equal(out.records.length, 0); assert.equal(out.held.NO_EARLIER_HIGHER_PRICE, 1);
});
test('no history means no deal', () => {
 assert.equal(shopeeHistoryDeals([row('111', 10000)], [], {now}).records.length, 0);
});
test('points older than 30 days are ignored', () => {
 assert.equal(shopeeHistoryDeals([row('111', 50000)], [point('111', 100000, '2026-10-01T05:00:00Z')], {now}).records.length, 0);
});
test('highest earlier price is the baseline', () => {
 const out = shopeeHistoryDeals([row('111', 60000)], [point('111', 90000, '2026-11-16T05:00:00Z'), point('111', 120000, '2026-11-17T05:00:00Z')], {now});
 assert.equal(out.records[0].listing_price_vnd, 120000);
});
test('invalid rows and prices above the 30 million ceiling are held', () => {
 const out = shopeeHistoryDeals([row('abc', 10000), row('222', 40_000_000)], [point('222', 90_000_000, '2026-11-16T05:00:00Z')], {now});
 assert.equal(out.records.length, 0); assert.equal(out.held.ROW_INVALID, 2);
});
