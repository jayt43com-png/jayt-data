import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {canonicalSkuKey} from './sku-key-canonical.mjs';
import {tagObservation} from './price-observation-source-tag.mjs';
import {sourceTime} from './data-window.mjs';

const DAY = 86400000, VN_OFFSET = 7 * 3600000;
const text = value => typeof value === 'string' && value.trim().length > 0;
const identifier = value => text(value) || Number.isSafeInteger(value) && value >= 0;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const productPaths = {
 'shopee.vn': /^\/product\/\d+\/\d+$/,
 'tiktok.com': /^\/product\/\d+$/,
 'lazada.vn': /^\/products\/-i\d+(?:-s\d+)?\.html$/,
 'tiki.vn': /^\/-p\d+\.html$/,
 'cellphones.com.vn': /^\/.+\.html$/
};

function productUrl(value) {
 const canonical = canonicalSkuKey(value);
 if (!canonical) return null;
 const url = new URL(canonical);
 return productPaths[url.hostname]?.test(url.pathname) ? canonical : null;
}

/** Read-only merge of actual observations; never rewrites source/affiliate URLs.
 * SKU URLs take precedence, then expanded product/source URLs; opaque IDs remain
 * exact when no product URL is available. Affiliate wrappers are never decoded.
 * Platform, variant, seller, source kind and fixture status remain separate.
 * No retention cutoff or missing-day filling: seven days means stored VN days,
 * not a claim that these observations qualify for a current 30-day minimum.
 * days_before is the largest original series; days_after must cover the union.
 */
export function mergePriceHistoryKeys(observations) {
 if (!Array.isArray(observations)) throw new TypeError('HISTORY_ARRAY_REQUIRED');
 const groups = new Map();
 const report = {merged_key_groups: 0, skus_gaining_days: 0, skus_reaching_7d_after_merge: 0,
  skus_losing_days: 0, candidate_points_dropped: 0, invalid_points_dropped: 0, sku_day_changes: []};
 for (const row of observations) {
  if (tagObservation(row) === 'candidate') { report.candidate_points_dropped++; continue; }
  const sku = row?.sku ?? row?.item_id;
  const at = typeof row?.observed_at === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(row.observed_at) ?
   sourceTime(row.observed_at) : NaN;
  if (!identifier(sku) || !text(row?.platform) || !text(row?.source) || !Number.isFinite(at) ||
   !Number.isSafeInteger(row?.price_vnd) || row.price_vnd <= 0 || row.conflicted ||
   ['variant_key', 'seller_key', 'source_kind'].some(field => row[field] != null && !text(row[field]))) {
   report.invalid_points_dropped++;
   continue;
  }
  const rawUrl = [sku, row.product_url, row.source_url].find(value => productUrl(value));
  const canonical = rawUrl === undefined ? String(sku) : productUrl(rawUrl);
  const key = JSON.stringify([row.platform, canonical, row.variant_key ?? null, row.seller_key ?? null,
   row.source_kind ?? row.source, row.fixtureOnly === true]);
  if (!groups.has(key)) groups.set(key, {platform: row.platform, sku: canonical, originals: new Map(), days: new Map()});
  const group = groups.get(key), original = JSON.stringify([String(sku), rawUrl ?? null]);
  const day = Math.floor((at + VN_OFFSET) / DAY);
  if (!group.originals.has(original)) group.originals.set(original, new Set());
  group.originals.get(original).add(day);
  const previous = group.days.get(day), tie = JSON.stringify(row);
  if (!previous || at > previous.at || at === previous.at && tie > previous.tie) {
   const kept = {...row};
   if (Object.hasOwn(row, 'sku')) kept.sku = canonical;
   if (Object.hasOwn(row, 'item_id')) kept.item_id = canonical;
   group.days.set(day, {at, tie, row: kept});
  }
 }
 const kept = [];
 for (const [, group] of [...groups].sort(([a], [b]) => compare(a, b))) {
  let before = 0;
  for (const days of group.originals.values()) before = Math.max(before, days.size);
  const after = group.days.size;
  if (group.originals.size > 1) {
   report.merged_key_groups++;
   report.sku_day_changes.push({platform: group.platform, sku: group.sku,
    keys_before: group.originals.size, days_before: before, days_after: after});
  }
  if (after > before) report.skus_gaining_days++;
  if (before < 7 && after >= 7) report.skus_reaching_7d_after_merge++;
  if (after < before) report.skus_losing_days++;
  kept.push(...[...group.days].sort(([a], [b]) => a - b).map(([, entry]) => entry.row));
 }
 return {kept, report};
}

// Standalone caller, deliberately read-only; workflow wiring is a separate item.
export async function scanPriceHistoryKeys({directory = new URL('../state/price-history/', import.meta.url)} = {}) {
 const dir = directory instanceof URL ? fileURLToPath(directory) : directory;
 const files = (await readdir(dir)).filter(file => /^[a-z][a-z0-9_-]*\.jsonl$/.test(file)).sort();
 const observations = [];
 for (const file of files) {
  for (const line of (await readFile(join(dir, file), 'utf8')).split(/\r?\n/)) {
   if (line.trim()) observations.push(JSON.parse(line));
  }
 }
 const {kept, report} = mergePriceHistoryKeys(observations);
 return {files_scanned: files.length, observations_before: observations.length,
  observations_after: kept.length, ...report};
}

// node lib/price-history-key-merge.mjs [directory]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 if (process.argv.length > 3) throw new TypeError('USAGE: node lib/price-history-key-merge.mjs [directory]');
 const {sku_day_changes, ...report} = await scanPriceHistoryKeys({directory: process.argv[2]});
 console.log(JSON.stringify(report));
}
