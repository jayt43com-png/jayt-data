import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachFinalPriceViews } from '../scripts/export-studio-bundle.mjs';

const stackingRules = JSON.parse(
  readFileSync(new URL('../config/stacking-rules.json', import.meta.url), 'utf8')
);

const NOW = Date.parse('2026-12-02T07:00:00.000Z');
const FUTURE_EXP = '2026-12-31T23:59:59.000Z';

test('gắn final_price_view cho món Shopee có mã và bỏ qua món không khớp mã', () => {
  const dealWithCoupon = {
    id: 'deal-sp-1',
    title: 'Bình giữ nhiệt inox 500ml',
    platform: 'shopee',
    priceVnd: 250000,
    shop_id: 'shop-100',
    status: 'AVAILABLE',
    best_coupon: {
      voucher_id: 'v-shop-15k',
      code: 'SHOP15K',
      platform: 'shopee',
      scope: 'shop',
      shop_id: 'shop-100',
      kind: 'AMOUNT',
      value: 15000,
      min_spend: 100000,
      new_user_only: false,
      expires_at: FUTURE_EXP,
    },
  };
  const dealNoCoupon = {
    id: 'deal-sp-2',
    title: 'Cáp sạc USB-C 1m',
    platform: 'shopee',
    priceVnd: 50000,
    status: 'AVAILABLE',
  };
  const bookItem = {
    id: 'book-sp-1',
    title: 'Sách kỹ năng',
    platform: 'shopee',
    priceVnd: 200000,
    best_coupon: {
      voucher_id: 'v-book-20k',
      code: 'BOOK20K',
      platform: 'shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 20000,
      min_spend: 100000,
      new_user_only: false,
      expires_at: FUTURE_EXP,
    },
  };
  const voucherHub = {
    vouchers: [
      {
        voucher_id: 'v-plat-20k',
        code: 'SAN20K',
        platform: 'shopee',
        scope: 'platform_wide',
        kind: 'AMOUNT',
        value: 20000,
        min_spend: 150000,
        new_user_only: false,
        expires_at: FUTURE_EXP,
      },
    ],
    segments: { under50k: [], from50kTo200k: [], over200k: [] },
  };
  const shelves = [
    { id: 'deals', items: [dealWithCoupon, dealNoCoupon] },
    { id: 'books', items: [bookItem] },
  ];

  const nextShelves = attachFinalPriceViews(shelves, voucherHub, [], stackingRules, NOW);
  const nextDeals = nextShelves.find((s) => s.id === 'deals').items;
  const nextBooks = nextShelves.find((s) => s.id === 'books').items;

  // Món có mã: gắn đủ 6 trường theo hợp đồng T5, ghép mã shop + mã sàn Shopee
  const fpv = nextDeals[0].final_price_view;
  assert.ok(fpv, 'Món Shopee có mã phải có final_price_view');
  assert.equal(fpv.finalPriceVnd, 215000);
  assert.equal(fpv.savedVnd, 35000);
  assert.equal(typeof fpv.savingsText, 'string');
  assert.ok(fpv.savingsText.length > 0);
  assert.ok(Array.isArray(fpv.steps) && fpv.steps.length >= 1 && fpv.steps.length <= 3);
  assert.ok(Object.prototype.hasOwnProperty.call(fpv, 'needsText'));
  assert.equal(typeof fpv.disclaimer, 'string');
  assert.ok(!fpv.disclaimer.includes('!'));
  assert.ok(!/hoa\s*h[oồ]ng/i.test(fpv.disclaimer));

  // Không đổi trường nào khác và không làm biến đổi đầu vào
  assert.equal(nextDeals[0].title, dealWithCoupon.title);
  assert.equal(nextDeals[0].priceVnd, dealWithCoupon.priceVnd);
  assert.equal('final_price_view' in dealWithCoupon, false);

  // Món không khớp mã: không ghi final_price_view
  assert.equal('final_price_view' in nextDeals[1], false);
  assert.equal(nextDeals[1].priceVnd, 50000);

  // Kệ khác (books): giữ nguyên, không ghi final_price_view
  assert.equal('final_price_view' in nextBooks[0], false);
});

