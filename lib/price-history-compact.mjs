import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {sourceTime} from './data-window.mjs';

const DAY = 86400000;
const text = value => typeof value === 'string' && value.trim().length > 0;
const validId = value => text(value) || Number.isSafeInteger(value) && value >= 0;

/** Pure, loss-bounded compaction of persisted item_id rows or platform/sku rows.
 * Each platform/SKU/variant/seller keeps its latest capture per local day in the
 * maxDays calendar window ending on its own latest observed day (inclusive).
 * Gaps stay gaps; even an old singleton survives. Equal instants use the larger
 * JSON string as a deterministic tie-break. Rows and their metadata are unchanged.
 * Byte counts measure UTF-8 compact JSON arrays, not the input file's whitespace.
 * dropped counts removed rows; skus_touched counts identities losing any rows.
 * Invalid input throws before returning, so callers cannot overwrite with a
 * silently incomplete history. This module never writes files.
 */
export function compactHistory(observations, {maxDays = 90, tz = 'Asia/Ho_Chi_Minh'} = {}) {
 if (!Array.isArray(observations)) throw new TypeError('HISTORY_ARRAY_REQUIRED');
 if (!Number.isInteger(maxDays) || maxDays < 1 || maxDays > 90) throw new RangeError('HISTORY_MAX_DAYS_1_TO_90');
 const formatter = new Intl.DateTimeFormat('en-CA', {timeZone: tz, calendar: 'iso8601',
  year: 'numeric', month: '2-digit', day: '2-digit'});
 const groups = new Map();
 for (const row of observations) {
  const sku = row?.sku ?? row?.item_id;
  const at = typeof row?.observed_at === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(row.observed_at) ?
   sourceTime(row.observed_at) : NaN;
  if (!validId(sku) || !text(row?.platform) || !text(row?.source) || !Number.isFinite(at))
   throw new TypeError('HISTORY_ID_PLATFORM_SOURCE_TIME_REQUIRED');
  const parts = Object.fromEntries(formatter.formatToParts(at).map(part => [part.type, part.value]));
  const day = Date.parse(`${parts.year}-${parts.month}-${parts.day}T00:00:00Z`) / DAY;
  const key = JSON.stringify([row.platform, String(sku), row.variant_key ?? null, row.seller_key ?? null]);
  if (!groups.has(key)) groups.set(key, {days: new Map(), latest: -Infinity, count: 0});
  const group = groups.get(key), previous = group.days.get(day);
  group.count++;
  group.latest = Math.max(group.latest, day);
  if (!previous || at > previous.at || at === previous.at && JSON.stringify(row) > JSON.stringify(previous.row))
   group.days.set(day, {at, row});
 }
 const kept = [];
 let skus_touched = 0;
 for (const [, group] of [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
  const cutoff = group.latest - maxDays + 1;
  const rows = [...group.days].filter(([day]) => day >= cutoff).sort(([a], [b]) => a - b).map(([, entry]) => entry.row);
  kept.push(...rows);
  if (rows.length < group.count) skus_touched++;
 }
 return {kept, dropped: observations.length - kept.length,
  bytes_before: Buffer.byteLength(JSON.stringify(observations), 'utf8'),
  bytes_after: Buffer.byteLength(JSON.stringify(kept), 'utf8'), skus_touched};
}

// Standalone, read-only measurement: node lib/price-history-compact.mjs <file.jsonl> [...]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const files = process.argv.slice(2);
 if (!files.length) throw new TypeError('USAGE: node lib/price-history-compact.mjs <file.jsonl> [...]');
 const observations = [];
 for (const file of files) {
  for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
   if (line.trim()) observations.push(JSON.parse(line));
  }
 }
 const {kept, ...metrics} = compactHistory(observations);
 console.log(JSON.stringify({observations_before: observations.length, observations_after: kept.length, ...metrics}));
}
