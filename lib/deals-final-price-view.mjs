import { buildPdpFinalPriceView } from './pdp-final-price-vm.mjs';
import {
  DEFAULT_STACKING_RULES,
  extractRawCouponsFromInput,
  prepareCouponPool,
  stackDealDiscounts,
  toDealFinalPriceView,
} from './deal-voucher-stacker.mjs';

const PLATFORM_ALIASES = Object.freeze({
  shopee: 'Shopee',
  lazada: 'Lazada',
  tiki: 'Tiki',
  cellphones: 'CellphoneS',
  cellphone: 'CellphoneS',
  cps: 'CellphoneS',
  tiktok: 'TikTok',
  tiktokshop: 'TikTok',
  'tiktok shop': 'TikTok',
});

const MAX_STEPS = 3;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function getRulesMap(rules) {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return null;
  if (rules.platforms && typeof rules.platforms === 'object' && !Array.isArray(rules.platforms)) {
    return rules.platforms;
  }
  return rules;
}

export function normalizePlatformName(platform, rules = null) {
  if (typeof platform !== 'string') return '';
  const trimmed = platform.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  const map = getRulesMap(rules);
  if (map) {
    if (Object.prototype.hasOwnProperty.call(map, trimmed)) return trimmed;
    const aliased = PLATFORM_ALIASES[lower];
    if (aliased && Object.prototype.hasOwnProperty.call(map, aliased)) return aliased;
    for (const key of Object.keys(map)) {
      if (key.toLowerCase() === lower) return key;
    }
  }
  return PLATFORM_ALIASES[lower] || trimmed;
}

export function extractCouponPool(couponsInput) {
  return extractRawCouponsFromInput(couponsInput).list;
}

function extractTargetItemId(row) {
  if (typeof row === 'string' && row.trim() !== '') return row.trim();
  if (typeof row === 'number' && Number.isFinite(row)) return String(row);
  if (row && typeof row === 'object') {
    const id = row.item_id ?? row.itemId ?? row.id;
    if (typeof id === 'string' && id.trim() !== '') return id.trim();
    if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  }
  return null;
}

function couponAppliesToItem(coupon, item) {
  if (!Array.isArray(coupon.applies_to)) return true;
  if (item.id == null || String(item.id).trim() === '') return false;
  const itemId = String(item.id).trim();
  return coupon.applies_to.some((row) => extractTargetItemId(row) === itemId);
}

function collectItemCategories(item) {
  const set = new Set();
  if (Array.isArray(item.category_ids)) {
    for (const c of item.category_ids) {
      if (c != null && String(c) !== '') set.add(String(c));
    }
  }
  if (Array.isArray(item.category_tags)) {
    for (const c of item.category_tags) {
      if (c != null && String(c) !== '') set.add(String(c));
    }
  }
  if (item.categoryId != null && String(item.categoryId) !== '') {
    set.add(String(item.categoryId));
  }
  return set;
}

function normalizeCouponType(coupon) {
  const raw = coupon.type ?? coupon.kind ?? coupon.discount_type;
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  if (lower === 'fixed' || lower === 'amount') return 'fixed';
  if (lower === 'percent' || lower === 'percentage') return 'percent';
  return null;
}

