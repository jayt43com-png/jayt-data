import assert from 'node:assert/strict';
import {test} from 'node:test';
import {judge, MAX_AGE_HOURS} from '../scripts/freshness-check.mjs';
import {checkManifest} from '../scripts/check-env-manifest.mjs';

const now = Date.parse('2026-11-10T03:00:00Z');
test('freshness: fresh passes, stale / missing / future / no table fail with a named code', () => {
 assert.equal(judge({generatedAt: '2026-11-10T01:00:00Z', now}).status, 'PASS');
 assert.equal(judge({generatedAt: '2026-11-09T22:00:00Z', now}).code, 'SNAPSHOT_STALE');
 assert.equal(judge({generatedAt: '2026-11-10T03:00:00Z', now, maxAgeHours: 0}).status, 'PASS');
 assert.equal(judge({generatedAt: undefined, now}).code, 'SNAPSHOT_MISSING');
 assert.equal(judge({generatedAt: 'yesterday', now}).code, 'SNAPSHOT_MISSING');
 assert.equal(judge({generatedAt: '2026-11-11T03:00:00Z', now}).code, 'SNAPSHOT_FROM_FUTURE');
 assert.equal(judge({tableExists: false, now}).code, 'SNAPSHOT_TABLE_MISSING');
 assert.equal(MAX_AGE_HOURS, 4);
});
test('env manifest: names the missing secret, never a value; optional ones only reported', () => {
 const manifest = {jobs: {j: {required: ['A', 'B'], optional: ['C']}}};
 assert.deepEqual(checkManifest(manifest, 'j', {A: 'x', B: 'y'}), {status: 'PASS', missing: [], optional_missing: ['C']});
 const failed = checkManifest(manifest, 'j', {A: 'secret-value', B: '  '});
 assert.equal(failed.status, 'FAIL'); assert.deepEqual(failed.missing, ['B']);
 assert.doesNotMatch(JSON.stringify(failed), /secret-value/);
 assert.equal(checkManifest(manifest, 'nope', {}).error, 'JOB_NOT_IN_MANIFEST');
});