test('không ghi final_price_view cho sàn chưa verified và xóa giá trị cũ nếu có', () => {
  const shelves = [
    {
      id: 'deals',
      items: [
        {
          id: 'deal-laz-1',
          platform: 'lazada',
          priceVnd: 300000,
          final_price_view: { finalPriceVnd: 270000 },
          best_coupon: {
            voucher_id: 'v-laz-30k',
            code: 'LAZ30K',
            platform: 'lazada',
            scope: 'platform_wide',
            kind: 'AMOUNT',
            value: 30000,
            min_spend: 100000,
            new_user_only: false,
            expires_at: FUTURE_EXP,
          },
        },
        {
          id: 'deal-tiki-1',
          platform: 'tiki',
          priceVnd: 300000,
          best_coupon: {
            voucher_id: 'v-tiki-30k',
            code: 'TIKI30K',
            platform: 'tiki',
            scope: 'any',
            kind: 'AMOUNT',
            value: 30000,
            min_spend: 100000,
            new_user_only: false,
            expires_at: FUTURE_EXP,
          },
        },
      ],
    },
  ];

  const nextShelves = attachFinalPriceViews(shelves, [], [], stackingRules, NOW);
  const items = nextShelves[0].items;
  assert.equal('final_price_view' in items[0], false);
  assert.equal('final_price_view' in items[1], false);
});

test('không ghi final_price_view khi finalPriceVnd <= 0 hoặc thiếu rules', () => {
  const zeroItem = {
    id: 'deal-sp-zero',
    platform: 'shopee',
    priceVnd: 10000,
    best_coupon: {
      voucher_id: 'v-over-20k',
      code: 'OVER20K',
      platform: 'shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 20000,
      min_spend: 0,
      new_user_only: false,
      expires_at: FUTURE_EXP,
    },
  };
  const validItem = {
    id: 'deal-sp-ok',
    platform: 'shopee',
    priceVnd: 200000,
    best_coupon: {
      voucher_id: 'v-ok-20k',
      code: 'OK20K',
      platform: 'shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 20000,
      min_spend: 100000,
      new_user_only: false,
      expires_at: FUTURE_EXP,
    },
  };

  const withRules = attachFinalPriceViews(
    [{ id: 'deals', items: [zeroItem] }],
    [],
    [],
    stackingRules,
    NOW
  );
  assert.equal('final_price_view' in withRules[0].items[0], false);

  const withoutRules = attachFinalPriceViews(
    [{ id: 'deals', items: [validItem] }],
    [],
    [],
    null,
    NOW
  );
  assert.equal('final_price_view' in withoutRules[0].items[0], false);
});

test('xử lý an toàn kệ rỗng, mảng rỗng, null và undefined', () => {
  assert.equal(attachFinalPriceViews(null, null, null, stackingRules, NOW), null);
  assert.equal(attachFinalPriceViews(undefined, undefined, undefined, stackingRules, NOW), undefined);
  assert.deepEqual(attachFinalPriceViews([], [], [], stackingRules, NOW), []);

  const emptyDeals = attachFinalPriceViews(
    [{ id: 'deals', items: [] }],
    null,
    null,
    stackingRules,
    NOW
  );
  assert.deepEqual(emptyDeals, [{ id: 'deals', items: [] }]);

  const nullItemsShelf = attachFinalPriceViews(
    [null, { id: 'deals', items: null }],
    null,
    null,
    stackingRules,
    NOW
  );
  assert.equal(nullItemsShelf[0], null);
  assert.equal(nullItemsShelf[1].items, null);
});

test('nhận mã từ cả mảng vouchers lẫn voucherHub.segments', () => {
  const item = {
    id: 'deal-sp-seg',
    platform: 'Shopee',
    priceVnd: 200000,
  };
  const coupon = {
    voucher_id: 'v-seg-15k',
    code: 'SEG15K',
    platform: 'Shopee',
    scope: 'platform_wide',
    kind: 'AMOUNT',
    value: 15000,
    min_spend: 100000,
    new_user_only: false,
    expires_at: FUTURE_EXP,
  };

  const fromArray = attachFinalPriceViews(
    [{ id: 'deals', items: [item] }],
    [coupon],
    [],
    stackingRules,
    NOW
  );
  assert.equal(fromArray[0].items[0].final_price_view?.finalPriceVnd, 185000);

  const fromSegments = attachFinalPriceViews(
    [{ id: 'deals', items: [item] }],
    { segments: { under50k: [coupon] } },
    [],
    stackingRules,
    NOW
  );
  assert.equal(fromSegments[0].items[0].final_price_view?.finalPriceVnd, 185000);
});
