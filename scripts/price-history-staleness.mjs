import {createReadStream} from 'node:fs';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

const HOUR = 3600000, FRESH = 48 * HOUR, WEEK = 7 * 24 * HOUR;
const MARKETPLACES = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
const marketplace = value => value === 'tiktok' ? 'tiktokshop' : value;
const text = value => typeof value === 'string' && value.trim().length > 0;

function identity(point) {
 const platform = marketplace(point?.platform ?? point?.merchant);
 if (!MARKETPLACES.includes(platform) || point.merchant != null && marketplace(point.merchant) !== platform) return null;
 const ids = [point.item_id, point.product_id, point.id].filter(value => value != null).map(value => {
  if (Number.isSafeInteger(value) && value >= 0) value = String(value);
  if (!text(value)) return null;
  for (const prefix of [platform + ':', (point.platform ?? point.merchant) + ':',
   ...(platform === 'tiktokshop' ? ['tiktok:', 'tiktokshop:'] : []),
   ...({tiki: ['tiki.vn:'], cellphones: ['cellphones.com.vn:']}[platform] ?? [])]) {
   if (value.startsWith(prefix)) return value.slice(prefix.length);
  }
  return value;
 });
 return ids.length && ids.every(id => text(id) && id === ids[0]) ? {platform, sku: ids[0]} : null;
}

function collect(items, point, now, filePlatform) {
 const key = identity(point), at = typeof point?.observed_at === 'string' ? Date.parse(point.observed_at) : NaN;
 if (!key || filePlatform && filePlatform !== key.platform || !Number.isFinite(at) || at > now ||
  point.fixtureOnly === true || point.conflicted || !text(point.source) || !text(point.source_kind) ||
  !Number.isSafeInteger(point.price_vnd) || point.price_vnd <= 0 ||
  /(?:offline-fixture|fixture-only|TESTONLY)/i.test(JSON.stringify([point.source_url, point.product_url, point.item_id, point.id]))) return false;
 try {
  const url = new URL(point.source_url);
  if (url.protocol !== 'https:' || url.username || url.password) return false;
 } catch { return false; }
 const id = JSON.stringify([key.platform, key.sku]);
 if (!items.has(id) || at > items.get(id).at) items.set(id, {...key, at});
 return true;
}

function summarize(items, now, rejectedRows) {
 const per_marketplace = Object.fromEntries(MARKETPLACES.map(platform => [platform,
  {sku_total: 0, sku_le_48h: 0, sku_gt_48h: 0, sku_gt_7d: 0, status: 'NO_DATA'}]));
 const oldest = [];
 for (const {platform, sku, at} of items.values()) {
  const stats = per_marketplace[platform], age = now - at;
  stats.sku_total++;
  if (age > FRESH) stats.sku_gt_48h++;
  else stats.sku_le_48h++;
  if (age > WEEK) stats.sku_gt_7d++;
  oldest.push({platform, sku, observed_at: new Date(at).toISOString(), age_hours: age / HOUR});
 }
 for (const stats of Object.values(per_marketplace)) {
  if (stats.sku_total) stats.status = stats.sku_gt_48h * 2 > stats.sku_total ? 'STALE' : 'OK';
 }
 oldest.sort((a, b) => b.age_hours - a.age_hours || a.platform.localeCompare(b.platform) || a.sku.localeCompare(b.sku));
 return {generated_at: new Date(now).toISOString(), oldest: oldest.slice(0, 10),
  as_of: new Date(now).toISOString(), per_marketplace, oldest_skus: oldest.slice(0, 10),
  rejected_rows: rejectedRows, ok: !Object.values(per_marketplace).some(stats => stats.status === 'STALE')};
}

export function buildPriceHistoryStaleness(points, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw new TypeError('PRICE_HISTORY_STALENESS_TIME_INVALID');
 const items = new Map();
 let rejectedRows = 0;
 for (const point of points) if (!collect(items, point, now)) rejectedRows++;
 return summarize(items, now, rejectedRows);
}

// Read-only: stream the complete retained history, including points older than 30 days.
export async function runPriceHistoryStaleness({directory = 'state/price-history', now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw new TypeError('PRICE_HISTORY_STALENESS_TIME_INVALID');
 const items = new Map();
 let files, rejectedRows = 0;
 try { files = await readdir(directory); }
 catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
 for (const file of files.sort()) {
  const match = /^(shopee|lazada|tiki|cellphones|tiktokshop|tiktok)\.jsonl$/.exec(file);
  if (!match) continue;
  const input = createReadStream(join(directory, file));
  const lines = createInterface({input, crlfDelay: Infinity});
  try {
   for await (const line of lines) {
    if (!line.trim()) continue;
    let point;
    try { point = JSON.parse(line); } catch { rejectedRows++; continue; }
    if (!collect(items, point, now, marketplace(match[1]))) rejectedRows++;
   }
  } finally { lines.close(); input.destroy(); }
 }
 return summarize(items, now, rejectedRows);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!['--directory', '--now'].includes(flag) || !value || value.startsWith('--') || seen.has(flag))
    throw new Error('Usage: node scripts/price-history-staleness.mjs [--directory path] [--now ISO-date]');
   seen.add(flag);
   if (flag === '--directory') options.directory = value;
   else options.now = Date.parse(value);
  }
  const report = await runPriceHistoryStaleness(options);
  console.log('as_of:', report.as_of, 'rejected_rows:', report.rejected_rows);
  console.table(Object.entries(report.per_marketplace).map(([platform, stats]) => ({platform, ...stats})));
  console.log('10 oldest SKUs');
  console.table(report.oldest_skus);
  if (!report.ok) { console.error('PRICE_HISTORY_STALE: more than 50% older than 48h in at least one marketplace'); process.exitCode = 1; }
 } catch (error) {
  console.error(error.message);
  process.exitCode = 2;
 }
}
