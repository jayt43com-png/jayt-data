import {canonicalIdentity, matchCanonicalProducts} from './canonical-matcher.mjs';
import {platformKey} from './fair-ranking.mjs';
import {observedPrice} from './list-price-evidence.mjs';
import {sourceTime} from './data-window.mjs';

const TTL = 72 * 3600000;
const platforms = new Set(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']);
const peerPlatforms = new Set([...platforms, 'hoanghamobile']);
const peerKey = row => {
 if (!row || typeof row !== 'object') return null;
 const base = platformKey(row);
 if (base && peerPlatforms.has(base)) return base;
 const raw = String(row?.platform ?? '').trim().toLowerCase();
 if (peerPlatforms.has(raw)) return raw;
 if (/hoanghamobile\.com/i.test(String(row?.domain ?? row?.source ?? row?.source_url ?? row?.sourceUrl ?? ''))) return 'hoanghamobile';
 return null;
};
const median = values => {
 const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
// Monday-based Vietnamese calendar week, including the year at week boundaries.
export function leadWeek(now) {
 const day = new Date(now + 7 * 3600000);
 day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
 return day.toISOString().slice(0, 10);
}

export function platformLeadByCategory(records = [], {now = Date.now(), allowFixtures = false} = {}) {
 const latest = new Map();
 for (const row of records) {
  const pk = peerKey(row);
  if (!row || row.id == null || !pk) continue;
  const key = JSON.stringify([pk, row.id]), old = latest.get(key);
  const clock = sourceTime(row.observed_at ?? row.observedAt);
  const updated = [row.source_updated_at, row.sourceUpdatedAt, row.priceSource?.observed_at, row.priceSource?.source_updated_at]
   .filter(value => value != null).map(sourceTime);
  // An invalid latest observation must not revive an older cheap listing.
  if (!old || !Number.isFinite(clock) || clock > sourceTime(old.row.observed_at ?? old.row.observedAt))
   latest.set(key, {row, conflict: false, updated});
  // Conflicting prices at one instant cannot establish a real comparison pair.
  else if (clock === sourceTime(old.row.observed_at ?? old.row.observedAt) && observedPrice(row) !== observedPrice(old.row))
   old.conflict = true;
  else if (clock === sourceTime(old.row.observed_at ?? old.row.observedAt)) old.updated.push(...updated);
 }
 const checked = new Map();
 const valid = [...latest.values()].filter(entry => !entry.conflict).filter(({row, updated}) => {
  const clock = sourceTime(row.observed_at ?? row.observedAt), expiry = row.expires_at ?? row.expiresAt;
  checked.set(row, Math.min(clock, ...updated));
  const source = row.source ?? row.source_url ?? row.sourceUrl;
  return typeof source === 'string' && source.trim() && (source !== 'fixture' || allowFixtures) &&
   (!row.fixtureOnly || allowFixtures) && !row.historical && observedPrice(row) !== null &&
   clock <= now && now - clock <= TTL && (expiry == null || sourceTime(expiry) > now) &&
   updated.every(time => time <= clock && now - time <= TTL) &&
   row.stock !== 0 && row.in_stock !== false && row.has_inventory !== false &&
   (!row.status || ['AVAILABLE', 'PUBLISHED', 'READY_OFFLINE'].includes(row.status)) &&
   typeof row.category === 'string' && row.category.trim() && !/[<>]|https?:\/\//i.test(row.category) && canonicalIdentity(row).key;
 }).map(entry => entry.row);
 const categories = new Map();
 for (const group of matchCanonicalProducts(valid)) {
  const names = new Set(group.records.map(row => row.category.trim()));
  if (names.size !== 1) continue;
  const category = [...names][0], offers = new Map();
  for (const row of group.records) {
   const platform = peerKey(row), old = offers.get(platform);
   if (!platform) continue;
   if (!old || observedPrice(row) < observedPrice(old)) offers.set(platform, row);
  }
  if (offers.size < 2) continue;
  if (!categories.has(category)) categories.set(category, new Map());
  for (const [platform, row] of offers) {
   const peers = [...offers].filter(([key]) => key !== platform).map(([, peer]) => peer);
   const other = peers.sort((a, b) => observedPrice(a) - observedPrice(b))[0];
   const candidates = categories.get(category);
   if (!candidates.has(platform)) candidates.set(platform, []);
   // Each canonical product contributes once per platform, versus its cheapest rival.
   candidates.get(platform).push({gap: observedPrice(other) - observedPrice(row),
    checked: Math.min(checked.get(row), checked.get(other))});
  }
 }
 const result = {};
 for (const [category, candidates] of categories) {
  const leaders = [...candidates].filter(([, pairs]) => pairs.length >= 5).map(([platform, pairs]) => ({
   platform, median_gap_vnd: median(pairs.map(pair => pair.gap)), pairs: pairs.length,
   as_of: new Date(Math.min(...pairs.map(pair => pair.checked))).toISOString()
  })).filter(entry => entry.median_gap_vnd > 0).sort((a, b) => b.median_gap_vnd - a.median_gap_vnd);
  // Equal evidence cannot justify naming an arbitrary platform as the leader; leader must also be one of the 5 published platforms.
  if (leaders.length && platforms.has(leaders[0].platform) && (leaders.length === 1 || leaders[0].median_gap_vnd > leaders[1].median_gap_vnd))
   Object.defineProperty(result, category, {value: leaders[0], enumerable: true});
 }
 return result;
}

export function currentPlatformLeads(entries = {}, {now = Date.now()} = {}) {
 return Object.fromEntries(Object.entries(entries).filter(([, entry]) => entry && platforms.has(entry.platform) &&
  Number.isInteger(entry.pairs) && entry.pairs >= 5 && Number.isFinite(entry.median_gap_vnd) && entry.median_gap_vnd > 0 &&
  sourceTime(entry.as_of) <= now && now - sourceTime(entry.as_of) <= TTL));
}
