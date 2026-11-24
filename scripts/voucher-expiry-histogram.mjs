import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const HOUR = 3600000;
const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const BUCKETS = ['lt_24h', 'h24_72', 'gt_72h', 'missing_expiry', 'expired'];
const text = value => typeof value === 'string' && value.trim() !== '';
const platformKey = value => value === 'tiktok' ? 'tiktokshop' : value;
const time = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
const money = value => Number.isSafeInteger(value) && value >= 0;
const blank = () => ({total: 0, ...Object.fromEntries(BUCKETS.map(key => [key, 0])),
 checked_over_24h: 0, missing_checked_at: 0, min_spend_over_price: 0, missing_min_spend: 0, missing_price: 0});

// Diagnostic inventory: include expired/held rows instead of filtering them through
// voucherPrecheck. Never infer real expires_at from a shelf's display expiresAt.
export function buildVoucherExpiryHistogram(documents, {now = Date.now()} = {}) {
 if (!Array.isArray(documents) || !Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw Error('VOUCHER_HISTOGRAM_INPUT_INVALID');
 const per_marketplace = Object.fromEntries(PLATFORMS.map(key => [key, {...blank(), status: 'NO_DATA'}]));
 const inventory = new Map(), seenPlatforms = new Set();
 let inputCollections = 0, duplicateRows = 0, rejectedRows = 0, nonCouponItems = 0;
 function collect(rows, shelfPlatform, raw) {
  inputCollections++;
  if (shelfPlatform) seenPlatforms.add(shelfPlatform);
  for (const row of rows) {
   const platform = platformKey(row?.platform ?? row?.merchant ?? shelfPlatform);
   if (PLATFORMS.includes(platform)) seenPlatforms.add(platform);
   // Voucher hubs are navigation items, not coupon codes.
   if (!raw && !text(row?.code)) { nonCouponItems++; continue; }
   let id = row?.voucher_id ?? row?.id;
   if (Number.isSafeInteger(id) && id >= 0) id = String(id);
   if (!row || !PLATFORMS.includes(platform) || shelfPlatform && platform !== shelfPlatform || !text(id)) { rejectedRows++; continue; }
   if (id.startsWith(platform + ':')) id = id.slice(platform.length + 1);
   if (!text(id)) { rejectedRows++; continue; }
   const key = JSON.stringify([platform, id]), previous = inventory.get(key);
   const candidate = {row, platform, raw};
   if (previous) {
    duplicateRows++;
    // Source records outrank their lossy display projection; for equal kinds,
    // use the latest actual check and retain stable input order on a tie.
    if (raw < previous.raw || raw === previous.raw &&
        !(time(row.checked_at) > (Number.isFinite(time(previous.row.checked_at)) ? time(previous.row.checked_at) : -Infinity))) continue;
   }
   inventory.set(key, candidate);
  }
 }
 for (const document of documents) {
  if (!document || typeof document !== 'object') { rejectedRows++; continue; }
  if (document.shelves !== undefined && !Array.isArray(document.shelves)) { rejectedRows++; continue; }
  for (const shelf of document.shelves ?? []) {
   const platform = platformKey(shelf?.id?.startsWith('vouchers-') ? shelf.id.slice(9) : null);
   if (PLATFORMS.includes(platform) && Array.isArray(shelf.items)) collect(shelf.items, platform, false);
  }
  if (Array.isArray(document.couponRecords)) collect(document.couponRecords, null, true);
  if (Array.isArray(document.feeds?.coupons?.records)) collect(document.feeds.coupons.records, null, true);
  // This existing state/out artifact retains source coupon fields, unlike shelves.
  if (document.schema === 'jayt-coupons-optimized-v1' && Array.isArray(document.coupons)) collect(document.coupons, null, true);
 }
 for (const {row, platform} of inventory.values()) {
  const stats = per_marketplace[platform];
  const expiry = time(row.expires_at), checked = time(row.checked_at ?? row.source?.checkedAt);
  // The source adapter explicitly marks far-future placeholder years unknown.
  const unknown = row.expiry_known === false || !Number.isFinite(expiry) || new Date(expiry).getUTCFullYear() >= 2030;
  const remaining = expiry - now;
  const bucket = unknown ? 'missing_expiry' : remaining <= 0 ? 'expired' : remaining < 24 * HOUR ? 'lt_24h' : remaining <= 72 * HOUR ? 'h24_72' : 'gt_72h';
  stats.total++; stats[bucket]++;
  if (!Number.isFinite(checked) || checked > now) stats.missing_checked_at++;
  else if (now - checked > 24 * HOUR) stats.checked_over_24h++;
  const minimum = row.min_spend ?? row.minimum_spend ?? row.classification?.minimum_spend;
  const price = row.price ?? row.price_vnd ?? row.priceVnd;
  if (!money(minimum)) stats.missing_min_spend++;
  if (!money(price)) stats.missing_price++;
  if (money(minimum) && money(price) && minimum > price) stats.min_spend_over_price++;
 }
 const totals = blank();
 for (const [platform, stats] of Object.entries(per_marketplace)) {
  stats.status = stats.total ? 'OK' : seenPlatforms.has(platform) ? 'EMPTY' : 'NO_DATA';
  for (const key of Object.keys(totals)) totals[key] += stats[key];
 }
 return {schema: 'jayt-voucher-expiry-histogram-v1', as_of: new Date(now).toISOString(),
  status: inputCollections ? 'OK' : 'NO_INPUT', per_marketplace, totals,
  input_collections: inputCollections, duplicate_rows: duplicateRows, rejected_rows: rejectedRows, non_coupon_items: nonCouponItems};
}

export async function runVoucherExpiryHistogram({directory = 'state/out', outputFile = join(directory, 'voucher-expiry-histogram.json'), now = Date.now(), dryRun = false} = {}) {
 const documents = [], input_files = [], unreadable_files = [];
 let entries;
 try { entries = await readdir(directory, {withFileTypes: true}); }
 catch (error) { if (error.code !== 'ENOENT') throw error; entries = []; }
 for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
  if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'voucher-expiry-histogram.json' || resolve(directory, entry.name) === resolve(outputFile)) continue;
  let document;
  try { document = JSON.parse(await readFile(join(directory, entry.name), 'utf8')); }
  catch { unreadable_files.push(entry.name); continue; }
  if (document && (document.shelves !== undefined || document.couponRecords !== undefined || document.feeds?.coupons || document.schema === 'jayt-coupons-optimized-v1')) {
   documents.push(document); input_files.push(entry.name);
  }
  // Also accept standalone shelf files named vouchers-<platform>.json.
  else if (/^vouchers-(shopee|tiktokshop|tiktok|lazada|tiki|cellphones)\.json$/.test(entry.name) && Array.isArray(document)) {
   documents.push({shelves: [{id: entry.name.slice(0, -5), items: document}]}); input_files.push(entry.name);
  }
 }
 const report = {...buildVoucherExpiryHistogram(documents, {now}), input_files, unreadable_files};
 if (!dryRun) {
  await mkdir(dirname(outputFile), {recursive: true});
  const content = JSON.stringify(report, null, 1) + '\n';
  let previous;
  try { previous = await readFile(outputFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous !== undefined) {
   let schema;
   try { schema = JSON.parse(previous)?.schema; } catch { /* Refuse to overwrite unrelated input. */ }
   if (schema !== report.schema) throw Error('VOUCHER_HISTOGRAM_OUTPUT_CONFLICT');
  }
  if (previous !== content) await writeFile(outputFile, content);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2), seen = new Set();
  const keys = {'--directory': 'directory', '--output': 'outputFile', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (seen.has(flag)) throw Error('VOUCHER_HISTOGRAM_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--dry-run') { options.dryRun = true; continue; }
   const value = args[++i];
   if (!keys[flag] || !value || value.startsWith('--')) throw Error('VOUCHER_HISTOGRAM_ARGUMENT_INVALID');
   options[keys[flag]] = flag === '--now' ? time(value) : value;
  }
  const report = await runVoucherExpiryHistogram(options);
  console.log(JSON.stringify(report));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
