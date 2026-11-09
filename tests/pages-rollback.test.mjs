import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardPages, cloudflare} from '../scripts/pages-rollback.mjs';
import {pagesGates} from '../scripts/pages-gates.mjs';
import {buildDashboardData} from '../scripts/build-dashboard.mjs';
import {lintAll} from '../scripts/lint-workflows.mjs';

const GOOD = {smoke: 'PASS', purchase: 'PASS'};
const deployment = (id, digit, day) => ({id, environment: 'production', latest_stage: {status: 'success'},
 created_on: `2026-11-${String(day).padStart(2, '0')}T00:00:00Z`, deployment_trigger: {metadata: {commit_hash: digit.repeat(40)}}});
const current = deployment('current-id', 'b', 9), previous = deployment('previous-id', 'a', 8);

function setup(overrides = {}) {
 let active = current, ticks = 0;
 const calls = [], records = [], messages = [];
 const options = {project: 'jayt-studio', deploymentId: current.id, expectedSha: 'b'.repeat(40),
  previousDeploymentId: previous.id, previousSha: 'a'.repeat(40),
  now: () => Date.parse('2026-11-09T01:00:00Z') + ticks,
  sleep: async ms => { ticks += ms; },
  api: async (project, path = '', method = 'GET') => {
   calls.push({project, path, method}); ticks += 100;
   if (method === 'POST') { assert.equal(path, '/deployments/previous-id/rollback'); active = previous; return previous; }
   if (path) return previous;
   return {canonical_deployment: active};
  }, gates: async () => GOOD,
  record: async state => { records.push(structuredClone(state)); },
  telegram: async line => { messages.push(line); return {status: 'SENT'}; }, ...overrides};
 return {options, calls, records, messages};
}

test('healthy deployment keeps the current version and sends no Telegram', async () => {
 const s = setup(), result = await guardPages(s.options);
 assert.equal(result.status, 'PASS'); assert.equal(result.afterSha, current.deployment_trigger.metadata.commit_hash);
 assert.ok(s.calls.every(call => call.method === 'GET')); assert.equal(s.messages.length, 0);
});

for (const failedGate of ['smoke', 'purchase']) test(`${failedGate} failure rolls back, verifies recovery and logs both SHAs`, async () => {
 let count = 0;
 const s = setup({gates: async () => ++count === 1 ? {...GOOD, [failedGate]: 'FAIL'} : GOOD});
 const result = await guardPages(s.options);
 assert.equal(result.status, 'ROLLED_BACK'); assert.equal(count, 2); assert.ok(result.elapsedMs < 180000);
 assert.equal(s.calls.filter(call => call.method === 'POST').length, 1);
 assert.equal(result.beforeSha, 'b'.repeat(40)); assert.equal(result.afterSha, 'a'.repeat(40));
 assert.deepEqual(result.recovery, GOOD); assert.equal(s.messages.length, 1);
 assert.match(s.messages[0], /đã quay lại bản trước/); assert.doesNotMatch(s.messages[0], /\n/);
 assert.ok(s.messages[0].includes('b'.repeat(40) + ' → ' + 'a'.repeat(40)));
 assert.equal(s.records.at(-1).telegram, 'SENT');
 assert.equal(s.records[0].previousSha, 'a'.repeat(40));
});

test('a thrown gate is a failure that still triggers rollback', async () => {
 let count = 0;
 const s = setup({gates: async () => { if (++count === 1) throw Error('timeout'); return GOOD; }});
 assert.equal((await guardPages(s.options)).status, 'ROLLED_BACK');
});

test('preview drill injects failure only after baseline passes; every API call is isolated', async () => {
 const s = setup({project: 'jayt-studio-preview', drill: true});
 const result = await guardPages(s.options);
 assert.equal(result.status, 'ROLLED_BACK'); assert.equal(result.checks.injected, true);
 assert.equal(result.mode, 'PREVIEW_DRILL'); assert.ok(result.elapsedMs < 180000);
 assert.ok(s.calls.every(call => call.project === 'jayt-studio-preview'));
 assert.match(s.messages[0], /^JayT DIỄN TẬP:/);
});

test('drill cannot use production and production cannot use the preview project', async () => {
 for (const options of [{drill: true}, {project: 'jayt-studio-preview'}]) {
  const s = setup(options);
  await assert.rejects(guardPages(s.options), /PROJECT_MODE_FORBIDDEN/);
  assert.equal(s.calls.length, 0);
 }
});

