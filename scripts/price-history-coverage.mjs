import {createReadStream} from 'node:fs';
import {mkdir, readdir, rename, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {dedupePriceObservations} from '../lib/price-observation-dedupe.mjs';

const DAY = 86400000, OFFSET = 7 * 3600000;
const MARKETPLACES = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
const marketplace = value => value === 'tiktok' ? 'tiktokshop' : value;
const text = value => typeof value === 'string' && value.trim().length > 0;
const vnDay = at => new Date(at + OFFSET).toISOString().slice(0, 10);

function identity(point) {
 const platform = marketplace(point?.platform ?? point?.merchant);
 if (!MARKETPLACES.includes(platform) || point.merchant != null && marketplace(point.merchant) !== platform) return null;
 const ids = [point.item_id, point.product_id, point.id].filter(value => value != null).map(value => {
  if (Number.isSafeInteger(value) && value >= 0) value = String(value);
  if (!text(value)) return null;
  for (const prefix of [platform + ':', (point.platform ?? point.merchant) + ':',
   ...({tiki: ['tiki.vn:'], cellphones: ['cellphones.com.vn:']}[platform] ?? [])]) {
   if (value.startsWith(prefix)) return value.slice(prefix.length);
  }
  return value;
 });
 return ids.length && ids.every(id => text(id) && id === ids[0]) ? {platform, sku: ids[0]} : null;
}

function collect(observations, point, now, filePlatform) {
 const key = identity(point), at = typeof point?.observed_at === 'string' ? Date.parse(point.observed_at) : NaN;
 if (!key || filePlatform && filePlatform !== key.platform || !Number.isFinite(at) || at > now ||
  point.fixtureOnly === true || point.conflicted || !text(point.source) || !text(point.source_kind) ||
  !Number.isSafeInteger(point.price_vnd) || point.price_vnd <= 0 ||
  /(?:offline-fixture|fixture-only|TESTONLY)/i.test(JSON.stringify([point.source_url, point.product_url, point.item_id, point.id]))) return;
 try {
  const url = new URL(point.source_url);
  if (url.protocol !== 'https:' || url.username || url.password) return;
 } catch { return; }
 // Validate provenance before compaction: a bad replay must not erase a good row.
 observations.push({...point, ...key, price: point.price_vnd});
}

function summarize(observations, now) {
 const items = new Map();
 for (const point of dedupePriceObservations(observations).rows) {
  const {platform, sku} = point, id = JSON.stringify([platform, sku]);
  if (!items.has(id)) items.set(id, {platform, sku, days: new Set()});
  const at = Date.parse(point.observed_at);
  // Match the store's rolling window (exclusive lower bound), without filling gaps.
  if (at > now - 30 * DAY) items.get(id).days.add(vnDay(at));
 }
 const per_marketplace = Object.fromEntries(MARKETPLACES.map(platform => [platform,
  {sku_total: 0, sku_ge_7d: 0, sku_ge_30d: 0, earliest_eligible_date: null}]));
 const gaps = [];
 for (const {platform, sku, days} of items.values()) {
  const stats = per_marketplace[platform], ordered = [...days].sort();
  stats.sku_total++;
  if (days.size >= 7) {
   stats.sku_ge_7d++;
   // Actual seventh observed VN day, never a forecast based on missing days.
   if (stats.earliest_eligible_date === null || ordered[6] < stats.earliest_eligible_date)
    stats.earliest_eligible_date = ordered[6];
  }
  if (days.size >= 30) stats.sku_ge_30d++;
  else gaps.push({marketplace: platform, sku, observed_days: days.size,
   missing_days_7d: Math.max(0, 7 - days.size), missing_days_30d: 30 - days.size});
 }
 gaps.sort((a, b) => b.missing_days_30d - a.missing_days_30d ||
  a.marketplace.localeCompare(b.marketplace) || a.sku.localeCompare(b.sku));
 return {generated_at: new Date(now).toISOString(), per_marketplace, top_gaps: gaps.slice(0, 20)};
}

export function buildPriceHistoryCoverage(points, {now = Date.now()} = {}) {
 if (!Number.isFinite(now)) throw new TypeError('PRICE_HISTORY_COVERAGE_TIME_INVALID');
 const observations = [];
 for (const point of points) collect(observations, point, now);
 return summarize(observations, now);
}

export async function runPriceHistoryCoverage({directory = 'state/price-history',
 outFile = 'state/out/price-history-coverage.json', now = Date.now(), dryRun = false} = {}) {
 if (!Number.isFinite(now)) throw new TypeError('PRICE_HISTORY_COVERAGE_TIME_INVALID');
 const observations = [];
 let files;
 try { files = await readdir(directory); }
 catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
 for (const file of files.sort()) {
  const match = /^(shopee|lazada|tiki|cellphones|tiktokshop|tiktok)\.jsonl$/.exec(file);
  if (!match) continue;
  const lines = createInterface({input: createReadStream(join(directory, file)), crlfDelay: Infinity});
  for await (const line of lines) {
   if (!line.trim()) continue;
   let point;
   try { point = JSON.parse(line); } catch { continue; } // A torn line is not an observation.
   collect(observations, point, now, marketplace(match[1]));
  }
 }
 const report = summarize(observations, now);
 if (!dryRun) {
  await mkdir(dirname(outFile), {recursive: true});
  await writeFile(outFile + '.tmp', JSON.stringify(report, null, 1) + '\n');
  await rename(outFile + '.tmp', outFile);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 if (process.argv.slice(2).some(arg => arg !== '--dry-run')) throw new Error('Usage: node scripts/price-history-coverage.mjs [--dry-run]');
 const report = await runPriceHistoryCoverage({dryRun: process.argv.includes('--dry-run')});
 console.log(JSON.stringify({generated_at: report.generated_at, per_marketplace: report.per_marketplace}));
}
