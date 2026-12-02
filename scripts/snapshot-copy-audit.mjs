import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {auditAllCopy} from '../lib/snapshot-copy-audit.mjs';
import {buildSnapshot} from './build-snapshot.mjs';
import {snapshotSample, now as fixtureNow} from '../fixtures/site-snapshot.sample.mjs';

export async function runSnapshotCopyAudit({snapshotFile, fixture = false, outFile, dryRun = false, now} = {}) {
 let snapshot;
 let source;
 let effectiveNow = Number.isFinite(now) ? now : Date.now();
 if (fixture) {
  effectiveNow = Number.isFinite(now) ? now : fixtureNow;
  const sample = await snapshotSample();
  snapshot = buildSnapshot(sample, {now: effectiveNow, allowFixtures: true});
  source = 'fixtures/site-snapshot.sample.mjs';
 } else {
  const file = snapshotFile || 'state/site-snapshot.json';
  const raw = await readFile(file, 'utf8');
  snapshot = JSON.parse(raw.replace(/^\uFEFF/, ''));
  source = file;
 }
 const result = auditAllCopy(snapshot, {now: effectiveNow});
 const report = {
  schema: 'jayt-copy-audit-v1',
  source,
  observed_at: new Date(effectiveNow).toISOString(),
  status: result.status,
  summary: {checked: result.checked, violation_count: result.violation_count},
  snapshot: result.snapshot,
  copyBank: result.copyBank,
  labelGenerators: result.labelGenerators
 };
 if (outFile && !dryRun) {
  await mkdir(dirname(outFile), {recursive: true});
  await writeFile(outFile + '.tmp', JSON.stringify(report, null, 1) + '\n');
  await rename(outFile + '.tmp', outFile);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i++) {
   const arg = args[i];
   if (arg === '--fixture') { options.fixture = true; continue; }
   if (arg === '--dry-run') { options.dryRun = true; continue; }
   const key = {'--snapshot': 'snapshotFile', '--out': 'outFile', '--now': 'now'}[arg];
   const value = args[++i];
   if (!key || !value || value.startsWith('--') || Object.hasOwn(options, key)) {
    throw Error('COPY_AUDIT_ARGUMENT_INVALID');
   }
   options[key] = key === 'now' ? Date.parse(value) : value;
   if (key === 'now' && !Number.isFinite(options.now)) throw Error('COPY_AUDIT_CLOCK_INVALID');
  }
  const report = await runSnapshotCopyAudit(options);
  console.log(JSON.stringify({
   schema: report.schema,
   source: report.source,
   observed_at: report.observed_at,
   status: report.status,
   summary: report.summary,
   snapshot: {status: report.snapshot.status, checked: report.snapshot.checked, violation_count: report.snapshot.violation_count},
   copyBank: {status: report.copyBank.status, checked: report.copyBank.checked, violation_count: report.copyBank.violation_count},
   labelGenerators: {status: report.labelGenerators.status, checked: report.labelGenerators.checked, violation_count: report.labelGenerators.violation_count}
  }, null, 2));
  if (report.snapshot.checked === 0) {
   console.error('LEO_THANG COPY_AUDIT_ZERO_ROWS');
   process.exitCode = 1;
  } else if (report.status !== 'PASS') {
   console.error(`LEO_THANG COPY_AUDIT_I9_VIOLATIONS count=${report.summary.violation_count}`);
   process.exitCode = 1;
  }
 } catch (error) {
  const code = error?.code === 'EACCES' || error?.code === 'EPERM' || error?.status === 403
   ? 'HTTP_OR_FS_403' : (error?.message || 'COPY_AUDIT_FAILED');
  console.error(`LEO_THANG ${code}`);
  process.exitCode = 1;
 }
}
