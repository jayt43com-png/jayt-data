// 21/11: with JAYT_LISTING_PROOF a listing price that never sold no longer yields a saving, which left the home shelves (they pick items with saving_vnd > 0) empty.
// A saving that comes from the item's OWN price history (evidence tiers E1 gap to the 30-day median, E2 lowest in 7+ days, E3 drop from a recent real price) is a
// real one: the usual price = price + saving, so saving_vnd = price_original - priceVnd holds for the contract gate. E4 (coupon) and E7 (paired listing) are not history.
const whole = value => Number.isSafeInteger(value) && value > 0;
export function historySaving(evidence, priceVnd) {
 if (!evidence || !['E1', 'E2', 'E3'].includes(evidence.tier) || !whole(evidence.saving_vnd) || !whole(priceVnd)) return null;
 return {price_original: priceVnd + evidence.saving_vnd};
}
