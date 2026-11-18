import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const HOUR = 3600000;
const SCHEMA = 'jayt-deal-price-age-v1';
function time(value) {
 // Reject dates that Date.parse would silently roll into another day.
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
 const [year, month, day] = value.slice(0, 10).split('-').map(Number);
 const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
 const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
 return day >= 1 && day <= (days[month - 1] ?? 0) ? Date.parse(value) : NaN;
}

// Read the deal shelf only: generation/expiry times never refresh a price.
export function buildDealPriceAgeReport(snapshot, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw Error('DEAL_PRICE_AGE_CLOCK_INVALID');
 if (!Array.isArray(snapshot?.shelves)) throw Error('DEAL_PRICE_AGE_SNAPSHOT_INVALID');
 const platforms = new Map();
 for (const shelf of snapshot.shelves) {
  if (shelf?.id !== 'deals') continue;
  if (!Array.isArray(shelf.items)) throw Error('DEAL_PRICE_AGE_SNAPSHOT_INVALID');
  for (const deal of shelf.items) {
   const name = typeof deal?.platform === 'string' && deal.platform.trim() ? deal.platform.trim().toLowerCase() : 'unknown';
   const platform = name === 'tiktok' ? 'tiktokshop' : name;
   if (!platforms.has(platform)) platforms.set(platform, {platform, total: 0, fresh: 0, stale: 0, missing: 0,
    le_24h: 0, h24_72: 0, gt_72h: 0, oldest_hours: null});
   const stats = platforms.get(platform);
   // An explicit price observation outranks a generic refresh, even if invalid.
   // Snapshot v1 projects the observation time into source.checkedAt.
   const observed = time(deal?.price_observed_at ?? deal?.observed_at ?? deal?.source?.checkedAt);
   stats.total++;
   if (!Number.isFinite(observed) || observed > now) { stats.missing++; continue; }
   const age = (now - observed) / HOUR;
   stats.oldest_hours = stats.oldest_hours === null ? age : Math.max(stats.oldest_hours, age);
   if (age > 72) { stats.stale++; stats.gt_72h++; }
   else {
    stats.fresh++;
    if (age <= 24) stats.le_24h++;
    else stats.h24_72++;
   }
  }
 }
 return {schema: SCHEMA, as_of: new Date(now).toISOString(),
  platforms: [...platforms.values()].sort((a, b) => a.platform.localeCompare(b.platform))};
}

export function summarizeDealPriceAge(report) {
 return 'DEAL_PRICE_AGE ' + report.as_of + ' ' + (report.platforms.map(row =>
  `${row.platform}: total=${row.total} fresh=${row.fresh} stale=${row.stale} missing=${row.missing} <=24h=${row.le_24h} 24-72h=${row.h24_72} >72h=${row.gt_72h} oldest_hours=${row.oldest_hours ?? 'unknown'}`
 ).join('; ') || 'deals=0');
}

export async function runDealPriceAgeReport({snapshotFile = 'state/cloud/site-snapshot.json',
 outputFile = 'state/out/deal-price-age.json', now = Date.now(), dryRun = false} = {}) {
 if (resolve(snapshotFile) === resolve(outputFile)) throw Error('DEAL_PRICE_AGE_OUTPUT_OVERWRITES_SOURCE');
 const snapshot = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, ''));
 const report = buildDealPriceAgeReport(snapshot, {now});
 if (!dryRun) {
  let previous;
  try { previous = await readFile(outputFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous !== undefined) {
   let schema;
   try { schema = JSON.parse(previous)?.schema; } catch { /* Preserve unrelated data. */ }
   if (schema !== SCHEMA) throw Error('DEAL_PRICE_AGE_OUTPUT_CONFLICT');
  }
  await mkdir(dirname(outputFile), {recursive: true});
  await writeFile(outputFile, JSON.stringify(report, null, 1) + '\n');
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  const keys = {'--snapshot': 'snapshotFile', '--output': 'outputFile', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (seen.has(flag)) throw Error('DEAL_PRICE_AGE_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--dry-run') { options.dryRun = true; continue; }
   const value = args[++i];
   if (!keys[flag] || !value || value.startsWith('--')) throw Error('DEAL_PRICE_AGE_ARGUMENT_INVALID');
   options[keys[flag]] = flag === '--now' ? time(value) : value;
  }
  console.log(summarizeDealPriceAge(await runDealPriceAgeReport(options)));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
