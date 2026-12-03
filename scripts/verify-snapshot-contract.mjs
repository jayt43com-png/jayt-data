import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {sourceTime} from '../lib/data-window.mjs';

const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const MAX_AGE_MS = 6 * 3600000;
const text = value => typeof value === 'string' && value.trim().length > 0;
const timestamp = value => typeof value === 'string' && value.includes('T') ? sourceTime(value) : NaN;

// Read-only output alarm, separate from the existing per-item/schema/affiliate gates.
export function verifySnapshotContract(snapshot, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw Error('SNAPSHOT_CONTRACT_CLOCK_INVALID');
 const failedSources = [], platforms = {};
 const add = (source_id, status, reason) => failedSources.push({source_id, status, reason});
 const generated = timestamp(snapshot?.generatedAt), age = now - generated;
 if (!Number.isFinite(generated)) add('snapshot', 'ERROR', 'GENERATED_AT_INVALID');
 else if (age < 0) add('snapshot', 'ERROR', 'GENERATED_AT_FUTURE');
 else if (age > MAX_AGE_MS) add('snapshot', 'ERROR', 'SNAPSHOT_STALE');
 const shelves = Array.isArray(snapshot?.shelves) ? snapshot.shelves : [];
 if (!Array.isArray(snapshot?.shelves)) add('snapshot', 'ERROR', 'SHELVES_INVALID');
 const items = id => {
  const found = shelves.filter(shelf => shelf?.id === id);
  if (!found.length) add(id, 'MISSING', 'SHELF_MISSING');
  if (found.length > 1) add(id, 'ERROR', 'SHELF_DUPLICATE');
  for (const shelf of found) if (!Array.isArray(shelf.items)) add(id, 'ERROR', 'ITEMS_INVALID');
  return found.flatMap(shelf => Array.isArray(shelf.items) ? shelf.items : []);
 };
 const deals = items('deals');
 for (const platform of PLATFORMS) {
  const vouchers = items('vouchers-' + platform).filter(item => item?.platform === platform).length;
  const count = deals.filter(item => item?.platform === platform).length;
  platforms[platform] = {vouchers, deals: count};
  if (!vouchers) add('vouchers-' + platform, 'MISSING', 'EMPTY');
  if (!count) add('deals-' + platform, 'MISSING', 'EMPTY');
 }
 if (snapshot && Object.hasOwn(snapshot, 'sourceWarnings')) {
  if (!Array.isArray(snapshot.sourceWarnings)) add('sourceWarnings', 'ERROR', 'SOURCE_WARNINGS_INVALID');
  else for (const warning of snapshot.sourceWarnings) {
   if (!text(warning?.source_id) || !text(warning?.reason) || !['HELD', 'MISSING', 'ERROR'].includes(warning?.status))
    add('sourceWarnings', 'ERROR', 'SOURCE_WARNING_INVALID');
   else failedSources.push({...warning});
  }
 }
 return {status: failedSources.length ? 'FAIL' : 'PASS', action: failedSources.length ? 'LEO_THANG' : 'NONE',
  generatedAt: typeof snapshot?.generatedAt === 'string' ? snapshot.generatedAt : null,
  checkedAt: new Date(now).toISOString(), maxAgeHours: 6, ageHours: Number.isFinite(generated) ? age / 3600000 : null,
  platforms, failedSources};
}

// JSON goes to stdout; the scheduler can recognize LEO_THANG on stderr. No files are written.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let snapshotFile = 'state/cloud/site-snapshot.json';
 try {
  let now = Date.now();
  const args = process.argv.slice(2), seen = new Set();
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!['--snapshot', '--now'].includes(flag) || seen.has(flag) || !value || value.startsWith('--'))
    throw Error('SNAPSHOT_CONTRACT_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--snapshot') snapshotFile = value;
   else { now = timestamp(value); if (!Number.isFinite(now)) throw Error('SNAPSHOT_CONTRACT_CLOCK_INVALID'); }
  }
  let snapshot;
  try { snapshot = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, '')); }
  catch { throw Error('SNAPSHOT_READ_OR_PARSE_ERROR'); }
  const report = verifySnapshotContract(snapshot, {now});
  console.log(JSON.stringify(report));
  if (report.status === 'FAIL') {
   console.error('LEO_THANG SNAPSHOT_OUTPUT_CONTRACT');
   process.exitCode = 1;
  }
 } catch (error) {
  console.log(JSON.stringify({status: 'FAIL', action: 'LEO_THANG', failedSources: [
   {source_id: 'snapshot', status: 'ERROR', reason: error.message, source: snapshotFile}]}));
  console.error('LEO_THANG ' + error.message);
  process.exitCode = 1;
 }
}