function normalizeCouponForItem(rawCoupon, item, canonicalPlatform, rules, fromBestCoupon) {
  if (!rawCoupon || typeof rawCoupon !== 'object' || Array.isArray(rawCoupon)) {
    return null;
  }

  const hasAppliesTo = Array.isArray(rawCoupon.applies_to);
  if (hasAppliesTo && !couponAppliesToItem(rawCoupon, item)) {
    return null;
  }

  const rawPlat = rawCoupon.platform;
  if (rawPlat != null && String(rawPlat).trim() !== '') {
    if (normalizePlatformName(String(rawPlat), rules) !== canonicalPlatform) {
      return null;
    }
  } else if (!fromBestCoupon && !hasAppliesTo) {
    return null;
  }

  const type = normalizeCouponType(rawCoupon);
  if (!type) return null;

  const value = rawCoupon.value;
  if (!isFiniteNumber(value) || value <= 0) return null;
  if (type === 'percent' && value > 100) return null;

  const minSpendVnd =
    rawCoupon.min_known === false
      ? null
      : rawCoupon.minSpendVnd !== undefined
        ? rawCoupon.minSpendVnd
        : rawCoupon.min_spend;
  if (minSpendVnd !== null && minSpendVnd !== undefined) {
    if (!isFiniteNumber(minSpendVnd) || minSpendVnd < 0) return null;
  }

  const capVnd = rawCoupon.capVnd !== undefined ? rawCoupon.capVnd : rawCoupon.max_discount;
  if (capVnd !== null && capVnd !== undefined) {
    if (!isFiniteNumber(capVnd) || capVnd < 0) return null;
  }

  const rawScope = typeof rawCoupon.scope === 'string' ? rawCoupon.scope.trim().toLowerCase() : '';
  let scope = null;
  let scopeId = null;

  if (rawScope === 'shop') {
    const couponShopId = rawCoupon.shop_id ?? rawCoupon.shopId ?? rawCoupon.scopeId;
    const itemShopId = item.shopId ?? item.shop_id;
    if (couponShopId !== null && couponShopId !== undefined) {
      if (itemShopId === null || itemShopId === undefined) return null;
      const itemShopStr = String(itemShopId);
      if (Array.isArray(couponShopId)) {
        if (!couponShopId.some((id) => id != null && String(id) === itemShopStr)) return null;
      } else if (String(couponShopId) !== itemShopStr) {
        return null;
      }
    } else if (!fromBestCoupon && !hasAppliesTo && rawCoupon.voucher_id != null) {
      return null;
    }
    scope = 'shop';
  } else if (rawScope === 'platform' || rawScope === 'platform_wide' || rawScope === 'category') {
    const itemCats = collectItemCategories(item);
    if (Array.isArray(rawCoupon.category_ids)) {
      if (rawScope === 'category' && rawCoupon.category_ids.length === 0) return null;
      if (
        rawCoupon.category_ids.length > 0 &&
        !rawCoupon.category_ids.some((id) => id != null && itemCats.has(String(id)))
      ) {
        return null;
      }
    } else if (rawCoupon.scopeId !== null && rawCoupon.scopeId !== undefined) {
      if (Array.isArray(rawCoupon.scopeId)) {
        if (!rawCoupon.scopeId.some((id) => id != null && itemCats.has(String(id)))) return null;
      } else if (!itemCats.has(String(rawCoupon.scopeId))) {
        return null;
      }
    }
    scope = 'platform';
  } else if (rawScope === 'bonus') {
    const itemCats = collectItemCategories(item);
    if (Array.isArray(rawCoupon.category_ids) && rawCoupon.category_ids.length > 0) {
      if (!rawCoupon.category_ids.some((id) => id != null && itemCats.has(String(id)))) return null;
    } else if (rawCoupon.scopeId !== null && rawCoupon.scopeId !== undefined) {
      if (Array.isArray(rawCoupon.scopeId)) {
        if (!rawCoupon.scopeId.some((id) => id != null && itemCats.has(String(id)))) return null;
      } else if (!itemCats.has(String(rawCoupon.scopeId))) {
        return null;
      }
    }
    scope = 'bonus';
  } else if (rawScope === 'freeship') {
    scope = 'freeship';
  } else if (rawScope === 'any') {
    scope = 'any';
    scopeId = rawCoupon.scopeId ?? null;
  } else {
    return null;
  }

  const code = typeof rawCoupon.code === 'string' ? rawCoupon.code.trim() : '';
  const expiresAt = rawCoupon.expiresAt !== undefined ? rawCoupon.expiresAt : rawCoupon.expires_at;
  const newOnly = rawCoupon.newOnly === true || rawCoupon.new_user_only === true;
  const dedupKey =
    rawCoupon.voucher_id != null
      ? `id:${rawCoupon.voucher_id}`
      : rawCoupon.id != null
        ? `id:${rawCoupon.id}`
        : `sig:${scope}:${code}:${type}:${value}:${minSpendVnd ?? ''}:${capVnd ?? ''}`;

  return {
    dedupKey,
    voucher: {
      code,
      platform: canonicalPlatform,
      scope,
      scopeId,
      type,
      value,
      minSpendVnd,
      capVnd,
      expiresAt,
      remaining: rawCoupon.remaining,
      newOnly,
      window: rawCoupon.window,
    },
  };
}

