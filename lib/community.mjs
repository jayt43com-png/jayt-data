import {trafficDay} from './traffic.mjs';

export const COMMUNITY_WRITE = 'INSERT INTO community_events (coupon_id, type, observed_at) VALUES (?, ?, ?)';
export const COMMUNITY_READ = `SELECT coupon_id, type, substr(datetime(observed_at, '+7 hours'), 1, 10) AS day, COUNT(*) AS total
 FROM community_events WHERE observed_at > ? AND observed_at <= ? GROUP BY coupon_id, type, day LIMIT 100001`;
export async function readCommunity(query, {now = Date.now()} = {}) {
 const cutoff = new Date(now - 86400000).toISOString(), as_of = new Date(now).toISOString();
 await query('DELETE FROM community_events WHERE observed_at <= ?', [cutoff]);
 const result = await query(COMMUNITY_READ, [cutoff, as_of]);
 if (!Array.isArray(result?.results) || result.results.length > 100000) throw Error('COMMUNITY_READ_HELD');
 return {rows: result.results, as_of};
}

// Count actions, never infer unique people. Ambiguous code identities stay hidden.
export function communityForSnapshot(snapshot, input, threshold, {now = Date.now()} = {}) {
 if (!Number.isSafeInteger(threshold) || threshold < 1 || !Array.isArray(input?.rows) || input.rows.length > 100000 ||
  input.as_of !== new Date(now).toISOString()) return undefined;
 const coupons = snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items)
  .filter(item => item.status === 'AVAILABLE' && item.code);
 const codes = new Map();
 for (const item of coupons) codes.set(item.code, new Set([...(codes.get(item.code) ?? []), item.id]));
 const totals = new Map(), seen = new Set();
 for (const row of input.rows) {
  if (!row || Object.keys(row).some(key => !['coupon_id', 'type', 'day', 'total'].includes(key)) ||
   !['copy_code', 'go'].includes(row.type) || !Number.isSafeInteger(row.total) || row.total <= 0 ||
   ![trafficDay(now), trafficDay(now - 86400000)].includes(row.day)) return undefined;
  const key = JSON.stringify([row.coupon_id, row.type, row.day]);
  if (seen.has(key)) return undefined;
  seen.add(key);
  // Today's caption must not count yesterday's actions, even inside the 24h window.
  if (row.type !== 'copy_code' || row.day !== trafficDay(now)) continue;
  const item = coupons.find(item => item.id === row.coupon_id);
  if (!item || codes.get(item.code).size !== 1) continue;
  const count = (totals.get(item.code) ?? 0) + row.total;
  if (!Number.isSafeInteger(count)) return undefined;
  totals.set(item.code, count);
 }
 const entries = [...totals].filter(([, count]) => count >= threshold)
  .map(([code, copies_24h]) => [code, {copies_24h, as_of: input.as_of}]);
 return entries.length ? Object.fromEntries(entries) : undefined;
}
