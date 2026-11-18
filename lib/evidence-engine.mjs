import {sourceTime} from './data-window.mjs';

const DAY = 86400000;
const text = value => typeof value === 'string' && value.trim().length > 0;
const money = value => Number.isSafeInteger(value) && value > 0;
const priceOf = item => item?.price_vnd ?? item?.observedPrice ?? item?.priceVnd ?? item?.salePrice;
const idOf = item => item?.item_id ?? item?.id;
const atOf = item => sourceTime(item?.observed_at ?? item?.observedAt);
const vnDay = at => Math.floor((at + 7 * 3600000) / DAY);
const live = (item, now) => [item.expires_at, item.expiresAt].every(at => at == null || sourceTime(at) > now);
const identityFields = ['platform', 'variant_key', 'seller_key', 'source', 'source_url', 'source_kind'];

function historyFor(item, history, captured) {
 const instants = new Map();
 for (const point of Array.isArray(history) ? history : []) {
  const at = atOf(point), price = priceOf(point);
  if (!point || !money(price) || !text(point.source) || idOf(point) !== idOf(item) ||
      identityFields.some(key => point[key] !== item[key]) || point.conflicted ||
      point.fixtureOnly === true && item.fixtureOnly !== true ||
      !(at > captured - 30 * DAY && at < captured)) continue;
  // An exact replay counts once; contradictory observations prove neither price.
  const previous = instants.get(at);
  if (previous === null) continue;
  instants.set(at, previous && previous.price !== price ? null : {at, price});
 }
 const days = new Map();
 for (const point of [...instants.values()].filter(Boolean).sort((a, b) => a.at - b.at)) {
  days.set(vnDay(point.at), point);
 }
 return [...days.values()];
}

// Private contract: raw same-source observations, one latest capture per Vietnam
// calendar day in (captured - 30 days, captured). Missing days are never filled.
// Priority is E1, E2, E3, E4, E7. E5/E6 await their evidence rules.
// label_key is a machine identifier awaiting copy approval, never rendered copy.
// E4 consumes matchBestCouponForDeal/attachDealCoupons output; it does not match
// raw coupon codes. E7 only reports the source's paired prices, not a real low.
// Deliberately not connected to snapshot until the data lane approves the copy.
export function evidenceFor(item, history, {now = Date.now()} = {}) {
 const end = now instanceof Date ? now.getTime() : typeof now === 'string' ? sourceTime(now) : now;
 const result = (tier = null, days = 0, saving = null) => ({tier,
  label_key: tier ? `evidence_${tier.toLowerCase()}` : null, price_history_days: days, saving_vnd: saving});
 const price = priceOf(item), captured = atOf(item);
 if (!item || !Number.isFinite(end) || !text(idOf(item)) || !text(item.platform) || !text(item.source) ||
     !money(price) || item.conflicted || item.priceKind === 'VARIANT_RANGE' || item.historical === true ||
     !(captured <= end && end - captured <= 3 * DAY) || !live(item, end)) return result();

 const points = historyFor(item, history, captured), days = points.length;
 const prices = points.map(point => point.price).sort((a, b) => a - b);
 if (days) {
  // Twice the median keeps half-dong medians and large prices exact.
  const median2 = BigInt(prices[Math.floor((days - 1) / 2)]) + BigInt(prices[Math.floor(days / 2)]);
  const gap2 = median2 - 2n * BigInt(price);
  if (days >= 7 && gap2 >= 20000n && gap2 * 100n >= median2 * 5n)
   return result('E1', days, Number(gap2 / 2n));
  if (days >= 7 && price <= prices[0]) return result('E2', days, prices[0] - price);
  // A price that only returns to its usual level after a spike (price >= 30-day median) is not a drop: E3 needs the price strictly below the median.
  if (days >= 3 && 2n * BigInt(price) < median2) {
   const reference = [...points].reverse().find(point => captured - point.at >= DAY &&
    point.price > price && BigInt(point.price - price) * 100n >= BigInt(point.price) * 5n &&
    BigInt(point.price) * 200n <= median2 * 125n);
   if (reference) return result('E3', days, reference.price - price);
  }
 }

 const coupon = item.best_coupon, checked = sourceTime(coupon?.source?.checkedAt);
 if (coupon && text(coupon.voucher_id) && text(coupon.code) && money(coupon.discount_vnd) &&
     coupon.discount_vnd < price && item.price_after_coupon === price - coupon.discount_vnd &&
     text(coupon.source?.label) && /^\/go\/[A-Za-z0-9_-]+$/.test(coupon.source?.goPath ?? '') &&
     checked <= end && end - checked <= DAY && sourceTime(coupon.expires_at) > end)
  return result('E4', days, coupon.discount_vnd);

 const original = item.price_original ?? item.original_price ?? item.listing_price_vnd ?? item.listingPrice;
 const proof = item.discountEvidence;
 // A fallback-derived listing is not a same-source paired price observation.
 if (money(original) && original > price && proof &&
     (proof.basis === 'SAME_LISTING_SAME_OBSERVATION' && proof.listingPrice === original && proof.salePrice === price &&
     sourceTime(proof.observedAt) === captured && text(proof.source_url) &&
     proof.source_url === (item.source_url ?? item.source))) return result('E7', days, original - price);
 return result(null, days);
}