// 08/12 TĐH (Chủ tịch: "mã giảm áp được như này mỗi deal"): kho liveCouponsMulti (230 mã, đủ 5 sàn) dùng định dạng
// benefit_vnd/pct/upto/scope 'toan_san' nên trước đây bị bộ tính giá loại hết -> chỉ 47 mã shop Shopee được ghép.
// Chuyển sang định dạng value/min_spend/max_discount/scope. Bỏ mã cần thẻ/ví riêng hoặc chỉ cho khách mới
// (không phải ai bấm vào cũng hưởng), mã thiếu điều kiện đơn tối thiểu, mã hết hạn.
// Tên đối tác trong ngoặc vuông ([Nam Á Bank], [Home Credit], [JCB]...) = mã thanh toán; "Lazada Max" chỉ áp gian hàng Max.
const LIVE_COUPON_PAYMENT_RE = /(^\s*\[|thẻ|ngân hàng|bank|techcombank|vpbank|vib|tpbank|hsbc|citi|shinhan|sacombank|bidv|vietcombank|acb|jcb|visa|mastercard|home credit|fe credit|ví |momo|zalopay|vnpay|shopeepay|kredivo|trả góp|paylater|fundiin|lazada max|mall|chính hãng)/i;
const LIVE_COUPON_NEW_USER_RE = /(khách (hàng )?mới|người dùng mới|đơn (hàng )?đầu|lần đầu|tài khoản mới)/i;
export function singleCodeRulesFor(rules, canonicalPlatform) {
  const platforms = rules && typeof rules === 'object' ? rules.platforms : null;
  if (!platforms || typeof platforms !== 'object') return rules;
  const want = normalizePlatformName(String(canonicalPlatform ?? ''), rules);
  const key = Object.keys(platforms).find((k) => normalizePlatformName(k, rules) === want);
  if (!key || platforms[key]?.verified === true) return rules;
  return {
    ...rules,
    platforms: {
      ...platforms,
      [key]: {
        ...platforms[key],
        maxShop: null, maxPlatform: null, maxFreeship: null, maxAny: 1,
        walletOffer: false, freeshipDeductsShip: null, order: ['any'],
        verified: true, verifiedScope: 'single_code',
      },
    },
  };
}

export function liveCouponToStackCoupon(c, now = Date.now()) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  // 08/12 TĐH: mã shop có shopId thật (142 mã Shopee) được ghép đúng gian hàng; tên shop trong ngoặc vuông không phải đối tác thanh toán.
  const shopId = c.scope === 'shop' && c.shopId != null && String(c.shopId).trim() !== '' && !/^tiki-brand-/.test(String(c.shopId)) ? String(c.shopId) : null;
  const title = shopId ? String(c.title ?? '').replace(/^\s*\[[^\]]*\]\s*-?\s*/, '') : String(c.title ?? '');
  const text = `${title} ${c.description ?? ''}`.replace(/Chỉ áp tại gian hàng[^.]*\./i, '');
  if (LIVE_COUPON_PAYMENT_RE.test(text) || LIVE_COUPON_NEW_USER_RE.test(text)) return null;
  if (c.min_known !== true || !isFiniteNumber(c.min_spend_vnd) || c.min_spend_vnd < 0) return null;
  const exp = Date.parse(c.expires_at ?? '');
  if (!Number.isFinite(exp) || exp <= now) return null;
  const scope = c.isFreeship === true || c.discount_type === 'freeship' ? 'freeship'
    : c.scope === 'toan_san' ? 'platform' : shopId ? 'shop' : null;
  if (!scope) return null;
  let type, value, cap = null;
  if (c.discount_type === 'percent') {
    if (!isFiniteNumber(c.pct) || c.pct <= 0 || c.pct > 100 || !isFiniteNumber(c.upto) || c.upto <= 0) return null;
    type = 'percent'; value = c.pct; cap = c.upto;
  } else {
    const v = isFiniteNumber(c.benefit_vnd) ? c.benefit_vnd : c.upto;
    if (!isFiniteNumber(v) || v <= 0) return null;
    type = 'fixed'; value = v;
  }
  return {
    id: c.id ?? null, platform: c.platform, scope, type, value,
    min_spend: c.min_spend_vnd, max_discount: cap, code: typeof c.code === 'string' ? c.code : '',
    expires_at: c.expires_at, new_user_only: false,
    ...(scope === 'shop' ? {shop_id: shopId} : {}),
  };
}

