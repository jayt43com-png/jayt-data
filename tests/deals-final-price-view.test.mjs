import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDealFinalPriceView,
  attachDealsFinalPriceViews,
  attachSnapshotDealsFinalPriceViews,
} from '../lib/deals-final-price-view.mjs';

const NOW = '2026-12-02T07:00:00Z';
const FUTURE = '2026-12-10T00:00:00Z';
const PAST = '2026-12-01T00:00:00Z';

const STACKING_RULES = {
  schema: 1,
  platforms: {
    Shopee: {
      maxShop: 1,
      maxPlatform: 1,
      maxFreeship: 1,
      maxAny: null,
      walletOffer: false,
      freeshipDeductsShip: true,
      order: ['shop', 'platform', 'freeship'],
      verified: true,
    },
    Lazada: {
      maxShop: 1,
      maxPlatform: 1,
      maxFreeship: null,
      maxAny: null,
      walletOffer: true,
      freeshipDeductsShip: null,
      bonusCountsAs: 'platform',
      order: ['shop', 'platform', 'wallet'],
      verified: false,
    },
    Tiki: {
      maxShop: null,
      maxPlatform: null,
      maxFreeship: null,
      maxAny: 1,
      walletOffer: true,
      freeshipDeductsShip: null,
      order: ['any', 'wallet'],
      verified: false,
    },
    CellphoneS: {
      maxShop: null,
      maxPlatform: null,
      maxFreeship: null,
      maxAny: 1,
      walletOffer: true,
      freeshipDeductsShip: null,
      order: ['any', 'wallet'],
      verified: false,
    },
    TikTok: {
      maxShop: null,
      maxPlatform: null,
      maxFreeship: null,
      maxAny: 1,
      walletOffer: false,
      freeshipDeductsShip: null,
      order: ['any'],
      verified: false,
    },
  },
};

function assertCopyGate(fpv) {
  const texts = [
    fpv.savingsText,
    fpv.needsText || '',
    fpv.disclaimer,
    ...fpv.steps.flatMap((s) => [s.label, s.code]),
  ];
  for (const t of texts) {
    assert.equal(t.includes('!'), false, `Không được có dấu chấm than: ${t}`);
    assert.equal(/hoa\s*h[oOồỒôÔòÒóÓỏỎõÕ]ng/i.test(t), false, `Không được có từ cấm: ${t}`);
    assert.equal(/hoa\s*hong/i.test(t), false, `Không được có từ cấm không dấu: ${t}`);
  }
  const moneyIdx = fpv.savingsText.search(/[₫đ]/);
  const pctIdx = fpv.savingsText.indexOf('%');
  assert.ok(moneyIdx >= 0, 'savingsText phải có số tiền');
  if (pctIdx >= 0) {
    assert.ok(moneyIdx < pctIdx, 'Tiền phải đứng trước phần trăm');
  }
}

test('A: Shopee verified=true ghep best_coupon va applies_to cung san tao final_price_view gon', () => {
  const item = {
    id: 'sp-1',
    platform: 'shopee',
    priceVnd: 250000,
    shop_id: 'shop-1',
    best_coupon: {
      voucher_id: 'v-shop-1',
      code: 'SHOP20',
      platform: 'shopee',
      scope: 'shop',
      shop_id: 'shop-1',
      kind: 'AMOUNT',
      value: 20000,
      min_spend: 100000,
      new_user_only: false,
      expires_at: FUTURE,
    },
  };
  const coupons = [
    {
      voucher_id: 'v-plat-1',
      code: 'SP30',
      platform: 'Shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 30000,
      min_spend: 150000,
      new_user_only: false,
      applies_to: ['sp-1'],
      expires_at: FUTURE,
    },
    {
      voucher_id: 'v-other-item',
      code: 'SP99',
      platform: 'Shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 99000,
      min_spend: 100000,
      new_user_only: false,
      applies_to: [{ item_id: 'sp-other' }],
      expires_at: FUTURE,
    },
    {
      voucher_id: 'v-lazada',
      code: 'LAZ50',
      platform: 'Lazada',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 50000,
      min_spend: 100000,
      new_user_only: false,
      applies_to: ['sp-1'],
      expires_at: FUTURE,
    },
  ];

  const fpv = buildDealFinalPriceView(item, coupons, STACKING_RULES, { now: NOW });
  assert.ok(fpv);
  assert.equal(fpv.finalPriceVnd, 200000);
  assert.equal(fpv.savedVnd, 50000);
  assert.equal(fpv.savingsText, 'Tiết kiệm 50.000 ₫ (20%)');
  assert.equal(fpv.steps.length, 2);
  assert.deepEqual(
    fpv.steps.map((s) => ({ type: s.type, code: s.code, amountVnd: s.amountVnd })),
    [
      { type: 'shop', code: 'SHOP20', amountVnd: 20000 },
      { type: 'platform', code: 'SP30', amountVnd: 30000 },
    ]
  );
  assert.equal(fpv.needsText, null);
  assert.match(fpv.disclaimer, /ước tính/i);
  assertCopyGate(fpv);
});