test('a broken preview baseline never pretends the injected drill succeeded', async () => {
 const s = setup({project: 'jayt-studio-preview', drill: true, gates: async () => ({smoke: 'FAIL', purchase: 'FAIL'})});
 const result = await guardPages(s.options);
 assert.equal(result.reason, 'DRILL_BASELINE_FAILED'); assert.equal(result.status, 'FAILED');
 assert.equal(s.calls.filter(call => call.method === 'POST').length, 0);
});

test('new deployment arriving during checks is never undone', async () => {
 const s = setup({gates: async () => ({...GOOD, purchase: 'FAIL'})});
 const original = s.options.api; let reads = 0;
 s.options.api = async (...args) => !args[1] && ++reads === 2 ? {canonical_deployment: deployment('new-id', 'c', 10)} : original(...args);
 const result = await guardPages(s.options);
 assert.equal(result.reason, 'DEPLOYMENT_SUPERSEDED'); assert.equal(result.status, 'FAILED');
 assert.equal(s.calls.filter(call => call.method === 'POST').length, 0);
});

test('wrong SHA and missing previous deployment fail without a mutation', async () => {
 for (const missing of [false, true]) {
  const s = setup(missing ? {} : {expectedSha: 'c'.repeat(40)}), original = s.options.api;
  if (missing) s.options.previousDeploymentId = undefined;
  const result = await guardPages(s.options);
  assert.equal(result.status, 'FAILED'); assert.equal(s.calls.filter(call => call.method === 'POST').length, 0);
 }
});

test('rollback uses the captured serving version and rejects a changed previous SHA', async () => {
 const s = setup({previousSha: 'd'.repeat(40)});
 const result = await guardPages(s.options);
 assert.equal(result.reason, 'PREVIOUS_DEPLOYMENT_INVALID');
 assert.equal(s.calls.filter(call => call.method === 'POST').length, 0);
 assert.ok(s.calls.some(call => call.path === '/deployments/previous-id'));
 assert.ok(s.calls.every(call => !call.path.includes('?')));
});

test('failed API rollback or recovery stays FAILED; notification has no false success', async () => {
 for (const apiFailure of [true, false]) {
  const s = setup({gates: async () => ({...GOOD, smoke: 'FAIL'})}), original = s.options.api;
  if (apiFailure) s.options.api = (...args) => args[2] === 'POST' ? Promise.reject(Error('provider text with secret')) : original(...args);
  const result = await guardPages(s.options);
  assert.equal(result.status, 'FAILED');
  assert.equal(result.reason, apiFailure ? 'UNEXPECTED_FAILURE' : 'RECOVERY_GATE_FAILED');
  assert.match(s.messages[0], /quay lại bản trước LỖI/); assert.doesNotMatch(s.messages[0], /secret/);
 }
});

test('rollback confirmation is bounded and does not retry the POST', async () => {
 const s = setup({gates: async () => ({...GOOD, purchase: 'FAIL'})}), original = s.options.api;
 let posts = 0;
 s.options.api = async (...args) => { if (args[2] === 'POST') { posts++; return previous; } return original(...args); };
 const result = await guardPages(s.options);
 assert.equal(result.reason, 'ROLLBACK_NOT_CONFIRMED'); assert.equal(posts, 1); assert.ok(result.elapsedMs < 180000);
});

test('Telegram absence is recorded without hiding a successful rollback', async () => {
 const s = setup({drill: true, project: 'jayt-studio-preview', telegram: async () => ({status: 'NO_CHANNEL'})});
 const result = await guardPages(s.options);
 assert.equal(result.status, 'ROLLED_BACK'); assert.equal(result.telegram, 'NO_CHANNEL');
 assert.equal(s.records.at(-1).telegram, 'NO_CHANNEL');
});