export function buildDealFinalPriceView(item, coupons = [], rules = null, opts = {}) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (opts && typeof opts === 'object' && !Array.isArray(opts) && opts.stacked === true) {
    return buildStackedDealFinalPriceView(item, coupons, rules, opts);
  }

  const rawPrice = item.priceVnd !== undefined ? item.priceVnd : item.price_vnd;
  if (!isFiniteNumber(rawPrice) || rawPrice < 1) return null;
  const basePriceVnd = Math.floor(rawPrice);

  const canonicalPlatform = normalizePlatformName(item.platform, rules);
  if (!canonicalPlatform) return null;

  const safeOpts = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const walletOffers = Array.isArray(safeOpts.walletOffers) ? safeOpts.walletOffers : [];
  const ctx =
    safeOpts.ctx && typeof safeOpts.ctx === 'object' && !Array.isArray(safeOpts.ctx)
      ? { ...safeOpts.ctx }
      : {};
  if (ctx.now === undefined && safeOpts.now !== undefined) {
    ctx.now = safeOpts.now;
  }

  const matchedVouchers = [];
  const seen = new Set();

  const pushCandidate = (rawCoupon, fromBestCoupon) => {
    const normalized = normalizeCouponForItem(
      rawCoupon,
      item,
      canonicalPlatform,
      rules,
      fromBestCoupon
    );
    if (!normalized || seen.has(normalized.dedupKey)) return;
    seen.add(normalized.dedupKey);
    matchedVouchers.push(normalized.voucher);
  };

  if (item.best_coupon && typeof item.best_coupon === 'object') {
    pushCandidate(item.best_coupon, true);
  }
  const pool = extractCouponPool(coupons);
  for (const rawCoupon of pool) {
    pushCandidate(rawCoupon, false);
  }

  if (matchedVouchers.length === 0 && walletOffers.length === 0) {
    return null;
  }

  const normalizedItem = {
    priceVnd: basePriceVnd,
    platform: canonicalPlatform,
    shopId: item.shopId !== undefined ? item.shopId : item.shop_id,
    categoryId:
      item.categoryId !== undefined
        ? item.categoryId
        : Array.isArray(item.category_ids) && item.category_ids.length > 0
          ? item.category_ids[0]
          : undefined,
    shipFeeVnd: item.shipFeeVnd !== undefined ? item.shipFeeVnd : item.shipping_fee_vnd,
    listPriceVnd: item.listPriceVnd !== undefined ? item.listPriceVnd : item.list_price_vnd,
  };

  // 08/12 TĐH: sàn chưa xác minh luật ghép vẫn bị khóa (test A). singleCodeRulesFor sẵn để mở "đúng 1 mã" khi có mã
  // toàn sàn thật sự ai cũng hưởng; hôm nay các mã toàn sàn của Lazada/Tiki/CellphoneS/TikTok đều gắn thẻ/ngân hàng/gian Max.
  const vm = buildPdpFinalPriceView(
    normalizedItem,
    matchedVouchers,
    walletOffers,
    rules,
    ctx
  );

  if (!vm || vm.visible !== true) return null;
  if (
    !isFiniteNumber(vm.finalPriceVnd) ||
    vm.finalPriceVnd <= 0 ||
    !isFiniteNumber(vm.savedVnd) ||
    vm.savedVnd <= 0 ||
    vm.finalPriceVnd >= basePriceVnd
  ) {
    return null;
  }

  const steps = (Array.isArray(vm.steps) ? vm.steps : [])
    .filter((step) => step && isFiniteNumber(step.amountVnd) && step.amountVnd > 0)
    .slice(0, MAX_STEPS)
    .map((step) => ({
      type: typeof step.type === 'string' ? step.type : 'any',
      label: typeof step.label === 'string' && step.label ? step.label : 'Mã giảm giá',
      code: typeof step.code === 'string' ? step.code : '',
      amountVnd: Math.floor(step.amountVnd),
    }));

  if (steps.length === 0) return null;

  return {
    finalPriceVnd: Math.floor(vm.finalPriceVnd),
    savedVnd: Math.floor(vm.savedVnd),
    savingsText: vm.savingsText,
    steps,
    needsText: vm.needsText || null,
    disclaimer: vm.disclaimer,
  };
}

