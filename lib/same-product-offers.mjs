import {sourceTime} from './data-window.mjs';

const ttl = 72 * 3600000;
const platforms = new Set(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']);
const text = value => typeof value === 'string' && value.trim().length > 0;
const money = value => Number.isSafeInteger(value) && value > 0;
const finalPrice = row => row.price_after_coupon_vnd ?? row.price_vnd;
const compare = (a, b) => finalPrice(a) - finalPrice(b) ||
 a.platform.localeCompare(b.platform) || String(a.item_id).localeCompare(String(b.item_id));

function affiliatePath(path) {
 // 21/11: the snapshot's own routes (/go/snapshot-<id>) are affiliate paths as well.
 if (typeof path === 'string' && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(path)) return true;
 if (typeof path !== 'string' || !path.startsWith('/go?') || /[\s\\#]/u.test(path)) return false;
 const url = new URL(path, 'https://jayt.invalid');
 return url.pathname === '/go' && ['b', 'p'].every(key => {
  const values = url.searchParams.getAll(key);
  return values.length === 1 && text(values[0]);
 });
}

function eligible(row, now) {
 const observed = sourceTime(row?.observed_at);
 return row && text(row.canonical_group_id) && platforms.has(row.platform) &&
  (text(row.item_id) || Number.isSafeInteger(row.item_id) && row.item_id > 0) &&
  (text(row.source) || text(row.source?.url)) && text(row.evidence_tier) &&
  money(row.price_vnd) && (row.price_after_coupon_vnd == null ||
   money(row.price_after_coupon_vnd) && row.price_after_coupon_vnd <= row.price_vnd) &&
  observed <= now && now - observed <= ttl &&
  (row.expires_at == null || sourceTime(row.expires_at) > now) && affiliatePath(row.go_path);
}

function offer(row) {
 return {platform: row.platform, item_id: row.item_id, price_vnd: row.price_vnd,
  ...(row.price_after_coupon_vnd != null ? {price_after_coupon_vnd: row.price_after_coupon_vnd} : {}),
  observed_at: row.observed_at, evidence_tier: row.evidence_tier, go_path: row.go_path};
}

// Pure enrichment of normalized deals. The caller supplies trusted canonical IDs;
// this module neither matches product names nor computes a coupon discount.
export function attachSameProductOffers(records = [], {now = Date.now()} = {}) {
 if (!Array.isArray(records)) throw new TypeError('SAME_PRODUCT_RECORDS_INVALID');
 if (!Number.isFinite(now)) throw new TypeError('SAME_PRODUCT_NOW_INVALID');
 const groups = new Map();
 for (const row of records) {
  if (!eligible(row, now)) continue;
  if (!groups.has(row.canonical_group_id)) groups.set(row.canonical_group_id, new Map());
  const members = groups.get(row.canonical_group_id);
  const key = JSON.stringify([row.platform, String(row.item_id)]), previous = members.get(key);
  // Repeated observations of one listing are not separate offers.
  if (!previous || sourceTime(row.observed_at) > sourceTime(previous.observed_at) ||
   sourceTime(row.observed_at) === sourceTime(previous.observed_at) && compare(row, previous) < 0)
   members.set(key, row);
 }
 const comparisons = new Map();
 for (const [id, members] of groups) {
  const sorted = [...members.values()].sort(compare);
  if (new Set(sorted.map(row => row.platform)).size < 2) continue;
  const selected = sorted.slice(0, 5);
  // A busy marketplace must not crowd every other marketplace out of the list.
  if (new Set(selected.map(row => row.platform)).size < 2)
   selected[selected.length - 1] = sorted.find(row => row.platform !== selected[0].platform);
  comparisons.set(id, {selected: selected.sort(compare), cheapest: sorted[0], members});
 }
 return records.map(row => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
  const {same_product_offers, cheapest_platform, gap_vnd, ...deal} = row;
  const comparison = eligible(row, now) && comparisons.get(row.canonical_group_id);
  // A superseded quote must not acquire a gap against a newer price list.
  if (!comparison || comparison.members.get(JSON.stringify([row.platform, String(row.item_id)])) !== row) return deal;
  return {...deal, same_product_offers: comparison.selected.map(offer),
   cheapest_platform: comparison.cheapest.platform,
   gap_vnd: finalPrice(row) - finalPrice(comparison.cheapest)};
 });
}
