import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pdpProsCons} from '../lib/pros-cons.mjs';
import {copyGate} from '../lib/copy-gate.mjs';

const now = Date.parse('2026-11-21T03:00:00Z');
const coded = (item, code) => { const out = pdpProsCons(item, {now}); return [...out.pros, ...out.cons].find(point => point.code === code); };
const summary = (position, low = 100, high = 200) => ({days_observed: 12, first_seen: '2026-11-09T00:00:00Z', low_vnd: low, low_seen_at: '2026-11-10T00:00:00Z', high_vnd: high, current_vnd: position === 'thap_nhat' ? low : high, position, text_code: null, text_vars: null});

test('empty record -> no points, never a filler', () => assert.deepEqual(pdpProsCons({}, {now}), {pros: [], cons: []}));
test('rating_high needs 4.7 stars and 50 reviews; each point carries the field and its exact value', () => {
 const point = coded({rating_star: 4.8, review_count: 120}, 'rating_high');
 assert.deepEqual([point.field, point.value, point.text], ['rating_star', 4.8, 'Đánh giá 4,8 sao từ 120 lượt']);
 assert.equal(coded({rating_star: 4.8, review_count: 49}, 'rating_high'), undefined); assert.equal(coded({rating_star: 4.6, review_count: 500}, 'rating_high'), undefined);
});
test('rating_low needs under 4.0 stars and 20 reviews', () => {
 assert.equal(coded({rating_star: 3.5, review_count: 30}, 'rating_low').side, 'con');
 assert.equal(coded({rating_star: 3.5, review_count: 19}, 'rating_low'), undefined); assert.equal(coded({rating_star: 4.0, review_count: 99}, 'rating_low'), undefined);
});
test('sold_many from 100 sold', () => { assert.equal(coded({sold: 100}, 'sold_many').text, 'Đã bán 100 cái'); assert.equal(coded({sold: 99}, 'sold_many'), undefined); });
test('cheapest_platform: two platforms and gap 0; dearer_elsewhere: gap > 0 names the cheaper platform', () => {
 const offers = [{platform: 'shopee'}, {platform: 'lazada'}];
 assert.equal(coded({same_product_offers: offers, gap_vnd: 0, cheapest_platform: 'shopee'}, 'cheapest_platform').text, 'Giá thấp nhất trong 2 sàn đang bán');
 assert.equal(coded({same_product_offers: [{platform: 'shopee'}], gap_vnd: 0}, 'cheapest_platform'), undefined);
 assert.equal(coded({same_product_offers: offers, gap_vnd: 30000, cheapest_platform: 'lazada'}, 'dearer_elsewhere').text, 'Đắt hơn 30.000đ so với lazada');
});
test('history_low only with a real range (a flat price is not "the lowest"); history_high for position cao', () => {
 assert.equal(coded({price_history_summary: summary('thap_nhat')}, 'history_low').text, 'Giá thấp nhất trong 12 ngày theo dõi');
 assert.equal(coded({price_history_summary: summary('thap_nhat', 100, 100)}, 'history_low'), undefined);
 assert.equal(coded({price_history_summary: summary('cao')}, 'history_high').side, 'con');
 assert.equal(coded({price_history_summary: summary('giua')}, 'history_low'), undefined);
});
test('coupon_saves: live coupon and a lower final price only', () => {
 const ok = {priceVnd: 300000, price_after_coupon: 250000, best_coupon: {expires_at: '2026-11-22T00:00:00Z', code: 'X'}};
 assert.equal(coded(ok, 'coupon_saves').text, 'Áp mã còn 250.000đ');
 assert.equal(coded({...ok, best_coupon: {expires_at: '2026-11-20T00:00:00Z', code: 'X'}}, 'coupon_saves'), undefined);
 assert.equal(coded({...ok, price_after_coupon: 300000}, 'coupon_saves'), undefined);
});
test('every text passes the copy gate, sides stay at 3 max and the input is not mutated', () => {
 const item = {rating_star: 4.9, review_count: 300, sold: 900, same_product_offers: [{platform: 'a'}, {platform: 'b'}], gap_vnd: 0, price_history_summary: summary('thap_nhat'), priceVnd: 300000, price_after_coupon: 250000, best_coupon: {expires_at: '2026-11-22T00:00:00Z', code: 'X'}};
 const copy = structuredClone(item), out = pdpProsCons(item, {now});
 assert.equal(out.pros.length, 3); assert.ok([...out.pros, ...out.cons].every(point => copyGate(point.text)));
 assert.deepEqual(item, copy);
});

test('rating boundaries: exactly 4.7 with 50 reviews qualifies, a rating above 5 or a zero rating never does', () => {
 assert.ok(coded({rating_star: 4.7, review_count: 50}, 'rating_high'));
 assert.equal(coded({rating_star: 5.5, review_count: 500}, 'rating_high'), undefined); assert.equal(coded({rating_star: 0, review_count: 500}, 'rating_low'), undefined);
});
test('a non-numeric field never produces a point', () => {
 assert.deepEqual(pdpProsCons({rating_star: '4.9', review_count: '300', sold: '900', gap_vnd: '0'}, {now}), {pros: [], cons: []});
});