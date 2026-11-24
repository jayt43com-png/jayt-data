import {lstat, readFile, readdir} from 'node:fs/promises';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';

const LEDGER = 'state/cloud/images/danang-photo-ledger.json';
const DIRECTORY = 'state/cloud/images/danang';
export const MAX_IMAGE_BYTES = 150 * 1024;

async function inspect(file) {
 try { return await lstat(file); }
 catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// Do not follow symlinks, including directory symlinks, while enumerating disk files.
async function diskFiles(directory) {
 const info = await inspect(directory);
 if (!info) return [];
 if (!info.isDirectory() || info.isSymbolicLink()) throw Error('IMAGE_DIRECTORY_INVALID');
 const files = [];
 for (const entry of await readdir(directory, {withFileTypes: true})) {
  const file = resolve(directory, entry.name);
  if (entry.isDirectory()) files.push(...await diskFiles(file));
  else files.push(file);
 }
 return files;
}

export async function auditDanangPhotoLedger({root = '.'} = {}) {
 const directory = resolve(root, DIRECTORY), ledgerFile = resolve(root, LEDGER);
 const report = {status: 'PASS', counts: {ACTIVE: 0, REMOVED: 0, MISSING: 0},
  missing_files: 0, orphan_files: 0, missing_source_rows: 0,
  invalid_size_files: 0, removed_files_present: 0, findings: []};
 const finding = (reason, file, venue_id) => report.findings.push({reason, ...(file ? {file} : {}), ...(venue_id ? {venue_id} : {})});
 let records = [];
 try {
  const ledger = JSON.parse((await readFile(ledgerFile, 'utf8')).replace(/^\uFEFF/, ''));
  if (!Array.isArray(ledger?.records)) finding('LEDGER_RECORDS_INVALID');
  else records = ledger.records;
 } catch (error) {
  if (error.code === 'ENOENT') finding('LEDGER_MISSING');
  else if (error instanceof SyntaxError) finding('LEDGER_JSON_INVALID');
  else throw error;
 }
 const files = new Set(await diskFiles(directory)), registered = new Set();
 for (const row of records) {
  if (!row || !Object.hasOwn(report.counts, row.status)) { finding('LEDGER_STATUS_INVALID'); continue; }
  report.counts[row.status]++;
  if (row.status === 'ACTIVE' && ['source_url', 'page_url', 'fetched_at'].some(key => typeof row[key] !== 'string' || !row[key].trim())) {
   report.missing_source_rows++;
   finding('ACTIVE_SOURCE_MISSING', row.file, row.venue_id);
  }
  // The media job clears file on removal; still check its canonical old filename.
  const paths = new Set();
  if (typeof row.file === 'string' && row.file.trim()) paths.add(row.file);
  if (row.status === 'REMOVED' && /^osm-(node|way|relation)-\d+$/.test(row.venue_id)) paths.add(`${DIRECTORY}/${row.venue_id}.webp`);
  if (!paths.size && row.status !== 'MISSING') {
   if (row.status === 'ACTIVE') report.missing_files++;
   finding('LEDGER_FILE_MISSING', undefined, row.venue_id);
  }
  for (const path of paths) {
   const file = resolve(root, path), local = relative(directory, file);
   if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    finding('LEDGER_FILE_OUTSIDE_DIRECTORY', path, row.venue_id); continue;
   }
   registered.add(file);
   // Files were enumerated without following links; never stat arbitrary ledger paths.
   const info = files.has(file) ? await inspect(file) : null;
   if (row.status === 'REMOVED' && info) {
    report.removed_files_present++;
    finding('REMOVED_FILE_PRESENT', path, row.venue_id);
   }
   if (row.status !== 'ACTIVE') continue;
   if (!info?.isFile() || info.isSymbolicLink()) {
    report.missing_files++;
    finding('ACTIVE_FILE_MISSING', path, row.venue_id);
   } else if (info.size <= 0 || info.size > MAX_IMAGE_BYTES) {
    report.invalid_size_files++;
    finding('ACTIVE_FILE_SIZE_INVALID', path, row.venue_id);
   }
  }
 }
 for (const file of [...files].sort()) {
  if (registered.has(file)) continue;
  report.orphan_files++;
  finding('ORPHAN_FILE', relative(resolve(root), file).split(sep).join('/'));
 }
 if (report.findings.length) report.status = 'FAIL';
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--root' || !args[1])) throw Error('Usage: --root <directory>');
  const report = await auditDanangPhotoLedger({root: args[1] ?? '.'});
  console.log(JSON.stringify(report));
  if (report.status === 'FAIL') process.exitCode = 1;
 } catch (error) { console.error('DANANG_PHOTO_LEDGER_AUDIT_FAILED', error.message); process.exitCode = 1; }
}
