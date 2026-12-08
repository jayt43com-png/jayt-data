import {
  isSelectiveProgramText,
  isUptoAmountOnlyHeadline,
} from './coupon-upto-classifier.mjs';

const HOUR_MS = 3600000;
const DAY_MS = 86400000;
const VN_OFFSET_MS = 7 * HOUR_MS;
const MAX_CHECKED_AGE_MS = 24 * HOUR_MS;
const MAX_NEW_USER_OFFERS = 3;
const MAX_SUGGESTIONS = 5;

export const LAYER_ORDER = Object.freeze([
  'instant',
  'shop',
  'platform',
  'freeship',
  'wallet',
  'coins',
]);

export const PLATFORM_PRIORITY = Object.freeze([
  'shopee',
  'tiktokshop',
  'lazada',
  'tiki',
  'cellphones',
]);

const PLATFORM_LABELS = Object.freeze({
  shopee: 'Shopee',
  tiktokshop: 'TikTok Shop',
  lazada: 'Lazada',
  tiki: 'Tiki',
  cellphones: 'CellphoneS',
});

const PLATFORM_ALIASES = Object.freeze({
  shopee: 'shopee',
  lazada: 'lazada',
  tiki: 'tiki',
  tikivn: 'tiki',
  cellphones: 'cellphones',
  cellphone: 'cellphones',
  cps: 'cellphones',
  tiktok: 'tiktokshop',
  tiktokshop: 'tiktokshop',
  'tiktok shop': 'tiktokshop',
  tiktok_shop: 'tiktokshop',
  'tiktok-shop': 'tiktokshop',
});

export const DEFAULT_STACKING_RULES = Object.freeze({
  shopee: Object.freeze({
    verified: true,
    order: Object.freeze(['instant', 'shop', 'platform', 'freeship', 'wallet', 'coins']),
    maxInstant: 1,
    maxShop: 1,
    maxPlatform: 1,
    maxFreeship: 1,
    maxWallet: 1,
    maxCoins: 1,
    freeshipDeductsShip: true,
  }),
  lazada: Object.freeze({
    verified: true,
    order: Object.freeze(['instant', 'shop', 'platform', 'freeship', 'wallet', 'coins']),
    maxInstant: 1,
    maxShop: 1,
    maxPlatform: 1,
    maxFreeship: 1,
    maxWallet: 1,
    maxCoins: 1,
    freeshipDeductsShip: true,
  }),
  tiktokshop: Object.freeze({
    verified: true,
    order: Object.freeze(['instant', 'shop', 'platform', 'freeship', 'wallet']),
    maxInstant: 1,
    maxShop: 1,
    maxPlatform: 1,
    maxFreeship: 1,
    maxWallet: 1,
    maxCoins: 0,
    freeshipDeductsShip: true,
  }),
  tiki: Object.freeze({
    verified: true,
    order: Object.freeze(['instant', 'shop', 'platform', 'freeship', 'wallet', 'coins']),
    maxInstant: 1,
    maxShop: 1,
    maxPlatform: 1,
    maxFreeship: 1,
    maxWallet: 1,
    maxCoins: 1,
    freeshipDeductsShip: true,
  }),
  cellphones: Object.freeze({
    verified: true,
    order: Object.freeze(['instant', 'platform', 'freeship', 'wallet']),
    maxInstant: 1,
    maxShop: 0,
    maxPlatform: 1,
    maxFreeship: 1,
    maxWallet: 1,
    maxCoins: 0,
    freeshipDeductsShip: true,
  }),
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegInt(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function firstDefined(...values) {
  for (const v of values) {
    if (v !== undefined) return v;
  }
  return undefined;
}

export function formatVnd(value) {
  const safe = isFiniteNumber(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
}

export function cleanPublicText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/!+/g, '')
    .replace(/hoa\s*h[oồôòóỏõ]ng/giu, '')
    .replace(/hoa\s*hong/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePlatform(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  return PLATFORM_ALIASES[key] ?? null;
}

export function platformRank(platform) {
  const idx = PLATFORM_PRIORITY.indexOf(platform);
  return idx === -1 ? PLATFORM_PRIORITY.length : idx;
}

export function parseTimestamp(value, { dateEnd = false } = {}) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : NaN;
  }
  if (typeof value !== 'string') return NaN;
  const trimmed = value.trim();
  if (!trimmed) return NaN;
  const dateOnly = /^(\d{4})[/-](\d{2})[/-](\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const utc = Date.UTC(year, month - 1, day);
    const check = new Date(utc);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return NaN;
    }
    return utc - VN_OFFSET_MS + (dateEnd ? DAY_MS - 1 : 0);
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function getVnHourFraction(nowMs) {
  const vnDate = new Date(nowMs + VN_OFFSET_MS);
  return (
    vnDate.getUTCHours() +
    vnDate.getUTCMinutes() / 60 +
    vnDate.getUTCSeconds() / 3600 +
    vnDate.getUTCMilliseconds() / 3600000
  );
}

function isInVnWindow(windowObj, nowMs) {
  if (!windowObj || typeof windowObj !== 'object') return true;
  const { fromHour, toHour } = windowObj;
  if (!isFiniteNumber(fromHour) || !isFiniteNumber(toHour)) return true;
  if (fromHour === toHour) return false;
  const hour = getVnHourFraction(nowMs);
  if (fromHour < toHour) return hour >= fromHour && hour < toHour;
  return hour >= fromHour || hour < toHour;
}

function normalizeShopId(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const clean = value.map(normalizeShopId).filter(Boolean);
    return clean.length ? clean : null;
  }
  const str = String(value).trim();
  if (!str || /^0+$/.test(str)) return null;
  return str;
}

function normalizeCategoryToken(value) {
  if (typeof value === 'string') return value.normalize('NFC').trim().toLowerCase();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value && typeof value === 'object') {
    const raw = value.id ?? value.category_id ?? value.category_name_show ?? value.name;
    return normalizeCategoryToken(raw);
  }
  return '';
}

function collectCategories(obj) {
  const set = new Set();
  if (!obj || typeof obj !== 'object') return set;
  const addList = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      const token = normalizeCategoryToken(entry);
      if (token) set.add(token);
    }
  };
  addList(obj.category_ids);
  addList(obj.categories);
  addList(obj.category_tags);
  addList(obj.classification?.categories);
  for (const single of [obj.categoryId, obj.category_id, obj.category]) {
    const token = normalizeCategoryToken(single);
    if (token) set.add(token);
  }
  return set;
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

function resolveStackingRule(rules, platform) {
  if (!platform) return null;
  const fallback = DEFAULT_STACKING_RULES[platform] ?? null;
  if (!rules || typeof rules !== 'object') return fallback;
  const map = rules.platforms && typeof rules.platforms === 'object' ? rules.platforms : rules;
  let custom = null;
  for (const key of Object.keys(map)) {
    if (normalizePlatform(key) === platform && map[key] && typeof map[key] === 'object') {
      custom = map[key];
      break;
    }
  }
  if (!custom) return fallback;
  const baseOrder = Array.isArray(custom.order) ? custom.order : fallback?.order ?? LAYER_ORDER;
  return {
    verified: custom.verified !== false,
    order: baseOrder,
    maxInstant: isNonNegInt(custom.maxInstant) ? custom.maxInstant : fallback?.maxInstant ?? 1,
    maxShop: isNonNegInt(custom.maxShop) ? custom.maxShop : fallback?.maxShop ?? 0,
    maxPlatform: isNonNegInt(custom.maxPlatform)
      ? custom.maxPlatform
      : isNonNegInt(custom.maxAny)
        ? custom.maxAny
        : fallback?.maxPlatform ?? 1,
    maxFreeship: isNonNegInt(custom.maxFreeship) ? custom.maxFreeship : fallback?.maxFreeship ?? 1,
    maxWallet: isNonNegInt(custom.maxWallet)
      ? custom.maxWallet
      : custom.walletOffer === false
        ? 0
        : fallback?.maxWallet ?? 1,
    maxCoins: isNonNegInt(custom.maxCoins) ? custom.maxCoins : fallback?.maxCoins ?? 0,
    freeshipDeductsShip:
      custom.freeshipDeductsShip !== undefined
        ? custom.freeshipDeductsShip === true
        : fallback?.freeshipDeductsShip ?? true,
  };
}

