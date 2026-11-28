import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {voucherSourceHealth} from '../lib/source-health-report.mjs';
import {writeCrossMarketGroups, crossMarketCounts} from '../lib/cross-market-matcher.mjs';
import {runHistoryCandidateAudit} from './history-candidate-audit.mjs';
import {auditVenueDuplicateHealth} from './danang-venue-dedupe.mjs';

const save = async (path, value) => {
 await writeFile(path + '.tmp', JSON.stringify(value, null, 1) + '\n');
 await rename(path + '.tmp', path);
};

// Called with the snapshot catalog after history candidates have joined it.
export async function updateCrossMarketHealth(records, {root = 'state/cloud', now = Date.now()} = {}) {
 const result = await writeCrossMarketGroups(records, {now, outFile: join(root, 'cross-market-groups.json'), dryRun: false});
 const file = join(root, 'source-health-report.json');
 const report = JSON.parse(await readFile(file, 'utf8'));
 report.cross_market_groups = {generated_at: result.generated_at, status: result.status, ...crossMarketCounts(result.groups)};
 await save(join(root, 'source-health-report', report.day + '.json'), report);
 await save(file, report);
 return report.cross_market_groups;
}

// Called after collection, before snapshot assembly: even a held publication
// leaves its diagnostic in the existing cached/uploaded state/cloud artifact.
export async function runSourceHealthReport({records = [], completePlatforms = [], query, root = 'state/cloud', now = Date.now(), directory = 'state/out'} = {}) {
 const day = new Date(now).toISOString().slice(0, 10), file = join(root, 'source-health-report.json');
 let previous = null, metrics = null;
 try { previous = JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 try {
  const tableCheck = await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'unknown_link_metrics'");
  const first = tableCheck?.results?.[0] ?? null;
  const row = first && first.day !== undefined ? first
   : (Array.isArray(tableCheck?.results) && tableCheck.results.length > 0
      ? (await query('SELECT * FROM unknown_link_metrics WHERE day = ? LIMIT 1', [day]))?.results?.[0] ?? null
      : null);
  metrics = row ? {day: row.day, total_links: row.total_links, unknown_links: row.unknown_links, voucher_hits: row.voucher_hits,
   ...(row.catalog_growth_daily !== undefined ? {catalog_growth_daily: row.catalog_growth_daily} : {})} : null;
 } catch { /* An unavailable intake table is unknown, never a zero rate. */ }
 const report = voucherSourceHealth({records, completePlatforms, metrics, previous, now});
 report.history_candidate_audit = await runHistoryCandidateAudit({directory, now});
 report.danang_venue_dedupe = await auditVenueDuplicateHealth({input: join(directory, 'danang-osm-venues.json'),
  ledger: join(root, 'images', 'danang-photo-ledger.json')});
 report.price_history_coverage = null;
 try { report.price_history_coverage = JSON.parse(await readFile(join(root, 'price-history-coverage.json'), 'utf8')); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 const daily = join(root, 'source-health-report'), outbox = join(root, 'outbox', 'source-health-report.json');
 await mkdir(daily, {recursive: true});
 await mkdir(join(root, 'outbox'), {recursive: true});
 await save(join(daily, day + '.json'), report);
 await save(file, report);
 if (report.alerts.length) {
  await save(outbox, {item: 'V2-10562', at: report.generated_at, alerts: report.alerts});
  console.warn('SOURCE_HEALTH_ALERT ' + report.alerts.map(alert => alert.platform).join(','));
 } else await rm(outbox, {force: true});
 return report;
}