export function attachDealsFinalPriceViews(items, coupons = [], rules = null, opts = {}) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const fpv = buildDealFinalPriceView(item, coupons, rules, opts);
    if (fpv) {
      return { ...item, final_price_view: fpv };
    }
    if (Object.prototype.hasOwnProperty.call(item, 'final_price_view')) {
      const clone = { ...item };
      delete clone.final_price_view;
      return clone;
    }
    return { ...item };
  });
}

export function attachSnapshotDealsFinalPriceViews(snapshot, rules = null, opts = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
  const safeOpts = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  if (safeOpts.stacked === true) {
    return attachSnapshotStackedFinalPriceViews(snapshot, rules, safeOpts);
  }
  const coupons = safeOpts.coupons !== undefined ? safeOpts.coupons : snapshot.voucherHub || [];
  const shelves = snapshot.shelves;
  if (!shelves || typeof shelves !== 'object') return { ...snapshot };

  if (Array.isArray(shelves)) {
    const nextShelves = shelves.map((shelf) => {
      if (!shelf || typeof shelf !== 'object') return shelf;
      const shelfKey = shelf.id ?? shelf.key ?? shelf.slug;
      if (shelfKey !== 'deals' || !Array.isArray(shelf.items)) return shelf;
      return {
        ...shelf,
        items: attachDealsFinalPriceViews(shelf.items, coupons, rules, safeOpts),
      };
    });
    return { ...snapshot, shelves: nextShelves };
  }

  if (shelves.deals && typeof shelves.deals === 'object' && Array.isArray(shelves.deals.items)) {
    return {
      ...snapshot,
      shelves: {
        ...shelves,
        deals: {
          ...shelves.deals,
          items: attachDealsFinalPriceViews(shelves.deals.items, coupons, rules, safeOpts),
        },
      },
    };
  }

  return { ...snapshot };
}

function resolvePreparedPool(coupons, safeOpts) {
  if (safeOpts.preparedPool && safeOpts.preparedPool.__preparedCouponPool === true) {
    return safeOpts.preparedPool;
  }
  if (coupons && typeof coupons === 'object' && coupons.__preparedCouponPool === true) {
    return coupons;
  }
  return prepareCouponPool(
    {
      coupons,
      walletOffers: safeOpts.walletOffers,
      wallet_offers: safeOpts.wallet_offers,
      coinOffers: safeOpts.coinOffers,
      coin_offers: safeOpts.coin_offers,
      instantOffers: safeOpts.instantOffers,
      instant_offers: safeOpts.instant_offers,
    },
    safeOpts
  );
}

export function buildStackedDealFinalPriceView(item, coupons = [], rules = null, opts = {}) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const safeOpts = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const hasPrepared =
    (safeOpts.preparedPool && safeOpts.preparedPool.__preparedCouponPool === true) ||
    (coupons && typeof coupons === 'object' && coupons.__preparedCouponPool === true);
  const stackInput = hasPrepared
    ? {
        preparedPool:
          safeOpts.preparedPool && safeOpts.preparedPool.__preparedCouponPool === true
            ? safeOpts.preparedPool
            : coupons,
        rules: rules || DEFAULT_STACKING_RULES,
      }
    : {
        coupons,
        walletOffers: safeOpts.walletOffers,
        wallet_offers: safeOpts.wallet_offers,
        coinOffers: safeOpts.coinOffers,
        coin_offers: safeOpts.coin_offers,
        instantOffers: safeOpts.instantOffers,
        instant_offers: safeOpts.instant_offers,
        rules: rules || DEFAULT_STACKING_RULES,
      };
  const result = stackDealDiscounts(item, stackInput, safeOpts);
  if (!result) return null;
  return toDealFinalPriceView(result, {
    schemaMode: safeOpts.schemaMode || 'strict_legacy',
    includeHintsOnly: safeOpts.includeHintsOnly === true,
  });
}

