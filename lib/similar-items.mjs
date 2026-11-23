import {sourceTime} from './data-window.mjs';

// V2-10707: "if this one does not suit you": up to 3 other products of the same category, a different canonical group, whose final price (after coupon when
// there is one, otherwise the listed price) is within +-20% of this item's final price, observed within 72 hours and reachable through a /go path.
// Higher evidence tier first, then the smaller price gap, then the cheaper one, then the id (deterministic). No category -> nothing (no guessing).
const HOURS72 = 72 * 3600000, TIERS = ['E1', 'E2', 'E3', 'E4', 'E7'];
const whole = value => Number.isSafeInteger(value) && value > 0;
const finalOf = row => whole(row.price_after_coupon) && row.price_after_coupon < row.priceVnd ? row.price_after_coupon : row.priceVnd;
const tierRank = row => { const index = TIERS.indexOf(row.evidence_tier); return index === -1 ? TIERS.length : index; };
export function similarItems(item, pool, {now = Date.now(), limit = 3} = {}) {
 if (!item || typeof item.category !== 'string' || !item.category || !whole(item.priceVnd) || !Array.isArray(pool)) return [];
 const base = finalOf(item);
 return pool.filter(row => row && row.id !== item.id && row.category === item.category && !(row.canonical_group_id && row.canonical_group_id === item.canonical_group_id) &&
   whole(row.priceVnd) && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(row.goPath ?? '') && sourceTime(row.observed_at) <= now && now - sourceTime(row.observed_at) <= HOURS72 &&
   finalOf(row) * 5 >= base * 4 && finalOf(row) * 5 <= base * 6)
  .map(row => ({row, final: finalOf(row)}))
  .sort((a, b) => tierRank(a.row) - tierRank(b.row) || Math.abs(a.final - base) - Math.abs(b.final - base) || a.final - b.final || String(a.row.id).localeCompare(String(b.row.id)))
  .slice(0, limit)
  .map(({row, final}) => ({id: row.id, platform: row.platform, final_price_vnd: final, price_basis: final < row.priceVnd ? 'after_coupon' : 'listed',
   delta_vnd: final - base, evidence_tier: TIERS.includes(row.evidence_tier) ? row.evidence_tier : 'listing', go_path: row.goPath}));
}
