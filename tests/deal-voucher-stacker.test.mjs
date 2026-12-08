import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareCouponPool,
  stackDealDiscounts,
  toDealFinalPriceView,
} from '../lib/deal-voucher-stacker.mjs';
import {
  extractCouponPool,
  buildDealFinalPriceView,
  buildStackedDealFinalPriceView,
  attachStackedDealsFinalPriceViews,
  attachSnapshotStackedFinalPriceViews,
  attachSnapshotDealsFinalPriceViews,
} from '../lib/deals-final-price-view.mjs';

const NOW = Date.parse('2026-12-08T05:35:00+07:00');
const FRESH = '2026-12-08T05:00:00+07:00';
const EXP_SOON = '2026-12-09T23:59:59+07:00';
const EXP_LATER = '2026-12-12T23:59:59+07:00';
const EXPIRED = '2026-12-08T05:34:59+07:00';

let originalFetch;

before(() => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('NETWORK_FORBIDDEN_IN_OFFLINE_TEST');
  };
});

after(() => {
  globalThis.fetch = originalFetch;
});

describe('deal-voucher-stacker (offline locked)', () => {
  it('khóa globalThis.fetch hoàn toàn trong kiểm thử offline', async () => {
    await assert.rejects(
      () => globalThis.fetch('https://example.com'),
      /NETWORK_FORBIDDEN_IN_OFFLINE_TEST/
    );
  });

  it('tái lập đúng ca đơn Lazada của Chủ tịch: 1.001.000đ + ship 43.900đ -> 208.123đ (bớt 79%)', () => {
    const deal = {
      id: 'laz-ldnio-100w',
      name: 'LDNIO bộ nguồn GaN 100W LazMall',
      platform: 'Lazada',
      shop_id: 'lazmall-ldnio',
      category_ids: ['phu-kien-dien-tu'],
      price_vnd: 1001000,
      shipping_fee_vnd: 43900,
    };

    const coupons = [
      {
        voucher_id: 'laz-instant-4600',
        platform: 'lazada',
        scope: 'instant',
        label: 'Giảm ngay',
        code: '',
        type: 'fixed',
        value: 4600,
        min_spend_vnd: 0,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'laz-platform-778267',
        platform: 'lazada',
        scope: 'platform_wide',
        label: 'Ưu đãi từ Lazada',
        code: 'LAZ778K',
        type: 'fixed',
        value: 778267,
        min_spend_vnd: 500000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_SOON,
      },
      {
        voucher_id: 'laz-fs-43900',
        platform: 'lazada',
        scope: 'freeship',
        label: 'Giảm phí vận chuyển',
        code: 'LAZFS',
        type: 'fixed',
        value: 50000,
        min_spend_vnd: 99000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];

    const coinOffers = [
      {
        voucher_id: 'laz-xu-1pct',
        platform: 'lazada',
        scope: 'coins',
        mode: 'redeem',
        basis: 'original_price',
        label: 'Xu',
        type: 'percent',
        value: 1,
        max_discount_vnd: 50000,
        min_spend_vnd: 0,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];

    const res = stackDealDiscounts(deal, { coupons, coinOffers }, { now: NOW });
    assert.equal(res.applied, true);
    assert.equal(res.final_price_vnd, 208123);
    assert.equal(res.saved_vnd, 792877);
    assert.equal(res.saved_pct, 79);
    assert.equal(res.shipping_saved_vnd, 43900);
    assert.equal(res.total_with_shipping_vnd, 208123);
    assert.equal(res.stack_confidence, 'co_the');
    assert.deepEqual(
      res.steps.map((s) => [s.type, s.save_vnd, s.deducts_from]),
      [
        ['instant', 4600, 'item'],
        ['platform', 778267, 'item'],
        ['freeship', 43900, 'shipping'],
        ['coins', 10010, 'item'],
      ]
    );

    // Mặc định toDealFinalPriceView là strict_legacy an toàn với additionalProperties: false
    const defaultLegacy = toDealFinalPriceView(res);
    assert.deepEqual(
      Object.keys(defaultLegacy).sort(),
      ['disclaimer', 'finalPriceVnd', 'needsText', 'savedVnd', 'savingsText', 'steps']
    );
    assert.equal(defaultLegacy.finalPriceVnd, 208123);
    assert.equal(defaultLegacy.savedVnd, 792877);
    assert.equal(defaultLegacy.steps.length, 3);
    assert.deepEqual(Object.keys(defaultLegacy.steps[0]).sort(), ['amountVnd', 'code', 'label', 'type']);

    // Chế độ stacked thuần snake_case không lặp save_vnd/amountVnd
    const stacked = toDealFinalPriceView(res, { schemaMode: 'stacked' });
    assert.equal(stacked.final_price_vnd, 208123);
    assert.equal(stacked.saved_vnd, 792877);
    assert.equal(stacked.saved_pct, 79);
    assert.equal(stacked.stack_confidence, 'co_the');
    assert.equal(stacked.steps.length, 4);
    assert.equal('amountVnd' in stacked.steps[0], false);

    // Không có lớp Xu/ví thì mọi lớp đều chắc chắn
    const withoutCoins = stackDealDiscounts(deal, { coupons }, { now: NOW });
    assert.equal(withoutCoins.final_price_vnd, 218133);
    assert.equal(withoutCoins.saved_vnd, 782867);
    assert.equal(withoutCoins.stack_confidence, 'chac');
  });

  it('xếp chồng đủ 6 lớp trên Shopee và tôn trọng giới hạn sàn trên CellphoneS và TikTok Shop', () => {
    const shopeeDeal = {
      id: 'sp-1',
      platform: 'shopee',
      shop_id: 'shop-101',
      category_ids: ['dien-tu'],
      price_vnd: 1000000,
      shipping_fee_vnd: 30000,
    };
    const coupons = [
      {
        voucher_id: 'sp-inst',
        platform: 'shopee',
        scope: 'instant',
        type: 'fixed',
        value: 10000,
        min_spend_vnd: 0,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'sp-shop',
        platform: 'shopee',
        scope: 'shop',
        shop_id: 'shop-101',
        code: 'SHOP10',
        type: 'percent',
        value: 10,
        max_discount_vnd: 50000,
        min_spend_vnd: 200000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'sp-plat',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'SP15P',
        type: 'percent',
        value: 15,
        max_discount_vnd: 150000,
        min_spend_vnd: 500000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'sp-fs',
        platform: 'shopee',
        scope: 'freeship',
        code: 'SPFS30',
        type: 'fixed',
        value: 30000,
        min_spend_vnd: 150000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];
    const walletOffers = [
      {
        id: 'zalopay-50k',
        payment_method: 'ZaloPay',
        platforms: ['shopee', 'lazada'],
        type: 'fixed',
        value: 50000,
        min_spend_vnd: 500000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];
    const coinOffers = [
      {
        id: 'shopee-xu-10k',
        platform: 'shopee',
        scope: 'coins',
        mode: 'redeem',
        type: 'fixed',
        value: 10000,
        min_spend_vnd: 0,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];

    const res = stackDealDiscounts(shopeeDeal, { coupons, walletOffers, coinOffers }, { now: NOW });
    assert.deepEqual(
      res.steps.map((s) => s.type),
      ['instant', 'shop', 'platform', 'freeship', 'wallet', 'coins']
    );
    assert.equal(res.saved_vnd, 261000);
    assert.equal(res.final_price_vnd, 739000);
    assert.equal(res.shipping_saved_vnd, 30000);
    assert.equal(res.stack_confidence, 'co_the');

    // CellphoneS không áp shop/coins
    const cpsDeal = { id: 'cps-1', platform: 'cellphones', shop_id: 'cps-main', price_vnd: 1000000 };
    const cpsRes = stackDealDiscounts(
      cpsDeal,
      {
        coupons: [
          {
            voucher_id: 'cps-shop-blocked',
            platform: 'cellphones',
            scope: 'shop',
            shop_id: 'cps-main',
            code: 'CPSSHOP',
            type: 'fixed',
            value: 50000,
            min_spend_vnd: 100000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'cps-plat',
            platform: 'cellphones',
            scope: 'platform_wide',
            code: 'CPS100K',
            type: 'fixed',
            value: 100000,
            min_spend_vnd: 500000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
        coinOffers: [
          {
            voucher_id: 'cps-coin-blocked',
            platform: 'cellphones',
            scope: 'coins',
            mode: 'redeem',
            type: 'fixed',
            value: 20000,
            min_spend_vnd: 0,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.deepEqual(cpsRes.steps.map((s) => s.voucher_id), ['cps-plat']);
    assert.equal(cpsRes.final_price_vnd, 900000);
    assert.equal(cpsRes.stack_confidence, 'chac');
  });

  it('không cộng dồn nhiều mã hợp lệ trong cùng một tầng (instant, shop, platform, freeship, wallet, coins)', () => {
    const deal = {
      id: 'sp-same-layer',
      platform: 'shopee',
      shop_id: 'shop-1',
      price_vnd: 500000,
      shipping_fee_vnd: 40000,
    };
    const coupons = [
      {
        voucher_id: 'inst-1',
        platform: 'shopee',
        scope: 'instant',
        type: 'fixed',
        value: 5000,
        min_spend_vnd: 0,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_SOON,
      },
      {
        voucher_id: 'inst-2',
        platform: 'shopee',
        scope: 'instant',
        type: 'fixed',
        value: 5000,
        min_spend_vnd: 0,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'shop-a',
        platform: 'shopee',
        scope: 'shop',
        shop_id: 'shop-1',
        code: 'SHA',
        type: 'fixed',
        value: 20000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_SOON,
      },
      {
        voucher_id: 'shop-b',
        platform: 'shopee',
        scope: 'shop',
        shop_id: 'shop-1',
        code: 'SHB',
        type: 'fixed',
        value: 20000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'plat-1',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'P30',
        type: 'fixed',
        value: 30000,
        min_spend_vnd: 200000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'plat-2',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'P50',
        type: 'fixed',
        value: 50000,
        min_spend_vnd: 200000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_SOON,
      },
      {
        voucher_id: 'fs-1',
        platform: 'shopee',
        scope: 'freeship',
        code: 'FS15',
        type: 'fixed',
        value: 15000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'fs-2',
        platform: 'shopee',
        scope: 'freeship',
        code: 'FS25',
        type: 'fixed',
        value: 25000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_SOON,
      },
    ];
    const walletOffers = [
      {
        voucher_id: 'w-1',
        payment_method: 'ZaloPay',
        platforms: ['shopee'],
        type: 'fixed',
        value: 10000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'w-2',
        payment_method: 'MoMo',
        platforms: ['shopee'],
        type: 'fixed',
        value: 15000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_SOON,
      },
    ];
    const coinOffers = [
      {
        voucher_id: 'c-1',
        platform: 'shopee',
        scope: 'coins',
        mode: 'redeem',
        type: 'fixed',
        value: 5000,
        min_spend_vnd: 0,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'c-2',
        platform: 'shopee',
        scope: 'coins',
        mode: 'redeem',
        type: 'fixed',
        value: 8000,
        min_spend_vnd: 0,
        checked_at: FRESH,
        expires_at: EXP_SOON,
      },
    ];

    const res = stackDealDiscounts(deal, { coupons, walletOffers, coinOffers }, { now: NOW });
    assert.deepEqual(
      res.steps.map((s) => [s.type, s.voucher_id, s.save_vnd]),
      [
        ['instant', 'inst-2', 5000],
        ['shop', 'shop-b', 20000],
        ['platform', 'plat-2', 50000],
        ['freeship', 'fs-2', 25000],
        ['wallet', 'w-2', 15000],
        ['coins', 'c-2', 8000],
      ]
    );
    assert.equal(res.saved_vnd, 98000);
    assert.equal(res.final_price_vnd, 402000);
    assert.equal(res.shipping_saved_vnd, 25000);
    assert.equal(res.total_with_shipping_vnd, 417000);
  });

  it('đọc min_spend_vnd/max_discount_vnd (kể cả fixed), giữ scanned_at vỏ bọc và chặn cộng dồn đa tầng chạm <= 0đ', () => {
    // 1. Mã fixed có max_discount_vnd < value và vỏ bọc truyền scanned_at
    const capDeal = { id: 'fixed-cap-only', platform: 'lazada', shop_id: 's1', price_vnd: 200000 };
    const capRes = stackDealDiscounts(
      capDeal,
      {
        scanned_at: FRESH,
        coupons: [
          {
            voucher_id: 'fixed-capped',
            platform: 'lazada',
            scope: 'shop',
            shop_id: 's1',
            code: 'CAP30',
            type: 'fixed',
            value: 60000,
            max_discount_vnd: 30000,
            min_spend_vnd: 100000,
            new_user_only: false,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'fs-capped-hint',
            platform: 'lazada',
            scope: 'freeship',
            code: 'FSCAP',
            type: 'fixed',
            value: 50000,
            max_discount_vnd: 18000,
            min_spend_vnd: 100000,
            new_user_only: false,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(capRes.applied, true);
    assert.equal(capRes.saved_vnd, 30000);
    assert.equal(capRes.final_price_vnd, 170000);
    assert.equal(capRes.freeship_hints[0].max_save_vnd, 18000);

    // 2. Cộng dồn shop + platform vượt quá giá -> chọn nhánh hợp lệ giữ giá > 0đ
    const overDeal = { id: 'edge-over', platform: 'lazada', shop_id: 's1', price_vnd: 100000 };
    const overRes = stackDealDiscounts(
      overDeal,
      {
        scanned_at: FRESH,
        coupons: [
          {
            voucher_id: 'fixed-capped',
            platform: 'lazada',
            scope: 'shop',
            shop_id: 's1',
            code: 'CAP30',
            type: 'fixed',
            value: 60000,
            max_discount_vnd: 30000,
            min_spend_vnd: 100000,
            new_user_only: false,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'plat-over',
            platform: 'lazada',
            scope: 'platform_wide',
            code: 'OVER80',
            type: 'fixed',
            value: 80000,
            min_spend_vnd: 50000,
            new_user_only: false,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(overRes.final_price_vnd, 20000);
    assert.deepEqual(overRes.steps.map((s) => s.voucher_id), ['plat-over']);

    // 3. Cộng dồn 4 tầng chạm đúng 0đ (40k + 30k + 20k + 10k = 100k) -> bỏ tầng cuối để giữ giá > 0đ
    const zeroDeal = { id: 'exact-zero', platform: 'shopee', shop_id: 's1', price_vnd: 100000 };
    const zeroRes = stackDealDiscounts(
      zeroDeal,
      {
        scanned_at: FRESH,
        coupons: [
          {
            voucher_id: 'z-shop',
            platform: 'shopee',
            scope: 'shop',
            shop_id: 's1',
            code: 'Z40',
            type: 'fixed',
            value: 40000,
            min_spend_vnd: 50000,
            new_user_only: false,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'z-plat',
            platform: 'shopee',
            scope: 'platform_wide',
            code: 'Z30',
            type: 'fixed',
            value: 30000,
            min_spend_vnd: 50000,
            new_user_only: false,
            expires_at: EXP_LATER,
          },
        ],
        walletOffers: [
          {
            voucher_id: 'z-wallet',
            payment_method: 'ZaloPay',
            platforms: ['shopee'],
            type: 'fixed',
            value: 20000,
            min_spend_vnd: 20000,
            new_user_only: false,
            expires_at: EXP_LATER,
          },
        ],
        coinOffers: [
          {
            voucher_id: 'z-coins',
            platform: 'shopee',
            scope: 'coins',
            mode: 'redeem',
            type: 'fixed',
            value: 10000,
            min_spend_vnd: 0,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(zeroRes.final_price_vnd, 10000);
    assert.equal(zeroRes.saved_vnd, 90000);
    assert.deepEqual(zeroRes.steps.map((s) => s.voucher_id), ['z-shop', 'z-plat', 'z-wallet']);
  });

  it('từ chối ưu đãi ví thiếu cờ new_user_only (không tự gán false)', () => {
    const deal = { id: 'w-strict', platform: 'shopee', price_vnd: 500000 };
    const res = stackDealDiscounts(
      deal,
      {
        walletOffers: [
          {
            voucher_id: 'w-missing-flag',
            payment_method: 'ZaloPay',
            platforms: ['shopee'],
            type: 'fixed',
            value: 50000,
            min_spend_vnd: 200000,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(res.applied, false);
    assert.equal(res.final_price_vnd, 500000);
    const rej = res.rejected.find((r) => r.voucher_id === 'w-missing-flag');
    assert.ok(rej && rej.reasons.includes('NEW_USER_UNKNOWN'));
  });

  it('đơn tối thiểu không đạt -> không áp và trả gợi ý thêm tiền vào giỏ', () => {
    const deal = { id: 'd-min', platform: 'shopee', price_vnd: 250000 };
    const coupons = [
      {
        voucher_id: 'sp-min-300k',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'SP50K',
        type: 'fixed',
        value: 50000,
        min_spend_vnd: 300000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];
    const res = stackDealDiscounts(deal, { coupons }, { now: NOW });
    assert.equal(res.applied, false);
    assert.equal(res.final_price_vnd, 250000);
    assert.equal(res.saved_vnd, 0);
    assert.equal(res.steps.length, 0);
    assert.equal(res.suggestions.length, 1);
    assert.equal(res.suggestions[0].add_more_vnd, 50000);
    assert.equal(res.suggestions[0].potential_save_vnd, 50000);
    assert.match(res.suggestions[0].label, /Thêm 50\.000đ vào giỏ/);
  });

  it('mã hết hạn hoặc checked_at quá 24 giờ -> bỏ hoàn toàn', () => {
    const deal = { id: 'd-exp', platform: 'lazada', price_vnd: 500000 };
    const staleChecked = new Date(NOW - 24 * 3600000 - 1000).toISOString();
    const boundaryChecked = new Date(NOW - 24 * 3600000).toISOString();

    const res = stackDealDiscounts(
      deal,
      {
        coupons: [
          {
            voucher_id: 'v-expired',
            platform: 'lazada',
            scope: 'platform_wide',
            code: 'HET99K',
            type: 'fixed',
            value: 99000,
            min_spend_vnd: 100000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXPIRED,
          },
          {
            voucher_id: 'v-stale',
            platform: 'lazada',
            scope: 'platform_wide',
            code: 'CU88K',
            type: 'fixed',
            value: 88000,
            min_spend_vnd: 100000,
            new_user_only: false,
            checked_at: staleChecked,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'v-boundary-ok',
            platform: 'lazada',
            scope: 'platform_wide',
            code: 'OK20K',
            type: 'fixed',
            value: 20000,
            min_spend_vnd: 100000,
            new_user_only: false,
            checked_at: boundaryChecked,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(res.applied, true);
    assert.deepEqual(res.steps.map((s) => s.voucher_id), ['v-boundary-ok']);
    assert.equal(res.final_price_vnd, 480000);
    const rejMap = new Map(res.rejected.map((r) => [r.voucher_id, r.reasons]));
    assert.ok(rejMap.get('v-expired').includes('EXPIRED'));
    assert.ok(rejMap.get('v-stale').includes('CHECKED_AT_STALE'));
  });

  it('new_user_offers áp luật tầng theo sàn (CellphoneS/TikTok Shop) và giới hạn <= 3 phần tử', () => {
    const cpsDeal = { id: 'cps-new', platform: 'cellphones', shop_id: 'cps-1', price_vnd: 500000 };
    const cpsCoupons = [
      {
        voucher_id: 'cps-new-shop',
        platform: 'cellphones',
        scope: 'shop',
        shop_id: 'cps-1',
        code: 'NEWSHOP',
        type: 'fixed',
        value: 90000,
        min_spend_vnd: 100000,
        new_user_only: true,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        voucher_id: `cps-new-plat-${i}`,
        platform: 'cellphones',
        scope: 'platform_wide',
        code: `NEWP${i}`,
        type: 'fixed',
        value: (i + 1) * 10000,
        min_spend_vnd: 100000,
        new_user_only: true,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      })),
    ];
    const cpsCoin = [
      {
        voucher_id: 'cps-new-coin',
        platform: 'cellphones',
        scope: 'coins',
        mode: 'redeem',
        type: 'fixed',
        value: 80000,
        min_spend_vnd: 0,
        new_user_only: true,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];

    const cpsRes = stackDealDiscounts(cpsDeal, { coupons: cpsCoupons, coinOffers: cpsCoin }, { now: NOW });
    assert.equal(cpsRes.applied, false);
    assert.equal(cpsRes.new_user_offers.length, 3);
    assert.ok(cpsRes.new_user_offers.every((o) => o.type === 'platform'));
    assert.deepEqual(
      cpsRes.new_user_offers.map((o) => o.voucher_id),
      ['cps-new-plat-5', 'cps-new-plat-4', 'cps-new-plat-3']
    );

    // TikTok Shop chặn coins trong new_user_offers nhưng vẫn giữ platform
    const ttDeal = { id: 'tt-new', platform: 'tiktokshop', price_vnd: 300000 };
    const ttRes = stackDealDiscounts(
      ttDeal,
      {
        coupons: [
          {
            voucher_id: 'tt-new-60k',
            platform: 'tiktokshop',
            scope: 'platform_wide',
            code: 'NEW60K',
            type: 'fixed',
            value: 60000,
            min_spend_vnd: 200000,
            new_user_only: true,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
        coinOffers: [
          {
            voucher_id: 'tt-new-coin',
            platform: 'tiktokshop',
            scope: 'coins',
            mode: 'redeem',
            type: 'fixed',
            value: 50000,
            min_spend_vnd: 0,
            new_user_only: true,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(ttRes.new_user_offers.length, 1);
    assert.equal(ttRes.new_user_offers[0].voucher_id, 'tt-new-60k');
    assert.equal(ttRes.new_user_offers[0].badge, 'Chỉ khách mới');

    const newBuyer = stackDealDiscounts(
      ttDeal,
      {
        coupons: [
          {
            voucher_id: 'tt-new-60k',
            platform: 'tiktokshop',
            scope: 'platform_wide',
            code: 'NEW60K',
            type: 'fixed',
            value: 60000,
            min_spend_vnd: 200000,
            new_user_only: true,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW, is_new_customer: true }
    );
    assert.equal(newBuyer.applied, true);
    assert.equal(newBuyer.final_price_vnd, 240000);
    assert.equal(newBuyer.steps[0].badge, 'Chỉ khách mới');
    assert.equal(newBuyer.stack_confidence, 'co_the');
  });

  it('hợp đồng jayt-gio-ma: trùng code khác voucher_id, thiếu scope, null điều kiện, min_spend bằng giỏ, percent thiếu trần, cấm giá 0đ', () => {
    const sharedCoupons = [
      {
        voucher_id: 'v-shop-a',
        platform: 'shopee',
        scope: 'shop',
        shop_id: 'shop-A',
        code: 'SAME50',
        type: 'fixed',
        value: 50000,
        min_spend_vnd: 300000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'v-shop-b',
        platform: 'shopee',
        scope: 'shop',
        shop_id: 'shop-B',
        code: 'SAME50',
        type: 'fixed',
        value: 80000,
        min_spend_vnd: 300000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'v-no-scope',
        platform: 'shopee',
        code: 'NOSCOPE',
        type: 'fixed',
        value: 90000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'v-null-min',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'NULLMIN',
        type: 'fixed',
        value: 90000,
        min_spend_vnd: null,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'v-null-new',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'NULLNEW',
        type: 'fixed',
        value: 90000,
        min_spend_vnd: 100000,
        new_user_only: null,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'v-null-cat',
        platform: 'shopee',
        scope: 'platform_wide',
        category_ids: null,
        code: 'NULLCAT',
        type: 'fixed',
        value: 90000,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'v-pct-nocap',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'NOCAP20',
        type: 'percent',
        value: 20,
        max_discount_vnd: null,
        min_spend_vnd: 100000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'v-zero-price',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'FREE300',
        type: 'fixed',
        value: 300000,
        min_spend_vnd: 300000,
        new_user_only: false,
        checked_at: FRESH,
        expires_at: EXP_LATER,
      },
    ];

    const dealA = { id: 'a', platform: 'shopee', shop_id: 'shop-A', price_vnd: 300000 };
    const resA = stackDealDiscounts(dealA, { coupons: sharedCoupons }, { now: NOW });
    assert.equal(resA.steps.length, 1);
    assert.equal(resA.steps[0].voucher_id, 'v-shop-a');
    assert.equal(resA.steps[0].save_vnd, 50000);
    assert.match(resA.steps[0].condition, /Chỉ áp cho shop này/);

    const dealB = { id: 'b', platform: 'shopee', shop_id: 'shop-B', price_vnd: 300000 };
    const resB = stackDealDiscounts(dealB, { coupons: sharedCoupons }, { now: NOW });
    assert.equal(resB.steps.length, 1);
    assert.equal(resB.steps[0].voucher_id, 'v-shop-b');
    assert.equal(resB.steps[0].save_vnd, 80000);

    const dealC = { id: 'c', platform: 'shopee', shop_id: 'shop-C', price_vnd: 300000 };
    const resC = stackDealDiscounts(dealC, { coupons: sharedCoupons }, { now: NOW });
    assert.equal(resC.applied, false);
    assert.equal(resC.final_price_vnd, 300000);
  });

  it('không tham lam sai và chặn mã giảm đến X, chương trình chọn lọc, xu hoàn lại, chuỗi cấm', () => {
    const optDeal = { id: 'd-opt', platform: 'shopee', shop_id: 's1', price_vnd: 300000 };
    const optRes = stackDealDiscounts(
      optDeal,
      {
        coupons: [
          {
            voucher_id: 'shop-30k',
            platform: 'shopee',
            scope: 'shop',
            shop_id: 's1',
            code: 'S30',
            type: 'fixed',
            value: 30000,
            min_spend_vnd: 200000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'plat-50k',
            platform: 'shopee',
            scope: 'platform_wide',
            code: 'P50',
            type: 'fixed',
            value: 50000,
            min_spend_vnd: 300000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(optRes.saved_vnd, 50000);
    assert.deepEqual(optRes.steps.map((s) => s.voucher_id), ['plat-50k']);

    const deal = { id: 'd-honest', platform: 'shopee', price_vnd: 400000 };
    const res = stackDealDiscounts(
      deal,
      {
        coupons: [
          {
            voucher_id: 'upto-fake',
            platform: 'shopee',
            scope: 'platform_wide',
            label: 'Giảm đến 500K cho đơn từ 100K',
            code: 'UPTO500',
            type: 'fixed',
            value: 500000,
            min_spend_vnd: 100000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'selective-1',
            platform: 'shopee',
            scope: 'platform_wide',
            description: 'Áp dụng cho một số sản phẩm tham gia chương trình',
            code: 'SEL50',
            type: 'fixed',
            value: 50000,
            min_spend_vnd: 100000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'cashback-xu',
            platform: 'shopee',
            scope: 'coins',
            mode: 'cashback',
            type: 'fixed',
            value: 30000,
            min_spend_vnd: 0,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
          {
            voucher_id: 'real-25k',
            platform: 'shopee',
            scope: 'platform_wide',
            code: 'REAL25K',
            type: 'fixed',
            value: 25000,
            min_spend_vnd: 200000,
            new_user_only: false,
            checked_at: FRESH,
            expires_at: EXP_LATER,
          },
        ],
      },
      { now: NOW }
    );
    assert.equal(res.saved_vnd, 25000);
    assert.equal(res.final_price_vnd, 375000);
    assert.ok(!JSON.stringify(res).includes('!'));
    assert.ok(!/hoa\s*h[oồ]ng/i.test(JSON.stringify(res)));
  });

  it('prepareCouponPool tiền xử lý 1 lần O(C) và cho kết quả khớp tuyệt đối với stackDealDiscounts trực tiếp', () => {
    const rawWrapper = {
      scanned_at: FRESH,
      coupons: [
        {
          voucher_id: 'sp-40k',
          platform: 'shopee',
          scope: 'platform_wide',
          code: 'SP40K',
          type: 'fixed',
          value: 40000,
          min_spend_vnd: 200000,
          new_user_only: false,
          expires_at: EXP_LATER,
        },
        {
          voucher_id: 'lz-50k',
          platform: 'lazada',
          scope: 'platform_wide',
          code: 'LZ50K',
          type: 'fixed',
          value: 50000,
          min_spend_vnd: 200000,
          new_user_only: false,
          expires_at: EXP_LATER,
        },
      ],
    };
    const pool = prepareCouponPool(rawWrapper, { now: NOW });
    assert.equal(pool.__preparedCouponPool, true);
    assert.equal(pool.stats.normalized_count, 2);
    assert.equal(pool.stats.rejected_count, 0);

    const deal = { id: 'd-prep', platform: 'shopee', price_vnd: 300000 };
    const direct = stackDealDiscounts(deal, rawWrapper, { now: NOW });
    const fromPool = stackDealDiscounts(deal, pool, { now: NOW });
    assert.equal(fromPool.applied, true);
    assert.equal(fromPool.saved_vnd, 40000);
    assert.equal(fromPool.final_price_vnd, 260000);
    assert.equal(fromPool.final_price_vnd, direct.final_price_vnd);
    assert.equal(fromPool.saved_vnd, direct.saved_vnd);
    assert.deepEqual(fromPool.steps, direct.steps);
  });
});

describe('lib/deals-final-price-view.mjs (tất cả hàm mới và đã vá)', () => {
  const wrapperCoupons = {
    scanned_at: FRESH,
    coupons: [
      {
        voucher_id: 'sp-plat-40k',
        platform: 'shopee',
        scope: 'platform_wide',
        code: 'SP40K',
        type: 'fixed',
        value: 40000,
        min_spend_vnd: 200000,
        new_user_only: false,
        expires_at: EXP_LATER,
      },
      {
        voucher_id: 'sp-shop-20k',
        platform: 'shopee',
        scope: 'shop',
        shop_id: 'shop-1',
        code: 'SH20K',
        type: 'fixed',
        value: 20000,
        min_spend_vnd: 100000,
        new_user_only: false,
        expires_at: EXP_LATER,
      },
    ],
  };

  it('extractCouponPool gắn platform từ byPlatform và mở phẳng row.coupons[]', () => {
    const fromByPlatform = extractCouponPool({
      byPlatform: {
        shopee: [
          {
            voucher_id: 'at-1',
            scope: 'platform_wide',
            coupons: [
              { code: 'C1', value: 10000 },
              { code: 'C2', value: 20000 },
            ],
          },
        ],
        lazada: [{ voucher_id: 'lz-1', code: 'LZ10' }],
      },
    });
    assert.equal(fromByPlatform.length, 3);
    assert.deepEqual(
      fromByPlatform.map((c) => [c.platform, c.voucher_id, c.code]),
      [
        ['shopee', 'at-1:0', 'C1'],
        ['shopee', 'at-1:1', 'C2'],
        ['lazada', 'lz-1', 'LZ10'],
      ]
    );
    assert.equal(extractCouponPool(null).length, 0);
    assert.equal(extractCouponPool({ voucherHub: { segments: { s: [{ id: '1' }] } } }).length, 1);
  });

  it('buildStackedDealFinalPriceView và buildDealFinalPriceView(stacked:true) mặc định strict_legacy an toàn schema', () => {
    const deal = { id: 'd1', platform: 'shopee', shop_id: 'shop-1', priceVnd: 300000 };
    const legacyDefault = buildStackedDealFinalPriceView(deal, wrapperCoupons, null, { now: NOW });
    assert.ok(legacyDefault);
    assert.deepEqual(
      Object.keys(legacyDefault).sort(),
      ['disclaimer', 'finalPriceVnd', 'needsText', 'savedVnd', 'savingsText', 'steps']
    );
    assert.equal(legacyDefault.finalPriceVnd, 240000);
    assert.equal(legacyDefault.savedVnd, 60000);
    assert.equal(legacyDefault.steps.length, 2);
    assert.deepEqual(Object.keys(legacyDefault.steps[0]).sort(), ['amountVnd', 'code', 'label', 'type']);

    const viaFlag = buildDealFinalPriceView(deal, wrapperCoupons, null, { stacked: true, now: NOW });
    assert.deepEqual(viaFlag, legacyDefault);

    const stackedMode = buildStackedDealFinalPriceView(deal, wrapperCoupons, null, {
      now: NOW,
      schemaMode: 'stacked',
    });
    assert.equal(stackedMode.final_price_vnd, 240000);
    assert.equal(stackedMode.saved_vnd, 60000);
    assert.equal(stackedMode.stack_confidence, 'chac');
    assert.equal('amountVnd' in stackedMode.steps[0], false);
    assert.equal(buildStackedDealFinalPriceView(null, wrapperCoupons), null);
  });

  it('attachStackedDealsFinalPriceViews và attachSnapshotStackedFinalPriceViews gắn đúng kệ deals và xóa view cũ không hợp lệ', () => {
    const deals = [
      { id: 'd-match', platform: 'shopee', shop_id: 'shop-1', priceVnd: 300000 },
      { id: 'd-nomatch', platform: 'tiki', priceVnd: 150000, final_price_view: { stale: true } },
    ];
    const attached = attachStackedDealsFinalPriceViews(deals, wrapperCoupons, null, { now: NOW });
    assert.equal(attached[0].final_price_view.finalPriceVnd, 240000);
    assert.equal('final_price_view' in attached[1], false);
    assert.deepEqual(attachStackedDealsFinalPriceViews(null, wrapperCoupons), []);

    // Snapshot dạng object: mặc định chỉ gắn kệ deals, không phình quick-picks
    const snapObj = {
      shelves: {
        deals: { items: deals },
        'quick-picks': { items: [{ id: 'qp-1', platform: 'shopee', shop_id: 'shop-1', priceVnd: 300000 }] },
      },
    };
    const outObj = attachSnapshotStackedFinalPriceViews(snapObj, null, {
      coupons: wrapperCoupons,
      now: NOW,
    });
    assert.equal(outObj.shelves.deals.items[0].final_price_view.finalPriceVnd, 240000);
    assert.equal('final_price_view' in outObj.shelves['quick-picks'].items[0], false);

    // Tùy chọn shelfIds mở rộng và ủy quyền qua attachSnapshotDealsFinalPriceViews({ stacked: true })
    const outBoth = attachSnapshotDealsFinalPriceViews(snapObj, null, {
      stacked: true,
      coupons: wrapperCoupons,
      shelfIds: ['deals', 'quick-picks'],
      now: NOW,
    });
    assert.equal(outBoth.shelves['quick-picks'].items[0].final_price_view.finalPriceVnd, 240000);

    // Snapshot dạng mảng shelves[]
    const snapArr = { shelves: [{ id: 'deals', items: deals }] };
    const outArr = attachSnapshotStackedFinalPriceViews(snapArr, null, {
      coupons: wrapperCoupons,
      now: NOW,
    });
    assert.equal(outArr.shelves[0].items[0].final_price_view.finalPriceVnd, 240000);
  });
});

// 08/12 TĐH: cụm stackAdvisor mới (đổi kiểu trả về từ mảng sang đối tượng) không gộp vì làm hỏng 14 test cũ và giao diện đang đọc mảng.
