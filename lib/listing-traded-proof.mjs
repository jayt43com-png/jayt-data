// Chairman 21/11: a "saving" against a listing price is only shown when that listing price is real, i.e. the item itself was sold at (or within
// 5% of) it at some point in the last 30 days of OUR observations. A sale price that has been flat far below the listing is a permanent sticker
// price, not a price drop: no "Rẻ hơn niêm yết" figure, no saving amount. Pure function; no history means no claim, never a guess.
export const LISTING_TRADED_RATIO = 0.95;
const DAY = 86400000, money = value => Number.isSafeInteger(value) && value > 0;
export function listingTradedProof({priceVnd, listPriceVnd, points = [], now = Date.now()} = {}) {
 const result = (proven, reason, max = null, days = 0) => ({proven, reason, max_sale_30d: max, days});
 if (!money(priceVnd) || !money(listPriceVnd) || listPriceVnd <= priceVnd) return result(false, 'LISTING_NOT_ABOVE_PRICE');
 const seen = new Set();
 let max = null;
 for (const point of points ?? []) {
  const at = Date.parse(point?.observed_at);
  if (!money(point?.price_vnd) || !Number.isFinite(at) || at > now || now - at > 30 * DAY) continue;
  seen.add(Math.floor((at + 7 * 3600000) / DAY));
  if (max === null || point.price_vnd > max) max = point.price_vnd;
 }
 const traded = max !== null && BigInt(max) * 100n >= BigInt(listPriceVnd) * BigInt(Math.round(LISTING_TRADED_RATIO * 100));
 return traded ? result(true, 'LISTING_TRADED_IN_30D', max, seen.size) : result(false, 'LISTING_NEVER_TRADED_IN_30D', max, seen.size);
}
