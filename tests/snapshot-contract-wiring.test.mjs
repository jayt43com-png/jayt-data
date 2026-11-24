import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, sep} from 'node:path';
import {runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {checkSnapshotContract} from '../lib/snapshot-contract-check.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

test('automatic snapshot build reports contract violations by block for the written snapshot', async t => {
 const prefix = join(resolve(tmpdir()), 'jayt-contract-wiring-');
 const root = await mkdtemp(prefix);
 assert.ok(root.startsWith(prefix) && root.startsWith(resolve(tmpdir()) + sep));
 const logs = [];
 t.mock.method(console, 'log', (...args) => logs.push(args));
 try {
  const outputFile = join(root, 'site-snapshot.json');
  await runBuildSnapshot({root, input: await snapshotSample(), now, allowFixtures: true,
   failedPlatforms: [], outputFile, routesFile: join(root, 'routes.json')});
  const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
  assert.ok(snapshot.shelves.some(shelf => shelf.items.length > 0));
  const reports = logs.filter(([name]) => name === 'SNAPSHOT_CONTRACT_CHECK');
  assert.equal(reports.length, 1);
  const report = JSON.parse(reports[0][1]);
  assert.deepEqual(report, checkSnapshotContract(snapshot));
  assert.deepEqual(Object.keys(report.counts), ['deals', 'vouchers', 'danang']);
  assert.equal(report.total, Object.values(report.counts).reduce((sum, count) => sum + count, 0));
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('existing snapshot reports total contract violations by block without changing data', async () => {
 const snapshot = JSON.parse(await readFile(new URL('../state/site-snapshot.json', import.meta.url), 'utf8'));
 const report = checkSnapshotContract(snapshot);
 assert.ok(snapshot.shelves.some(shelf => shelf.items.length > 0));
 assert.equal(report.total, Object.values(report.counts).reduce((sum, count) => sum + count, 0));
 console.log('SNAPSHOT_CONTRACT_EXISTING', JSON.stringify({counts: report.counts, total: report.total}));
});
