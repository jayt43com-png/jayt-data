import test from 'node:test';
import assert from 'node:assert/strict';
import {
 extractMinSpendVndFromText,
 extractMinSpendVnd,
 isDealCardVoucherEligible,
 filterDealCardVouchers
} from '../lib/deal-card-voucher-gate.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot, schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

function makeBaseSnapshot({priceVnd = 239000, minSpend = 150000, terms = 'Giảm 15.000đ cho đơn từ 150.000đ', discountVnd = 15000} = {}) {
 const voucherId = 'shopee:v1';
 const source = {label: 'shopee.vn', checkedAt: '2026-12-08T02:00:00.000Z', goPath: '/go/snapshot-v1'};
 const bestCouponInline = {
  couponId: voucherId,
  code: 'SAVE15K',
  discountVnd,
  remainingVnd: priceVnd - discountVnd,
  terms,
  source,
  expiresAt: '2026-12-09T00:00:00.000Z'
 };
 return {
  shelves: [
   {
    id: 'deals',
    items: [
     {
      id: 'shopee:item-1',
      platform: 'shopee',
      title: 'Tai nghe Bluetooth',
      priceVnd,
      goPath: '/go/snapshot-deal-1',
      best_coupon: {
       voucher_id: voucherId,
       code: 'SAVE15K',
       discount_vnd: discountVnd,
       expires_at: '2026-12-09T00:00:00.000Z',
       source
      },
      price_after_coupon: priceVnd - discountVnd,
      coupon_scope: 'toàn sàn',
      bestCouponInline: structuredClone(bestCouponInline)
     }
    ]
   },
   {
    id: 'vouchers-shopee',
    items: [
     {
      id: voucherId,
      platform: 'shopee',
      code: 'SAVE15K',
      status: 'AVAILABLE',
      terms,
      source,
      expiresAt: '2026-12-09T00:00:00.000Z'
     }
    ]
   }
  ],
  swipeDecks: {
   dailyQuickSwipe: [
    {
     id: 'shopee:item-1',
     platform: 'shopee',
     priceVnd,
     bestCouponInline: structuredClone(bestCouponInline)
    }
   ],
   swapCandidates: []
  },
  coupons: [
   {
    id: 'v1',
    platform: 'shopee',
    code: 'SAVE15K',
    description: terms,
    classification: {kind: 'AMOUNT', discount_value: discountVnd, minimum_spend: minSpend}
   }
  ]
 };
}

test('parser: trích đúng đơn tối thiểu từ tiếng Việt/Anh và không nhầm số tiền giảm hay tối đa', () => {
 assert.equal(extractMinSpendVndFromText('Giảm 30.000đ cho đơn tối thiểu 250.000đ'), 250000);
 assert.equal(extractMinSpendVndFromText('Giảm 15% tối đa 100K, đơn từ 500K'), 500000);
 assert.equal(extractMinSpendVndFromText('Áp dụng HĐ từ 1,5 triệu trở lên'), 1500000);
 assert.equal(extractMinSpendVndFromText('Min spend 300k cho thành viên'), 300000);
 assert.equal(extractMinSpendVndFromText('Đơn tối thiểu 0đ'), 0);
 assert.equal(extractMinSpendVndFromText('Giảm 50K tối đa 50K toàn sàn'), null);
 assert.equal(
  extractMinSpendVnd(
   {min_spend: 0, terms: 'Áp dụng cho đơn tối thiểu 300K'},
   {couponRecord: {classification: {minimum_spend: 100000}}}
  ),
  300000
 );
});

test('dương: đơn tối thiểu < giá deal -> giữ nguyên best_coupon, price_after_coupon, bestCouponInline và swipeCard', () => {
 const fixture = makeBaseSnapshot({priceVnd: 239000, minSpend: 150000, terms: 'Giảm 15.000đ cho đơn từ 150.000đ'});
 const stats = filterDealCardVouchers(fixture, {coupons: fixture.coupons});
 const deal = fixture.shelves[0].items[0];
 assert.equal(stats.checkedDeals, 1);
 assert.equal(stats.keptBestCoupon, 1);
 assert.equal(stats.strippedBestCoupon, 0);
 assert.equal(stats.keptInline, 1);
 assert.equal(stats.strippedSwipeCards, 0);
 assert.equal(deal.best_coupon.code, 'SAVE15K');
 assert.equal(deal.price_after_coupon, 224000);
 assert.equal(deal.coupon_scope, 'toàn sàn');
 assert.equal(deal.bestCouponInline.code, 'SAVE15K');
 assert.equal(fixture.swipeDecks.dailyQuickSwipe[0].bestCouponInline.code, 'SAVE15K');
});

