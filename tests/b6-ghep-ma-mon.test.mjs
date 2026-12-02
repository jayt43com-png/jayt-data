import test from 'node:test';
import assert from 'node:assert/strict';
import {
 attachItemCoupons,
 computeCouponSaveVnd,
 extractShopeeShopId,
 inferCouponScope,
 matchItemCoupons,
 normalizeCouponCandidate
} from '../lib/item-coupon-matcher.mjs';
import {buildDiscountEvidence, extractSocialProof} from '../lib/deal-evidence.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const HOUR = 3600000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-02T13:00:00.000Z');
const GO = '/go/snapshot-0123456789abcdef01234567';

const mkCoupon = (overrides = {}) => ({
 id: 'shopee:c1',
 code: 'SAVE20K',
 platform: 'shopee',
 scope: 'platform_wide',
 min_spend: 100000,
 kind: 'AMOUNT',
 value: 20000,
 checked_at: new Date(NOW - HOUR).toISOString(),
 expires_at: new Date(NOW + 2 * DAY).toISOString(),
 go_path: GO,
 status: 'AVAILABLE',
 ...overrides
});

test('ghep-ma-mon (duong tinh): ma san & ma shop khop tra best_coupon, price_after_coupon va coupons_applicable[<=3] theo save_vnd giam dan', () => {
 const item = {
  id: 'shopee:shopee:1001',
  platform: 'shopee',
  priceVnd: 300000,
  status: 'AVAILABLE',
  sourceUrl: 'https://shopee.vn/product/199282415/1001'
 };
 assert.equal(extractShopeeShopId(item), '199282415');

 const coupons = [
  mkCoupon({id: 'shopee:p1', code: 'SAN15K', value: 15000, min_spend: 100000}),
  mkCoupon({id: 'shopee:p2', code: 'SAN10PCT', kind: 'PERCENT', value: 10, max_discount: 25000, min_spend: 150000}), // 10% of 300k = 30k -> cap 25k
  mkCoupon({id: 'shopee:s1', code: 'SHOP30K', scope: 'shop', shop_id: '199282415', value: 30000, min_spend: 200000}),
  mkCoupon({id: 'shopee:p3', code: 'SAN10K', value: 10000, min_spend: 50000}),
  mkCoupon({id: 'shopee:s1dup', code: 'shop30k', scope: 'shop', shop_id: '199282415', value: 25000, min_spend: 200000})
 ];

 const res = matchItemCoupons(item, coupons, {now: NOW});
 assert.ok(res.best_coupon);
 assert.equal(res.best_coupon.code, 'SHOP30K');
 assert.equal(res.best_coupon.save_vnd, 30000);
 assert.equal(res.best_coupon.discount_vnd, 30000);
 assert.equal(res.best_coupon.min_spend, 200000);
 assert.equal(res.best_coupon.go_path, GO);
 assert.equal(res.price_after_coupon, 270000);
 assert.equal(res.coupons_applicable.length, 3);
 assert.deepEqual(res.coupons_applicable.map(c => [c.code, c.save_vnd]), [
  ['SHOP30K', 30000],
  ['SAN10PCT', 25000],
  ['SAN15K', 15000]
 ]);
 assert.deepEqual(schemaErrors(res.best_coupon, schema.$defs.bestCoupon, schema, 'best_coupon'), []);
});

test('ghep-ma-mon (am tinh): het han, chua du min_spend, sai shop_id, ma [Shop]- khong shop_id, freeship, khach moi -> bi loai', () => {
 const item = {
  id: 'shopee:shopee:2001',
  platform: 'shopee',
  priceVnd: 150000,
  shop_id: '111111',
  status: 'AVAILABLE'
 };
 const badCoupons = [
  mkCoupon({id: 'shopee:exp', code: 'EXPIRED', expires_at: new Date(NOW - 1000).toISOString()}),
  mkCoupon({id: 'shopee:min', code: 'HIGHMIN', min_spend: 150001}),
  mkCoupon({id: 'shopee:shop', code: 'WRONGSHOP', scope: 'shop', shop_id: '999999'}),
  mkCoupon({id: 'shopee:fakewide', code: 'SKYT3000', scope: 'platform_wide', title: '[PTY HOUSE]-Giảm 30,000 VNĐ cho đơn tối thiểu 0 VNĐ', min_spend: 0, value: 30000}),
  mkCoupon({id: 'shopee:fsv', code: 'FSV-123', kind: 'FREESHIP', freeshipHighlight: true, value: 15000, min_spend: 45000}),
  mkCoupon({id: 'shopee:newu', code: 'NEWUSER', new_user_only: true, value: 20000}),
  mkCoupon({id: 'tiki:wrongplat', platform: 'tiki', code: 'TIKI20K', value: 20000}),
  mkCoupon({id: 'shopee:over', code: 'OVERPRICE', value: 150000, min_spend: 0}),
  mkCoupon({id: 'shopee:nocap', code: 'PCTNOCAP', kind: 'PERCENT', value: 15, max_discount: null})
 ];
 const res = matchItemCoupons(item, badCoupons, {now: NOW});
 assert.equal(res.best_coupon, null);
 assert.equal(res.price_after_coupon, null);
 assert.deepEqual(res.coupons_applicable, []);
 assert.equal(inferCouponScope({scope: 'platform_wide', title: '[PTY HOUSE]-Giảm 200,000 VNĐ'}), 'shop');
});

