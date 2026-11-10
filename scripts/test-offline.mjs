import {cp, glob, mkdir, mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {resolve, join, basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';

// Legacy jobs write local caches even with mocked transports. Run every test
// in a disposable repository copy so those caches never alter the checkout.
export async function testOffline({root = '.', pattern = 'tests/**/*.test.*', stdio = 'inherit'} = {}) {
 root = resolve(root);
 const sandbox = await mkdtemp(join(root, '.tmp-offline-tests-'));
 try {
  const groups = [[], [], [], []];
  let next = 0;
  for await (const file of glob(pattern, {cwd: root})) {
   // All PowerShell feed tests must share one serial worker: their mutex is global.
   const body = await readFile(join(root, file), 'utf8');
   groups[body.includes('powershell.exe') ? 0 : 1 + next++ % 3].push(file);
  }
  if (!groups.some(files => files.length)) return 1;
  const entries = (await readdir(root)).filter(entry => entry !== '.git' && entry !== 'node_modules' && !entry.startsWith('.tmp-'));
  const results = await Promise.allSettled(groups.filter(files => files.length).map(async (files, index) => {
   const cwd = join(sandbox, String(index));
   await mkdir(cwd);
   for (const entry of entries) await cp(join(root, entry), join(cwd, entry), {recursive: true});
   // Each serial worker has private caches, so parallel workers cannot race on outputs.
   const env = {...process.env};
   delete env.NODE_TEST_CONTEXT;
   return await new Promise((accept, reject) => {
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...files], {cwd, stdio, env});
    child.once('error', reject);
    child.once('exit', code => accept(code ?? 1));
   });
  }));
  return results.every(result => result.status === 'fulfilled' && result.value === 0) ? 0 : 1;
 } finally {
  if (resolve(sandbox).startsWith(root + '/') || resolve(sandbox).startsWith(root + '\\')) {
   if (!basename(sandbox).startsWith('.tmp-offline-tests-')) throw Error('TEST_SANDBOX_INVALID');
   await rm(sandbox, {recursive: true, force: true});
  }
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 process.exitCode = await testOffline();
}
