import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildListingOffers, listingOfferErrors, LISTING_LABEL, LISTING_TTL, LISTING_MAX} from '../lib/listing-offers.mjs';

const now = Date.parse('2026-11-15T00:00:00Z');
const row = (changes = {}) => ({id: 'fixture', name: 'Món thử', priceKind: 'LISTING', dealEligible: false,
 listingPrice: 1, checked_at: new Date(now).toISOString(), product_url: 'https://example.test/item', ...changes});
const options = {now, action: () => '/go/fixture'};
const offer = (changes = {}) => ({price_kind: 'LISTING', price_label: LISTING_LABEL, priceVnd: 1, ...changes});
const invalid = ['LISTING_OFFER_INVALID'];

test('buildListingOffers: đầu vào rỗng hoặc sai -> không có ưu đãi', () => {
 for (const input of [[], null, 0, -1, Number.MAX_SAFE_INTEGER, {}, 'sai'])
  assert.deepEqual(buildListingOffers(input, options), {offers: [], dropped: {}});
});
test('buildListingOffers: giá nguyên an toàn dương -> giữ đúng giá; giá sai -> loại', () => {
 for (const price of [1, Number.MAX_SAFE_INTEGER])
  assert.equal(buildListingOffers([row({listingPrice: price})], options).offers[0].priceVnd, price);
 for (const price of [null, 0, -1, Number.MAX_SAFE_INTEGER + 1, '1', 1.5])
  assert.deepEqual(buildListingOffers([row({listingPrice: price})], options).dropped, {NOT_A_LISTING: 1});
});
test('buildListingOffers: hạn 72 giờ và link đã kiểm -> giữ; quá hạn hoặc thiếu link -> loại', () => {
 const at = age => row({checked_at: new Date(now - age).toISOString()});
 assert.equal(buildListingOffers([at(LISTING_TTL)], options).offers[0].checked_at, at(LISTING_TTL).checked_at);
 assert.deepEqual(buildListingOffers([at(LISTING_TTL + 1), at(-1)], options).dropped, {STALE_OR_FUTURE: 2});
 assert.deepEqual(buildListingOffers([row()], {now}).dropped, {NO_VERIFIED_LINK: 1});
 assert.deepEqual(buildListingOffers([row({name: '  '})], options).dropped, {TITLE_MISSING: 1});
});
test('buildListingOffers: vượt giới hạn -> chỉ giữ tối đa giới hạn', () => {
 const records = Array.from({length: LISTING_MAX + 1}, (_, id) => row({id}));
 const result = buildListingOffers(records, options);
 assert.ok(result.offers.length <= LISTING_MAX && result.offers.length < records.length);
 assert.equal(result.offers.at(-1).id, LISTING_MAX - 1);
});
test('listingOfferErrors: rỗng và giá hợp lệ -> không lỗi', () => {
 for (const input of [null, [], [offer()], [offer({priceVnd: Number.MAX_SAFE_INTEGER})]])
  assert.deepEqual(listingOfferErrors(input), []);
});
test('listingOfferErrors: giá hoặc trường sai -> báo lỗi', () => {
 for (const price of [null, 0, -1, Number.MAX_SAFE_INTEGER + 1, '1'])
  assert.deepEqual(listingOfferErrors([offer({priceVnd: price})]), invalid);
 for (const changes of [{price_kind: 'DEAL'}, {price_label: ''}, {saving_vnd: 0}, {price_after_coupon: 0}])
  assert.deepEqual(listingOfferErrors([offer(changes)]), invalid);
 assert.throws(() => listingOfferErrors({}), TypeError);
});
test('listingOfferErrors: giá sau mã đúng và dương -> hợp lệ; bằng không hoặc sai -> lỗi', () => {
 const base = offer({priceVnd: 10, best_coupon: {discount_vnd: 9}, price_after_coupon: 1, price_after_coupon_estimated: true});
 assert.deepEqual(listingOfferErrors([base]), []);
 assert.deepEqual(listingOfferErrors([{...base, price_after_coupon: 0, best_coupon: {discount_vnd: 10}}]), invalid);
 assert.deepEqual(listingOfferErrors([{...base, price_after_coupon: 2}]), invalid);
});

async function mutant(before, after) {
 let source = await readFile(new URL('../lib/listing-offers.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before), 'điểm đột biến phải tồn tại');
 source = source.replace(before, after);
 for (const name of ['deal-coupon-matcher.mjs', 'data-window.mjs'])
  source = source.replace(`'./${name}'`, JSON.stringify(new URL(`../lib/${name}`, import.meta.url).href));
 return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}
test('đột biến buildListingOffers: đổi ranh giới hạn -> kiểm tra bắt lỗi', async () => {
 const altered = await mutant('now - checked <= LISTING_TTL', 'now - checked < LISTING_TTL');
 const check = fn => assert.equal(fn([row({checked_at: new Date(now - LISTING_TTL).toISOString()})], options).offers.length, 1);
 check(buildListingOffers);
 assert.throws(() => check(altered.buildListingOffers), assert.AssertionError);
});
test('đột biến listingOfferErrors: cho giá sau mã bằng 0 -> kiểm tra bắt lỗi', async () => {
 const altered = await mutant('!(o.price_after_coupon > 0)', '!(o.price_after_coupon >= 0)');
 const item = offer({priceVnd: 10, best_coupon: {discount_vnd: 10}, price_after_coupon: 0, price_after_coupon_estimated: true});
 const check = fn => assert.deepEqual(fn([item]), invalid);
 check(listingOfferErrors);
 assert.throws(() => check(altered.listingOfferErrors), assert.AssertionError);
});