test('ghep-ma-mon (bien & ty le >=80%): min_spend === gia dat, min_spend === gia+1 truot; expires_at === now truot, now+1 dat; attachItemCoupons dat >=80% tren san co ma', () => {
 const deals = Array.from({length: 10}, (_, i) => ({
  id: `tiki:tiki.vn:${i + 1}`,
  platform: 'tiki',
  priceVnd: (i + 1) * 50000, // 50k .. 500k
  status: 'AVAILABLE',
  best_coupon: {code: 'STALE', discount_vnd: 99999} // must be cleared on items that don't qualify
 }));
 const coupons = [
  mkCoupon({id: 'tiki:wide1', platform: 'tiki', code: 'TIKI10K', min_spend: 100000, value: 10000, expires_at: new Date(NOW + 1).toISOString()}),
  mkCoupon({id: 'tiki:exp0', platform: 'tiki', code: 'TIKIEXACT', min_spend: 0, value: 30000, expires_at: new Date(NOW).toISOString()})
 ];
 const stats = attachItemCoupons(deals, coupons, {now: NOW});
 // 9/10 items have price >= 100k (90% >= 80%); item 0 (50k) cleared
 assert.equal(stats.matched, 9);
 assert.equal(stats.byPlatform.tiki.matched / stats.byPlatform.tiki.total >= 0.8, true);
 assert.equal('best_coupon' in deals[0], false);
 assert.equal('price_after_coupon' in deals[0], false);
 assert.equal(deals[1].priceVnd, 100000); // exact min_spend === price boundary
 assert.equal(deals[1].best_coupon.code, 'TIKI10K');
 assert.equal(deals[1].price_after_coupon, 90000);
 assert.equal(computeCouponSaveVnd(normalizeCouponCandidate(coupons[0], {now: NOW}), 99999), 0);
 assert.equal(computeCouponSaveVnd(normalizeCouponCandidate(coupons[0], {now: NOW}), 100000), 10000);
});

test('deal-evidence (20:55B): dung discountEvidence + social proof that, tu choi nguon cu/http/sai gia', () => {
 const route = {goPath: GO, aff_link: 'https://go.isclix.com/deep_link/v6/1?url=https%3A%2F%2Ftiki.vn%2Fp-1.html', destination_url: 'https://tiki.vn/p-1.html'};
 const ev = buildDiscountEvidence(
  {priceVnd: 238000, price_original: 298000, source: {checkedAt: new Date(NOW - HOUR).toISOString()}},
  'tiki',
  route,
  null,
  {now: NOW}
 );
 assert.deepEqual(ev, {
  listingPrice: 298000,
  salePrice: 238000,
  sourceUrl: 'https://tiki.vn/p-1.html',
  observedAt: new Date(NOW - HOUR).toISOString(),
  basis: 'SAME_LISTING_SAME_OBSERVATION'
 });
 assert.deepEqual(schemaErrors(ev, schema.$defs.item.properties.discountEvidence, schema, 'discountEvidence'), []);

 // Âm tính: giá gốc <= giá bán, quá hạn > 72h, http:// -> null
 assert.equal(buildDiscountEvidence({priceVnd: 300000, price_original: 300000, source: {checkedAt: new Date(NOW - HOUR).toISOString()}}, 'tiki', route, null, {now: NOW}), null);
 assert.equal(buildDiscountEvidence({priceVnd: 238000, price_original: 298000, source: {checkedAt: new Date(NOW - 73 * HOUR).toISOString()}}, 'tiki', route, null, {now: NOW}), null);
 assert.equal(buildDiscountEvidence({priceVnd: 238000, price_original: 298000, sourceUrl: 'http://tiki.vn/p-1.html', source: {checkedAt: new Date(NOW - HOUR).toISOString()}}, 'tiki', null, null, {now: NOW}), null);

 // Social proof: đọc thật, không bịa
 assert.deepEqual(extractSocialProof({sold: 120, rating_avg: 4.8, review_count: 45}), {units_sold: 120, rating_value: 4.8, rating_count: 45});
 assert.deepEqual(extractSocialProof({sold: 0, rating_avg: 6, review_count: -1}), {});
});
