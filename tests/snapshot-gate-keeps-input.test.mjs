import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeRetainedInput} from '../scripts/build-snapshot.mjs';

// 20/11: a build blocked by the regression gate publishes nothing, but its freshly merged feed input stays on disk,
// so the next deal-image-job reads fresh rows instead of STALE_FEED rows from the last successful build.
test('writeRetainedInput writes the merged input atomically and leaves no .tmp file', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'ri-')), file = join(dir, 'sub', 'snapshot-input.json');
 try {
  await writeRetainedInput(file, {catalog: {records: [{id: 'tiki:1', observed_at: '2026-11-20T14:00:00Z'}]}});
  assert.equal(JSON.parse(await readFile(file, 'utf8')).catalog.records[0].id, 'tiki:1');
  await assert.rejects(() => access(file + '.tmp'));
 } finally { await rm(dir, {recursive: true, force: true}); }
});
test('contract: the regression-gate FAIL branch stores the input before it throws SNAPSHOT_REGRESSION_HELD', async () => {
 const source = await readFile(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
 const line = source.split('\n').find(row => row.includes("gateResult.status === 'FAIL'") && row.includes('SNAPSHOT_REGRESSION_HELD'));
 assert.ok(line, 'gate branch exists');
 assert.ok(line.indexOf('writeRetainedInput') > -1 && line.indexOf('writeRetainedInput') < line.indexOf('throw Error'), 'input stored first');
 assert.ok(!/publish\(/.test(line), 'FAIL branch never publishes');
});
