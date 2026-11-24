// LISTING prices (V2-731 rest, 14/11; extended for TikTok Shop Tier C): the shop's own list price when the feed carries no sale price.
// NEVER a deal: these rows live only here, never in input.catalog / selectDeals / ranking / under-50K / saving math.
// They support "Giá sau mã (ước tính)" and same-kind comparison only.
import {matchBestCouponForDeal} from './deal-coupon-matcher.mjs';
import {sourceTime} from './data-window.mjs';

export const LISTING_LABEL = 'Giá niêm yết, kiểm lại ở sàn';
export const LISTING_MAX = 200, LISTING_TTL = 72 * 3600000;
const MIN_TIER_C_UNITS = 20;
const FORBIDDEN_DEAL_KEYS = ['discount', 'price_original', 'saving_vnd', 'sale_pct_declared', 'evidence_level', 'sparkline'];
const int = value => Number.isSafeInteger(value) && value > 0;
const validUnitsSold = value => Number.isSafeInteger(value) && value >= MIN_TIER_C_UNITS;
const isHttps = value => {
 if (typeof value !== 'string') return false;
 try { return new URL(value).protocol === 'https:'; } catch { return false; }
};
const validImage = img => Boolean(img && typeof img === 'object' && !Array.isArray(img) && isHttps(img.src) && typeof img.source === 'string' && img.source.trim());

// listings: records from collectShopeeProducts().listings or tiktokWatchRecords().records.
// action(url) -> goPath|null (registry-bound, redirect-witnessed link).
export function buildListingOffers(listings, {action, voucherItems = [], coupons = [], now = Date.now()} = {}) {
 const offers = [], dropped = {};
 const drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 for (const row of Array.isArray(listings) ? listings : []) {
  if (row?.priceKind !== 'LISTING' || row.dealEligible !== false || !int(row.listingPrice)) { drop('NOT_A_LISTING'); continue; }
  const platform = row.platform ?? 'shopee';
  if (platform !== 'shopee' && platform !== 'tiktokshop') { drop('UNSUPPORTED_PLATFORM'); continue; }
  if (row.listing_tier !== undefined && (platform !== 'tiktokshop' || row.listing_tier !== 'C' || !validUnitsSold(row.units_sold))) {
   drop('NOT_A_LISTING'); continue;
  }
  if (platform === 'tiktokshop' && row.units_sold !== undefined && !validUnitsSold(row.units_sold)) {
   drop('NOT_A_LISTING'); continue;
  }
  const checked = sourceTime(row.checked_at);
  if (!(checked <= now && now - checked <= LISTING_TTL)) { drop('STALE_OR_FUTURE'); continue; }
  const goPath = typeof action === 'function' ? action(row.product_url) : null;
  if (!goPath) { drop('NO_VERIFIED_LINK'); continue; }
  const title = typeof row.name === 'string' ? row.name.trim() : '';
  if (!title) { drop('TITLE_MISSING'); continue; }
  const checkedIso = new Date(checked).toISOString();
  const sourceLabel = platform === 'tiktokshop' ? 'tiktok.com' : 'shopee.vn';
  const offer = {id: row.id, title, platform, priceVnd: row.listingPrice, price_kind: 'LISTING', price_label: LISTING_LABEL,
   checked_at: checkedIso, goPath, source: {label: sourceLabel, checkedAt: checkedIso, goPath}};
  if (platform === 'tiktokshop') {
   if (row.listing_tier === 'C') offer.listing_tier = 'C';
   if (validUnitsSold(row.units_sold)) offer.units_sold = row.units_sold;
   if (isHttps(row.image)) offer.image = {src: row.image, source: 'tiktokshop-feed'};
  }
  const best = matchBestCouponForDeal({priceVnd: row.listingPrice, platform}, {coupons, voucherItems, rawSource: row, now});
  if (best) Object.assign(offer, {best_coupon: {voucher_id: best.voucher.id, code: best.voucher.code, discount_vnd: best.discount_vnd, expires_at: best.expires_at,
    source: {label: best.voucher.source.label, checkedAt: best.checked_at, goPath: best.voucher.source.goPath}},
   price_after_coupon: row.listingPrice - best.discount_vnd, price_after_coupon_estimated: true, coupon_scope: best.scope});
  offers.push(offer);
  if (offers.length >= LISTING_MAX) break;
 }
 return {offers, dropped};
}

export function listingOfferErrors(offers) {
 const bad = (offers ?? []).some(o => !o || typeof o !== 'object' ||
  o.price_kind !== 'LISTING' || o.price_label !== LISTING_LABEL || !int(o.priceVnd) ||
  ('platform' in o && o.platform !== 'shopee' && o.platform !== 'tiktokshop') ||
  ('listing_tier' in o && (o.listing_tier !== 'C' || o.platform !== 'tiktokshop' || !validUnitsSold(o.units_sold))) ||
  ('units_sold' in o && !validUnitsSold(o.units_sold)) ||
  ('image' in o && !validImage(o.image)) ||
  (('price_after_coupon' in o) && (!o.best_coupon || o.price_after_coupon_estimated !== true || o.price_after_coupon !== o.priceVnd - o.best_coupon.discount_vnd || !(o.price_after_coupon > 0))) ||
  FORBIDDEN_DEAL_KEYS.some(key => key in o));
 return bad ? ['LISTING_OFFER_INVALID'] : [];
}
