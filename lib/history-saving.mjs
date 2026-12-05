// 21/11: with JAYT_LISTING_PROOF a listing price that never sold no longer yields a saving, which left the home shelves (they pick items with saving_vnd > 0) empty.
// A saving that comes from the item's OWN price history (evidence tiers E1 gap to the 30-day median, E2 lowest in 7+ days, E3 drop from a recent real price) is a
// real one: the usual price = price + saving, so saving_vnd = price_original - priceVnd holds for the contract gate. E4 (coupon) and E7 (paired listing) are not history.
const whole = value => Number.isSafeInteger(value) && value > 0;
export function historySaving(evidence, priceVnd) {
 if (!evidence || !['E1', 'E2', 'E3'].includes(evidence.tier) || !whole(evidence.saving_vnd) || !whole(priceVnd)) return null;
 return {price_original: priceVnd + evidence.saving_vnd};
}

// Callers supply the item's validated, same-source observations (before display compaction).
export function historyListingFields(item, series = item?.sparkline) {
 if (!whole(item?.priceVnd) || !Array.isArray(series)) return {};
 const points = new Map();
 for (const point of series) {
  const at = Date.parse(point?.observed_at), source = point?.source ?? point?.source_kind;
  if (!whole(point?.price_vnd) || !Number.isFinite(at) || typeof source !== 'string' || !source.trim()) continue;
  const previous = points.get(at);
  points.set(at, previous === null || previous && previous.price_vnd !== point.price_vnd ? null : point);
 }
 const valid = [...points.values()].filter(Boolean);
 if (valid.length < 5) return {};
 const times = valid.map(point => Date.parse(point.observed_at));
 if (Math.max(...times) - Math.min(...times) < 14 * 86400000) return {};
 const peak = Math.max(...valid.map(point => point.price_vnd));
 const anchor = Math.max(whole(item.price_original) ? item.price_original : 0,
  whole(item.saving_vnd) && whole(item.priceVnd + item.saving_vnd) ? item.priceVnd + item.saving_vnd : 0);
 if (BigInt(anchor) * 100n <= BigInt(peak) * 115n) return {};
 const drop = peak - item.priceVnd;
 return {saving_vnd: null, list_over_history: true, history_peak_vnd: peak,
  history_drop_vnd: drop >= 10000 && BigInt(drop) * 100n >= BigInt(peak) * 5n ? drop : null};
}

export function isListOverHistory(item) {
 return item?.list_over_history === true || historyListingFields(item).list_over_history === true;
}

export function guardHistorySaving(item, series = item?.sparkline) {
 Object.assign(item, historyListingFields(item, series));
 if (item.list_over_history === true) {
  item.saving_vnd = null;
  delete item.saving_label;
 }
 return item;
}
