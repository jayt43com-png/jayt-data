import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, readdir, readFile, mkdir, copyFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';

const run = promisify(execFile);

async function journal(dir) {
 for (const entry of await readdir(dir, {withFileTypes: true})) {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) { const found = await journal(path); if (found) return found; }
  else if (entry.name === 'pages-rollback.json') {
   try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    if (value.schema === 'jayt-pages-rollback-v1' && value.mode === 'production' &&
     typeof value.status === 'string' && value.status !== 'SKIPPED') return path;
   } catch { /* An unreadable artifact is not production evidence. */ }
  }
 }
}

// GitHub lists runs newest first. Inspect artifacts, not the workflow conclusion:
// dashboard deploys generate successful SKIPPED runs, failures can hold rollback evidence.
export async function latestPagesJournal({outDir = 'state/ops/dl/rollback', execute = run} = {}) {
 const temp = await mkdtemp(join(tmpdir(), 'jayt-pages-journal-'));
 try {
  for (let page = 1; ; page++) {
   const {stdout} = await execute('gh', ['api', `repos/{owner}/{repo}/actions/workflows/pages-rollback.yml/runs?status=completed&per_page=100&page=${page}`,
    '--jq', '{workflow_runs: [.workflow_runs[] | {id,event}]}']);
   const runs = JSON.parse(stdout).workflow_runs;
   for (const item of runs) {
    if (item.event === 'workflow_dispatch' || !Number.isSafeInteger(item.id)) continue;
    const dir = join(temp, String(item.id));
    await mkdir(dir, {recursive: true});
    try {
     await execute('gh', ['run', 'download', String(item.id), '--pattern', 'pages-rollback-*', '--dir', dir]);
    } catch { continue; } // Expired/missing artifacts must not hide an older valid journal.
    const selected = await journal(dir);
    if (selected) {
     await mkdir(outDir, {recursive: true});
     await copyFile(selected, join(outDir, 'pages-rollback.json'));
     return item.id;
    }
   }
   if (runs.length < 100) return null;
  }
 } finally {
  // Only remove the unique temporary directory allocated by this invocation.
  if (!resolve(temp).startsWith(resolve(tmpdir()) + sep)) throw Error('TEMP_PATH_INVALID');
  await rm(temp, {recursive: true, force: true});
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
 console.log(await latestPagesJournal() ?? 'no Pages rollback artifact yet');