function resolveLayerAndScope(raw, forcedLayer = null) {
  const rawLayer = typeof (forcedLayer ?? raw.layer) === 'string'
    ? String(forcedLayer ?? raw.layer).trim().toLowerCase()
    : '';
  const rawScope = typeof raw.scope === 'string' ? raw.scope.trim().toLowerCase() : '';
  const clsKind = typeof raw.classification?.kind === 'string'
    ? raw.classification.kind.trim().toUpperCase()
    : '';
  const rawKind = typeof raw.kind === 'string' ? raw.kind.trim().toUpperCase() : '';

  if (rawLayer === 'instant' || rawScope === 'instant' || rawScope === 'giam_ngay') {
    return { layer: 'instant', canonicalScope: 'instant', error: null };
  }

  const isCoins =
    rawLayer === 'coins' ||
    rawScope === 'coins' ||
    rawScope === 'xu' ||
    rawKind === 'COINS' ||
    clsKind === 'COINS';
  if (isCoins) {
    const explicitRedeem =
      raw.mode === 'redeem' ||
      raw.redeem === true ||
      rawLayer === 'coins' ||
      rawScope === 'coins' ||
      rawScope === 'xu';
    const isCashback =
      raw.cashback === true ||
      raw.is_cashback === true ||
      raw.mode === 'cashback' ||
      !explicitRedeem;
    if (isCashback) {
      return { layer: null, canonicalScope: null, error: 'CASHBACK_COINS_NOT_CASH' };
    }
    return { layer: 'coins', canonicalScope: 'coins', error: null };
  }

  const hasPaymentMethod =
    typeof raw.payment_method === 'string' && raw.payment_method.trim() !== '';
  if (
    rawLayer === 'wallet' ||
    rawScope === 'wallet' ||
    rawScope === 'payment' ||
    rawScope === 'bank' ||
    hasPaymentMethod
  ) {
    return { layer: 'wallet', canonicalScope: 'wallet', error: null };
  }

  const isFreeship =
    rawLayer === 'freeship' ||
    rawScope === 'freeship' ||
    raw.freeship === true ||
    raw.classification?.freeship === true ||
    clsKind === 'FREESHIP' ||
    rawKind === 'FREESHIP';
  if (isFreeship) {
    return { layer: 'freeship', canonicalScope: 'freeship', error: null };
  }

  if (rawScope === 'shop') {
    return { layer: 'shop', canonicalScope: 'shop', error: null };
  }
  if (rawScope === 'platform_wide' || rawScope === 'toan_san' || rawScope === 'platform' || rawScope === 'bonus') {
    return { layer: 'platform', canonicalScope: 'platform_wide', error: null };
  }
  if (rawScope === 'category' || rawScope === 'nganh') {
    return { layer: 'platform', canonicalScope: 'category', error: null };
  }
  if (!rawScope) {
    return { layer: null, canonicalScope: null, error: 'SCOPE_MISSING' };
  }
  return { layer: null, canonicalScope: null, error: 'SCOPE_UNKNOWN' };
}

function normalizeDiscountSpec(raw, layer) {
  const cls = raw.classification && typeof raw.classification === 'object' ? raw.classification : null;
  const rawType = firstDefined(raw.discount_type, raw.type, raw.kind, cls?.kind);
  const typeLower = typeof rawType === 'string' ? rawType.trim().toLowerCase() : '';

  if (
    raw.upTo === true ||
    raw.isUpTo === true ||
    raw.upto_only === true ||
    typeLower === 'upto' ||
    typeLower === 'up_to' ||
    typeLower === 'auto_apply'
  ) {
    return { error: 'UPTO_ONLY' };
  }

  let discountType = null;
  if (typeLower === 'fixed' || typeLower === 'amount') {
    discountType = 'fixed';
  } else if (typeLower === 'percent' || typeLower === 'percentage') {
    discountType = 'percent';
  } else if (layer === 'freeship') {
    discountType = 'fixed';
  } else if (cls?.kind === 'AMOUNT') {
    discountType = 'fixed';
  } else if (cls?.kind === 'PERCENT') {
    discountType = 'percent';
  }

  const maxDiscount = firstDefined(
    raw.max_discount_vnd,
    raw.max_discount,
    raw.capVnd,
    raw.max_value,
    raw.cap,
    cls?.max_value
  );

  let value;
  if (discountType === 'percent') {
    value = firstDefined(
      raw.value,
      raw.discount_percentage,
      raw.percent,
      cls?.discount_percentage
    );
  } else if (discountType === 'fixed') {
    value = firstDefined(
      raw.value,
      raw.discount_value,
      raw.amount_vnd,
      raw.discount_vnd,
      raw.save_vnd,
      cls?.discount_value,
      layer === 'freeship' ? maxDiscount : undefined
    );
  }

  if (!discountType) {
    return { error: 'DISCOUNT_TYPE_MISSING' };
  }

  const headline = cleanPublicText(
    [raw.label, raw.name, raw.title, raw.description, raw.coupon_desc]
      .filter((s) => typeof s === 'string' && s.trim() !== '')
      .join(' ')
  );
  if (
    layer !== 'freeship' &&
    layer !== 'coins' &&
    discountType !== 'percent' &&
    headline &&
    isUptoAmountOnlyHeadline(headline, { isFreeship: false })
  ) {
    return { error: 'UPTO_ONLY' };
  }

  if (discountType === 'percent') {
    if (!isFiniteNumber(value) || value <= 0 || value > 100) {
      return { error: 'PERCENT_VALUE_INVALID' };
    }
    if (
      maxDiscount === null ||
      maxDiscount === undefined ||
      !isFiniteNumber(maxDiscount) ||
      !Number.isSafeInteger(Math.floor(maxDiscount)) ||
      maxDiscount <= 0
    ) {
      return { error: 'PERCENT_CAP_MISSING' };
    }
    return {
      error: null,
      discountType: 'percent',
      value,
      maxDiscount: Math.floor(maxDiscount),
    };
  }

  if (!isFiniteNumber(value) || value <= 0 || !Number.isSafeInteger(Math.floor(value))) {
    return { error: 'FIXED_VALUE_INVALID' };
  }
  if (maxDiscount !== null && maxDiscount !== undefined) {
    if (!isFiniteNumber(maxDiscount) || maxDiscount < 0 || !Number.isSafeInteger(Math.floor(maxDiscount))) {
      return { error: 'MAX_DISCOUNT_INVALID' };
    }
  }
  return {
    error: null,
    discountType: 'fixed',
    value: Math.floor(value),
    maxDiscount: maxDiscount != null ? Math.floor(maxDiscount) : null,
  };
}

function effectiveFixedCap(voucher) {
  if (!voucher) return 0;
  if (voucher.discountType === 'fixed') {
    const raw = Math.floor(voucher.value);
    const capped =
      voucher.maxDiscount != null ? Math.min(raw, Math.floor(voucher.maxDiscount)) : raw;
    return Math.max(0, capped);
  }
  return voucher.maxDiscount != null ? Math.max(0, Math.floor(voucher.maxDiscount)) : 0;
}

export function calculateCouponDiscount(voucher, baseAmount) {
  if (!voucher || !Number.isSafeInteger(baseAmount) || baseAmount <= 0) return 0;
  if (voucher.discountType === 'fixed') {
    return effectiveFixedCap(voucher);
  }
  if (voucher.discountType === 'percent') {
    if (
      voucher.maxDiscount === null ||
      voucher.maxDiscount === undefined ||
      !isFiniteNumber(voucher.maxDiscount) ||
      voucher.maxDiscount <= 0
    ) {
      return 0;
    }
    let raw;
    if (Number.isInteger(voucher.value)) {
      raw = Number((BigInt(baseAmount) * BigInt(voucher.value)) / 100n);
    } else {
      raw = Math.floor((baseAmount * voucher.value) / 100);
    }
    return Math.max(0, Math.min(raw, Math.floor(voucher.maxDiscount)));
  }
  return 0;
}

