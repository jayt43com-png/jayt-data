import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 attachItemCoupons,
 computeCouponSaveVnd,
 extractShopeeShopId,
 inferCouponScope,
 matchItemCoupons,
 normalizeCouponCandidate
} from '../lib/item-coupon-matcher.mjs';
import {buildDiscountEvidence, extractSocialProof} from '../lib/deal-evidence.mjs';
import {attachSingleOfferFinalPriceViews, buildSingleOfferFinalPriceView} from '../lib/deals-final-price-view.mjs';
import {loadLazadaPortalCandidates} from '../scripts/cloud-feed-jobs.mjs';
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

test('phu-ma CellphoneS (the ngan hang tu ap): the chung ghep dung >=60% mon, the rieng iPhone 18 bi tu choi tren LG/Samsung', () => {
 const bankOffers = [
  {
   id: 'cellphones:campaign-partner-vikki-payoo',
   title: 'GIẢM NGAY 600.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI DIGITAL BANK QUA PAYOO POS',
   platform: 'cellphones', code: null, kind: 'AUTO_APPLY', scope: 'platform_wide',
   discount_vnd: 600000, min_spend: 4000000, status: 'AVAILABLE',
   expiresAt: new Date(NOW + 20 * DAY).toISOString(),
   goPath: GO, source: {label: 'cellphones.com.vn', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: GO},
   terms: 'Tự áp khi thanh toán đúng điều kiện tại CellphoneS, không cần nhập mã.'
  },
  {
   id: 'cellphones:campaign-partner-acb-bank',
   title: 'ƯU ĐÃI MUA SẮM CUỐI NĂM DÀNH CHO CHỦ THẺ ACB VISA GIẢM ĐẾN 700K TẠI CELLPHONES',
   platform: 'cellphones', code: null, kind: 'AUTO_APPLY', scope: 'platform_wide',
   discount_vnd: 700000, min_spend: 10000000, status: 'AVAILABLE',
   expiresAt: new Date(NOW + 20 * DAY).toISOString(),
   goPath: GO, source: {label: 'cellphones.com.vn', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: GO},
   terms: 'Tự áp khi thanh toán đúng điều kiện tại CellphoneS, không cần nhập mã.'
  },
  {
   // iPhone 18 only in id/slug (not in title) -> must STILL be blocked on non-iPhone 18!
   id: 'cellphones:campaign-partner-mastercard-vikki-digital-bank-iphone-18',
   title: 'GIẢM ĐẾN 2.000.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI DIGITAL BANK QUA PAYOO POS',
   platform: 'cellphones', code: null, kind: 'AUTO_APPLY', scope: 'platform_wide',
   discount_vnd: 2000000, min_spend: 4000000, status: 'AVAILABLE',
   expiresAt: new Date(NOW + 20 * DAY).toISOString(),
   goPath: GO, source: {label: 'cellphones.com.vn', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: GO},
   terms: 'Áp dụng tại CellphoneS.'
  }
 ];

 const lgWasher = {id: 'cellphones:cellphones.com.vn:1', title: 'Máy giặt LG Inverter 10kg', platform: 'cellphones', priceVnd: 12000000, status: 'AVAILABLE'};
 const iphone18 = {id: 'cellphones:cellphones.com.vn:2', title: 'iPhone 18 Pro Max 256GB', platform: 'cellphones', priceVnd: 34990000, status: 'AVAILABLE'};
 const cheapCable = {id: 'cellphones:cellphones.com.vn:3', title: 'Cáp sạc Anker USB-C', platform: 'cellphones', priceVnd: 250000, status: 'AVAILABLE'};

 const rLg = matchItemCoupons(lgWasher, bankOffers, {now: NOW, includeAutoApply: true});
 assert.ok(rLg.best_coupon);
 assert.equal(rLg.best_coupon.code, null);
 assert.equal(rLg.best_coupon.auto_apply, true);
 assert.equal(rLg.best_coupon.offer_kind, 'BANK_CARD');
 assert.equal(rLg.best_coupon.voucher_id, 'cellphones:campaign-partner-acb-bank');
 assert.equal(rLg.best_coupon.save_vnd, 700000);
 assert.equal(rLg.price_after_coupon, 11300000);
 assert.equal(rLg.coupons_applicable.some(c => c.voucher_id.includes('iphone-18')), false);
 assert.deepEqual(schemaErrors(rLg.best_coupon, schema.$defs.bestCoupon, schema, 'best_coupon'), []);

 const rIp = matchItemCoupons(iphone18, bankOffers, {now: NOW, includeAutoApply: true});
 assert.equal(rIp.best_coupon.voucher_id, 'cellphones:campaign-partner-mastercard-vikki-digital-bank-iphone-18');
 assert.equal(rIp.best_coupon.save_vnd, 2000000);

 const rCable = matchItemCoupons(cheapCable, bankOffers, {now: NOW, includeAutoApply: true});
 assert.equal(rCable.best_coupon, null);
 assert.deepEqual(rCable.coupons_applicable, []);
});

