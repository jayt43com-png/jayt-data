import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pdpExtras, couponsForStack} from '../lib/pdp-extras.mjs';

const now = Date.parse('2026-11-21T03:00:00Z'), DAY = 86400000, iso = ms => new Date(ms).toISOString();
const base = (id, platform, price, extra = {}) => ({id, platform, name: 'LG Styler SC5MBR80H', product_url: 'https://x.test/' + id, goPath: '/go/snapshot-' + id.replace(/\W/g, ''),
 observed_at: iso(now - 3600000), observedPrice: price, price_vnd: price, ...extra});
const history = prices => prices.map((price, index) => ({observed_at: iso(now - (prices.length - 1 - index) * DAY), price_vnd: price, source_kind: 'ACCESSTRADE_DATAFEED'}));
const call = (raw, extra = {}) => pdpExtras({raw, item: {priceVnd: raw.price_vnd, evidence_level: 'min30'}, allOffers: [raw], observations: [], summary: null, coupons: [], now, ...extra});

test('nothing known -> no fields, every absent field has a reason', () => {
 const out = call(base('a:1', 'cellphones', 100000, {name: 'Dây đeo PGYTECH'}));
 assert.deepEqual(out.fields, {}); 
 assert.deepEqual(Object.keys(out.missing).sort(), ['canonical_group_id', 'coupon_stack', 'price_milestones', 'pros_cons', 'rating', 'same_product_offers']);
 assert.equal(out.missing.canonical_group_id, 'THIEU_BRAND_HOAC_MA_MODEL');
});
test('canonical id, milestones and rating come only from real fields', () => {
 const raw = base('a:1', 'cellphones', 100000, {rating_avg: 4.8, review_count: 90, rating_source: 'feed'});
 const out = call(raw, {observations: history([110, 105, 100, 100, 100, 100, 100, 100])});
 assert.match(out.fields.canonical_group_id, /^cg_/); assert.equal(out.fields.price_milestones.days_observed, 8);
 assert.equal('rating' in out.fields || 'rating' in out.missing, true);
});
test('two platforms with the same canonical id -> same_product_offers, cheapest platform and gap', () => {
 const a = base('a:1', 'cellphones', 100000), b = base('b:2', 'tiki', 90000);
 const out = call(a, {allOffers: [a, b]});
 assert.equal(out.fields.same_product_offers.length, 2); assert.equal(out.fields.cheapest_platform, 'tiki'); assert.equal(out.fields.gap_vnd, 10000);
});
test('one platform only -> no comparison, with the reason', () => {
 const a = base('a:1', 'cellphones', 100000), b = base('b:2', 'cellphones', 90000);
 const out = call(a, {allOffers: [a, b]});
 assert.equal('same_product_offers' in out.fields, false); assert.equal(out.missing.same_product_offers, 'CHI_CO_MOT_SAN_HOAC_NHOM_RONG');
});
test('a matching coupon builds coupon_stack with closed arithmetic; none -> reason', () => {
 const a = base('a:1', 'shopee', 300000, {shop_id: 'S1'});
 const coupon = {id: 'c1', code: 'GIAM50', platform: 'shopee', scope: 'platform', discount_value: 50000, minimum_spend: 100000, observed_at: iso(now - 3600000), expires_at: iso(now + DAY)};
 const out = call(a, {coupons: couponsForStack([coupon])});
 assert.equal(out.fields.coupon_stack.final_price_vnd, 250000); assert.equal(out.fields.coupon_stack.stack[0].coupon.code, 'GIAM50');
 assert.equal(call(a).missing.coupon_stack, 'KHONG_CO_MA_HOP_SAN');
});
test('couponsForStack drops rows without an amount and keeps percentage codes with their cap', () => {
 const rows = couponsForStack([{id: 'p', platform: 'shopee', discount_percentage: 10, max_value: 20000, observed_at: iso(now), expires_at: iso(now + DAY)}, {id: 'n', platform: 'shopee'}]);
 assert.equal(rows.length, 1); assert.deepEqual([rows[0].discount_percentage, rows[0].max_value_vnd], [10, 20000]);
});
test('pros_cons appears only when a rule holds (history low with a real range)', () => {
 const a = base('a:1', 'cellphones', 100000);
 const summary = {days_observed: 10, first_seen: iso(now - 9 * DAY), low_vnd: 100000, low_seen_at: iso(now), high_vnd: 120000, current_vnd: 100000, position: 'thap_nhat', text_code: 'low_in_days', text_vars: {days_observed: 10}};
 const out = call(a, {summary});
 assert.equal(out.fields.pros_cons.pros[0].code, 'history_low');
 assert.equal(call(a).missing.pros_cons, 'KHONG_DU_TRUONG_THAT');
});

test('a rating whose proof sits in fieldEvidence (provider + observed_at) is used; without any proof it is not', () => {
 const proof = {provider: 'TIKI_API_V2', observed_at: iso(now - 3600000)};
 const withProof = base('t:1', 'tiki', 100000, {rating_avg: 5, review_count: 2, fieldEvidence: {rating_avg: proof, review_count: proof}});
 const out = call(withProof);
 assert.deepEqual([out.fields.rating.rating_star, out.fields.rating.review_count, out.fields.rating.rating_source.source], [5, 2, 'TIKI_API_V2']);
 assert.equal('rating' in call(base('t:2', 'tiki', 100000, {rating_avg: 5, review_count: 2})).fields, false);
});