import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {dirname, join, resolve, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {sourceTime} from '../lib/data-window.mjs';
import {buildHistoryGapReport, DEFAULT_WINDOW_DAYS, HISTORY_GAP_SCHEMA} from '../lib/history-gap-core.mjs';

const DEFAULT_HISTORY_DIR = 'state/price-history';
const DEFAULT_OUTPUT_FILE = 'state/out/price-history-gap.json';
const LIVE_HISTORY_FILE = /^[a-z][a-z0-9_-]*\.jsonl$/;
const ALL_HISTORY_FILE = /^[a-z][a-z0-9_-]*(?:\.fixture)?\.jsonl$/;

// Read-only loader for JSONL price history stores. Never writes or repairs history files.
export async function readHistoryDirectory(historyDir = DEFAULT_HISTORY_DIR, {includeFixtures = false} = {}) {
 const dir = historyDir instanceof URL ? fileURLToPath(historyDir) : historyDir;
 const pattern = includeFixtures ? ALL_HISTORY_FILE : LIVE_HISTORY_FILE;
 const files = (await readdir(dir)).filter(file => pattern.test(file)).sort();
 const points = [];
 for (const file of files) {
  const raw = (await readFile(join(dir, file), 'utf8')).replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
   const line = lines[i].trim();
   if (!line) continue;
   try {
    points.push(JSON.parse(line));
   } catch (error) {
    throw Error(`HISTORY_GAP_JSONL_INVALID: ${file}:${i + 1}: ${error.message}`);
   }
  }
 }
 return points;
}

export function summarizeHistoryGapReport(report) {
 const rows = report.platforms.map(row =>
  `${row.platform}: continuous=${row.continuous} gap_1_2=${row.gap_1_2} gap_3_plus=${row.gap_3_plus} empty=${row.empty_skus} max_gap_days=${row.max_gap_days}`
 ).join('; ');
 return `PRICE_HISTORY_GAP ${report.as_of} window=${report.window_days}d ` + (rows || 'skus=0');
}

export async function runPriceHistoryGapReport({
 historyDir = DEFAULT_HISTORY_DIR,
 outputFile = DEFAULT_OUTPUT_FILE,
 now = Date.now(),
 windowDays = DEFAULT_WINDOW_DAYS,
 dryRun = false,
 includeFixtures = false
} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) {
  throw Error('HISTORY_GAP_CLOCK_INVALID');
 }
 if (!Number.isSafeInteger(windowDays) || windowDays < 1) {
  throw Error('HISTORY_GAP_WINDOW_INVALID');
 }
 const dir = historyDir instanceof URL ? fileURLToPath(historyDir) : historyDir;
 const resolvedDir = resolve(dir);
 const resolvedOut = resolve(outputFile);
 if (resolvedOut === resolvedDir || resolvedOut.startsWith(resolvedDir + sep)) {
  throw Error('HISTORY_GAP_OUTPUT_OVERWRITES_SOURCE');
 }

 const points = await readHistoryDirectory(dir, {includeFixtures});
 const report = buildHistoryGapReport(points, {now, windowDays, includeFixtures, source: dir});

 if (!dryRun) {
  let previous;
  try { previous = await readFile(resolvedOut, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous !== undefined) {
   let schema;
   try { schema = JSON.parse(previous)?.schema; } catch { /* Preserve unrelated data. */ }
   if (schema !== HISTORY_GAP_SCHEMA) throw Error('HISTORY_GAP_OUTPUT_CONFLICT');
  }
  await mkdir(dirname(resolvedOut), {recursive: true});
  await writeFile(resolvedOut, JSON.stringify(report, null, 1) + '\n', 'utf8');
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  const valueFlags = {'--history-dir': 'historyDir', '--output': 'outputFile', '--now': 'now', '--window-days': 'windowDays'};
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (seen.has(flag)) throw Error('HISTORY_GAP_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--dry-run') { options.dryRun = true; continue; }
   if (flag === '--include-fixtures') { options.includeFixtures = true; continue; }
   const value = args[++i];
   if (!valueFlags[flag] || !value || value.startsWith('--')) throw Error('HISTORY_GAP_ARGUMENT_INVALID');
   if (flag === '--now') options.now = sourceTime(value);
   else if (flag === '--window-days') options.windowDays = /^\d+$/.test(value) ? Number(value) : NaN;
   else options[valueFlags[flag]] = value;
  }
  console.log(summarizeHistoryGapReport(await runPriceHistoryGapReport(options)));
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
