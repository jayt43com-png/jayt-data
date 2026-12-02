import { buildPdpFinalPriceView } from './pdp-final-price-vm.mjs';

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
  if (Array.isArray(couponsInput)) return couponsInput;
  if (!couponsInput || typeof couponsInput !== 'object') return [];
  const segs =
    couponsInput.segments && typeof couponsInput.segments === 'object'
      ? couponsInput.segments
      : couponsInput.voucherHub &&
          typeof couponsInput.voucherHub === 'object' &&
          couponsInput.voucherHub.segments &&
          typeof couponsInput.voucherHub.segments === 'object'
        ? couponsInput.voucherHub.segments
        : null;
  if (!segs) return [];
  const out = [];
  for (const key of Object.keys(segs)) {
    if (Array.isArray(segs[key])) {
      for (const entry of segs[key]) out.push(entry);
    }
  }
  return out;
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

export function buildDealFinalPriceView(item, coupons = [], rules = null, opts = {}) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;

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

export default buildDealFinalPriceView;
