import {readFile, readdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const HOUR = 3600000, DAY = 24 * HOUR;
const time = value => typeof value === 'string' && value.trim() ? Date.parse(value) : NaN;
const day = at => Math.floor((at + 7 * HOUR) / DAY);
const text = value => typeof value === 'string' && value.trim().length > 0;
const money = value => Number.isSafeInteger(value) && value > 0;
const https = value => {
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }
 catch { return false; }
};
export const ERROR_CODES = Object.freeze(['SPARKLINE_TOO_LONG', 'SPARKLINE_TOO_SHORT',
 'SPARKLINE_MISSING_DAY', 'SPARKLINE_DUPLICATE_DAY', 'SPARKLINE_PRICE_MISMATCH',
 'SPARKLINE_NOT_LAST_DAILY', 'SPARKLINE_INVALID_POINT', 'SPARKLINE_HISTORY_AMBIGUOUS',
 'EXPIRES_OUTSIDE_WINDOW', 'EXPIRES_HOURS_MISMATCH']);

// Snapshot IDs prepend the platform to the feed ID (which may itself be prefixed).
function itemKey(platform, id) {
 let key = String(id ?? '');
 while (key.startsWith(platform + ':')) key = key.slice(String(platform).length + 1);
 const domain = {tiki: 'tiki.vn', cellphones: 'cellphones.com.vn'}[platform];
 if (domain && key.startsWith(domain + ':')) key = key.slice(domain.length + 1);
 return JSON.stringify([platform, key]);
}
const seriesKey = point => JSON.stringify([point.variant_key ?? null, point.seller_key ?? null,
 point.source_kind, point.source_url]);

function historyIndex(observations, snapshot, now) {
 const index = new Map();
 for (const point of observations) {
  if (!point || !text(point.platform) || !text(point.item_id) || !money(point.price_vnd) ||
   !text(point.variant_key) || !text(point.source_kind) || !https(point.source_url) ||
   !(time(point.observed_at) > now - 30 * DAY && time(point.observed_at) <= now) ||
   point.fixtureOnly === true && snapshot.fixtureOnly !== true) continue;
  const key = itemKey(point.platform, point.item_id);
  if (!index.has(key)) index.set(key, []);
  index.get(key).push(point);
 }
 return index;
}

function dailyHistory(item, points, now) {
 const checked = time(item.source?.checkedAt), cutoff = Number.isFinite(checked) ? Math.min(checked, now) : now;
 const groups = new Map();
 for (const point of points) {
  if (time(point.observed_at) > cutoff ||
   ['variant_key', 'seller_key', 'source_url', 'source_kind'].some(key =>
    Object.hasOwn(item, key) && item[key] !== point[key]) ||
   item.marketplaceEvidence?.sourceUrl && item.marketplaceEvidence.sourceUrl !== point.source_url) continue;
  const key = seriesKey(point);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(point);
 }
 // A public snapshot without variant/source identity cannot prove a blended series.
 if (groups.size > 1) return {ambiguous: true, daily: new Map()};
 const instants = new Map(), daily = new Map();
 for (const point of groups.values().next().value ?? []) {
  const at = time(point.observed_at), previous = instants.get(at);
  if (previous === null) continue;
  instants.set(at, point.conflicted || previous && previous.price_vnd !== point.price_vnd ? null : point);
 }
 for (const point of instants.values()) if (point) {
  const at = time(point.observed_at), key = day(at), previous = daily.get(key);
  if (!previous || at > time(previous.observed_at)) daily.set(key, point);
 }
 return {ambiguous: false, daily: new Map([...daily].sort((a, b) => a[0] - b[0]).slice(-30))};
}