test('Cloudflare transport pins the endpoint, bounds requests and suppresses provider errors', async () => {
 const env = {CLOUDFLARE_ACCOUNT_ID: '1'.repeat(32), CLOUDFLARE_API_TOKEN: 'not-a-real-token'}, seen = [];
 const api = cloudflare(env, async (url, options) => { seen.push({url, options}); return Response.json({success: true, result: {id: 'ok'}}); });
 assert.deepEqual(await api('jayt-studio', '/deployments/id/rollback', 'POST'), {id: 'ok'});
 assert.equal(seen[0].options.redirect, 'error'); assert.equal(seen[0].options.method, 'POST');
 assert.match(seen[0].url, /^https:\/\/api.cloudflare.com\/client\/v4\/accounts\/[a-f0-9]{32}\/pages\/projects\/jayt-studio\//);
 assert.equal(seen[0].options.headers.Authorization, 'Bearer not-a-real-token');
 await assert.rejects(api('../other'), /PROJECT_INVALID/);
 await assert.rejects(cloudflare(env, async () => Response.json({success: false, errors: ['secret']}))('jayt-studio'), /CLOUDFLARE_API_FAILED/);
});

function gateFetch({tracking = true, source = true, asset = true, challenge = false, direct = false, platform = 'shopee'} = {}) {
 const origin = 'https://jayt-studio-preview.pages.dev', domain = platform === 'tiktokshop' ? 'tiktok.com' : 'shopee.vn';
 const final = `https://${domain}/product/1${tracking ? '?af_siteid=7056405346456083290' : ''}`;
 const seen = [];
 const fetchImpl = async (url, options) => {
  seen.push(url); assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'manual');
  if (url === origin + '/') return new Response(`<html><script src="/app.js"></script>${direct ? `<a href="https://${domain}/product/1">Nguồn</a>` : ''}</html>`, {headers: {'content-type': 'text/html'}});
  if (url === origin + '/app.js') return new Response('window.ok = true;', {status: asset ? 200 : 404, headers: {'content-type': 'text/javascript'}});
  if (url === origin + '/studio-api/snapshot') return Response.json({schema: 'site-snapshot-v1', fixtureOnly: false, shelves: [{items: [{
   platform, status: 'AVAILABLE', goPath: '/go/test', source: {goPath: '/go/source', checkedAt: '2026-11-09T00:00:00Z'}, expiresAt: '2026-11-10T00:00:00Z'
  }]}]});
  if (url === origin + '/go/source' && !source) return new Response(null, {status: 410});
  if (url.startsWith(origin + '/go/')) return new Response(null, {status: 302, headers: {location: final}});
  if (url === final) return new Response(challenge ? '<title>login</title>' : '<html>product</html>', {headers: {'content-type': 'text/html'}});
  throw Error('UNEXPECTED_URL');
 };
 return {fetchImpl, origin, seen, now: Date.parse('2026-11-09T01:00:00Z')};
}

test('HTTP smoke and purchase gate reach the marketplace with tracking, including source links', async () => {
 for (const platform of ['shopee', 'tiktokshop']) {
  const fixture = gateFetch({platform});
  assert.deepEqual(await pagesGates(fixture.origin, fixture), GOOD);
  assert.ok(fixture.seen.includes(fixture.origin + '/go/source'));
 }
});

for (const issue of ['tracking', 'source', 'asset', 'challenge', 'direct']) test(`gates reject ${issue} failure`, async () => {
 const fixture = gateFetch({[issue]: issue === 'challenge' || issue === 'direct'});
 const result = await pagesGates(fixture.origin, fixture);
 assert.equal(result.purchase, 'FAIL');
 if (issue === 'asset') assert.equal(result.smoke, 'FAIL');
});

test('OPC exposes allowlisted rollback identity and distinguishes a preview drill', () => {
 const pages = {schema: 'jayt-pages-rollback-v1', mode: 'PREVIEW_DRILL', status: 'ROLLED_BACK', beforeSha: 'b'.repeat(40),
  afterSha: 'a'.repeat(40), elapsedMs: 1500, telegram: 'SENT', finishedAt: '2026-11-09T01:00:00Z', secret: 'must not leak'};
 const data = buildDashboardData({pages, now: 0});
 assert.equal(data.pages.mode, 'PREVIEW_DRILL'); assert.equal(data.pages.beforeSha, pages.beforeSha);
 assert.equal(data.pages.afterSha, pages.afterSha); assert.doesNotMatch(JSON.stringify(data), /must not leak/);
 assert.equal(buildDashboardData({now: 0}).pages, null);
});

test('workflow lints and dashboard is triggered even by a failed rollback run', async () => {
 assert.deepEqual(await lintAll(), []);
 const workflow = await readFile('.github/workflows/pages-rollback.yml', 'utf8');
 assert.match(workflow, /deployment_status:/); assert.match(workflow, /workflow_call:/);
 assert.match(workflow, /cancel-in-progress: false/); assert.match(workflow, /if: always\(\)/);
 const dashboard = await readFile('.github/workflows/dashboard-publish.yml', 'utf8');
 assert.match(dashboard, /'JayT Pages rollback'/); assert.match(dashboard, /pages-rollback-\$pages/);
});