test('A: san chua verified (Lazada, Tiki, CellphoneS, TikTok) KHONG ghi final_price_view', () => {
  const platforms = ['Lazada', 'tiki', 'cps', 'tiktokshop'];
  const items = platforms.map((platform, idx) => ({
    id: `it-${idx}`,
    platform,
    priceVnd: 300000,
    final_price_view: { finalPriceVnd: 250000, savedVnd: 50000 },
    best_coupon: {
      voucher_id: `v-${idx}`,
      code: `CODE${idx}`,
      platform,
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 50000,
      min_spend: 100000,
      new_user_only: false,
      expires_at: FUTURE,
    },
  }));

  const attached = attachDealsFinalPriceViews(items, [], STACKING_RULES, { now: NOW });
  assert.equal(attached.length, platforms.length);
  for (const out of attached) {
    assert.equal('final_price_view' in out, false);
  }
});

test('A: Shopee khong co ma hoac ma khong khop/het han/khong du nguong -> KHONG ghi', () => {
  const baseItem = { id: 'sp-no-cp', platform: 'Shopee', priceVnd: 120000, shop_id: 's1' };

  assert.equal(buildDealFinalPriceView(baseItem, [], STACKING_RULES, { now: NOW }), null);
  assert.equal(buildDealFinalPriceView(baseItem, null, STACKING_RULES, { now: NOW }), null);

  const nonMatchingCoupons = [
    {
      voucher_id: 'expired',
      code: 'OLD20',
      platform: 'Shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 20000,
      min_spend: 50000,
      expires_at: PAST,
    },
    {
      voucher_id: 'high-min',
      code: 'MIN300',
      platform: 'Shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 30000,
      min_spend: 300000,
      expires_at: FUTURE,
    },
    {
      voucher_id: 'wrong-item',
      code: 'OTHER',
      platform: 'Shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 20000,
      min_spend: 50000,
      applies_to: ['sp-different'],
      expires_at: FUTURE,
    },
    {
      voucher_id: 'new-only',
      code: 'NEW50',
      platform: 'Shopee',
      scope: 'platform_wide',
      kind: 'AMOUNT',
      value: 50000,
      min_spend: 50000,
      new_user_only: true,
      expires_at: FUTURE,
    },
  ];
  assert.equal(
    buildDealFinalPriceView(baseItem, nonMatchingCoupons, STACKING_RULES, { now: NOW }),
    null
  );
});