test('phu-ma Shopee Freeship (FSV-*): gan coupons_applicable shipping_only khi >=45k, KHONG tru vao price_after_coupon', () => {
 const fsv = mkCoupon({
  id: 'shopee:fsv1', code: 'FSV-505453823524864', scope: 'platform_wide',
  kind: 'FREESHIP', freeshipHighlight: true, min_spend: 45000, value: 20000,
  title: 'Miễn phí vận chuyển tối đa 20.000đ đơn từ 45.000đ'
 });
 const itemGe45 = {id: 'shopee:shopee:3001', platform: 'shopee', priceVnd: 99000, status: 'AVAILABLE'};
 const itemLt45 = {id: 'shopee:shopee:3002', platform: 'shopee', priceVnd: 44999, status: 'AVAILABLE'};

 const rGe = matchItemCoupons(itemGe45, [fsv], {now: NOW, includeFreeship: true});
 assert.equal(rGe.best_coupon, null);
 assert.equal(rGe.price_after_coupon, null);
 assert.equal(rGe.coupons_applicable.length, 1);
 assert.equal(rGe.coupons_applicable[0].code, 'FSV-505453823524864');
 assert.equal(rGe.coupons_applicable[0].shipping_only, true);
 assert.equal(rGe.coupons_applicable[0].kind, 'FREESHIP');
 assert.deepEqual(schemaErrors(rGe.coupons_applicable[0], schema.$defs.bestCoupon, schema, 'coupons_applicable[0]'), []);

 const rLt = matchItemCoupons(itemLt45, [fsv], {now: NOW, includeFreeship: true});
 assert.deepEqual(rLt.coupons_applicable, []);
});

test('phu-ma TikTok Shop: ghep uu dai toan san co min_spend/max_discount that, loai banner mo ho khong min_spend', () => {
 const ttOffers = [
  {
   id: 'tiktokshop:campaign-riokupon-tiktok-30pct-120000',
   title: 'Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ',
   platform: 'tiktokshop', code: null, kind: 'PERCENT', scope: 'platform_wide',
   value: 30, max_discount: 120000, min_spend: 100000, status: 'AVAILABLE',
   expiresAt: new Date(NOW + 10 * DAY).toISOString(),
   goPath: GO, source: {label: 'riokupon.com', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: GO},
   terms: 'Áp dụng trên TikTok Shop cho đơn từ 100.000đ, giảm 30% tối đa 120.000đ.'
  },
  {
   // Vague banner without min_spend -> min_known: false -> MUST be rejected!
   id: 'tiktokshop:campaign-vague-12tr',
   title: '[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm',
   platform: 'tiktokshop', code: null, kind: 'AUTO_APPLY', scope: 'platform_wide',
   discount_vnd: 12000000, min_spend: 0, min_known: false, status: 'AVAILABLE',
   expiresAt: new Date(NOW + 10 * DAY).toISOString(),
   goPath: GO, source: {label: 'iprice.vn', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: GO},
   terms: 'Lưu và áp trực tiếp trên TikTok Shop.'
  }
 ];
 const ttItem = {id: 'tiktokshop:tiktok.com:1', title: 'Sữa rửa mặt Cerave', platform: 'tiktokshop', listing_tier: 'C', price_kind: 'LISTING', priceVnd: 200000, status: 'AVAILABLE'};
 // Default excludes listing_tier C
 assert.equal(matchItemCoupons(ttItem, ttOffers, {now: NOW, includeAutoApply: true}).best_coupon, null);
 // Opt-in allowListingOffers matches riokupon (30% of 200k = 60k) and rejects vague 12tr banner
 const res = matchItemCoupons(ttItem, ttOffers, {now: NOW, includeAutoApply: true, allowListingOffers: true});
 assert.ok(res.best_coupon);
 assert.equal(res.best_coupon.voucher_id, 'tiktokshop:campaign-riokupon-tiktok-30pct-120000');
 assert.equal(res.best_coupon.save_vnd, 60000);
 assert.equal(res.price_after_coupon, 140000);
 assert.equal(res.coupons_applicable.length, 1);
});

