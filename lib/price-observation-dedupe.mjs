const DAY = 86400000, VN_OFFSET = 7 * 3600000;
const text = value => typeof value === 'string' && value.trim().length > 0;

function observationTime(value) {
 // Require an explicit zone: a machine's local timezone must not change VN days.
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
 const [year, month, day] = value.slice(0, 10).split('-').map(Number);
 const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
 const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
 return day >= 1 && day <= (days[month - 1] ?? 0) ? Date.parse(value) : NaN;
}

/** Read-only daily compaction; removed includes invalid rows, explained per platform.
 * Keep the latest timestamp for (platform, SKU, VN day, price); ties keep the
 * last input row. Preserve each surviving row and its metadata without mutation.
 */
export function dedupePriceObservations(rows) {
 if (!Array.isArray(rows)) throw new TypeError('PRICE_OBSERVATIONS_ARRAY_REQUIRED');
 const selected = new Map(), platforms = new Map();
 for (const [index, row] of rows.entries()) {
  const platform = text(row?.platform) ? row.platform : '(missing)';
  if (!platforms.has(platform)) platforms.set(platform, {before: 0, after: 0, removed: 0, reasons: {}});
  const stats = platforms.get(platform);
  stats.before++;
  const at = observationTime(row?.observed_at);
  const validSku = text(row?.sku) || Number.isSafeInteger(row?.sku) && row.sku >= 0;
  const reason = !text(row?.platform) ? 'missing_platform' : !validSku ? 'missing_sku' :
   row?.observed_at == null || row.observed_at === '' ? 'missing_observed_at' :
   !Number.isFinite(at) ? 'invalid_observed_at' :
   !Number.isSafeInteger(row?.price) || row.price <= 0 ? 'invalid_price' : null;
  if (reason) {
   stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
   continue;
  }
  const key = JSON.stringify([platform, String(row.sku), Math.floor((at + VN_OFFSET) / DAY), row.price]);
  const previous = selected.get(key);
  if (previous) stats.reasons.duplicate = (stats.reasons.duplicate ?? 0) + 1;
  if (!previous || at >= previous.at) selected.set(key, {row, at, index});
 }
 const kept = [...selected.values()].sort((a, b) => a.index - b.index).map(entry => entry.row);
 for (const row of kept) platforms.get(row.platform).after++;
 for (const stats of platforms.values()) stats.removed = stats.before - stats.after;
 return {rows: kept, removed: rows.length - kept.length, by_platform: Object.fromEntries(platforms)};
}
