import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertClean, buildDashboard, buildDashboardData} from '../scripts/build-dashboard.mjs';
import {checkManifest} from '../scripts/check-env-manifest.mjs';
import {spawnSync} from 'node:child_process';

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

test('dashboard preflight names missing, empty and whitespace variables without leaking values', async () => {
 const manifest = JSON.parse(await readFile('config/secrets-manifest.json', 'utf8'));
 const env = {CLOUDFLARE_API_TOKEN: 'test-only-private-value', CLOUDFLARE_ACCOUNT_ID: 'test-only-account'};
 assert.equal(checkManifest(manifest, 'dashboard-publish', env).status, 'PASS');
 for (const name of Object.keys(env)) for (const value of [undefined, '', ' \n ']) {
  const result = checkManifest(manifest, 'dashboard-publish', {...env, [name]: value});
  assert.equal(result.status, 'FAIL'); assert.deepEqual(result.missing, [name]);
  assert.doesNotMatch(JSON.stringify(result), /test-only-private-value|test-only-account/);
 }
 for (const present of [true, false]) {
  const result = spawnSync(process.execPath, ['scripts/check-env-manifest.mjs', 'dashboard-publish'], {
   encoding: 'utf8', env: {...process.env, ...env, CLOUDFLARE_API_TOKEN: present ? env.CLOUDFLARE_API_TOKEN : ''}
  });
  assert.equal(result.status, present ? 0 : 1);
  assert.match(result.stdout + result.stderr, present ? /PASS for dashboard-publish/ : /missing required CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(result.stdout + result.stderr, /test-only-private-value/);
 }
});

test('dashboard binds current Cloudflare secrets at preflight and deploy and runs on schedule and deploy', async () => {
 const workflow = await readFile('.github/workflows/dashboard-publish.yml', 'utf8');
 const jobEnv = workflow.slice(workflow.indexOf('    env:'), workflow.indexOf('    steps:'));
 const deploy = workflow.slice(workflow.indexOf('      - name: Publish to Cloudflare'), workflow.indexOf('      - uses: ./.github/actions/nop-artifact'));
 for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
  for (const block of [jobEnv, deploy]) assert.ok(block.includes(name + ': ${{ secrets.' + name + ' }}'));
 }
 assert.ok(workflow.indexOf('node scripts/check-env-manifest.mjs dashboard-publish') < workflow.indexOf('      - name: Fetch latest'));
 assert.match(workflow, /schedule:\n    - cron:/);
 assert.match(workflow, /'JayT deploy workers'/);
 assert.match(deploy, /if: env.FIXTURES != 'true'/);
 assert.match(deploy, /9106/); assert.match(deploy, /exit 1/);
 assert.doesNotMatch(deploy, /project exists|continue-on-error/);
 const purchase = await readFile('.github/workflows/purchase-latency.yml', 'utf8');
 assert.match(purchase, /schedule:/); assert.match(purchase, /'JayT deploy workers'/);
 assert.match(purchase, /node scripts\/do-duong-mua.cjs --live/);
});

const channelJob = affiliateChannels => buildDashboardData({snapshot: {affiliateChannels}, now: 0}).runs.jobs;
const primaryChannel = {channel: 'shopee', primaryFailed: false, primary: 2, fallback: 0, held: 0};

test("dashboard channels: primary and fallback -> correct labels and status", () => {
 assert.deepEqual(channelJob([primaryChannel]), [{job: 'Link shopee: cổng chính', status: 'READY', failures: 0}]);
 assert.deepEqual(channelJob([{...primaryChannel, primaryFailed: true, fallback: 2, held: 1}]),
  [{job: 'Link shopee: dự phòng', status: 'HELD', failures: 1}]);
 const data = buildDashboardData({snapshot: {affiliateChannels: [primaryChannel]}, status: {jobs: {feed: {status: 'HELD', consecutiveFailures: 3}}}, now: 0});
 assert.deepEqual(data.runs.jobs[0], {job: 'feed', status: 'HELD', failures: 3});
});

test("dashboard channels: required fields or platform missing -> no fabricated row", () => {
 for (const field of Object.keys(primaryChannel)) {
  const invalid = {...primaryChannel}; delete invalid[field];
  assert.deepEqual(channelJob([invalid]), []);
 }
 assert.deepEqual(channelJob([{...primaryChannel, channel: 'unknown'}]), []);
 assert.deepEqual(channelJob(undefined), []);
});

test("dashboard channels: empty, malformed or invalid counts -> preserve valid rows", () => {
 for (const value of [[], null, {}, 'shopee']) assert.deepEqual(channelJob(value), []);
 for (const invalid of [null, {...primaryChannel, held: -1}, {...primaryChannel, fallback: '2'}, {...primaryChannel, secret: 'private'}]) {
  assert.deepEqual(channelJob([invalid, primaryChannel]), [{job: 'Link shopee: cổng chính', status: 'READY', failures: 0}]);
 }
 assert.deepEqual(channelJob([{...primaryChannel, primary: 0}]), [{job: 'Link shopee: cổng chính', status: 'READY', failures: 0}]);
});

test("dashboard channels: many invalid records -> valid fallback survives", () => {
 const invalid = Array.from({length: 200}, () => ({...primaryChannel, held: -1}));
 assert.deepEqual(channelJob([...invalid, {...primaryChannel, primaryFailed: true, fallback: 1}]),
  [{job: 'Link shopee: dự phòng', status: 'READY', failures: 0}]);
});
