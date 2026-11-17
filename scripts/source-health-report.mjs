import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {voucherSourceHealth} from '../lib/source-health-report.mjs';

// Called after collection, before snapshot assembly: even a held publication
// leaves its diagnostic in the existing cached/uploaded state/cloud artifact.
export async function runSourceHealthReport({records = [], completePlatforms = [], query, root = 'state/cloud', now = Date.now()} = {}) {
 const day = new Date(now).toISOString().slice(0, 10), file = join(root, 'source-health-report.json');
 let previous = null, metrics = null;
 try { previous = JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 try {
  const result = await query('SELECT day, total_links, unknown_links, voucher_hits, catalog_growth_daily FROM unknown_link_metrics WHERE day = ? LIMIT 1', [day]);
  metrics = result.results?.[0] ?? null;
 } catch { /* An unavailable intake table is unknown, never a zero rate. */ }
 const report = voucherSourceHealth({records, completePlatforms, metrics, previous, now});
 report.price_history_coverage = null;
 try { report.price_history_coverage = JSON.parse(await readFile(join(root, 'price-history-coverage.json'), 'utf8')); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 const daily = join(root, 'source-health-report'), outbox = join(root, 'outbox', 'source-health-report.json');
 await mkdir(daily, {recursive: true});
 await mkdir(join(root, 'outbox'), {recursive: true});
 const save = async (path, value) => {
  await writeFile(path + '.tmp', JSON.stringify(value, null, 1) + '\n');
  await rename(path + '.tmp', path);
 };
 await save(join(daily, day + '.json'), report);
 await save(file, report);
 if (report.alerts.length) {
  await save(outbox, {item: 'V2-10562', at: report.generated_at, alerts: report.alerts});
  console.warn('SOURCE_HEALTH_ALERT ' + report.alerts.map(alert => alert.platform).join(','));
 } else await rm(outbox, {force: true});
 return report;
}