test('dương: mã đơn tối thiểu 0đ -> giữ nguyên trên thẻ deal', () => {
 const fixture = makeBaseSnapshot({priceVnd: 99000, minSpend: 0, terms: 'Giảm 10.000đ đơn tối thiểu 0đ', discountVnd: 10000});
 const stats = filterDealCardVouchers(fixture, {coupons: fixture.coupons});
 assert.equal(stats.keptBestCoupon, 1);
 assert.equal(stats.strippedBestCoupon, 0);
 assert.equal(fixture.shelves[0].items[0].price_after_coupon, 89000);
});

test('âm: min_spend > giá deal (tra qua bản ghi coupon gốc dù best_coupon không chứa min_spend) -> gỡ sạch khỏi thẻ deal, giữ thẻ deal và giữ voucher trên kệ mã', () => {
 const fixture = makeBaseSnapshot({
  priceVnd: 239000,
  minSpend: 500000,
  terms: 'Giảm 15.000đ cho đơn hàng hợp lệ',
  discountVnd: 15000
 });
 const stats = filterDealCardVouchers(fixture, {coupons: fixture.coupons});
 const deal = fixture.shelves[0].items[0];
 assert.equal(stats.strippedBestCoupon, 1);
 assert.equal(stats.strippedInline, 1);
 assert.equal(stats.strippedSwipeCards, 1);
 assert.equal(Object.hasOwn(deal, 'best_coupon'), false);
 assert.equal(Object.hasOwn(deal, 'price_after_coupon'), false);
 assert.equal(Object.hasOwn(deal, 'coupon_scope'), false);
 assert.equal(Object.hasOwn(deal, 'bestCouponInline'), false);
 // Thẻ deal vẫn còn trên kệ và link mua không bị ảnh hưởng
 assert.equal(deal.id, 'shopee:item-1');
 assert.equal(deal.goPath, '/go/snapshot-deal-1');
 // Voucher trên kệ vouchers-shopee vẫn giữ nguyên (không xóa trang mã)
 assert.equal(fixture.shelves[1].items.length, 1);
 assert.equal(fixture.shelves[1].items[0].code, 'SAVE15K');
 // swipeCard giữ thuộc tính bestCouponInline = null để đúng schema required
 assert.equal(Object.hasOwn(fixture.swipeDecks.dailyQuickSwipe[0], 'bestCouponInline'), true);
 assert.equal(fixture.swipeDecks.dailyQuickSwipe[0].bestCouponInline, null);
});

test('âm: field số ghi 0 nhưng terms trên kệ voucher ghi đơn tối thiểu 300K > giá 199K -> vẫn lọc sạch', () => {
 const fixture = makeBaseSnapshot({
  priceVnd: 199000,
  minSpend: 0,
  terms: 'Giảm 20K cho đơn tối thiểu 300K',
  discountVnd: 20000
 });
 const stats = filterDealCardVouchers(fixture, {coupons: fixture.coupons});
 const deal = fixture.shelves[0].items[0];
 assert.equal(stats.strippedBestCoupon, 1);
 assert.equal(stats.strippedInline, 1);
 assert.equal(deal.best_coupon, undefined);
 assert.equal(deal.bestCouponInline, undefined);
});

test('âm: mã không giảm giá thật (discount <= 0 hoặc discount >= giá deal) -> loại khỏi thẻ deal', () => {
 for (const badDiscount of [0, -5000, 239000, 300000]) {
  const res = isDealCardVoucherEligible(
   {id: 'shopee:1', platform: 'shopee', priceVnd: 239000},
   {code: 'BAD', min_spend: 0, discount_vnd: badDiscount}
  );
  assert.equal(res.eligible, false);
  assert.equal(res.reason, 'DISCOUNT_NOT_REDUCING_PRICE');
 }
});

test('biên: min_spend === giá deal -> GIỮ; min_spend === giá deal + 1 -> LOẠI', () => {
 const exact = makeBaseSnapshot({priceVnd: 239000, minSpend: 239000, terms: 'Giảm 15.000đ đơn từ 239.000đ'});
 const exactStats = filterDealCardVouchers(exact, {coupons: exact.coupons});
 assert.equal(exactStats.keptBestCoupon, 1);
 assert.equal(exactStats.strippedBestCoupon, 0);
 assert.equal(exact.shelves[0].items[0].best_coupon.code, 'SAVE15K');

 const overByOne = makeBaseSnapshot({priceVnd: 239000, minSpend: 239001, terms: 'Giảm 15.000đ đơn từ 239.001đ'});
 const overStats = filterDealCardVouchers(overByOne, {coupons: overByOne.coupons});
 assert.equal(overStats.keptBestCoupon, 0);
 assert.equal(overStats.strippedBestCoupon, 1);
 assert.equal(overByOne.shelves[0].items[0].best_coupon, undefined);
});

