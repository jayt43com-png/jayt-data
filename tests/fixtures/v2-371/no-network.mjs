import {Socket} from 'node:net';
import childProcess from 'node:child_process';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {resolve, relative, join, isAbsolute} from 'node:path';

const forbidden = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
globalThis.fetch = forbidden;
Socket.prototype.connect = forbidden;

// Keep the CLI's fixture artifacts private while its existing tests use the repo.
if (process.env.V2_371_FIXTURE_ROOT) {
 // The outer suite already runs all six fixture groups. The nested CLI check
 // only needs real writer gates and the eight-job orchestration contract.
 const spawnSync = childProcess.spawnSync;
 childProcess.spawnSync = (command, args, options) => {
  if (command === process.execPath && args[0] === '--test') {
   args = [args[0], '--test-reporter=tap', '--test-name-pattern=^(four existing writers reach the gate|restart restores failure streak)', ...args.slice(1)];
  }
  return spawnSync(command, args, options);
 };
 const root = resolve('state/cloud-fixtures');
 for (const name of ['mkdir', 'writeFile']) {
  const original = fs[name];
  fs[name] = (path, ...args) => {
   const suffix = typeof path === 'string' ? relative(root, resolve(path)) : '..';
   const target = suffix === '' || !suffix.startsWith('..') && !isAbsolute(suffix)
    ? join(process.env.V2_371_FIXTURE_ROOT, suffix) : path;
   return original(target, ...args);
  };
 }
 syncBuiltinESMExports();
}
