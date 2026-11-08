import {sourceTime} from './data-window.mjs';
import {canonicalIdentity} from './canonical-matcher.mjs';

const DAY = 86400000;
const money = value => Number.isSafeInteger(value) && value > 0;
const https = value => {
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; }
};
const feedOrApi = value => typeof value === 'string' && /(?:^|[_ /-])(?:API|DATAFEED|FEED|CSV)(?:$|[_ /-])/i.test(value);
export const observedPrice = record => {
 const price = record.observedPrice ?? record.price_vnd ?? record.priceVnd ?? record.salePrice;
 return money(price) && record.priceKind !== 'VARIANT_RANGE' ? price : null;
};
export const observationVariantKey = record => record.variant_key ?? JSON.stringify(canonicalIdentity(record).variants);

// Raw observations, before the ten-point display limit. An instant counts once;
// contradictory captures at the same instant contribute no evidence.
export function priceObservationsFor(record, options = {}) {
 const now = options.now ?? Date.now(), key = observationVariantKey(record);
 const rows = (options.priceObservations || []).filter(point => point && point.item_id === record.id && point.variant_key === key &&
  (!point.platform || point.platform === record.platform) && (!point.seller_key || point.seller_key === record.seller_key) &&
  (record.fixtureOnly === true || point.fixtureOnly !== true) && money(point.price_vnd) &&
  typeof point.source_kind === 'string' && point.source_kind.trim() && https(point.source_url) && sourceTime(point.observed_at) <= now);
 const instants = new Map();
 for (const point of rows) {
  const time = sourceTime(point.observed_at), previous = instants.get(time);
  if (previous === null) continue;
  instants.set(time, previous && (previous.price_vnd !== point.price_vnd ||
   (previous.listing_price_vnd ?? null) !== (point.listing_price_vnd ?? null)) ? null : point);
 }
 return [...instants.values()].filter(Boolean).sort((a, b) => sourceTime(a.observed_at) - sourceTime(b.observed_at));
}

// A 20% listing jump inside the 14 days before this sale is a warning, not an
// accusation. Suppress the anchor and percentage even when the feed is fresh.
export function listPriceEvidence(record, options = {}) {
 const now = options.now ?? Date.now(), price = observedPrice(record);
 const listing = record.listingPrice ?? record.listing_price_vnd ?? record.listingPriceVnd;
 const captured = sourceTime(record.observed_at ?? record.observedAt);
 const held = reason => ({strikePrice: null, status: 'HELD', reason, suspectedInflation: false, sourceUrl: null, observedAt: null});
 if (!price || !money(listing) || listing <= price) return held('NO_HIGHER_LISTING_PRICE');
 if (!Number.isFinite(now) || !(captured <= now && now - captured <= 3 * DAY) || record.historical === true ||
     [record.expires_at, record.expiresAt].some(expiry => expiry != null && !(sourceTime(expiry) > now))) return held('STALE_OR_INVALID_PRICE');
 const points = priceObservationsFor(record, {...options, now: captured});
 const proof = record.discountEvidence ?? record.listingPriceEvidence ?? points.find(point =>
  sourceTime(point.observed_at) === captured && point.price_vnd === price && point.listing_price_vnd === listing);
 const metadata = record.priceSource;
 const kind = proof?.source_kind ?? proof?.sourceKind ?? proof?.provider ?? metadata?.source_kind ?? metadata?.provider;
 const url = https(proof?.source_url ?? proof?.sourceUrl ?? metadata?.source_url ?? metadata?.sourceUrl);
 const allowed = [record.product_url, record.source_url, record.sourceUrl, record.aff_link, record.affiliate_url,
  record.affiliateUrl, metadata?.source_url, metadata?.sourceUrl].map(https).filter(Boolean);
 const proofPrice = proof?.observedPrice ?? proof?.salePrice ?? proof?.price_vnd;
 const proofListing = proof?.listingPrice ?? proof?.listing_price_vnd;
 if (!feedOrApi(kind) || !url || !allowed.includes(url) || proofPrice !== price || proofListing !== listing ||
     sourceTime(proof?.observed_at ?? proof?.observedAt) !== captured) return held('LISTING_SOURCE_REQUIRED');
 const updates = [proof.source_updated_at, proof.sourceUpdatedAt, metadata?.observed_at, metadata?.source_updated_at,
  record.source_updated_at, record.sourceUpdatedAt];
 if (updates.some(updated => updated != null && !(sourceTime(updated) <= captured && now - sourceTime(updated) <= 3 * DAY))) return held('STALE_LISTING_SOURCE');
 const recent = points.filter(point => sourceTime(point.observed_at) >= captured - 14 * DAY &&
  money(point.listing_price_vnd) && point.listing_price_vnd >= point.price_vnd);
 let baseline = Infinity, suspectedInflation = false;
 for (const point of [...recent, {listing_price_vnd: listing}]) {
  if (Number.isFinite(baseline) && BigInt(point.listing_price_vnd) * 100n >= BigInt(baseline) * 120n) suspectedInflation = true;
  baseline = Math.min(baseline, point.listing_price_vnd);
 }
 return {strikePrice: suspectedInflation ? null : listing, status: suspectedInflation ? 'HELD' : 'AVAILABLE',
  reason: suspectedInflation ? 'LISTING_JUMP_WITHIN_14_DAYS' : 'FRESH_FEED_OR_API', suspectedInflation,
  sourceUrl: url, sourceKind: kind, observedAt: new Date(captured).toISOString()};
}