export function attachStackedDealsFinalPriceViews(items, coupons = [], rules = null, opts = {}) {
  if (!Array.isArray(items)) return [];
  const safeOpts = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const preparedPool = resolvePreparedPool(coupons, safeOpts);
  const itemOpts = { ...safeOpts, preparedPool, collectRejected: false };
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const fpv = buildStackedDealFinalPriceView(item, preparedPool, rules, itemOpts);
    if (fpv) {
      return { ...item, final_price_view: fpv };
    }
    if (Object.prototype.hasOwnProperty.call(item, 'final_price_view')) {
      const clone = { ...item };
      delete clone.final_price_view;
      return clone;
    }
    return { ...item };
  });
}

export function attachSnapshotStackedFinalPriceViews(snapshot, rules = null, opts = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
  const safeOpts = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const coupons = safeOpts.coupons !== undefined ? safeOpts.coupons : snapshot.voucherHub || [];
  const shelfIds = new Set(
    Array.isArray(safeOpts.shelfIds) && safeOpts.shelfIds.length > 0
      ? safeOpts.shelfIds
      : ['deals']
  );
  const shelves = snapshot.shelves;
  if (!shelves || typeof shelves !== 'object') return { ...snapshot };
  const preparedPool = resolvePreparedPool(coupons, safeOpts);
  const shelfOpts = { ...safeOpts, preparedPool, collectRejected: false };

  if (Array.isArray(shelves)) {
    const nextShelves = shelves.map((shelf) => {
      if (!shelf || typeof shelf !== 'object') return shelf;
      const shelfKey = shelf.id ?? shelf.key ?? shelf.slug;
      if (!shelfIds.has(shelfKey) || !Array.isArray(shelf.items)) return shelf;
      return {
        ...shelf,
        items: attachStackedDealsFinalPriceViews(shelf.items, preparedPool, rules, shelfOpts),
      };
    });
    return { ...snapshot, shelves: nextShelves };
  }

  const nextShelves = { ...shelves };
  for (const shelfKey of shelfIds) {
    if (
      nextShelves[shelfKey] &&
      typeof nextShelves[shelfKey] === 'object' &&
      Array.isArray(nextShelves[shelfKey].items)
    ) {
      nextShelves[shelfKey] = {
        ...nextShelves[shelfKey],
        items: attachStackedDealsFinalPriceViews(
          nextShelves[shelfKey].items,
          preparedPool,
          rules,
          shelfOpts
        ),
      };
    }
  }
  return { ...snapshot, shelves: nextShelves };
}

const SINGLE_OFFER_DISCLAIMER =
  'Giá ước tính theo 1 ưu đãi đơn lẻ hiện có, không cộng dồn nhiều mã; kiểm tra lại khi thanh toán tại sàn.';

function fmtSingleOfferVnd(n) {
  return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
}

