import {normalizePlatform} from './platform-normalize.mjs';

const DEFAULT_MAX_AGE_MS = 72 * 3600000;
const OFFICIAL_HOSTS = Object.freeze({
 tiki: /(?:^|\.)tiki\.vn$/i,
 cellphones: /(?:^|\.)cellphones\.com\.vn$/i,
 shopee: /(?:^|\.)shopee\.vn$/i,
 lazada: /(?:^|\.)lazada\.vn$/i,
 tiktokshop: /(?:^|\.)tiktok\.com$/i
});

const parseTimeMs = value => {
 if (typeof value === 'number' && Number.isFinite(value)) return value;
 if (typeof value !== 'string' || !value.trim()) return NaN;
 return Date.parse(value.trim());
};

const unwrapUrlParam = raw => {
 if (typeof raw !== 'string' || !raw.trim()) return null;
 try { return new URL(raw.trim()).searchParams.get('url'); } catch { return null; }
};

export function resolveOfficialProductUrl(rec, plat, route = null, extra = null) {
 const key = normalizePlatform(plat ?? rec?.platform ?? extra?.platform);
 const re = key ? OFFICIAL_HOSTS[key] : null;
 if (!re) return null;
 const candidates = [
  rec?.discountEvidence?.sourceUrl,
  rec?.discountEvidence?.source_url,
  rec?.source?.url,
  rec?.sourceUrl,
  rec?.source_url,
  rec?.product_url,
  rec?.url,
  rec?.marketplaceEvidence?.sourceUrl,
  unwrapUrlParam(rec?.affiliate_url),
  unwrapUrlParam(rec?.affiliateUrl),
  extra?.discountEvidence?.sourceUrl,
  extra?.discountEvidence?.source_url,
  extra?.source?.url,
  extra?.sourceUrl,
  extra?.source_url,
  extra?.product_url,
  extra?.url,
  extra?.marketplaceEvidence?.sourceUrl,
  unwrapUrlParam(extra?.affiliate_url),
  route?.destination_url,
  unwrapUrlParam(route?.aff_link)
 ];
 for (const raw of candidates) {
  if (typeof raw !== 'string' || !raw.trim()) continue;
  try {
   const u = new URL(raw.trim());
   if (u.protocol === 'https:' && re.test(u.hostname)) return u.href;
  } catch {}
 }
 return null;
}

export function buildDiscountEvidence(rec, plat, route = null, extra = null, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const salePrice = [rec?.priceVnd, rec?.price_vnd, rec?.salePrice, extra?.price_vnd, extra?.salePrice]
  .find(v => Number.isSafeInteger(v) && v > 0) ?? null;
 const listingPrice = [
  rec?.price_original,
  rec?.listingPriceVnd,
  rec?.listing_price_vnd,
  rec?.discountEvidence?.listingPrice,
  rec?.listingPrice,
  extra?.listing_price_vnd,
  extra?.discountEvidence?.listingPrice,
  extra?.listingPrice
 ].find(v => Number.isSafeInteger(v) && v > 0) ?? null;

 if (!salePrice || !listingPrice || listingPrice <= salePrice) return null;
 const sourceUrl = resolveOfficialProductUrl(rec, plat, route, extra);
 if (!sourceUrl) return null;

 const rawObs = [
  rec?.discountEvidence?.observedAt,
  rec?.source?.checkedAt,
  rec?.observedAt,
  rec?.observed_at,
  extra?.discountEvidence?.observedAt,
  extra?.observed_at,
  extra?.source_updated_at
 ].find(v => {
  const ms = parseTimeMs(v);
  return Number.isFinite(ms) && ms <= now && now - ms <= maxAgeMs;
 });
 if (!rawObs) return null;
 const obsIso = new Date(parseTimeMs(rawObs)).toISOString();

 return {
  listingPrice,
  salePrice,
  sourceUrl,
  observedAt: obsIso,
  basis: 'SAME_LISTING_SAME_OBSERVATION'
 };
}

export function extractSocialProof(rec, extra = null) {
 const unitsSold = [
  rec?.units_sold,
  rec?.sold,
  rec?.soldCount,
  rec?.historical_sold,
  rec?.marketplaceEvidence?.sold,
  extra?.units_sold,
  extra?.sold,
  extra?.soldCount,
  extra?.historical_sold,
  extra?.marketplaceEvidence?.sold
 ].find(v => Number.isSafeInteger(v) && v > 0) ?? null;

 const ratingValue = [
  rec?.rating_value,
  rec?.rating_avg,
  rec?.rating,
  rec?.ratingAvg,
  rec?.marketplaceEvidence?.rating?.value,
  extra?.rating_value,
  extra?.rating_avg,
  extra?.rating,
  extra?.ratingAvg,
  extra?.marketplaceEvidence?.rating?.value
 ].find(v => Number.isFinite(v) && v > 0 && v <= 5) ?? null;

 const ratingCount = [
  rec?.rating_count,
  rec?.review_count,
  rec?.reviewCount,
  rec?.marketplaceEvidence?.rating?.count,
  extra?.rating_count,
  extra?.review_count,
  extra?.reviewCount,
  extra?.marketplaceEvidence?.rating?.count
 ].find(v => Number.isSafeInteger(v) && v > 0) ?? null;

 return {
  ...(unitsSold ? {units_sold: unitsSold} : {}),
  ...(ratingValue ? {rating_value: Math.round(ratingValue * 100) / 100} : {}),
  ...(ratingCount ? {rating_count: ratingCount} : {})
 };
}
