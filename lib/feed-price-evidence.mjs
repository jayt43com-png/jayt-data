// Only values from one provider row may form a listing discount. A percentage
// alone cannot reconstruct either price, nor can a range identify a variant.
export function feedPriceEvidence({listing, sale, observedAt, sourceUpdatedAt, sourceUrl, sourceKind, range = false}) {
 const money = value => /^(?:[1-9]\d*)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
 const listingPrice = money(listing), salePrice = money(sale);
 const reason = range ? 'VARIANT_RANGE_NOT_SAME_LISTING' : !salePrice ? 'SALE_PRICE_MISSING_OR_INVALID' :
  !listingPrice ? 'LISTING_PRICE_MISSING_OR_INVALID' : listingPrice <= salePrice ? 'NO_HIGHER_LISTING_PRICE' : null;
 return {listingPrice: reason ? null : listingPrice, salePrice: range ? null : salePrice,
  discountEvidence: reason ? null : {basis: 'SAME_LISTING_SAME_OBSERVATION', listingPrice, salePrice,
   observedAt, source_updated_at: sourceUpdatedAt, source_kind: sourceKind, source_url: sourceUrl},
  discountEvidenceState: {status: reason ? 'HELD' : 'AVAILABLE', reason}};
}
