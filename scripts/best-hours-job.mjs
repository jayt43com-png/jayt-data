// V2-326 weekly job (local files only, no network, no D1): joins real price history points with the catalog category and writes
// state/out/best-hours.json. Usage: node scripts/best-hours-job.mjs [--catalog state/cloud/snapshot-input.json] [--history state/price-history]
import {readFile, readdir, writeFile, mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {bestHours} from '../lib/best-hours.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };

export async function runBestHoursJob({catalogFile = 'state/cloud/snapshot-input.json', historyDir = 'state/price-history', outFile = 'state/out/best-hours.json', now = Date.now()} = {}) {
 let catalog = [];
 try {
  const input = JSON.parse(await readFile(catalogFile, 'utf8'));
  catalog = input.catalog?.records ?? input.catalog?.items ?? (Array.isArray(input.catalog) ? input.catalog : []);
 } catch { /* No catalog: no category can be named, so no claim is made. */ }
 const category = new Map(catalog.filter(row => row?.id != null && typeof row.category === 'string').map(row => [String(row.id), row.category.trim()]));
 const points = [];
 let files = [];
 try { files = (await readdir(historyDir)).filter(name => /^[a-z][a-z0-9_-]*\.jsonl$/.test(name) && !name.includes('.fixture')); } catch { /* No history yet. */ }
 for (const name of files) {
  for (const line of (await readFile(join(historyDir, name), 'utf8')).split(/\r?\n/)) {
   if (!line.trim()) continue;
   let point; try { point = JSON.parse(line); } catch { continue; }
   const bare = String(point.item_id ?? '').split(':').slice(1).join(':');
   const cat = category.get(point.item_id) ?? category.get(bare);
   if (cat) points.push({item_id: point.item_id, platform: point.platform, category: cat, price_vnd: point.price_vnd, observed_at: point.observed_at, fixtureOnly: point.fixtureOnly === true});
  }
 }
 const result = bestHours(points, {now});
 const report = {schema: 'jayt-best-hours-v1', as_of: new Date(now).toISOString(), points: points.length, ...result};
 await mkdir(dirname(outFile), {recursive: true});
 await writeFile(outFile, JSON.stringify(report, null, 1) + '\n');
 return report;
}
if (process.argv[1] && import.meta.url === new URL('file:///' + process.argv[1].replace(/\\/g, '/')).href) {
 const report = await runBestHoursJob({catalogFile: arg('--catalog', undefined), historyDir: arg('--history', undefined)});
 console.log(JSON.stringify({points: report.points, history_days: report.history_days, subsections: report.subsections, eligible_from: report.eligible_from}));
}
