import {platformKey} from './fair-ranking.mjs';

const TOP_WINDOW = 6;
const SCOPE_RANK = Object.freeze({
  platform_wide: 0,
  category: 1,
  shop: 2,
  scope_unknown: 3
});

const SCOPE_ALIASES = Object.freeze({
  toan_san: 'platform_wide',
  platform_wide: 'platform_wide',
  platform: 'platform_wide',
  'toàn sàn': 'platform_wide',
  category: 'category',
  nganh_hang: 'category',
  nganh: 'category',
  'ngành': 'category',
  'ngành hàng': 'category',
  shop: 'shop',
  shop_le: 'shop',
  'một shop': 'shop'
});

function resolvePlatform(coupon) {
  if (!coupon || typeof coupon !== 'object') return 'unknown';
  const key = platformKey(coupon);
  if (key === 'tiktok_cps') return 'tiktokshop';
  return key || 'unknown';
}

export function couponScopeKind(coupon) {
  const raw = typeof coupon?.scope === 'string' ? coupon.scope.normalize('NFC').trim().toLowerCase() : '';
  return Object.hasOwn(SCOPE_ALIASES, raw) ? SCOPE_ALIASES[raw] : 'scope_unknown';
}

export function shopInTop6ByPlatform(coupons = []) {
  if (!Array.isArray(coupons)) throw new TypeError('VOUCHER_SCOPE_RANK_INPUT_INVALID');
  const seenPerPlatform = new Map();
  const shopCounts = Object.create(null);
  for (const coupon of coupons) {
    const platform = resolvePlatform(coupon);
    const seen = seenPerPlatform.get(platform) ?? 0;
    if (!Object.hasOwn(shopCounts, platform)) shopCounts[platform] = 0;
    if (seen < TOP_WINDOW) {
      if (couponScopeKind(coupon) === 'shop') shopCounts[platform] += 1;
      seenPerPlatform.set(platform, seen + 1);
    }
  }
  return Object.fromEntries(Object.entries(shopCounts).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Xếp lại danh sách mã theo phạm vi nguồn: toàn sàn -> ngành hàng -> shop lẻ -> thiếu phạm vi (scope_unknown).
 * Giữ nguyên thứ tự cũ trong cùng phạm vi, không sửa mã, không tạo mã, không mất hay nhân đôi mã.
 */
export function rankByScope(coupons = []) {
  if (!Array.isArray(coupons)) throw new TypeError('VOUCHER_SCOPE_RANK_INPUT_INVALID');
  const tagged = coupons.map((coupon, index) => {
    const scopeKind = couponScopeKind(coupon);
    return {
      coupon,
      index,
      scopeKind,
      tier: SCOPE_RANK[scopeKind]
    };
  });

  tagged.sort((a, b) => a.tier - b.tier || a.index - b.index);

  const ranked = tagged.map(entry => entry.coupon);
  const scope_unknown = tagged
    .filter(entry => entry.scopeKind === 'scope_unknown')
    .map(entry => ({
      id: entry.coupon?.voucher_id ?? entry.coupon?.id ?? null,
      code: entry.coupon?.code ?? null,
      platform: resolvePlatform(entry.coupon),
      reason: 'scope_unknown'
    }));

  return {
    coupons: ranked,
    scope_unknown,
    shop_in_top6: shopInTop6ByPlatform(ranked)
  };
}