test('Lazada portal candidates giu nguyen listing_price_vnd that de dung discountEvidence', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'lz-portal-'));
 try {
  await writeFile(join(dir, 'lazada-portal-offers-2026-12-02.json'), JSON.stringify({
   observed_at: new Date(NOW - HOUR).toISOString(),
   offers: [{
    product_id: '998877',
    name_vi: 'Nồi chiên không dầu Philips',
    price_vnd: 583200,
    listing_price_vnd: 699840,
    sale_pct_declared: 17,
    product_url: 'https://www.lazada.vn/products/pdp-i998877.html',
    image: 'https://vn-live-01.slatic.net/p/sample.jpg',
    verified_at: new Date(NOW - HOUR).toISOString(),
    rating: 4.9,
    reviews: 120
   }]
  }));
  const recs = await loadLazadaPortalCandidates({now: NOW, directory: dir});
  assert.equal(recs.length, 1);
  assert.equal(recs[0].listing_price_vnd, 699840);
  const ev = buildDiscountEvidence(recs[0], 'lazada', null, null, {now: NOW});
  assert.deepEqual(ev, {
   listingPrice: 699840,
   salePrice: 583200,
   sourceUrl: 'https://www.lazada.vn/products/pdp-i998877.html',
   observedAt: new Date(NOW - HOUR).toISOString(),
   basis: 'SAME_LISTING_SAME_OBSERVATION'
  });
 } finally {
  await rm(dir, {recursive: true, force: true});
 }
});

test('CT-03 single-offer final_price_view: tao hop Gia sau ma cho 1 uu dai don le da kiem chung (CellphoneS the / TikTok), tu choi freeship/het han/sai toan', () => {
 const cpsItem = {
  id: 'cellphones:cellphones.com.vn:3049_97179',
  platform: 'cellphones',
  priceVnd: 11390000,
  price_after_coupon: 10690000,
  best_coupon: {
   voucher_id: 'cellphones:campaign-partner-acb-bank',
   code: null,
   platform: 'cellphones',
   scope: 'platform_wide',
   auto_apply: true,
   offer_kind: 'BANK_CARD',
   label: 'Thẻ ACB Visa',
   save_vnd: 700000,
   discount_vnd: 700000,
   min_spend: 10000000,
   kind: 'AMOUNT',
   value: 700000,
   expires_at: new Date(NOW + 10 * DAY).toISOString()
  }
 };
 const fpv = buildSingleOfferFinalPriceView(cpsItem, NOW);
 assert.ok(fpv);
 assert.equal(fpv.finalPriceVnd, 10690000);
 assert.equal(fpv.savedVnd, 700000);
 assert.match(fpv.savingsText, /^Tiết kiệm 700\.000đ \(6%\)$/);
 assert.equal(fpv.steps.length, 1);
 assert.equal(fpv.steps[0].type, 'wallet');
 assert.equal(fpv.steps[0].label, 'Thẻ ACB Visa');
 assert.equal(fpv.steps[0].code, '');
 assert.equal(fpv.steps[0].amountVnd, 700000);
 assert.ok(fpv.disclaimer.includes('không cộng dồn'));
 assert.equal(fpv.disclaimer.includes('!'), false);

 // Negative: freeship, expired, mismatched price_after_coupon, save >= price -> null
 assert.equal(buildSingleOfferFinalPriceView({
  ...cpsItem, best_coupon: {...cpsItem.best_coupon, freeship: true, kind: 'FREESHIP'}
 }, NOW), null);
 assert.equal(buildSingleOfferFinalPriceView({
  ...cpsItem, best_coupon: {...cpsItem.best_coupon, expires_at: new Date(NOW - 1).toISOString()}
 }, NOW), null);
 assert.equal(buildSingleOfferFinalPriceView({
  ...cpsItem, price_after_coupon: 10000000
 }, NOW), null);

 // Batch helper preserves existing multi-voucher final_price_view and fills single-offer items
 const existingFpv = {finalPriceVnd: 180000, savedVnd: 20000, savingsText: 'Tiết kiệm 20.000đ (10%)', steps: [{type: 'shop', label: 'Mã cửa hàng', code: 'S20', amountVnd: 20000}], needsText: null, disclaimer: 'test'};
 const batch = attachSingleOfferFinalPriceViews([
  {id: 'keep', platform: 'shopee', priceVnd: 200000, final_price_view: existingFpv},
  cpsItem
 ], NOW);
 assert.deepEqual(batch[0].final_price_view, existingFpv);
 assert.equal(batch[1].final_price_view.finalPriceVnd, 10690000);
});
