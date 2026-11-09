import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertClean, buildDashboard, buildDashboardData} from '../scripts/build-dashboard.mjs';

test('dashboard builds from fixtures with allowlisted data only', async () => {
 const out = await mkdtemp(join(tmpdir(), 'ops-'));
 try {
  const {data, line} = await buildDashboard({inputDir: 'fixtures/dashboard', stateDir: 'fixtures/dashboard', outDir: out, fixtureOnly: true, now: Date.parse('2026-11-09T07:00:00Z')});
  assert.equal(data.fixtureOnly, true);
  assert.match(line, /^MẪU/);
  assert.deepEqual(data.byPlatform, {tiki: 1, shopee: 1});
  assert.equal(data.evidence.byPlatform.tiki, 5);
  assert.equal(data.evidence.byPlatform.cellphones, null);
  assert.equal(data.orders.approved.commission_vnd, 5234.5);
  assert.equal(data.gates.find(gate => gate.id === 'G3').status, 'NEEDS_DATA');
  assert.equal(data.gates.find(gate => gate.id === 'G8').status, 'NO_SOURCE');
  const files = (await readdir(out)).sort();
  for (const name of ['index.html', 'status.html', 'status.txt', 'data.json', '_headers', 'app.js', 'style.css']) assert.ok(files.includes(name), name);
  const raw = await readFile(join(out, 'data.json'), 'utf8');
  assert.doesNotMatch(raw, /@|token|secret/i);
 } finally { await rm(out, {recursive: true, force: true}); }
});

test('missing sources show null, never zero', () => {
 const data = buildDashboardData({now: 0});
 assert.equal(data.go.clicks, null);
 assert.equal(data.orders, null);
 assert.equal(data.runs.status, null);
 assert.ok(data.gates.every(gate => gate.status === 'NO_SOURCE'));
});

test('an email or a token in the output aborts the build', () => {
 const poisoned = JSON.stringify(buildDashboardData({status: {status: 'READY', jobs: {'someone@example.com': {status: 'READY'}}}}));
 assert.throws(() => assertClean(poisoned), /DASHBOARD_SENSITIVE_DATA/);
 assert.throws(() => assertClean('{"x":"123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'), /DASHBOARD_SENSITIVE_DATA/);
 assert.doesNotThrow(() => assertClean(JSON.stringify(buildDashboardData({now: 0}))));
});