test('biên: coupons_applicable hỗn hợp (1 đạt + 1 không đạt) -> chỉ giữ vé đạt và cập nhật coupons_count; giá 0/null không crash', () => {
 const snapshot = {
  shelves: [
   {
    id: 'deals',
    items: [
     {
      id: 'lazada:d1',
      platform: 'lazada',
      priceVnd: 200000,
      coupons_applicable: [
       {code: 'OK150', min_spend: 150000, discount_vnd: 15000},
       {code: 'HIGH500', min_spend: 500000, discount_vnd: 50000}
      ],
      coupons_count: 2
     },
     {
      id: 'lazada:d2',
      platform: 'lazada',
      priceVnd: 0,
      coupons_applicable: [{code: 'ZERO', min_spend: 0, discount_vnd: 10000}],
      coupons_count: 1
     },
     {
      id: 'lazada:d3',
      platform: 'lazada',
      priceVnd: null,
      best_coupon: {code: 'NULLPRICE', discount_vnd: 10000},
      price_after_coupon: 10000
     }
    ]
   }
  ]
 };
 const stats = filterDealCardVouchers(snapshot);
 const [d1, d2, d3] = snapshot.shelves[0].items;
 assert.equal(stats.keptApplicable, 1);
 assert.equal(stats.strippedApplicable, 2);
 assert.equal(stats.strippedBestCoupon, 1);
 assert.deepEqual(d1.coupons_applicable.map(x => x.code), ['OK150']);
 assert.equal(d1.coupons_count, 1);
 assert.equal(Object.hasOwn(d2, 'coupons_applicable'), false);
 assert.equal(Object.hasOwn(d2, 'coupons_count'), false);
 assert.equal(Object.hasOwn(d3, 'best_coupon'), false);
 assert.equal(Object.hasOwn(d3, 'price_after_coupon'), false);
});

test('tích hợp buildSnapshot: mã hợp lệ vẫn gắn bình thường, mã có đơn tối thiểu trong terms vượt giá bị lọc sạch và snapshot vẫn PASS toàn bộ gate + schema', async () => {
 const validInput = await snapshotSample();
 const validSnapshot = buildSnapshot(validInput, {now: snapshotNow, allowFixtures: true});
 const validDeal = validSnapshot.shelves.find(s => s.id === 'deals').items.find(item => item.best_coupon);
 assert.ok(validDeal, 'snapshot mẫu phải có ít nhất 1 deal được gắn best_coupon');
 assert.equal(schemaErrors(validSnapshot, schema).length, 0);
 assert.equal(validateSnapshot(validSnapshot, schema, {now: snapshotNow, links: validInput.links, allowFixtures: true}).status, 'PASS');

 // Mô phỏng nguồn coupon có minimum_spend số nhỏ nhưng terms thật yêu cầu đơn tối thiểu 999.000đ (> giá deal)
 const highMinInput = await snapshotSample();
 for (const row of highMinInput.feeds.coupons.records) {
  if (row.platform === 'shopee') {
   row.description = 'Giảm 15.000đ cho đơn tối thiểu 999.000đ';
   row.terms = 'Giảm 15.000đ cho đơn tối thiểu 999.000đ';
  }
 }
 const filteredSnapshot = buildSnapshot(highMinInput, {now: snapshotNow, allowFixtures: true});
 const dealsShelf = filteredSnapshot.shelves.find(s => s.id === 'deals');
 const shopeeDeals = dealsShelf.items.filter(item => item.platform === 'shopee');
 assert.ok(shopeeDeals.length > 0, 'thẻ deal Shopee vẫn còn trên kệ');
 for (const deal of shopeeDeals) {
  if (deal.priceVnd < 999000) {
   assert.equal(Object.hasOwn(deal, 'best_coupon'), false);
   assert.equal(Object.hasOwn(deal, 'price_after_coupon'), false);
   assert.equal(Object.hasOwn(deal, 'bestCouponInline'), false);
  }
 }
 // Voucher Shopee vẫn tồn tại trên kệ vouchers-shopee, không bị xóa trang mã
 const shopeeVouchers = filteredSnapshot.shelves.find(s => s.id === 'vouchers-shopee')?.items ?? [];
 assert.ok(shopeeVouchers.length > 0);
 // Schema + validateSnapshot (gồm swipeDeckErrors và voucherItemErrors) phải PASS 100%
 assert.equal(schemaErrors(filteredSnapshot, schema).length, 0);
 const gate = validateSnapshot(filteredSnapshot, schema, {now: snapshotNow, links: highMinInput.links, allowFixtures: true});
 assert.equal(gate.status, 'PASS', `expected PASS, got errors: ${gate.errors.join(',')}`);
});
