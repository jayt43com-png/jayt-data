// Prefer prices from one provider row; missing listings may use an earlier
// same-item observation or a caller-verified item voucher (not shipping).
// A percentage alone cannot reconstruct prices; ranges cannot identify variants.
const MIN_HISTORICAL_DISCOUNT_PERCENT = 20; // Same floor as deal-feed-job.
export function feedPriceEvidence({listing, sale, observedAt, sourceUpdatedAt, sourceUrl, sourceKind, range = false,
 historicalListing, historicalObservedAt, voucherDiscount, voucherCode}) {
 const money = value => /^(?:[1-9]\d*)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
 const listingPrice = money(listing), salePrice = money(sale);
 if (!range && salePrice && !listingPrice) {
  const historical = money(historicalListing), discount = money(voucherDiscount);
  const historicalTime = typeof historicalObservedAt === 'string' && historicalObservedAt.trim() ? Date.parse(historicalObservedAt) : NaN;
  const currentTime = typeof observedAt === 'string' && observedAt.trim() ? Date.parse(observedAt) : NaN;
  let basis, anchor, finalPrice = salePrice, extra;
  if (historical && Number.isFinite(historicalTime) && Number.isFinite(currentTime) && historicalTime < currentTime &&
      BigInt(salePrice) * 100n <= BigInt(historical) * BigInt(100 - MIN_HISTORICAL_DISCOUNT_PERCENT)) {
   basis = 'HISTORICAL_SELF_OBSERVED'; anchor = historical; extra = {historicalObservedAt};
  } else if (discount && discount < salePrice && typeof voucherCode === 'string' && voucherCode.trim()) {
   basis = 'VOUCHER_VERIFIED'; anchor = salePrice; finalPrice = salePrice - discount;
   extra = {voucherDiscount: discount, voucherCode: voucherCode.trim()};
  }
  if (basis) return {listingPrice: anchor, salePrice: finalPrice,
   discountEvidence: {basis, listingPrice: anchor, salePrice: finalPrice, observedAt,
    source_updated_at: sourceUpdatedAt, source_kind: sourceKind, source_url: sourceUrl, ...extra},
   discountEvidenceState: {status: 'AVAILABLE', reason: null}};
 }
 const reason = range ? 'VARIANT_RANGE_NOT_SAME_LISTING' : !salePrice ? 'SALE_PRICE_MISSING_OR_INVALID' :
  !listingPrice ? 'LISTING_PRICE_MISSING_OR_INVALID' : listingPrice <= salePrice ? 'NO_HIGHER_LISTING_PRICE' : null;
 return {listingPrice: reason ? null : listingPrice, salePrice: range ? null : salePrice,
  discountEvidence: reason ? null : {basis: 'SAME_LISTING_SAME_OBSERVATION', listingPrice, salePrice,
   observedAt, source_updated_at: sourceUpdatedAt, source_kind: sourceKind, source_url: sourceUrl},
  discountEvidenceState: {status: reason ? 'HELD' : 'AVAILABLE', reason}};
}
