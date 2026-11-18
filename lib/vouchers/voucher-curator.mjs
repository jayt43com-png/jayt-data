import {sourceTime} from '../data-window.mjs';
import {classifyCoupon, couponNumber} from '../coupon-benefits.mjs';

export const VOUCHER_SEGMENTS = Object.freeze(['UNDER_50K', 'FROM_50K_TO_200K', 'OVER_200K']);
const DAY = 24 * 60 * 60 * 1000;
const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki'];
const plain = value => typeof value === 'string' ? value.normalize('NFC').trim() : '';
const platformOf = row => {
  const value = plain(row.platform ?? row.merchant).toLowerCase();
  return value === 'tikivn' ? 'tiki' : value;
};
const idOf = row => plain(String(row.voucher_id ?? row.id ?? ''));
const fresh = (value, now) => sourceTime(value) <= now && now - sourceTime(value) < DAY;
// A present null stays unknown; do not replace it with a fallback/default.
const field = (row, keys, fallback) => {
  for (const key of keys) if (Object.hasOwn(row, key)) return row[key];
  return fallback;
};

function candidate(row, now) {
  const source = field(row, ['source'], row.source_url);
  const checkedAt = field(row, ['checked_at'], row.observed_at);
  if (!plain(source) || !fresh(row.observed_at, now) || !fresh(checkedAt, now)) return null;
  const expiresAt = field(row, ['expires_at'], row.end_time), expires = sourceTime(expiresAt);
  const starts = row.not_before ?? row.starts_at ?? row.start_time;
  if (!(expires > now) || Number(plain(expiresAt).slice(0, 4)) >= 2038 || starts != null && !(sourceTime(starts) <= now)) return null;
  if (row.remain_true === true && couponNumber(row.remain) !== null && couponNumber(row.remain) <= 0) return null;

  const platform = platformOf(row), scope = row.scope === 'toan_san' ? 'platform_wide' : row.scope;
  if (!platforms.includes(platform) || !['shop', 'platform_wide'].includes(scope)) return null;
  if (scope === 'shop' && (!plain(String(row.shop_id ?? '')) || String(row.shop_id) === '0')) return null;
  const coupon = Array.isArray(row.coupons) && row.coupons.length === 1 ? row.coupons[0] : {};
  const code = plain(row.code ?? row.coupon_code ?? coupon.coupon_code);
  if (!code || /[,\s<>]/u.test(code)) return null;
  const c = row.classification ?? classifyCoupon(row, coupon);
  const minimum = couponNumber(field(row, ['min_spend_vnd', 'minimum_spend', 'min_spend'], c.minimum_spend));
  if (!(minimum > 0 && minimum <= 2000000)) return null;

  const value = couponNumber(field(row, ['discount_vnd', 'discount_value', 'value'], c.discount_value));
  const percent = couponNumber(field(row, ['discount_percent', 'discount_percentage'], c.discount_percentage));
  const cap = couponNumber(field(row, ['max_discount_vnd', 'max_discount', 'max_value'], c.max_value));
  const kind = plain(row.kind ?? c.kind).toUpperCase();
  let discount, shipping = false;
  if (kind === 'FREESHIP') {
    const fee = couponNumber(row.shipping_fee_vnd);
    const shippingCap = cap ?? value;
    if (!(fee > 0 && shippingCap > 0)) return null;
    discount = Math.min(fee, shippingCap);
    shipping = true;
  } else if (kind === 'PERCENT') {
    if (!(percent > 0 && percent <= 100 && cap > 0) || value > 0) return null;
    discount = Math.min(Math.floor(minimum * percent / 100), cap);
  } else if (kind === 'AMOUNT' || kind === 'FIXED') {
    if (!(value > 0) || percent > 0) return null;
    discount = value;
  } else return null;
  if (!(discount > 0) || !shipping && discount >= minimum) return null;
  const rate = discount / (shipping ? minimum + couponNumber(row.shipping_fee_vnd) : minimum);
  if (rate < 0.03) return null;
  const segment = minimum < 50000 ? 'UNDER_50K' : minimum <= 200000 ? 'FROM_50K_TO_200K' : 'OVER_200K';
  const trading = platform === 'tiki' && plain(row.shop_name ?? row.seller_name).toLowerCase() === 'tiki trading';
  const label = shipping ? 'Freeship' : scope === 'platform_wide' ? 'Mã Toàn Sàn' : trading ? 'Mã Tiki Trading' : 'Mã của Shop';
  // Never expose unverified quota, or subtract shipping savings from item prices.
  const {remain, remain_true, ...record} = row;
  return {...record, source, voucher_id: idOf(row), platform, scope, code, checked_at: checkedAt,
    min_spend_vnd: minimum, segment, label, actual_discount_vnd: discount,
    product_discount_vnd: shipping ? 0 : discount, shipping_discount_vnd: shipping ? discount : 0,
    saving_rate: rate, score: discount * rate};
}

// Accept normalized coupon records (including collectMultiCoupons classification).
// This is a threshold comparison, not a promise that a particular item is eligible.
export function curateVouchers(records = [], {now = Date.now()} = {}) {
  if (!Number.isFinite(now)) throw new TypeError('VOUCHER_CLOCK_INVALID');
  const segments = Object.fromEntries(VOUCHER_SEGMENTS.map(segment => [segment, []]));
  const latest = new Map();
  for (const row of Array.isArray(records) ? records : []) {
    if (!row || typeof row !== 'object' || !idOf(row)) continue;
    const key = JSON.stringify([platformOf(row), idOf(row)]), previous = latest.get(key);
    // Deduplicate before filtering: a newer exhausted/expired record must win.
    if (!previous || !Number.isFinite(sourceTime(previous.observed_at)) || sourceTime(row.observed_at) > sourceTime(previous.observed_at)) latest.set(key, row);
  }
  for (const row of latest.values()) {
    const voucher = candidate(row, now);
    if (voucher) segments[voucher.segment].push(voucher);
  }
  // Scope first (17/11 Chairman): a platform-wide code works for the whole marketplace, a shop code for one shop, so platform-wide (freeship included) always leads,
  // then Tiki Trading / category-style codes, then shop codes; only inside one scope does the benefit score decide.
  const scopeRank = voucher => voucher.scope === 'platform_wide' ? 0 : voucher.label === 'Mã Tiki Trading' ? 1 : 2;
  for (const vouchers of Object.values(segments)) vouchers.sort((a, b) => scopeRank(a) - scopeRank(b) || b.score - a.score
    || b.actual_discount_vnd - a.actual_discount_vnd
    || sourceTime(b.expires_at ?? b.end_time) - sourceTime(a.expires_at ?? a.end_time)
    || platforms.indexOf(a.platform) - platforms.indexOf(b.platform)
    || a.voucher_id.localeCompare(b.voucher_id));
  return segments;
}
