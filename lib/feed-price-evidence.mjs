// Only values from one provider row may form a listing discount. A percentage
// alone cannot reconstruct either price, nor can a range identify a variant.
export function feedPriceEvidence({listing, sale, observedAt, sourceUpdatedAt, sourceUrl, sourceKind, range = false,
 historicalListing, historicalObservedAt, voucherDiscount, voucherCode}) {
 const money = value => /^(?:[1-9]\d*)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
 let listingPrice = money(listing), salePrice = money(sale), basis = 'SAME_LISTING_SAME_OBSERVATION';
 if (!listingPrice && salePrice && !range) {
  const historical = money(historicalListing), discount = money(voucherDiscount);
  const historyTime = typeof historicalObservedAt === 'string' ? Date.parse(historicalObservedAt) : NaN;
  const currentTime = typeof observedAt === 'string' ? Date.parse(observedAt) : NaN;
  if (historical && historical > salePrice && BigInt(salePrice) * 100n <= BigInt(historical) * 80n &&
      Number.isFinite(historyTime) && Number.isFinite(currentTime) && historyTime <= currentTime) {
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
