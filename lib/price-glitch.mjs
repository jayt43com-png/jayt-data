import {observedPrice, priceObservationsFor} from './list-price-evidence.mjs';
import {sourceTime} from './data-window.mjs';

const DAY = 86400000;
const day = at => Math.floor((at + 7 * 3600000) / DAY);
const yes = value => value === true || value === 1 || value === 'true' || value === '1';

// A suspicion backed by observed sale prices, never by a crossed-out listing price.
// Unknown stock or shop reputation cannot support a high-confidence alert.
export function detectPriceGlitch(record, options = {}) {
 if (!record || typeof record !== 'object') return null;
 const now = options.now ?? Date.now(), captured = sourceTime(record.observed_at ?? record.observedAt);
 const price = observedPrice(record);
 const trusted = record.trusted_shop === true || [record.is_mall, record.isMall, record.is_official, record.isOfficial,
  record.is_official_shop, record.shop?.is_mall, record.shop?.is_official].some(yes);
 const stock = [record.in_stock, record.has_inventory];
 if (!price || !trusted || stock.includes(false) || record.stock != null && !(Number.isSafeInteger(record.stock) && record.stock > 0) ||
     !(stock.includes(true) || Number.isSafeInteger(record.stock) && record.stock > 0) ||
     !Number.isFinite(now) || !(captured <= now && now - captured <= 3 * DAY) || record.historical === true ||
     [record.expires_at, record.expiresAt].some(expiry => expiry != null && !(sourceTime(expiry) > now)) ||
     [record.source_updated_at, record.sourceUpdatedAt, record.priceSource?.observed_at, record.priceSource?.source_updated_at]
      .some(time => time != null && !(sourceTime(time) <= captured && now - sourceTime(time) <= 3 * DAY))) return null;
 const metadata = record.priceSource, proof = record.discountEvidence ?? record.listingPriceEvidence;
 // Use the product identity recorded by appendFeedPriceHistory.
 const source = record.product_url ?? record.source_url ?? metadata?.source_url ?? metadata?.sourceUrl ??
  proof?.source_url ?? proof?.sourceUrl;
 const kind = metadata?.source_kind ?? metadata?.provider ?? record.source_kind ?? proof?.source_kind ?? proof?.sourceKind;
 if (!source || typeof kind !== 'string' || !/(?:^|[_ /-])(?:API|DATAFEED|FEED|CSV)(?:$|[_ /-])/i.test(kind) ||
     !record.platform || !record.seller_key || !record.id) return null;
 // The shared reader validates source URLs, money, variant identity and conflicts.
 const priceObservations = (options.priceObservations ?? []).filter(point => point && point.platform === record.platform &&
  point.seller_key === record.seller_key && point.source_url === source && point.source_kind === kind &&
  (record.fixtureOnly === true || point.fixtureOnly !== true && point.source !== 'fixture'));
 const points = priceObservationsFor(record, {priceObservations, now: captured});
 const days = new Map(), end = day(captured);
 for (const point of points) {
  const date = day(sourceTime(point.observed_at));
  if (date < end - 30 || date >= end || point.conflicted) continue;
  // Equal day weights; retain the lowest observed price so repeated high captures
  // cannot erase an earlier low or manufacture an inflated reference price.
  days.set(date, Math.min(days.get(date) ?? Infinity, point.price_vnd));
 }
 if (days.size < 7) return null;
 const prices = [...days.values()].sort((a, b) => a - b), middle = Math.floor(prices.length / 2);
 const sale = BigInt(price);
 // A 60% drop from the prior low also meets the median threshold and prevents
 // an increase followed by a return to the old price from triggering an alert.
 if (sale * 5n > BigInt(prices[0]) * 2n) return null;
 const twiceMedian = BigInt(prices[middle]) + BigInt(prices[Math.floor((prices.length - 1) / 2)]);
 return {confidence: 'HIGH', medianPriceVnd: Number(twiceMedian) / 2, pointCount: days.size,
  dropBasisPoints: Number((twiceMedian - 2n * sale) * 10000n / twiceMedian),
  source: kind, observed_at: new Date(captured).toISOString()};
}
