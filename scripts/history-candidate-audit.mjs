import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const ERROR_CODES = Object.freeze(['DUP_SKU', 'MISSING_PRICE', 'PRICE_NON_POSITIVE',
 'STALE_OVER_72H', 'MISSING_IMAGE', 'BAD_URL_HOST', 'MIN_30D_ABOVE_PRICE']);
const TTL = 72 * 3600000;
const counts = () => Object.fromEntries(ERROR_CODES.map(code => [code, 0]));
const text = value => typeof value === 'string' && value.trim().length > 0;
const number = value => (typeof value === 'number' || text(value)) && Number.isFinite(Number(value)) ? Number(value) : null;
const sku = row => String(row?.sku ?? row?.id ?? row?.product_id ?? '').trim().replace(/^(?:shopee|tiktokshop|tiktok):/, '');

function validHost(row, platform) {
 const raw = row?.product_url ?? row?.source_url ?? row?.url ?? row?.discountEvidence?.source_url ?? row?.affiliate_url;
 try {
  let url = new URL(raw);
  // Inspect the declared destination without following redirects or making requests.
  if (url.hostname === 'go.isclix.com' && url.pathname.startsWith('/deep_link/')) url = new URL(url.searchParams.get('url'));
  const host = platform === 'shopee' ? 'shopee.vn' : 'tiktok.com';
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
   (url.hostname === host || url.hostname.endsWith('.' + host)) &&
   (row?.platform == null || row.platform === platform || platform === 'tiktok' && row.platform === 'tiktokshop');
 } catch { return false; }
}

// Every rejected candidate is counted once in invalid, and once per applicable code.
// An absent 30-day minimum is unknown; a historical listing price is not a minimum.
export function auditCandidates(records, {platform, now = Date.now()} = {}) {
 const result = {total: records.length, valid: 0, invalid: 0, errorCounts: counts(), errors: []};
 const seen = new Set();
 for (const [index, row] of records.entries()) {
  const codes = [], key = sku(row), price = number(row?.price_vnd);
  if (key && seen.has(key)) codes.push('DUP_SKU');
  if (key) seen.add(key);
  if (price === null) codes.push('MISSING_PRICE');
  else if (price <= 0) codes.push('PRICE_NON_POSITIVE');
  const at = text(row?.observed_at) ? Date.parse(row.observed_at) : NaN;
  if (!Number.isFinite(at) || at > now || now - at > TTL) codes.push('STALE_OVER_72H');
  if (!text(row?.image ?? row?.image_url)) codes.push('MISSING_IMAGE');
  if (!validHost(row, platform)) codes.push('BAD_URL_HOST');
  const minimum = number(row?.price_min_30d);
  if (price !== null && price > 0 && minimum !== null && minimum > price) codes.push('MIN_30D_ABOVE_PRICE');
  if (codes.length) {
   result.invalid++;
   for (const code of codes) result.errorCounts[code]++;
   result.errors.push({index, sku: key || null, codes});
  } else result.valid++;
 }
 return result;
}

// Read-only audit: stdout/return value is the diagnostic; no candidate or state file is written.
export async function runHistoryCandidateAudit({directory = 'state/out', now = Date.now()} = {}) {
 const report = {platforms: {}, total: 0, valid: 0, invalid: 0, errorCounts: counts(), fileErrors: []};
 for (const platform of ['shopee', 'tiktok']) {
  const file = join(directory, platform + '-history-candidates.json');
  let records;
  try {
   const document = JSON.parse(await readFile(file, 'utf8'));
   if (!Array.isArray(document?.records)) {
    report.fileErrors.push({platform, file, code: 'INVALID_RECORDS'});
    continue;
   }
   records = document.records;
  } catch (error) {
   if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
   report.fileErrors.push({platform, file, code: error.code === 'ENOENT' ? 'MISSING_FILE' : 'INVALID_JSON'});
   continue;
  }
  const result = auditCandidates(records, {platform, now});
  report.platforms[platform] = result;
  for (const key of ['total', 'valid', 'invalid']) report[key] += result[key];
  for (const code of ERROR_CODES) report.errorCounts[code] += result.errorCounts[code];
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const report = await runHistoryCandidateAudit({directory: process.argv[2] ?? 'state/out'});
  console.log(JSON.stringify(report, null, 2));
  if (report.invalid || report.fileErrors.length) process.exitCode = 1;
 } catch (error) {
  console.error('HISTORY_CANDIDATE_AUDIT_FAILED: ' + error.message);
  process.exitCode = 1;
 }
}
