// Read-only I4 audit. Usage: node scripts/best-hours-audit.mjs [--snapshot file] [--history directory] [--catalog file]
// Snapshot best_hours is keyed by category/platform, not by individual SKU.
import {readFile, readdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {BEST_HOURS_RULES} from '../lib/best-hours.mjs';

const DAY = 86400000, OFFSET = 7 * 3600000;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const median = values => {
 const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const gap = (inside, outside) => inside.length && outside.length ? (1 - median(inside) / median(outside)) * 100 : null;
const weakGap = value => value === null || value + 1e-10 < BEST_HOURS_RULES.minGapPct;
const itemKey = (platform, id) => {
 const value = String(id), prefix = platform + ':';
 return JSON.stringify([platform, value.startsWith(prefix) ? value.slice(prefix.length) : value]);
};

function historyPoints(snapshot, points, now, catalog) {
 const categories = new Map(), seen = new Map();
 const catalogCategories = new Map(catalog.filter(row => row?.id != null && typeof row.category === 'string')
  .map(row => [String(row.id), row.category.trim()]));
 const items = [...(snapshot.productDetails ?? []), ...(snapshot.shelves ?? []).flatMap(shelf => shelf.items ?? [])];
 for (const item of items) {
  if (!text(item?.category) && !text(item?.category_id)) continue;
  const category = (item.category ?? item.category_id).trim();
  if (item.platform) categories.set(itemKey(item.platform, item.itemId ?? item.item_id ?? item.id), category);
  for (const row of item.platform_prices ?? []) categories.set(itemKey(row.platform, row.itemId), category);
 }
 for (const point of points) {
  const at = Date.parse(point?.observed_at);
  if (!text(point?.item_id) || !text(point.platform) || !text(point.source) || point.fixtureOnly === true || point.conflicted === true ||
   !Number.isSafeInteger(point.price_vnd) || point.price_vnd <= 0 || !Number.isFinite(at) || at > now) continue;
  const bare = String(point.item_id).split(':').slice(1).join(':');
  const category = point.category ?? catalogCategories.get(point.item_id) ?? catalogCategories.get(bare) ??
   categories.get(itemKey(point.platform, point.item_id));
  if (!text(category) || /[<>]|https?:\/\//i.test(category)) continue;
  const identity = JSON.stringify([itemKey(point.platform, point.item_id), point.variant_key ?? null, point.seller_key ?? null, point.source]);
  const key = JSON.stringify([identity, at]), previous = seen.get(key);
  // Replayed captures are one observation; contradictory captures supply no evidence.
  if (seen.has(key) && (previous === null || previous.price_vnd !== point.price_vnd || previous.category !== category.trim())) seen.set(key, null);
  else seen.set(key, {...point, category: category.trim(), identity, at});
 }
 return [...seen.values()].filter(Boolean);
}

export function auditBestHours(snapshot, points, {now = Date.parse(snapshot.generatedAt), catalog = []} = {}) {
 if (!Number.isFinite(now)) throw new Error('INVALID_GENERATED_AT');
 const valid = historyPoints(snapshot, points, now, catalog), byItem = new Map(), groups = new Map();
 let first = null;
 for (const point of valid) {
  first = first === null ? point.at : Math.min(first, point.at);
  if (!byItem.has(point.identity)) byItem.set(point.identity, []);
  byItem.get(point.identity).push(point);
  const key = JSON.stringify([point.category, point.platform]);
  if (!groups.has(key)) groups.set(key, {first: point.at, rows: []});
  groups.get(key).first = Math.min(groups.get(key).first, point.at);
 }
 // Normalize each SKU/source/variant separately, as the producer does per SKU.
 for (const list of byItem.values()) {
  if (list.length < 2) continue;
  const baseline = median(list.map(point => point.price_vnd));
  for (const point of list) {
   const date = new Date(point.at + OFFSET);
   groups.get(JSON.stringify([point.category, point.platform])).rows.push({hour: date.getUTCHours(),
    weekday: (date.getUTCDay() + 6) % 7, ratio: point.price_vnd / baseline});
  }
 }
 const expectedEligible = first === null ? null : new Date(first + BEST_HOURS_RULES.minDays * DAY).toISOString();
 const status = snapshot.best_hours_status, statusErrors = [];
 if (status !== undefined && (!object(status) || (expectedEligible === null ? status.eligible_from !== null :
  !text(status.eligible_from) || Date.parse(status.eligible_from) !== Date.parse(expectedEligible)))) statusErrors.push('ELIGIBLE_FROM_MISMATCH');
 const report = {items_with_best_hours: 0, violating_items: 0, history_points_read: points.length, history_points: valid.length,
  expected_eligible_from: expectedEligible, errorCounts: Object.fromEntries(['HISTORY_LT_30_DAYS', 'OBSERVATIONS_LT_20',
   'GAP_LT_5_PCT', 'MISSING_STATUS', 'ELIGIBLE_FROM_MISMATCH', 'STATUS_NOT_READY', 'INVALID_CLAIM'].map(code => [code, 0])), statusErrors, items: []};
 if (snapshot.best_hours !== undefined && !object(snapshot.best_hours)) throw new Error('INVALID_BEST_HOURS');
 for (const [category, platforms] of Object.entries(snapshot.best_hours ?? {})) {
  if (!object(platforms)) throw new Error('INVALID_BEST_HOURS_PLATFORM_GROUP');
  for (const [platform, claim] of Object.entries(platforms)) {
   const codes = [], group = groups.get(JSON.stringify([category, platform]));
   const historyDays = group ? Math.floor((now - group.first) / DAY) : 0, rows = group?.rows ?? [];
   const hours = claim?.hours, shape = object(claim) && Array.isArray(hours) && hours.length > 0 &&
    new Set(hours).size === hours.length && hours.every(hour => Number.isInteger(hour) && hour >= 0 && hour < 24) &&
    (claim.day_of_week === null || Number.isInteger(claim.day_of_week) && claim.day_of_week >= 0 && claim.day_of_week < 7);
   const inside = shape ? rows.filter(row => hours.includes(row.hour)) : [], outside = shape ? rows.filter(row => !hours.includes(row.hour)) : [];
   const actualGap = gap(inside.map(row => row.ratio), outside.map(row => row.ratio));
   if (!shape) codes.push('INVALID_CLAIM');
   if (historyDays < BEST_HOURS_RULES.minDays) codes.push('HISTORY_LT_30_DAYS');
   if (!shape || inside.length < BEST_HOURS_RULES.minObservations || hours.some(hour => rows.filter(row => row.hour === hour).length < BEST_HOURS_RULES.minObservations) ||
    !Number.isInteger(claim.n) || claim.n < BEST_HOURS_RULES.minObservations) codes.push('OBSERVATIONS_LT_20');
   if (weakGap(actualGap) || !Number.isFinite(claim?.median_gap_pct) || claim.median_gap_pct < BEST_HOURS_RULES.minGapPct ||
    shape && hours.some(hour => weakGap(gap(rows.filter(row => row.hour === hour).map(row => row.ratio), rows.filter(row => row.hour !== hour).map(row => row.ratio))))) codes.push('GAP_LT_5_PCT');
   if (shape && claim.day_of_week !== null) {
    const day = inside.filter(row => row.weekday === claim.day_of_week), rest = inside.filter(row => row.weekday !== claim.day_of_week);
    if (day.length < BEST_HOURS_RULES.minObservations && !codes.includes('OBSERVATIONS_LT_20')) codes.push('OBSERVATIONS_LT_20');
    if (weakGap(gap(day.map(row => row.ratio), rest.map(row => row.ratio))) && !codes.includes('GAP_LT_5_PCT')) codes.push('GAP_LT_5_PCT');
   }
   if (!object(status)) codes.push('MISSING_STATUS');
   else {
    if (status.ready !== true || !Number.isInteger(status.history_days) || status.history_days < BEST_HOURS_RULES.minDays) codes.push('STATUS_NOT_READY');
    codes.push(...statusErrors);
   }
   report.items_with_best_hours++;
   if (codes.length) report.violating_items++;
   for (const code of codes) report.errorCounts[code] = (report.errorCounts[code] ?? 0) + 1;
   report.items.push({category, platform, history_days: historyDays, observations: inside.length, median_gap_pct: actualGap, codes});
  }
 }
 return report;
}

export async function runBestHoursAudit({snapshotFile = 'state/site-snapshot.json', historyDir = 'state/price-history',
 catalogFile = 'state/cloud/snapshot-input.json'} = {}) {
 const snapshot = JSON.parse(await readFile(snapshotFile, 'utf8')), points = [], fileErrors = [];
 let catalog = [];
 try {
  const input = JSON.parse(await readFile(catalogFile, 'utf8'));
  catalog = input.catalog?.records ?? input.catalog?.items ?? (Array.isArray(input.catalog) ? input.catalog : []);
 } catch { /* Match the producer: an absent catalog supplies no categories. */ }
 const files = (await readdir(historyDir)).filter(name => /^[a-z][a-z0-9_-]*\.jsonl$/.test(name)).sort();
 for (const name of files) {
  let lineNumber = 0;
  for await (const line of createInterface({input: createReadStream(join(historyDir, name), {encoding: 'utf8'}), crlfDelay: Infinity})) {
   lineNumber++;
   if (!line.trim()) continue;
   try { points.push(JSON.parse(line)); }
   catch { fileErrors.push({file: name, line: lineNumber, code: 'INVALID_JSONL'}); }
  }
 }
 return {...auditBestHours(snapshot, points, {catalog}), fileErrors};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const options = {};
  for (let i = 2; i < process.argv.length; i += 2) {
   const key = {'--snapshot': 'snapshotFile', '--history': 'historyDir', '--catalog': 'catalogFile'}[process.argv[i]];
   if (!key || !process.argv[i + 1]) throw new Error('Usage: --snapshot file --history directory --catalog file');
   options[key] = process.argv[i + 1];
  }
  const report = await runBestHoursAudit(options);
  console.log(JSON.stringify(report, null, 2));
  if (report.violating_items || report.statusErrors.length || report.fileErrors.length) process.exitCode = 1;
 } catch (error) {
  console.error('BEST_HOURS_AUDIT_FAILED: ' + error.message);
  process.exitCode = 1;
 }
}
