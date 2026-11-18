// Prefer prices from one provider row; fallbacks require an observed historical
// anchor (at least 20% lower now), or an already verified applicable voucher.
// Callers must match historical item/variant/source and verify item voucher conditions (not shipping).
// A percentage alone cannot reconstruct a price or identify a variant in a range.
const MIN_HISTORICAL_DISCOUNT_PERCENT = 20; // Same floor as deal-feed-job.
export function feedPriceEvidence({listing, sale, observedAt, sourceUpdatedAt, sourceUrl, sourceKind, range = false,
 historicalListing, historicalObservedAt, voucherDiscount, voucherCode}) {
 const money = value => /^(?:[1-9]\d*)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
 const amount = value => (typeof value === 'number' || typeof value === 'string') ? money(value) : null;
 const instant = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(value)) return NaN;
  const time = Date.parse(value), date = new Date(value.slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(time) && date.toISOString().slice(0, 10) === value.slice(0, 10) ? time : NaN;
 };
 let listingPrice = money(listing), salePrice = money(sale), basis = 'SAME_LISTING_SAME_OBSERVATION';
 if (!listingPrice && salePrice && !range) {
  const historical = amount(historicalListing), discount = amount(voucherDiscount);
  const historyTime = instant(historicalObservedAt), currentTime = instant(observedAt);
  if (historical && historical > salePrice && BigInt(salePrice) * 100n <= BigInt(historical) * BigInt(100 - MIN_HISTORICAL_DISCOUNT_PERCENT) &&
      Number.isFinite(historyTime) && Number.isFinite(currentTime) && historyTime < currentTime) {
   listingPrice = historical; basis = 'HISTORICAL_SELF_OBSERVED';
  } else if (discount && discount < salePrice && typeof voucherCode === 'string' && voucherCode.trim()) {
   listingPrice = salePrice; salePrice -= discount; basis = 'VOUCHER_VERIFIED';
  }
 }
 const reason = range ? 'VARIANT_RANGE_NOT_SAME_LISTING' : !salePrice ? 'SALE_PRICE_MISSING_OR_INVALID' :
  !listingPrice ? 'LISTING_PRICE_MISSING_OR_INVALID' : listingPrice <= salePrice ? 'NO_HIGHER_LISTING_PRICE' : null;
 return {listingPrice: reason ? null : listingPrice, salePrice: range ? null : salePrice,
  discountEvidence: reason ? null : {basis, listingPrice, salePrice,
   observedAt, source_updated_at: sourceUpdatedAt, source_kind: sourceKind, source_url: sourceUrl,
   ...(basis === 'HISTORICAL_SELF_OBSERVED' ? {historicalObservedAt} : {}),
   ...(basis === 'VOUCHER_VERIFIED' ? {voucherCode: voucherCode.trim(), voucherDiscount: money(voucherDiscount)} : {})},
  discountEvidenceState: {status: reason ? 'HELD' : 'AVAILABLE', reason}};
}