// Optional claims may be absent on old snapshots. Count items, never bad points.
export function auditSparklineTruth(snapshot, observations = []) {
 const now = time(snapshot?.generatedAt);
 if (!Number.isFinite(now) || !Array.isArray(snapshot?.shelves) || !Array.isArray(observations))
  throw Error('SPARKLINE_AUDIT_INPUT_INVALID');
 const index = historyIndex(observations, snapshot, now);
 const report = {generatedAt: snapshot.generatedAt, total: 0, valid: 0, invalid: 0, sparklineItems: 0, expiryItems: 0,
  errorCounts: Object.fromEntries(ERROR_CODES.map(code => [code, 0])), errors: []};
 for (const [i, shelf] of snapshot.shelves.entries()) {
  if (!Array.isArray(shelf?.items)) throw Error('SPARKLINE_AUDIT_ITEMS_INVALID');
  for (const [j, item] of shelf.items.entries()) {
   if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('SPARKLINE_AUDIT_ITEM_INVALID');
   const codes = new Set();
   if (Object.hasOwn(item, 'sparkline')) {
    report.sparklineItems++;
    const points = item.sparkline;
    if (!Array.isArray(points)) codes.add('SPARKLINE_INVALID_POINT');
    else {
     const {ambiguous, daily} = dailyHistory(item, index.get(itemKey(item.platform, item.item_id ?? item.id)) ?? [], now);
     if (ambiguous) codes.add('SPARKLINE_HISTORY_AMBIGUOUS');
     if (points.length > 30) codes.add('SPARKLINE_TOO_LONG');
     if (points.length < 7 || !ambiguous && daily.size < 7) codes.add('SPARKLINE_TOO_SHORT');
     const seen = new Set();
     for (const point of points) {
      const at = time(point?.observed_at), key = day(at);
      if (!money(point?.price_vnd) || !Number.isFinite(at) || !text(point?.source) ||
       typeof point?.goPath !== 'string' || !/^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(point.goPath) ||
       point.goPath !== item.goPath) codes.add('SPARKLINE_INVALID_POINT');
      if (seen.has(key)) codes.add('SPARKLINE_DUPLICATE_DAY');
      seen.add(key);
      if (ambiguous) continue;
      const expected = daily.get(key);
      if (!expected) codes.add('SPARKLINE_MISSING_DAY');
      else {
       if (point.price_vnd !== expected.price_vnd) codes.add('SPARKLINE_PRICE_MISMATCH');
       if (at !== time(expected.observed_at)) codes.add('SPARKLINE_NOT_LAST_DAILY');
       if (point.source !== expected.source_kind) codes.add('SPARKLINE_INVALID_POINT');
      }
     }
    }
   }
   if (Object.hasOwn(item, 'expiresInHours')) {
    report.expiryItems++;
    // expiresAt and refresh_by are display/cache deadlines, never source expiry.
    const remaining = time(item.expires_at) - now;
    if (!(remaining > 0 && remaining <= 24 * HOUR)) codes.add('EXPIRES_OUTSIDE_WINDOW');
    else if (item.expiresInHours !== Math.ceil(remaining / HOUR)) codes.add('EXPIRES_HOURS_MISMATCH');
   }
   report.total++;
   report[codes.size ? 'invalid' : 'valid']++;
   for (const code of codes) report.errorCounts[code]++;
   if (codes.size) report.errors.push({id: item.id ?? null, path: `shelves[${i}].items[${j}]`, codes: [...codes]});
  }
 }
 return report;
}

// Standalone, read-only entry point. Automatic scheduling is a separate item.
export async function runSparklineTruthAudit({snapshotFile = 'state/site-snapshot.json', historyDir = 'state/price-history'} = {}) {
 const snapshot = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, ''));
 const observations = [];
 const files = (await readdir(historyDir)).filter(file => /^[a-z][a-z0-9_-]*\.jsonl$/.test(file)).sort();
 for (const file of files) {
  const lines = (await readFile(join(historyDir, file), 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const [i, line] of lines.entries()) if (line.trim()) {
   try { observations.push(JSON.parse(line)); }
   catch { throw Error(`SPARKLINE_AUDIT_JSONL_INVALID: ${file}:${i + 1}`); }
  }
 }
 return {...auditSparklineTruth(snapshot, observations), historyFiles: files.length, historyRecords: observations.length};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const options = {}, args = process.argv.slice(2), seen = new Set();
  const flags = {'--snapshot': 'snapshotFile', '--history': 'historyDir'};
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!Object.hasOwn(flags, flag) || seen.has(flag) || !value || value.startsWith('--'))
    throw Error('SPARKLINE_AUDIT_ARGUMENT_INVALID');
   seen.add(flag);
   options[flags[flag]] = value;
  }
  const report = await runSparklineTruthAudit(options);
  console.log(JSON.stringify(report));
  if (report.invalid) process.exitCode = 1;
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