export function normalizeCouponRecord(raw, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, voucher_id: null, code: '', reasons: ['RECORD_INVALID'] };
  }

  const nowMs = parseTimestamp(options.now ?? Date.now());
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const forcedLayer = options.forcedLayer ?? null;
  const defaultCheckedAt = options.defaultCheckedAt ?? null;
  const allowFixture = options.allowFixture === true;
  const fallbackPlatform = options.fallbackPlatform ?? null;

  const rawId = firstDefined(raw.voucher_id, raw.id, raw.offer_id);
  const voucherId =
    rawId !== null && rawId !== undefined && String(rawId).trim() !== ''
      ? String(rawId).trim()
      : null;
  const code = typeof raw.code === 'string'
    ? raw.code.trim()
    : typeof raw.coupon_code === 'string'
      ? raw.coupon_code.trim()
      : '';

  const reasons = [];
  if (!voucherId) reasons.push('MISSING_VOUCHER_ID');

  if (
    raw.expired === true ||
    raw.dead === true ||
    raw.optimizerStatus === 'RECHECK_REQUIRED'
  ) {
    reasons.push('COUPON_INACTIVE');
  }
  if (
    typeof raw.status === 'string' &&
    !['AVAILABLE', 'ACTIVE', 'VALID', 'PUBLISHED'].includes(raw.status.trim().toUpperCase())
  ) {
    reasons.push('COUPON_INACTIVE');
  }
  if (
    typeof raw.validation === 'string' &&
    !['PUBLISHED', 'VALID', 'VERIFIED'].includes(raw.validation.trim().toUpperCase())
  ) {
    reasons.push('COUPON_NOT_VALIDATED');
  }
  if (raw.remaining !== null && raw.remaining !== undefined) {
    if (!isFiniteNumber(raw.remaining) || raw.remaining <= 0) {
      reasons.push('OUT_OF_QUOTA');
    }
  }
  const isFixture = raw.fixtureOnly === true || raw.publication === 'HELD_FIXTURE';
  if (isFixture && !allowFixture) {
    reasons.push('FIXTURE_COUPON');
  }

  const { layer, canonicalScope, error: scopeError } = resolveLayerAndScope(raw, forcedLayer);
  if (scopeError) reasons.push(scopeError);

  let platform = normalizePlatform(raw.platform ?? raw.merchant);
  let platforms = null;
  if (layer === 'wallet') {
    if (raw.platforms === 'ALL_VIA_GATEWAY') {
      platforms = 'ALL_VIA_GATEWAY';
    } else if (Array.isArray(raw.platforms)) {
      platforms = raw.platforms.map(normalizePlatform).filter(Boolean);
    } else if (platform) {
      platforms = [platform];
    }
    if (!platforms || (Array.isArray(platforms) && platforms.length === 0)) {
      reasons.push('PLATFORM_MISSING');
    }
  } else {
    if (!platform && options.fromBestCoupon === true && fallbackPlatform) {
      platform = fallbackPlatform;
    }
    if (!platform) reasons.push('PLATFORM_MISSING');
  }

  const expiresRaw = firstDefined(raw.expires_at, raw.expiresAt, raw.end_time);
  const expiresMs = parseTimestamp(expiresRaw, { dateEnd: true });
  if (!Number.isFinite(expiresMs)) {
    reasons.push('EXPIRY_MISSING');
  } else if (expiresMs <= safeNow) {
    reasons.push('EXPIRED');
  }

  const stopRaw = firstDefined(raw.stop_display_at, raw.stopDisplayAt);
  if (stopRaw !== undefined && stopRaw !== null && stopRaw !== '') {
    const stopMs = parseTimestamp(stopRaw);
    if (!Number.isFinite(stopMs) || stopMs <= safeNow) {
      reasons.push('STOPPED_DISPLAY');
    }
  }

  const startRaw = firstDefined(raw.not_before, raw.starts_at, raw.start_time);
  if (startRaw !== undefined && startRaw !== null && startRaw !== '') {
    const startMs = parseTimestamp(startRaw);
    if (!Number.isFinite(startMs) || startMs > safeNow) {
      reasons.push('NOT_STARTED');
    }
  }

  const checkedRaw = firstDefined(
    raw.checked_at,
    raw.checkedAt,
    raw.observed_at,
    raw.observedAt,
    raw.rechecked_at,
    raw.scanned_at,
    raw.scannedAt,
    raw.source?.checkedAt,
    defaultCheckedAt
  );
  const checkedMs = parseTimestamp(checkedRaw);
  if (!Number.isFinite(checkedMs)) {
    reasons.push('CHECKED_AT_MISSING');
  } else if (checkedMs > safeNow) {
    reasons.push('CHECKED_AT_FUTURE');
  } else if (safeNow - checkedMs > MAX_CHECKED_AGE_MS) {
    reasons.push('CHECKED_AT_STALE');
  }

  const rawNewUser = firstDefined(
    raw.new_user_only,
    raw.new_customer_only,
    raw.newOnly,
    raw.classification?.new_customer_only
  );
  let newUserOnly = null;
  if (typeof rawNewUser === 'boolean') {
    newUserOnly = rawNewUser;
  } else if (rawNewUser === null) {
    reasons.push('NEW_USER_UNKNOWN');
  } else if (layer === 'instant' || layer === 'coins') {
    newUserOnly = false;
  } else {
    reasons.push('NEW_USER_UNKNOWN');
  }

  const rawShopId = normalizeShopId(
    firstDefined(raw.shop_id, raw.shopId, raw.scope === 'shop' ? raw.scopeId : undefined)
  );
  if (canonicalScope === 'shop' && !rawShopId) {
    reasons.push('SHOP_ID_MISSING');
  }

  const catSet = collectCategories(raw);
  const categories = [...catSet];
  const explicitAllCategories =
    raw.all_categories === true || raw.classification?.all_categories === true;
  const explicitNullCategoryIds =
    Object.prototype.hasOwnProperty.call(raw, 'category_ids') && raw.category_ids === null;
  const clsUnknownCategories =
    raw.classification &&
    typeof raw.classification === 'object' &&
    raw.classification.all_categories === null &&
    categories.length === 0 &&
    raw.classification.books !== true &&
    !Array.isArray(raw.category_ids);

  let allCategories = explicitAllCategories;
  if (canonicalScope === 'category') {
    if (explicitNullCategoryIds || categories.length === 0) {
      reasons.push('CATEGORY_UNKNOWN');
    }
    allCategories = false;
  } else if (canonicalScope === 'platform_wide') {
    if (!explicitAllCategories) {
      if (explicitNullCategoryIds || clsUnknownCategories) {
        reasons.push('CATEGORY_UNKNOWN');
      } else if (raw.all_categories === false && categories.length === 0) {
        reasons.push('CATEGORY_UNKNOWN');
      } else if (categories.length === 0) {
        allCategories = true;
      }
    }
  } else {
    if (explicitNullCategoryIds && !explicitAllCategories) {
      reasons.push('CATEGORY_UNKNOWN');
    } else if (categories.length === 0) {
      allCategories = true;
    }
  }

  const combinedText = [raw.name, raw.title, raw.description, raw.coupon_desc, raw.content]
    .filter((s) => typeof s === 'string')
    .join(' ');
  if (
    canonicalScope === 'platform_wide' &&
    !Array.isArray(raw.applies_to) &&
    combinedText &&
    isSelectiveProgramText(combinedText)
  ) {
    reasons.push('SELECTIVE_PROGRAM');
  }

  let tiers = null;
  let minSpend = null;
  let discountSpec = null;

  if (layer === 'wallet' && Array.isArray(raw.tiers) && raw.tiers.length > 0) {
    const validTiers = [];
    for (const tier of raw.tiers) {
      if (!tier || typeof tier !== 'object') continue;
      const tMin = firstDefined(
        tier.min_spend_vnd,
        tier.min_spend,
        tier.minSpendVnd,
        tier.minimum_spend
      );
      if (!isNonNegInt(tMin)) continue;
      const tSpec = normalizeDiscountSpec(
        {
          type: tier.type ?? raw.type ?? 'fixed',
          value: firstDefined(
            tier.minValue,
            tier.value,
            tier.discountVnd,
            tier.discount_vnd,
            tier.discount_value
          ),
          max_discount_vnd: firstDefined(
            tier.max_discount_vnd,
            tier.max_discount,
            tier.capVnd,
            raw.max_discount_vnd,
            raw.max_discount,
            raw.capVnd
          ),
        },
        'wallet'
      );
      if (tSpec.error) continue;
      validTiers.push({
        minSpend: tMin,
        discountType: tSpec.discountType,
        value: tSpec.value,
        maxDiscount: tSpec.maxDiscount,
      });
    }
    if (validTiers.length === 0) {
      reasons.push('WALLET_TIERS_INVALID');
    } else {
      tiers = validTiers;
    }
  } else {
    const rawMin =
      raw.min_known === false
        ? null
        : firstDefined(
            raw.min_spend_vnd,
            raw.min_spend,
            raw.minSpendVnd,
            raw.minimum_spend,
            raw.min_order,
            raw.classification?.minimum_spend
          );
    if (rawMin === null || rawMin === undefined) {
      reasons.push('MIN_SPEND_UNKNOWN');
    } else if (!isFiniteNumber(rawMin) || !Number.isSafeInteger(rawMin) || rawMin < 0) {
      reasons.push('MIN_SPEND_INVALID');
    } else {
      minSpend = rawMin;
    }

    if (layer) {
      discountSpec = normalizeDiscountSpec(raw, layer);
      if (discountSpec.error) {
        reasons.push(discountSpec.error);
      }
    }
  }

  if (reasons.length > 0) {
    return {
      ok: false,
      voucher_id: voucherId,
      code,
      reasons: [...new Set(reasons)],
    };
  }

  const paymentMethod = cleanPublicText(
    raw.payment_method ?? raw.wallet ?? raw.bank ?? raw.needs ?? ''
  );

  return {
    ok: true,
    voucher: {
      voucher_id: voucherId,
      code,
      layer,
      canonicalScope,
      platform,
      platforms,
      shopId: rawShopId,
      categories,
      allCategories,
      books: raw.classification?.books === true,
      appliesTo: Array.isArray(raw.applies_to)
        ? raw.applies_to.map(extractTargetItemId).filter(Boolean)
        : null,
      itemId: raw.item_id != null ? String(raw.item_id) : null,
      productUrl: typeof raw.product_url === 'string' ? raw.product_url : null,
      minSpend,
      discountType: discountSpec?.discountType ?? null,
      value: discountSpec?.value ?? null,
      maxDiscount: discountSpec?.maxDiscount ?? null,
      tiers,
      basis: raw.basis === 'original_price' ? 'original_price' : 'remaining_price',
      newUserOnly,
      isFixture,
      window: raw.window && typeof raw.window === 'object' ? raw.window : null,
      paymentMethod: paymentMethod || null,
      walletId: raw.wallet_id ?? raw.needs ?? raw.id ?? voucherId,
      label: cleanPublicText(raw.label ?? raw.name ?? raw.title ?? ''),
      expiresMs,
      expiresAtIso: new Date(expiresMs).toISOString(),
      checkedMs,
      checkedAtIso: new Date(checkedMs).toISOString(),
      uncertain: raw.uncertain === true || raw.confidence === 'co_the',
    },
  };
}

function flattenCouponRow(row, inheritedPlatform = null) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return [];
  const normPlat = inheritedPlatform ? normalizePlatform(inheritedPlatform) ?? inheritedPlatform : null;
  const withPlat =
    normPlat && !row.platform && !row.merchant ? { ...row, platform: normPlat } : row;
  if (
    Array.isArray(withPlat.coupons) &&
    withPlat.coupons.length > 0 &&
    !withPlat.code &&
    !withPlat.coupon_code
  ) {
    const out = [];
    for (let idx = 0; idx < withPlat.coupons.length; idx += 1) {
      const child = withPlat.coupons[idx];
      if (!child || typeof child !== 'object' || Array.isArray(child)) continue;
      const merged = { ...withPlat, ...child };
      delete merged.coupons;
      merged.voucher_id = firstDefined(
        child.voucher_id,
        child.id,
        withPlat.voucher_id != null
          ? `${withPlat.voucher_id}:${idx}`
          : withPlat.id != null
            ? `${withPlat.id}:${idx}`
            : undefined
      );
      merged.code = firstDefined(
        child.code,
        child.coupon_code,
        withPlat.code,
        withPlat.coupon_code,
        ''
      );
      out.push(merged);
    }
    return out;
  }
  return [withPlat];
}