test('A: gia am, gia 0 va ma giam vuot gia mon (am/0d) deu bi chan', () => {
  const validCoupon = {
    voucher_id: 'v-ok',
    code: 'SP20',
    platform: 'Shopee',
    scope: 'platform_wide',
    kind: 'AMOUNT',
    value: 20000,
    min_spend: 0,
    expires_at: FUTURE,
  };

  assert.equal(
    buildDealFinalPriceView(
      { id: 'neg-1', platform: 'Shopee', priceVnd: -50000 },
      [validCoupon],
      STACKING_RULES,
      { now: NOW }
    ),
    null
  );

  assert.equal(
    buildDealFinalPriceView(
      { id: 'zero-1', platform: 'Shopee', priceVnd: 0 },
      [validCoupon],
      STACKING_RULES,
      { now: NOW }
    ),
    null
  );

  assert.equal(
    buildDealFinalPriceView(
      { id: 'over-1', platform: 'Shopee', priceVnd: 50000 },
      [
        {
          voucher_id: 'v-over',
          code: 'SP80',
          platform: 'Shopee',
          scope: 'platform_wide',
          kind: 'AMOUNT',
          value: 80000,
          min_spend: 0,
          expires_at: FUTURE,
        },
      ],
      STACKING_RULES,
      { now: NOW }
    ),
    null
  );

  assert.equal(
    buildDealFinalPriceView(
      { id: 'neg-val', platform: 'Shopee', priceVnd: 200000 },
      [
        {
          voucher_id: 'v-neg',
          code: 'BAD',
          platform: 'Shopee',
          scope: 'platform_wide',
          kind: 'AMOUNT',
          value: -15000,
          min_spend: 0,
          expires_at: FUTURE,
        },
      ],
      STACKING_RULES,
      { now: NOW }
    ),
    null
  );
});

test('A: freeship + toi da 3 buoc + chi ghi tren ke deals trong snapshot', () => {
  const snapshot = {
    voucherHub: {
      segments: {
        shopee: [
          {
            voucher_id: 'v-p',
            code: 'PLAT10',
            platform: 'Shopee',
            scope: 'platform_wide',
            kind: 'PERCENT',
            value: 10,
            max_discount: 25000,
            min_spend: 150000,
            new_user_only: false,
            applies_to: ['sp-fs'],
            expires_at: FUTURE,
          },
          {
            voucher_id: 'v-fs',
            code: 'FS15',
            platform: 'Shopee',
            scope: 'freeship',
            kind: 'AMOUNT',
            value: 15000,
            min_spend: 0,
            new_user_only: false,
            applies_to: ['sp-fs'],
            expires_at: FUTURE,
          },
        ],
      },
    },
    shelves: {
      deals: {
        items: [
          {
            id: 'sp-fs',
            platform: 'Shopee',
            priceVnd: 200000,
            shipping_fee_vnd: 25000,
            shop_id: 'shop-fs',
            best_coupon: {
              voucher_id: 'v-s',
              code: 'SHOP10',
              platform: 'Shopee',
              scope: 'shop',
              shop_id: 'shop-fs',
              kind: 'AMOUNT',
              value: 10000,
              min_spend: 100000,
              new_user_only: false,
              expires_at: FUTURE,
            },
          },
        ],
      },
      under50k: {
        items: [{ id: 'u-1', platform: 'Shopee', priceVnd: 40000 }],
      },
    },
  };

  const out = attachSnapshotDealsFinalPriceViews(snapshot, STACKING_RULES, { now: NOW });
  const deal = out.shelves.deals.items[0];
  assert.ok(deal.final_price_view);
  assert.equal(deal.final_price_view.finalPriceVnd, 156000);
  assert.equal(deal.final_price_view.savedVnd, 44000);
  assert.equal(deal.final_price_view.steps.length, 3);
  assert.match(deal.final_price_view.disclaimer, /vận chuyển/);
  assertCopyGate(deal.final_price_view);
  assert.equal('final_price_view' in out.shelves.under50k.items[0], false);

  const fourStepRules = {
    platforms: {
      Demo: {
        verified: true,
        maxShop: 2,
        maxPlatform: 2,
        order: ['shop', 'platform'],
      },
    },
  };
  const capped = buildDealFinalPriceView(
    { id: 'd-1', platform: 'Demo', priceVnd: 300000 },
    [
      { code: 'S1', platform: 'Demo', scope: 'shop', type: 'fixed', value: 10000, minSpendVnd: 0 },
      { code: 'S2', platform: 'Demo', scope: 'shop', type: 'fixed', value: 10000, minSpendVnd: 0 },
      { code: 'P1', platform: 'Demo', scope: 'platform', type: 'fixed', value: 10000, minSpendVnd: 0 },
      { code: 'P2', platform: 'Demo', scope: 'platform', type: 'fixed', value: 10000, minSpendVnd: 0 },
    ],
    fourStepRules,
    { now: NOW }
  );
  assert.ok(capped);
  assert.equal(capped.steps.length, 3);
  assertCopyGate(capped);
});
