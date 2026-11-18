import {observedPrice, priceObservationsFor} from './list-price-evidence.mjs';

const DAY = 86400000;
const median = values => {
 const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[mid] : sorted[mid - 1] / 2 + sorted[mid] / 2;
};

// A warning needs independently observed daily lows from the same listing.
export function detectPriceGlitch(record, {now = Date.now(), priceObservations = []} = {}) {
 if (!record || typeof record !== 'object') return null;
 const price = observedPrice(record), captured = Date.parse(record?.observed_at ?? record?.observedAt);
 const source = record?.source_url ?? record?.product_url;
 if (!price || record.in_stock !== true || record.trusted_shop !== true || !record.id || !record.platform ||
  !record.seller_key || !source || !Number.isFinite(now) || !Number.isFinite(captured) || captured > now || now - captured > 3 * DAY ||
  record.historical === true || [record.expires_at, record.expiresAt].some(expiry => expiry != null && !(Date.parse(expiry) > now))) return null;
 const days = new Map(), today = Math.floor((captured + 7 * 3600000) / DAY);
 for (const point of priceObservationsFor(record, {now: captured, priceObservations})) {
  const at = Date.parse(point.observed_at), day = Math.floor((at + 7 * 3600000) / DAY);
  if (day < today - 30 || day >= today || point.source_url !== source || point.platform !== record.platform ||
   point.seller_key !== record.seller_key || point.conflicted) continue;
  const previous = days.get(day);
  // A later raised price must not erase an actual low from the same day.
  if (!previous || point.price_vnd < previous.price || point.price_vnd === previous.price && at > previous.at)
   days.set(day, {at, price: point.price_vnd});
 }
 const points = [...days.values()].sort((a, b) => a.at - b.at);
 if (points.length < 7) return null;
 const baseline = median(points.map(point => point.price));
 // A recent price rise must not manufacture a discount against older prices.
 const lowest = Math.min(...points.map(point => point.price));
 if (price > baseline * 0.4 || price > lowest * 0.4) return null;
 return {median_price_vnd: baseline, price_vnd: price, discount_pct: (1 - price / baseline) * 100,
  point_count: points.length, source, observed_at: new Date(captured).toISOString()};
}