export function extractRawCouponsFromInput(source) {
  const empty = {
    list: [],
    defaultCheckedAt: null,
    walletOffers: [],
    coinOffers: [],
    instantOffers: [],
  };
  if (!source) return empty;
  if (Array.isArray(source)) {
    const flat = [];
    for (const row of source) {
      for (const entry of flattenCouponRow(row)) flat.push(entry);
    }
    return { ...empty, list: flat };
  }
  if (typeof source !== 'object') return empty;

  const defaultCheckedAt =
    source.checked_at ??
    source.checkedAt ??
    source.scanned_at ??
    source.scannedAt ??
    source.generatedAt ??
    source.updated_at ??
    null;
  const walletOffers = Array.isArray(source.walletOffers)
    ? source.walletOffers
    : Array.isArray(source.wallet_offers)
      ? source.wallet_offers
      : [];
  const coinOffers = Array.isArray(source.coinOffers)
    ? source.coinOffers
    : Array.isArray(source.coin_offers)
      ? source.coin_offers
      : [];
  const instantOffers = Array.isArray(source.instantOffers)
    ? source.instantOffers
    : Array.isArray(source.instant_offers)
      ? source.instant_offers
      : [];

  const out = [];
  const segs =
    source.segments && typeof source.segments === 'object'
      ? source.segments
      : source.voucherHub &&
          typeof source.voucherHub === 'object' &&
          source.voucherHub.segments &&
          typeof source.voucherHub.segments === 'object'
        ? source.voucherHub.segments
        : null;
  if (segs) {
    for (const key of Object.keys(segs)) {
      if (Array.isArray(segs[key])) {
        for (const row of segs[key]) {
          for (const flat of flattenCouponRow(row)) out.push(flat);
        }
      }
    }
    return { list: out, defaultCheckedAt, walletOffers, coinOffers, instantOffers };
  }

  for (const field of ['coupons', 'items', 'records', 'data']) {
    if (Array.isArray(source[field])) {
      for (const row of source[field]) {
        for (const flat of flattenCouponRow(row)) out.push(flat);
      }
      return { list: out, defaultCheckedAt, walletOffers, coinOffers, instantOffers };
    }
  }

  const grouped =
    source.byPlatform && typeof source.byPlatform === 'object'
      ? source.byPlatform
      : source.platforms && typeof source.platforms === 'object'
        ? source.platforms
        : null;
  if (grouped) {
    for (const platKey of Object.keys(grouped)) {
      if (Array.isArray(grouped[platKey])) {
        for (const row of grouped[platKey]) {
          for (const flat of flattenCouponRow(row, platKey)) out.push(flat);
        }
      }
    }
    return { list: out, defaultCheckedAt, walletOffers, coinOffers, instantOffers };
  }

  return { list: [], defaultCheckedAt, walletOffers, coinOffers, instantOffers };
}

