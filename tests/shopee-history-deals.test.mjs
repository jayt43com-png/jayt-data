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

import {tiktokRows} from '../lib/shopee-history-deals.mjs';
const prod = (id, min, max = min, extra = {}) => ({id, title: 'SP', has_inventory: true, original_price: {minimum_amount: String(min), maximum_amount: String(max)}, detail_link: 'https://shop.tiktok.com/view/product/' + id + '?region=VN', main_image_url: 'https://p16.example/x.webp', shop: {name: 's'}, ...extra});
test('tiktokRows keeps clean rows and drops junk (1 dong, 513 million, ranges, no stock, bad link)', () => {
 const out = tiktokRows([prod('1733724538346374522', 65800), prod('1733724538346374523', 1), prod('1733724538346374524', 513339844), prod('1733724538346374525', 1000, 2000), prod('1733724538346374526', 70000, 70000, {has_inventory: false}), prod('1733724538346374527', 70000, 70000, {detail_link: 'http://evil.example/x'})]);
 assert.deepEqual(out.map(row => row.sku), ['1733724538346374522']);
 assert.match(out[0].aff_link, /^https:\/\/go\.isclix\.com\/deep_link\/\d+\/6648523843406889655\?url=/);
});
test('tiktok history deal uses the tiktok platform id and domain', () => {
 const rows = tiktokRows([prod('1733724538346374522', 80000)]);
 const out = shopeeHistoryDeals(rows, [{item_id: 'tiktok:1733724538346374522', price_vnd: 100000, observed_at: '2026-11-16T05:00:00Z', source_url: 'https://shop.tiktok.com/view/product/1733724538346374522', source_kind: 'X'}], {now, platform: 'tiktok', domain: 'shop.tiktok.com'});
 assert.equal(out.records[0].id, 'tiktok:1733724538346374522'); assert.equal(out.records[0].platform, 'tiktok');
});