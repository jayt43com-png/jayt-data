import {cp, mkdtemp, readdir, rm} from 'node:fs/promises';
import {resolve, join, basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';

// Legacy jobs write local caches even with mocked transports. Run every test
// in a disposable repository copy so those caches never alter the checkout.
export async function testOffline({root = '.', pattern = 'tests/**/*.test.*', stdio = 'inherit'} = {}) {
 root = resolve(root);
 const sandbox = await mkdtemp(join(root, '.tmp-offline-tests-'));
 try {
  for (const entry of await readdir(root)) {
   if (entry === '.git' || entry === 'node_modules' || entry.startsWith('.tmp-')) continue;
   await cp(join(root, entry), join(sandbox, entry), {recursive: true});
  }
  // PowerShell feed jobs share a named mutex; concurrent test files would
  // compete for that production lock even when their outputs are separate.
  return await new Promise((accept, reject) => {
   const env = {...process.env};
   delete env.NODE_TEST_CONTEXT;
   const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', pattern], {cwd: sandbox, stdio, env});
   child.once('error', reject);
   child.once('exit', code => accept(code ?? 1));
  });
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