export function prepareCouponPool(inputs = {}, options = {}) {
  const safeOpts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
  const allowFixture = safeOpts.allowFixture === true;
  const hasExplicitNow = safeOpts.now !== undefined || safeOpts.ctx?.now !== undefined;
  const parsedNow = hasExplicitNow ? parseTimestamp(safeOpts.now ?? safeOpts.ctx?.now) : Date.now();
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();

  if (
    inputs &&
    typeof inputs === 'object' &&
    inputs.__preparedCouponPool === true &&
    inputs.allowFixture === allowFixture &&
    (!hasExplicitNow || inputs.nowMs === nowMs)
  ) {
    return inputs;
  }

  const normalizedInputs = Array.isArray(inputs)
    ? { coupons: inputs }
    : inputs && typeof inputs === 'object'
      ? inputs
      : {};

  const couponsSource =
    normalizedInputs.coupons !== undefined ? normalizedInputs.coupons : normalizedInputs;
  const extracted = extractRawCouponsFromInput(couponsSource);
  const inputDefaultCheckedAt =
    normalizedInputs.checked_at ??
    normalizedInputs.checkedAt ??
    normalizedInputs.scanned_at ??
    normalizedInputs.scannedAt ??
    normalizedInputs.generatedAt ??
    normalizedInputs.updated_at ??
    null;
  const defaultCheckedAt =
    safeOpts.defaultCheckedAt ??
    extracted.defaultCheckedAt ??
    inputDefaultCheckedAt ??
    null;

  const byPlatform = Object.create(null);
  const fixtureByPlatform = Object.create(null);
  const globalWallets = [];
  const fixtureGlobalWallets = [];
  const rejected = [];
  const fixtureRejected = [];
  const seenKeys = new Set();
  let normalizedCount = 0;

  const addBucket = (bucket, plat, voucher) => {
    if (!bucket[plat]) bucket[plat] = [];
    bucket[plat].push(voucher);
  };

  const ingest = (raw, forcedLayer = null) => {
    if (!raw || typeof raw !== 'object') return;
    normalizedCount += 1;
    const norm = normalizeCouponRecord(raw, {
      now: nowMs,
      defaultCheckedAt,
      allowFixture: true,
      forcedLayer,
    });
    if (!norm.ok) {
      rejected.push({ voucher_id: norm.voucher_id, code: norm.code, reasons: norm.reasons });
      return;
    }
    const { voucher } = norm;
    const dedupKey = `${voucher.platform ?? 'wallet'}:${voucher.voucher_id}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);

    const isHeldFixture = voucher.isFixture === true && !allowFixture;
    if (isHeldFixture) {
      fixtureRejected.push({
        voucher_id: voucher.voucher_id,
        code: voucher.code,
        reasons: ['FIXTURE_COUPON'],
      });
    }

    if (voucher.layer === 'wallet') {
      if (voucher.platforms === 'ALL_VIA_GATEWAY') {
        (isHeldFixture ? fixtureGlobalWallets : globalWallets).push(voucher);
      } else if (Array.isArray(voucher.platforms)) {
        for (const p of voucher.platforms) {
          addBucket(isHeldFixture ? fixtureByPlatform : byPlatform, p, voucher);
        }
      }
    } else if (voucher.platform) {
      addBucket(isHeldFixture ? fixtureByPlatform : byPlatform, voucher.platform, voucher);
    }
  };

  const nestedSame = couponsSource === normalizedInputs;
  const instantOffers = [
    ...(Array.isArray(normalizedInputs.instantOffers) ? normalizedInputs.instantOffers : []),
    ...(Array.isArray(normalizedInputs.instant_offers) ? normalizedInputs.instant_offers : []),
    ...(Array.isArray(safeOpts.instantOffers) ? safeOpts.instantOffers : []),
    ...(Array.isArray(safeOpts.instant_offers) ? safeOpts.instant_offers : []),
    ...(!nestedSame ? extracted.instantOffers : []),
  ];
  const walletOffers = [
    ...(Array.isArray(normalizedInputs.walletOffers) ? normalizedInputs.walletOffers : []),
    ...(Array.isArray(normalizedInputs.wallet_offers) ? normalizedInputs.wallet_offers : []),
    ...(Array.isArray(safeOpts.walletOffers) ? safeOpts.walletOffers : []),
    ...(Array.isArray(safeOpts.wallet_offers) ? safeOpts.wallet_offers : []),
    ...(!nestedSame ? extracted.walletOffers : []),
  ];
  const coinOffers = [
    ...(Array.isArray(normalizedInputs.coinOffers) ? normalizedInputs.coinOffers : []),
    ...(Array.isArray(normalizedInputs.coin_offers) ? normalizedInputs.coin_offers : []),
    ...(Array.isArray(safeOpts.coinOffers) ? safeOpts.coinOffers : []),
    ...(Array.isArray(safeOpts.coin_offers) ? safeOpts.coin_offers : []),
    ...(!nestedSame ? extracted.coinOffers : []),
  ];

  for (const row of extracted.list) ingest(row, null);
  for (const row of instantOffers) ingest(row, 'instant');
  for (const row of walletOffers) ingest(row, 'wallet');
  for (const row of coinOffers) ingest(row, 'coins');

  return {
    __preparedCouponPool: true,
    nowMs,
    defaultCheckedAt,
    allowFixture,
    byPlatform,
    fixtureByPlatform,
    globalWallets,
    fixtureGlobalWallets,
    rejected,
    fixtureRejected,
    stats: {
      normalized_count: normalizedCount,
      rejected_count: rejected.length + fixtureRejected.length,
    },
  };
}

function defaultStepLabel(voucher, platform) {
  if (voucher.label) return voucher.label;
  const platName = PLATFORM_LABELS[platform] ?? 'sàn';
  if (voucher.layer === 'instant') return 'Giảm ngay';
  if (voucher.layer === 'shop') return 'Mã shop';
  if (voucher.layer === 'platform') return `Mã sàn ${platName}`;
  if (voucher.layer === 'freeship') return 'Giảm phí vận chuyển';
  if (voucher.layer === 'wallet') {
    return voucher.paymentMethod ? `Ưu đãi ${voucher.paymentMethod}` : 'Ưu đãi ví/ngân hàng';
  }
  if (voucher.layer === 'coins') return 'Xu';
  return 'Mã giảm giá';
}

function formatStepCondition(voucher, nowMs, { minSpendOverride = null } = {}) {
  const parts = [];
  if (voucher.newUserOnly === true) {
    parts.push('Chỉ áp cho khách mới');
  }
  if (voucher.canonicalScope === 'shop') {
    parts.push('Chỉ áp cho shop này');
  } else if (voucher.canonicalScope === 'category') {
    parts.push('Áp dụng theo ngành hàng');
  } else if (voucher.canonicalScope === 'platform_wide') {
    parts.push('Toàn sàn');
  } else if (voucher.layer === 'wallet') {
    parts.push(
      voucher.paymentMethod
        ? `Thanh toán qua ${voucher.paymentMethod}`
        : 'Ưu đãi ví hoặc thẻ ngân hàng'
    );
  } else if (voucher.layer === 'coins') {
    parts.push('Cần đủ số dư Xu');
  } else if (voucher.layer === 'freeship') {
    parts.push('Giảm phí vận chuyển');
  } else if (voucher.layer === 'instant') {
    parts.push('Trừ trực tiếp trên món');
  }

  const minSpend = minSpendOverride ?? voucher.minSpend;
  if (isNonNegInt(minSpend)) {
    if (minSpend > 0) {
      parts.push(`Đơn từ ${formatVnd(minSpend)}`);
    } else if (voucher.layer !== 'instant' && voucher.layer !== 'coins') {
      parts.push('Đơn từ 0đ');
    }
  }

  if (voucher.discountType === 'percent' && voucher.maxDiscount > 0) {
    parts.push(`Giảm ${voucher.value}% tối đa ${formatVnd(voucher.maxDiscount)}`);
  }

  const hoursLeft = (voucher.expiresMs - nowMs) / HOUR_MS;
  if (hoursLeft > 0 && hoursLeft < 24) {
    parts.push(hoursLeft < 1 ? 'Còn dưới 1 giờ' : `Còn ${Math.ceil(hoursLeft)} giờ`);
  }

  return cleanPublicText(parts.join(' · '));
}

function compareCandidates(a, b) {
  if (b.save_vnd !== a.save_vnd) return b.save_vnd - a.save_vnd;
  if (b.voucher.expiresMs !== a.voucher.expiresMs) return b.voucher.expiresMs - a.voucher.expiresMs;
  const aMin = a.minSpendUsed ?? a.voucher.minSpend ?? 0;
  const bMin = b.minSpendUsed ?? b.voucher.minSpend ?? 0;
  if (aMin !== bMin) return aMin - bMin;
  const pDiff = platformRank(a.voucher.platform) - platformRank(b.voucher.platform);
  if (pDiff !== 0) return pDiff;
  return String(a.voucher.voucher_id).localeCompare(String(b.voucher.voucher_id));
}

function makeAppliedStep(candidate, platform, nowMs) {
  const { voucher, save_vnd, minSpendUsed } = candidate;
  const deductsFrom = voucher.layer === 'freeship' ? 'shipping' : 'item';
  const step = {
    type: voucher.layer,
    label: defaultStepLabel(voucher, platform),
    code: voucher.code,
    voucher_id: voucher.voucher_id,
    save_vnd,
    condition: formatStepCondition(voucher, nowMs, { minSpendOverride: minSpendUsed }),
    scope: voucher.canonicalScope,
    deducts_from: deductsFrom,
    expires_at: voucher.expiresAtIso,
    new_user_only: voucher.newUserOnly === true,
  };
  if (voucher.newUserOnly === true) {
    step.badge = 'Chỉ khách mới';
  }
  return {
    step,
    expiresMs: voucher.expiresMs,
    uncertain:
      voucher.layer === 'wallet' ||
      voucher.layer === 'coins' ||
      voucher.newUserOnly === true ||
      voucher.window !== null ||
      voucher.uncertain === true ||
      ((voucher.layer === 'shop' ||
        voucher.layer === 'platform' ||
        voucher.layer === 'freeship') &&
        voucher.code === ''),
    paymentMethod: voucher.paymentMethod,
  };
}

function buildSuggestion(voucher, addMoreVnd, minSpendVnd, potentialSaveVnd) {
  const codePart = voucher.code ? ` ${voucher.code}` : '';
  const savePart =
    voucher.layer === 'freeship'
      ? `giảm tối đa ${formatVnd(potentialSaveVnd)} phí ship`
      : `giảm ${formatVnd(potentialSaveVnd)}`;
  const prefix = voucher.layer === 'wallet' && voucher.paymentMethod
    ? `ưu đãi ${voucher.paymentMethod}`
    : `mã${codePart}`;
  return {
    type: voucher.layer,
    voucher_id: voucher.voucher_id,
    code: voucher.code,
    min_spend_vnd: minSpendVnd,
    add_more_vnd: addMoreVnd,
    potential_save_vnd: potentialSaveVnd,
    label: cleanPublicText(`Thêm ${formatVnd(addMoreVnd)} vào giỏ để áp ${prefix} (${savePart})`),
  };
}

function matchesDealTargeting(voucher, dealCtx) {
  if (voucher.layer === 'wallet') {
    const platOk =
      voucher.platforms === 'ALL_VIA_GATEWAY' ||
      (Array.isArray(voucher.platforms) && voucher.platforms.includes(dealCtx.platform));
    if (!platOk) return 'PLATFORM_MISMATCH';
  } else if (voucher.platform !== dealCtx.platform) {
    return 'PLATFORM_MISMATCH';
  }

  if (voucher.appliesTo !== null) {
    if (!dealCtx.dealId || !voucher.appliesTo.includes(dealCtx.dealId)) {
      return 'ITEM_MISMATCH';
    }
  }
  if (voucher.itemId !== null && dealCtx.dealId !== voucher.itemId) {
    return 'ITEM_MISMATCH';
  }
  if (voucher.productUrl && dealCtx.productUrl && voucher.productUrl !== dealCtx.productUrl) {
    return 'ITEM_MISMATCH';
  }

  if (voucher.canonicalScope === 'shop' || voucher.shopId !== null) {
    if (!dealCtx.shopId) return 'SHOP_MISMATCH';
    const matchesShop = Array.isArray(voucher.shopId)
      ? voucher.shopId.includes(dealCtx.shopId)
      : voucher.shopId === dealCtx.shopId;
    if (!matchesShop) return 'SHOP_MISMATCH';
  }

  if (voucher.canonicalScope === 'category' || (!voucher.allCategories && voucher.categories.length > 0)) {
    if (voucher.categories.length > 0) {
      const hit = voucher.categories.some((cat) => dealCtx.categories.has(cat));
      if (!hit) return 'CATEGORY_MISMATCH';
    } else if (voucher.books) {
      const isBook =
        dealCtx.categories.has('sách') ||
        dealCtx.categories.has('sach') ||
        dealCtx.categories.has('books');
      if (!isBook) return 'CATEGORY_MISMATCH';
    } else {
      return 'CATEGORY_MISMATCH';
    }
  }

  if (!isInVnWindow(voucher.window, dealCtx.nowMs)) {
    return 'OUTSIDE_WINDOW';
  }

  if (voucher.layer === 'wallet' && Array.isArray(dealCtx.ownedWallets)) {
    const ownedLower = dealCtx.ownedWallets.map((w) => String(w).trim().toLowerCase());
    const keys = [voucher.paymentMethod, voucher.walletId, voucher.voucher_id]
      .filter(Boolean)
      .map((k) => String(k).trim().toLowerCase());
    if (!keys.some((k) => ownedLower.includes(k))) {
      return 'WALLET_NOT_OWNED';
    }
  }

  return null;
}

function runLayerPicks(pool, limit, startPrice, usedIds, platform, nowMs) {
  let price = startPrice;
  let totalSaved = 0;
  let earliestExpiresMs = Infinity;
  const picks = [];
  const localUsed = new Set(usedIds);

  for (let i = 0; i < limit; i += 1) {
    const eligible = [];
    for (const voucher of pool) {
      if (localUsed.has(voucher.voucher_id)) continue;
      if (voucher.minSpend === null || price < voucher.minSpend) continue;
      const save = calculateCouponDiscount(voucher, price);
      if (!(save > 0) || price - save <= 0) continue;
      eligible.push({ voucher, save_vnd: save, minSpendUsed: voucher.minSpend });
    }
    if (eligible.length === 0) break;
    eligible.sort(compareCandidates);
    const winner = eligible[0];
    localUsed.add(winner.voucher.voucher_id);
    price -= winner.save_vnd;
    totalSaved += winner.save_vnd;
    earliestExpiresMs = Math.min(earliestExpiresMs, winner.voucher.expiresMs);
    picks.push(makeAppliedStep(winner, platform, nowMs));
  }

  return { picks, totalSaved, endPrice: price, earliestExpiresMs, usedIds: localUsed };
}

export function stackDealDiscounts(deal, inputs = {}, options = {}) {
  if (!deal || typeof deal !== 'object' || Array.isArray(deal)) return null;

  const rawPrice = firstDefined(deal.price_vnd, deal.priceVnd, deal.observedPrice, deal.salePrice);
  if (!isFiniteNumber(rawPrice) || rawPrice < 1 || deal.priceKind === 'VARIANT_RANGE') {
    return null;
  }
  const basePriceVnd = Math.floor(rawPrice);

  const platform = normalizePlatform(deal.platform ?? deal.merchant);
  if (!platform) return null;

  const safeOpts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
  const collectRejected = safeOpts.collectRejected !== false;

  const normalizedInputs =
    Array.isArray(inputs)
      ? { coupons: inputs }
      : inputs && typeof inputs === 'object'
        ? inputs
        : {};

  const preparedPool =
    normalizedInputs.__preparedCouponPool === true
      ? normalizedInputs
      : normalizedInputs.preparedPool?.__preparedCouponPool === true
        ? normalizedInputs.preparedPool
        : safeOpts.preparedPool?.__preparedCouponPool === true
          ? safeOpts.preparedPool
          : null;

  const hasExplicitNow = safeOpts.now !== undefined || safeOpts.ctx?.now !== undefined;
  const parsedNow = hasExplicitNow
    ? parseTimestamp(safeOpts.now ?? safeOpts.ctx?.now)
    : preparedPool
      ? preparedPool.nowMs
      : Date.now();
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();

  const rule = resolveStackingRule(normalizedInputs.rules ?? safeOpts.rules, platform);
  const rawShip = firstDefined(
    deal.shipping_fee_vnd,
    deal.shipFeeVnd,
    deal.shippingFeeVnd,
    safeOpts.shipping_fee_vnd,
    safeOpts.shipFeeVnd,
    null
  );
  const shipFeeVnd = isFiniteNumber(rawShip) && rawShip >= 0 ? Math.floor(rawShip) : null;

  const customerMode =
    safeOpts.is_new_customer === true || safeOpts.customer === 'new' || safeOpts.ctx?.customer === 'new'
      ? 'new'
      : safeOpts.customer === 'old' || safeOpts.ctx?.customer === 'old'
        ? 'old'
        : 'default';
  const ownedWallets = Array.isArray(safeOpts.ownedWallets)
    ? safeOpts.ownedWallets
    : Array.isArray(safeOpts.ctx?.ownedWallets)
      ? safeOpts.ctx.ownedWallets
      : null;

  const dealCtx = {
    dealId: deal.id != null ? String(deal.id).trim() : null,
    productUrl: typeof deal.product_url === 'string' ? deal.product_url : null,
    platform,
    shopId: normalizeShopId(firstDefined(deal.shop_id, deal.shopId)),
    categories: collectCategories(deal),
    nowMs,
    ownedWallets,
  };

  if (!rule) {
    return {
      applied: false,
      platform,
      base_price_vnd: basePriceVnd,
      final_price_vnd: basePriceVnd,
      saved_vnd: 0,
      saved_pct: 0,
      shipping_fee_vnd: shipFeeVnd,
      shipping_saved_vnd: 0,
      total_with_shipping_vnd: shipFeeVnd,
      stack_confidence: null,
      steps: [],
      suggestions: [],
      new_user_offers: [],
      freeship_hints: [],
      rejected: [],
      needs_text: null,
      savings_text: '',
      disclaimer: 'Chưa có luật xếp chồng cho sàn này.',
    };
  }

  const seenIds = new Set();
  const byLayer = {
    instant: [],
    shop: [],
    platform: [],
    freeship: [],
    wallet: [],
    coins: [],
  };
  const newUserCandidates = [];
  const rejected = [];
  const allowFixture = safeOpts.allowFixture === true || deal.fixtureOnly === true;

  const ingestNormalized = (voucher) => {
    if (!voucher || seenIds.has(voucher.voucher_id)) return;
    const targetReject = matchesDealTargeting(voucher, dealCtx);
    if (targetReject) {
      if (collectRejected) {
        rejected.push({
          voucher_id: voucher.voucher_id,
          code: voucher.code,
          reasons: [targetReject],
        });
      }
      return;
    }
    seenIds.add(voucher.voucher_id);

    if (voucher.newUserOnly === true) {
      if (customerMode === 'old') {
        if (collectRejected) {
          rejected.push({
            voucher_id: voucher.voucher_id,
            code: voucher.code,
            reasons: ['NEW_USER_ONLY'],
          });
        }
        return;
      }
      if (customerMode !== 'new') {
        newUserCandidates.push(voucher);
        return;
      }
    }

    if (byLayer[voucher.layer]) {
      byLayer[voucher.layer].push(voucher);
    }
  };

  let defaultCheckedAt = safeOpts.defaultCheckedAt ?? null;
  const ingestRaw = (raw, extraOpts = {}) => {
    if (!raw || typeof raw !== 'object') return;
    const norm = normalizeCouponRecord(raw, {
      now: nowMs,
      defaultCheckedAt,
      allowFixture,
      fallbackPlatform: platform,
      ...extraOpts,
    });
    if (!norm.ok) {
      if (collectRejected) {
        rejected.push({ voucher_id: norm.voucher_id, code: norm.code, reasons: norm.reasons });
      }
      return;
    }
    ingestNormalized(norm.voucher);
  };

  if (preparedPool) {
    defaultCheckedAt = firstDefined(safeOpts.defaultCheckedAt, preparedPool.defaultCheckedAt, null);
    if (collectRejected && preparedPool.rejected.length > 0) {
      for (const r of preparedPool.rejected) rejected.push(r);
    }
    const platList = preparedPool.byPlatform[platform] || [];
    for (const v of platList) ingestNormalized(v);
    for (const v of preparedPool.globalWallets) ingestNormalized(v);
    if (allowFixture && !preparedPool.allowFixture) {
      const fPlat = preparedPool.fixtureByPlatform[platform] || [];
      for (const v of fPlat) ingestNormalized(v);
      for (const v of preparedPool.fixtureGlobalWallets) ingestNormalized(v);
    } else if (!allowFixture && !preparedPool.allowFixture && collectRejected) {
      for (const r of preparedPool.fixtureRejected) rejected.push(r);
    }
  } else {
    const couponsSource =
      normalizedInputs.coupons !== undefined ? normalizedInputs.coupons : normalizedInputs;
    const extracted = extractRawCouponsFromInput(couponsSource);
    const inputDefaultCheckedAt =
      normalizedInputs.checked_at ??
      normalizedInputs.checkedAt ??
      normalizedInputs.scanned_at ??
      normalizedInputs.scannedAt ??
      normalizedInputs.generatedAt ??
      normalizedInputs.updated_at ??
      null;
    defaultCheckedAt =
      safeOpts.defaultCheckedAt ??
      extracted.defaultCheckedAt ??
      inputDefaultCheckedAt ??
      null;
    const nestedSame = couponsSource === normalizedInputs;

    for (const row of extracted.list) ingestRaw(row);
    for (const row of [
      ...(Array.isArray(normalizedInputs.instantOffers) ? normalizedInputs.instantOffers : []),
      ...(Array.isArray(normalizedInputs.instant_offers) ? normalizedInputs.instant_offers : []),
      ...(Array.isArray(safeOpts.instantOffers) ? safeOpts.instantOffers : []),
      ...(Array.isArray(safeOpts.instant_offers) ? safeOpts.instant_offers : []),
      ...(!nestedSame ? extracted.instantOffers : []),
    ]) {
      ingestRaw(row, { forcedLayer: 'instant' });
    }
    for (const row of [
      ...(Array.isArray(normalizedInputs.walletOffers) ? normalizedInputs.walletOffers : []),
      ...(Array.isArray(normalizedInputs.wallet_offers) ? normalizedInputs.wallet_offers : []),
      ...(Array.isArray(safeOpts.walletOffers) ? safeOpts.walletOffers : []),
      ...(Array.isArray(safeOpts.wallet_offers) ? safeOpts.wallet_offers : []),
      ...(!nestedSame ? extracted.walletOffers : []),
    ]) {
      ingestRaw(row, { forcedLayer: 'wallet' });
    }
    for (const row of [
      ...(Array.isArray(normalizedInputs.coinOffers) ? normalizedInputs.coinOffers : []),
      ...(Array.isArray(normalizedInputs.coin_offers) ? normalizedInputs.coin_offers : []),
      ...(Array.isArray(safeOpts.coinOffers) ? safeOpts.coinOffers : []),
      ...(Array.isArray(safeOpts.coin_offers) ? safeOpts.coin_offers : []),
      ...(!nestedSame ? extracted.coinOffers : []),
    ]) {
      ingestRaw(row, { forcedLayer: 'coins' });
    }
  }

  if (Array.isArray(deal.suggestedCoupons)) {
    for (const row of deal.suggestedCoupons) ingestRaw(row);
  }
  if (deal.best_coupon && typeof deal.best_coupon === 'object') {
    ingestRaw(deal.best_coupon, { fromBestCoupon: true });
  }
  if (deal.instant_discount && typeof deal.instant_discount === 'object') {
    ingestRaw(deal.instant_discount, { forcedLayer: 'instant', fromBestCoupon: true });
  }

  let runningPrice = basePriceVnd;
  let afterInstantPrice = basePriceVnd;
  let afterShopPrice = basePriceVnd;
  let shippingSavedVnd = 0;
  let usedIds = new Set();
  const committedPicks = [];
  const suggestions = [];
  const freeshipHints = [];

  const orderSet = new Set(rule.order);

  // 1. Instant discount layer
  if (orderSet.has('instant') && rule.maxInstant > 0) {
    const instRes = runLayerPicks(
      byLayer.instant,
      rule.maxInstant,
      runningPrice,
      usedIds,
      platform,
      nowMs
    );
    for (const p of instRes.picks) committedPicks.push(p);
    usedIds = instRes.usedIds;
    runningPrice = instRes.endPrice;
    afterInstantPrice = runningPrice;

    for (const v of byLayer.instant) {
      if (usedIds.has(v.voucher_id) || v.minSpend === null || v.minSpend <= basePriceVnd) continue;
      const pot = calculateCouponDiscount(v, v.minSpend);
      if (pot > instRes.totalSaved && v.minSpend - pot > 0) {
        suggestions.push(buildSuggestion(v, v.minSpend - basePriceVnd, v.minSpend, pot));
      }
    }
  }
  afterShopPrice = afterInstantPrice;

  // 2 & 3. Coordinated shop + platform selection
  const shopLimit = orderSet.has('shop') ? rule.maxShop : 0;
  const platLimit = orderSet.has('platform') ? rule.maxPlatform : 0;
  if (shopLimit > 0 || platLimit > 0) {
    const shopResA =
      shopLimit > 0
        ? runLayerPicks(byLayer.shop, shopLimit, afterInstantPrice, usedIds, platform, nowMs)
        : { picks: [], totalSaved: 0, endPrice: afterInstantPrice, earliestExpiresMs: Infinity, usedIds };
    const platResA =
      platLimit > 0
        ? runLayerPicks(byLayer.platform, platLimit, shopResA.endPrice, shopResA.usedIds, platform, nowMs)
        : { picks: [], totalSaved: 0, endPrice: shopResA.endPrice, earliestExpiresMs: Infinity, usedIds: shopResA.usedIds };

    const planA = {
      picks: [...shopResA.picks, ...platResA.picks],
      totalSaved: shopResA.totalSaved + platResA.totalSaved,
      shopSaved: shopResA.totalSaved,
      platSaved: platResA.totalSaved,
      afterShopPrice: shopResA.endPrice,
      endPrice: platResA.endPrice,
      earliestExpiresMs: Math.min(shopResA.earliestExpiresMs, platResA.earliestExpiresMs),
      usedIds: platResA.usedIds,
    };

    let chosen = planA;
    if (shopResA.picks.length > 0 && platLimit > 0) {
      const platResB = runLayerPicks(
        byLayer.platform,
        platLimit,
        afterInstantPrice,
        usedIds,
        platform,
        nowMs
      );
      const planB = {
        picks: platResB.picks,
        totalSaved: platResB.totalSaved,
        shopSaved: 0,
        platSaved: platResB.totalSaved,
        afterShopPrice: afterInstantPrice,
        endPrice: platResB.endPrice,
        earliestExpiresMs: platResB.earliestExpiresMs,
        usedIds: platResB.usedIds,
      };
      if (
        planB.totalSaved > planA.totalSaved ||
        (planB.totalSaved === planA.totalSaved &&
          planB.picks.length > 0 &&
          (planB.earliestExpiresMs > planA.earliestExpiresMs ||
            (planB.earliestExpiresMs === planA.earliestExpiresMs &&
              planB.picks.length < planA.picks.length)))
      ) {
        chosen = planB;
      }
    }

    for (const p of chosen.picks) committedPicks.push(p);
    usedIds = chosen.usedIds;
    afterShopPrice = chosen.afterShopPrice;
    runningPrice = chosen.endPrice;

    if (shopLimit > 0) {
      for (const v of byLayer.shop) {
        if (usedIds.has(v.voucher_id) || v.minSpend === null || v.minSpend <= afterInstantPrice) continue;
        const pot = calculateCouponDiscount(v, v.minSpend);
        if (pot > chosen.shopSaved && v.minSpend - pot > 0) {
          suggestions.push(buildSuggestion(v, v.minSpend - afterInstantPrice, v.minSpend, pot));
        }
      }
    }
    if (platLimit > 0) {
      for (const v of byLayer.platform) {
        if (usedIds.has(v.voucher_id) || v.minSpend === null || v.minSpend <= afterShopPrice) continue;
        const pot = calculateCouponDiscount(v, v.minSpend);
        if (pot > chosen.platSaved && v.minSpend - pot > 0) {
          suggestions.push(buildSuggestion(v, v.minSpend - afterShopPrice, v.minSpend, pot));
        }
      }
    }
  }

  // 4. Freeship layer (deducts shipping ONLY, never subtracted from item price or saved_vnd)
  if (orderSet.has('freeship') && rule.freeshipDeductsShip === true && rule.maxFreeship > 0) {
    if (shipFeeVnd !== null && shipFeeVnd > 0) {
      let remainingShip = shipFeeVnd;
      for (let i = 0; i < rule.maxFreeship && remainingShip > 0; i += 1) {
        const eligible = [];
        for (const v of byLayer.freeship) {
          if (usedIds.has(v.voucher_id) || v.minSpend === null || afterShopPrice < v.minSpend) continue;
          const cap = calculateCouponDiscount(v, remainingShip);
          const shipSave = Math.min(remainingShip, cap);
          if (shipSave > 0) {
            eligible.push({ voucher: v, save_vnd: shipSave, minSpendUsed: v.minSpend });
          }
        }
        if (eligible.length === 0) break;
        eligible.sort(compareCandidates);
        const winner = eligible[0];
        usedIds.add(winner.voucher.voucher_id);
        remainingShip -= winner.save_vnd;
        shippingSavedVnd += winner.save_vnd;
        committedPicks.push(makeAppliedStep(winner, platform, nowMs));
      }
    } else if (shipFeeVnd === null) {
      for (const v of byLayer.freeship) {
        if (v.minSpend === null || afterShopPrice < v.minSpend) continue;
        const maxShip = effectiveFixedCap(v);
        if (maxShip > 0) {
          freeshipHints.push({
            voucher_id: v.voucher_id,
            code: v.code,
            max_save_vnd: maxShip,
            min_spend_vnd: v.minSpend,
            reason: 'chua_ro_phi_ship',
            label: cleanPublicText(
              `Giảm tối đa ${formatVnd(maxShip)} phí vận chuyển (xem phí ship thực tế tại sàn)`
            ),
          });
        }
      }
    }

    for (const v of byLayer.freeship) {
      if (usedIds.has(v.voucher_id) || v.minSpend === null || v.minSpend <= afterShopPrice) continue;
      const cap =
        shipFeeVnd != null && shipFeeVnd > 0
          ? Math.min(shipFeeVnd, calculateCouponDiscount(v, shipFeeVnd))
          : effectiveFixedCap(v);
      if (cap > shippingSavedVnd) {
        suggestions.push(buildSuggestion(v, v.minSpend - afterShopPrice, v.minSpend, cap));
      }
    }
  }

  // 5. Wallet / Bank promo layer
  if (orderSet.has('wallet') && rule.maxWallet > 0) {
    let walletSaved = 0;
    for (let i = 0; i < rule.maxWallet; i += 1) {
      const eligible = [];
      for (const v of byLayer.wallet) {
        if (usedIds.has(v.voucher_id)) continue;
        if (Array.isArray(v.tiers)) {
          const tierCands = [];
          for (const t of v.tiers) {
            if (runningPrice < t.minSpend) continue;
            const save = calculateCouponDiscount(t, runningPrice);
            if (save > 0 && runningPrice - save > 0) {
              tierCands.push({ save, minSpend: t.minSpend });
            }
          }
          if (tierCands.length > 0) {
            tierCands.sort((a, b) => b.save - a.save || a.minSpend - b.minSpend);
            eligible.push({
              voucher: v,
              save_vnd: tierCands[0].save,
              minSpendUsed: tierCands[0].minSpend,
            });
          }
        } else if (v.minSpend !== null && runningPrice >= v.minSpend) {
          const save = calculateCouponDiscount(v, runningPrice);
          if (save > 0 && runningPrice - save > 0) {
            eligible.push({ voucher: v, save_vnd: save, minSpendUsed: v.minSpend });
          }
        }
      }
      if (eligible.length === 0) break;
      eligible.sort(compareCandidates);
      const winner = eligible[0];
      usedIds.add(winner.voucher.voucher_id);
      runningPrice -= winner.save_vnd;
      walletSaved += winner.save_vnd;
      committedPicks.push(makeAppliedStep(winner, platform, nowMs));
    }

    for (const v of byLayer.wallet) {
      if (Array.isArray(v.tiers)) {
        for (const t of v.tiers) {
          if (t.minSpend <= runningPrice) continue;
          const pot = calculateCouponDiscount(t, t.minSpend);
          if (pot > walletSaved && t.minSpend - pot > 0) {
            suggestions.push(buildSuggestion(v, t.minSpend - runningPrice, t.minSpend, pot));
          }
        }
      } else if (!usedIds.has(v.voucher_id) && v.minSpend !== null && v.minSpend > runningPrice) {
        const pot = calculateCouponDiscount(v, v.minSpend);
        if (pot > walletSaved && v.minSpend - pot > 0) {
          suggestions.push(buildSuggestion(v, v.minSpend - runningPrice, v.minSpend, pot));
        }
      }
    }
  }

  // 6. Coins redemption layer (only explicit unexpired non-cashback coins offers)
  if (orderSet.has('coins') && rule.maxCoins > 0) {
    for (let i = 0; i < rule.maxCoins; i += 1) {
      const eligible = [];
      for (const v of byLayer.coins) {
        if (usedIds.has(v.voucher_id)) continue;
        if (v.minSpend !== null && runningPrice < v.minSpend) continue;
        const basis = v.basis === 'original_price' ? basePriceVnd : runningPrice;
        const save = calculateCouponDiscount(v, basis);
        if (save > 0 && runningPrice - save > 0) {
          eligible.push({ voucher: v, save_vnd: save, minSpendUsed: v.minSpend });
        }
      }
      if (eligible.length === 0) break;
      eligible.sort(compareCandidates);
      const winner = eligible[0];
      usedIds.add(winner.voucher.voucher_id);
      runningPrice -= winner.save_vnd;
      committedPicks.push(makeAppliedStep(winner, platform, nowMs));
    }
  }

  // Separate new-user-only offers respecting per-platform layer rules and bounded length
  const layerLimitMap = {
    instant: rule.maxInstant,
    shop: rule.maxShop,
    platform: rule.maxPlatform,
    freeship: rule.freeshipDeductsShip === true ? rule.maxFreeship : 0,
    wallet: rule.maxWallet,
    coins: rule.maxCoins,
  };
  const newUserOffers = [];
  for (const v of newUserCandidates) {
    if (!orderSet.has(v.layer) || !(layerLimitMap[v.layer] > 0)) continue;
    if (v.layer === 'wallet' && Array.isArray(v.tiers)) {
      const tierCands = [];
      for (const t of v.tiers) {
        if (basePriceVnd < t.minSpend) continue;
        const save = calculateCouponDiscount(t, basePriceVnd);
        if (save > 0 && basePriceVnd - save > 0) {
          tierCands.push({ save, minSpend: t.minSpend });
        }
      }
      if (tierCands.length === 0) continue;
      tierCands.sort((a, b) => b.save - a.save || a.minSpend - b.minSpend);
      const bestTier = tierCands[0];
      newUserOffers.push({
        type: v.layer,
        voucher_id: v.voucher_id,
        code: v.code,
        save_vnd: bestTier.save,
        badge: 'Chỉ khách mới',
        condition: formatStepCondition(v, nowMs, { minSpendOverride: bestTier.minSpend }),
        min_spend_vnd: bestTier.minSpend,
        expires_at: v.expiresAtIso,
        price_if_new_user_vnd: basePriceVnd - bestTier.save,
      });
      continue;
    }
    if (v.minSpend === null) continue;
    if (v.layer === 'freeship') {
      if (basePriceVnd < v.minSpend || shipFeeVnd === null || shipFeeVnd <= 0) continue;
      const shipSave = Math.min(shipFeeVnd, calculateCouponDiscount(v, shipFeeVnd));
      if (shipSave <= 0) continue;
      newUserOffers.push({
        type: v.layer,
        voucher_id: v.voucher_id,
        code: v.code,
        save_vnd: shipSave,
        badge: 'Chỉ khách mới',
        condition: formatStepCondition(v, nowMs),
        min_spend_vnd: v.minSpend,
        expires_at: v.expiresAtIso,
        price_if_new_user_vnd: basePriceVnd,
      });
    } else {
      if (basePriceVnd < v.minSpend) continue;
      const save = calculateCouponDiscount(v, basePriceVnd);
      if (save <= 0 || basePriceVnd - save <= 0) continue;
      newUserOffers.push({
        type: v.layer,
        voucher_id: v.voucher_id,
        code: v.code,
        save_vnd: save,
        badge: 'Chỉ khách mới',
        condition: formatStepCondition(v, nowMs),
        min_spend_vnd: v.minSpend,
        expires_at: v.expiresAtIso,
        price_if_new_user_vnd: basePriceVnd - save,
      });
    }
  }
  newUserOffers.sort((a, b) => b.save_vnd - a.save_vnd || a.voucher_id.localeCompare(b.voucher_id));
  if (newUserOffers.length > MAX_NEW_USER_OFFERS) {
    newUserOffers.length = MAX_NEW_USER_OFFERS;
  }

  // Deduplicate and rank suggestions
  const sugSeen = new Set();
  const dedupedSuggestions = suggestions
    .sort((a, b) => {
      const aReasonable = a.add_more_vnd <= basePriceVnd ? 0 : 1;
      const bReasonable = b.add_more_vnd <= basePriceVnd ? 0 : 1;
      if (aReasonable !== bReasonable) return aReasonable - bReasonable;
      if (b.potential_save_vnd !== a.potential_save_vnd) {
        return b.potential_save_vnd - a.potential_save_vnd;
      }
      if (a.add_more_vnd !== b.add_more_vnd) return a.add_more_vnd - b.add_more_vnd;
      return String(a.voucher_id).localeCompare(String(b.voucher_id));
    })
    .filter((s) => {
      const k = `${s.voucher_id}:${s.min_spend_vnd}`;
      if (sugSeen.has(k)) return false;
      sugSeen.add(k);
      return true;
    })
    .slice(0, MAX_SUGGESTIONS);

  const steps = committedPicks.map((p) => p.step);
  const savedVnd = basePriceVnd - runningPrice;
  const finalPriceVnd = runningPrice;
  const savedPct = savedVnd > 0 ? Math.min(99, Math.round((savedVnd / basePriceVnd) * 100)) : 0;
  const totalWithShippingVnd =
    shipFeeVnd !== null ? finalPriceVnd + Math.max(0, shipFeeVnd - shippingSavedVnd) : null;
  const applied = steps.length > 0;

  let stackConfidence = null;
  if (applied) {
    const hasUncertain = !rule.verified || committedPicks.some((p) => p.uncertain);
    stackConfidence = hasUncertain ? 'co_the' : 'chac';
  }

  const needsParts = [];
  for (const p of committedPicks) {
    if (p.step.type === 'wallet') {
      needsParts.push(p.paymentMethod ? `Thanh toán qua ${p.paymentMethod}` : 'Ví/thẻ ngân hàng ưu đãi');
    } else if (p.step.type === 'coins') {
      needsParts.push('Đủ số dư Xu');
    } else if (p.step.new_user_only) {
      needsParts.push('Tài khoản khách mới');
    }
  }
  const uniqueNeeds = [...new Set(needsParts)];
  const needsText = uniqueNeeds.length > 0 ? cleanPublicText(uniqueNeeds.join(' · ')) : null;

  let savingsText = '';
  if (savedVnd > 0 && shippingSavedVnd > 0) {
    savingsText = `Giảm ${formatVnd(savedVnd)} (${savedPct}%) · Giảm phí ship ${formatVnd(shippingSavedVnd)}`;
  } else if (savedVnd > 0) {
    savingsText = `Giảm ${formatVnd(savedVnd)} (${savedPct}%)`;
  } else if (shippingSavedVnd > 0) {
    savingsText = `Giảm phí ship ${formatVnd(shippingSavedVnd)}`;
  }

  const disclaimer =
    stackConfidence === 'chac'
      ? 'Giá ước tính từ các mã đủ điều kiện đã đối chiếu; kiểm tra lại điều kiện áp dụng tại bước thanh toán của sàn.'
      : 'Giá ước tính có kèm ưu đãi ví, xu hoặc điều kiện tài khoản; kiểm tra lại tại bước thanh toán của sàn.';

  return {
    applied,
    platform,
    base_price_vnd: basePriceVnd,
    final_price_vnd: finalPriceVnd,
    saved_vnd: savedVnd,
    saved_pct: savedPct,
    shipping_fee_vnd: shipFeeVnd,
    shipping_saved_vnd: shippingSavedVnd,
    total_with_shipping_vnd: totalWithShippingVnd,
    stack_confidence: stackConfidence,
    steps,
    suggestions: dedupedSuggestions,
    new_user_offers: newUserOffers,
    freeship_hints: freeshipHints,
    rejected,
    needs_text: needsText,
    savings_text: savingsText,
    disclaimer,
  };
}

export function toDealFinalPriceView(
  result,
  { schemaMode = 'strict_legacy', includeHintsOnly = false } = {}
) {
  if (!result || typeof result !== 'object') return null;

  if (!result.applied) {
    if (
      !includeHintsOnly ||
      schemaMode === 'strict_legacy' ||
      (result.suggestions.length === 0 && result.new_user_offers.length === 0)
    ) {
      return null;
    }
    return {
      final_price_vnd: result.final_price_vnd,
      saved_vnd: 0,
      saved_pct: 0,
      stack_confidence: null,
      savings_text: '',
      steps: [],
      ...(result.suggestions.length > 0 ? { suggestions: result.suggestions } : {}),
      ...(result.new_user_offers.length > 0 ? { new_user_offers: result.new_user_offers } : {}),
      needs_text: null,
      disclaimer: result.disclaimer,
    };
  }

  if (schemaMode === 'strict_legacy') {
    if (result.saved_vnd <= 0 || result.final_price_vnd >= result.base_price_vnd) return null;
    return {
      finalPriceVnd: result.final_price_vnd,
      savedVnd: result.saved_vnd,
      savingsText: result.savings_text,
      steps: result.steps
        .filter((s) => s.deducts_from === 'item' && s.save_vnd > 0)
        .map((s) => ({
          type: s.type,
          label: s.label,
          code: s.code,
          amountVnd: s.save_vnd,
        })),
      needsText: result.needs_text,
      disclaimer: result.disclaimer,
    };
  }

  return {
    final_price_vnd: result.final_price_vnd,
    saved_vnd: result.saved_vnd,
    saved_pct: result.saved_pct,
    stack_confidence: result.stack_confidence,
    savings_text: result.savings_text,
    steps: result.steps.map((s) => ({
      type: s.type,
      label: s.label,
      code: s.code,
      voucher_id: s.voucher_id,
      save_vnd: s.save_vnd,
      condition: s.condition,
      deducts_from: s.deducts_from,
      ...(s.badge ? { badge: s.badge } : {}),
      ...(s.expires_at ? { expires_at: s.expires_at } : {}),
    })),
    ...(result.shipping_fee_vnd !== null
      ? {
          shipping_fee_vnd: result.shipping_fee_vnd,
          shipping_saved_vnd: result.shipping_saved_vnd,
          total_with_shipping_vnd: result.total_with_shipping_vnd,
        }
      : {}),
    ...(result.suggestions.length > 0 ? { suggestions: result.suggestions } : {}),
    ...(result.new_user_offers.length > 0 ? { new_user_offers: result.new_user_offers } : {}),
    needs_text: result.needs_text,
    disclaimer: result.disclaimer,
  };
}
