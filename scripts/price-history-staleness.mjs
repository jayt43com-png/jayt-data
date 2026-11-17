import {createReadStream} from 'node:fs';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

const HOUR = 3600000;
const MARKETPLACES = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
const marketplace = value => value === 'tiktok' ? 'tiktokshop' : value;
const text = value => typeof value === 'string' && value.trim().length > 0;

function collect(items, point, now, filePlatform) {
 const platform = marketplace(point?.platform ?? point?.merchant);
 const at = typeof point?.observed_at === 'string' ? Date.parse(point.observed_at) : NaN;
 if (!MARKETPLACES.includes(platform) || filePlatform && filePlatform !== platform ||
  point.merchant != null && marketplace(point.merchant) !== platform ||
  !Number.isFinite(at) || at > now || point.fixtureOnly === true || point.conflicted ||
  !text(point.source) || !text(point.source_kind) || !Number.isSafeInteger(point.price_vnd) || point.price_vnd <= 0 ||
  /(?:offline-fixture|fixture-only|TESTONLY)/i.test(JSON.stringify([point.source_url, point.product_url, point.item_id, point.id]))) return;
 try {
  const url = new URL(point.source_url);
  if (url.protocol !== 'https:' || url.username || url.password) return;
 } catch { return; }
 const prefixes = [platform + ':', (point.platform ?? point.merchant) + ':',
  ...({tiki: ['tiki.vn:'], cellphones: ['cellphones.com.vn:'], tiktokshop: ['tiktok:']}[platform] ?? [])];
 const ids = [point.item_id, point.product_id, point.id].filter(value => value != null).map(value => {
  if (Number.isSafeInteger(value) && value >= 0) value = String(value);
  if (!text(value)) return null;
  const prefix = prefixes.find(prefix => value.startsWith(prefix));
  return prefix ? value.slice(prefix.length) : value;
 });
 if (!ids.length || !ids.every(id => text(id) && id === ids[0])) return;
 const sku = ids[0], key = JSON.stringify([platform, sku]);
 if (!items.has(key) || at > items.get(key).at) items.set(key, {platform, sku, at});
}

function summarize(items, now) {
 const per_marketplace = Object.fromEntries(MARKETPLACES.map(platform => [platform,
  {sku_total: 0, sku_le_48h: 0, sku_gt_48h: 0, sku_gt_7d: 0}]));
 for (const {platform, at} of items.values()) {
  const stats = per_marketplace[platform], age = now - at;
  stats.sku_total++;
  if (age <= 48 * HOUR) stats.sku_le_48h++;
  else stats.sku_gt_48h++;
  if (age > 7 * 24 * HOUR) stats.sku_gt_7d++;
 }
 const oldest = [...items.values()].sort((a, b) => a.at - b.at ||
  a.platform.localeCompare(b.platform) || a.sku.localeCompare(b.sku)).slice(0, 10)
  .map(({platform, sku, at}) => ({platform, sku, observed_at: new Date(at).toISOString(), age_hours: (now - at) / HOUR}));
 return {generated_at: new Date(now).toISOString(), per_marketplace, oldest,
  ok: Object.values(per_marketplace).every(stats => stats.sku_gt_48h * 2 <= stats.sku_total)};
}

function checkTime(now) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime()))
  throw new TypeError('PRICE_HISTORY_STALENESS_TIME_INVALID');
}

export function buildPriceHistoryStaleness(points, {now = Date.now()} = {}) {
 checkTime(now);
 const items = new Map();
 for (const point of points) collect(items, point, now);
 return summarize(items, now);
}

// Read-only: stream the complete retained history, including points older than 30 days.
export async function runPriceHistoryStaleness({directory = 'state/price-history', now = Date.now()} = {}) {
 checkTime(now);
 const items = new Map();
 let files;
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
    try { point = JSON.parse(line); } catch { continue; }
    collect(items, point, now, marketplace(match[1]));
   }
  } finally { lines.close(); input.destroy(); }
 }
 return summarize(items, now);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const options = {}, args = process.argv.slice(2);
 for (let i = 0; i < args.length; i += 2) {
  if (!['--directory', '--now'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--'))
   throw new Error('Usage: node scripts/price-history-staleness.mjs [--directory path] [--now ISO-time]');
  if (args[i] === '--directory') options.directory = args[i + 1];
  else options.now = Date.parse(args[i + 1]);
 }
 const report = await runPriceHistoryStaleness(options);
 console.log('Price history staleness: ' + report.generated_at);
 console.table(Object.entries(report.per_marketplace).map(([platform, stats]) => ({platform, ...stats})));
 console.log('10 oldest SKUs (latest valid observation per SKU):');
 console.table(report.oldest);
 if (!report.ok) { console.error('PRICE_HISTORY_STALE: more than 50% older than 48h in at least one marketplace'); process.exitCode = 1; }
}