function cleanSingleOfferText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/!+/g, '')
    .replace(/hoa\s*h[oOồỒôÔòÒóÓỏỎõÕ]ng/gi, '')
    .replace(/hoa\s*hong/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Build an honest single-offer `final_price_view` (ZERO multi-voucher stacking)
 * strictly from an already-verified `item.best_coupon` + `item.price_after_coupon`.
 * Safe for any platform regardless of multi-voucher stacking verification because only 1 offer is applied.
 */
export function buildSingleOfferFinalPriceView(item, now = Date.now()) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const rawPrice = item.priceVnd !== undefined ? item.priceVnd : item.price_vnd;
  if (!isFiniteNumber(rawPrice) || rawPrice < 1) return null;
  const basePriceVnd = Math.floor(rawPrice);

  const bc = item.best_coupon;
  if (!bc || typeof bc !== 'object' || Array.isArray(bc)) return null;
  if (bc.freeship === true || bc.shipping_only === true || String(bc.kind || '').toUpperCase() === 'FREESHIP') {
    return null;
  }
  const expMs = Date.parse(bc.expires_at ?? bc.expiresAt ?? '');
  const nowMs = typeof now === 'number' && Number.isFinite(now) ? now : Date.parse(now);
  if (!Number.isFinite(expMs) || !Number.isFinite(nowMs) || expMs <= nowMs) return null;

  const rawSave = bc.save_vnd !== undefined ? bc.save_vnd : bc.discount_vnd;
  if (!isFiniteNumber(rawSave) || rawSave < 1) return null;
  const savedVnd = Math.floor(rawSave);
  if (savedVnd <= 0 || savedVnd >= basePriceVnd) return null;

  const expectedFinal = basePriceVnd - savedVnd;
  if (item.price_after_coupon !== undefined && Math.floor(Number(item.price_after_coupon)) !== expectedFinal) {
    return null;
  }
  if (expectedFinal <= 0) return null;

  const pct = Math.floor((savedVnd * 100) / basePriceVnd);
  const savingsText = pct > 0
    ? `Tiết kiệm ${fmtSingleOfferVnd(savedVnd)} (${pct}%)`
    : `Tiết kiệm ${fmtSingleOfferVnd(savedVnd)}`;

  const isBankCard = bc.offer_kind === 'BANK_CARD';
  const stepType = isBankCard ? 'wallet' : (bc.scope === 'shop' ? 'shop' : 'platform');
  /* 12/12 M1 (TĐH, T4): Lazada, TikTok là lưu mã trong app trước khi thanh toán, không ghi tự áp. */
  const sanLuu = /^lazada/i.test(String(item.platform || '')) ? 'Lazada' : (/^tiktok/i.test(String(item.platform || '')) ? 'TikTok Shop' : '');
  const nhanGoc = cleanSingleOfferText(bc.label);
  const stepLabel =
    (sanLuu && (!nhanGoc || /tự\s*áp/iu.test(nhanGoc)) ? `Lưu mã trong app ${sanLuu}` : nhanGoc) ||
    (isBankCard ? 'Ưu đãi thanh toán thẻ' : (bc.scope === 'shop' ? 'Mã cửa hàng' : 'Ưu đãi áp dụng'));
  const stepCode = cleanSingleOfferText(typeof bc.code === 'string' ? bc.code : '');

  const minSpend = isFiniteNumber(bc.min_spend) && bc.min_spend > 0 ? Math.floor(bc.min_spend) : 0;
  const needsParts = [];
  if (minSpend > 0) needsParts.push(`Đơn từ ${fmtSingleOfferVnd(minSpend)}`);
  if (sanLuu) needsParts.push(`Mở app ${sanLuu}, lưu mã trước khi thanh toán`);
  else if (bc.auto_apply === true) needsParts.push('tự áp khi thanh toán đúng điều kiện, không cần nhập mã');
  const needsText = needsParts.length ? `${needsParts.join(' · ')}.` : null;

  return {
    finalPriceVnd: expectedFinal,
    savedVnd,
    savingsText,
    steps: [
      {
        type: stepType,
        label: stepLabel,
        code: stepCode,
        amountVnd: savedVnd,
      },
    ],
    needsText,
    disclaimer: SINGLE_OFFER_DISCLAIMER,
  };
}

/**
 * Attach single-offer `final_price_view` only onto items that lack a multi-voucher `final_price_view`
 * yet already carry a verified single `best_coupon` + `price_after_coupon` (zero stacking).
 */
export function attachSingleOfferFinalPriceViews(items, now = Date.now()) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    if (item.final_price_view && typeof item.final_price_view === 'object') return item;
    const fpv = buildSingleOfferFinalPriceView(item, now);
    if (!fpv) return item;
    return { ...item, final_price_view: fpv };
  });
}

export default buildDealFinalPriceView;
