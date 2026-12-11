'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {PassThrough, Writable} = require('node:stream');
const {accountRegistry, produceInputs, quotaAccount, readQuota, publishInputs} = require('../scripts/produce-autonomy-inputs.cjs');
const {parseBacklog} = require('../lib/autonomy-input.cjs');
const {planDispatch} = require('../scripts/dispatch-ready-codex.cjs');
const {DIMENSIONS, PLATFORMS, prepareRound} = require('../scripts/vong-thiet-ke.cjs');
const now = Date.parse('2026-11-10T08:00:00Z');
const observedAt = new Date(now).toISOString();
const issue = (id, body, extra = {}) => ({title: id, body, state: 'open', labels: ['READY'],
 author_association: 'MEMBER', html_url: `https://github.com/example/jayt-data/issues/${id.slice(3)}`, updated_at: observedAt, ...extra});
const quota = usedPercent => ({rateLimits: {primary: {usedPercent, resetsAt: now / 1000 + 3600},
 secondary: {usedPercent, resetsAt: now / 1000 + 86400}}});

test('GitHub source -> generated backlog -> 5 READY assignments on 3 measured accounts', () => {
 const ideas = Array.from({length: 5}, (_, i) => ({id: `KH-${i + 1}`}));
 const issues = ideas.map((idea, i) => issue(`V2-${i + 1}`, `Tuân thủ SO_Y_TUONG_CHU_TICH.md, mục: ${idea.id}\nCHAN_DUNG_KHACH_JAYT.md\nLuật cứng: nguồn thật, affiliate JayT.\nTự động: dữ liệu máy sinh, kiểm và quay lui.`));
 const inputs = produceInputs(issues, now);
 const accounts = [2, 2, 1].map((maxParallel, i) => quotaAccount({id: `acct-${i}`, environment: `codex-${i}`, maxParallel}, quota(25), now));
 const plan = planDispatch({backlog: inputs.backlog, accounts, ideas, now});
 assert.equal(plan.assignments.length, 5);
 assert.equal(plan.waiting.length, 0);
 assert.equal(new Set(plan.assignments.map(row => row.accountId)).size, 3);
 assert.equal(inputs.evaluation.ok, false, 'missing evidence cannot manufacture Q10 success');
 assert.equal(inputs.round.distanceTo100.length, 5);
 assert.equal(inputs.round.next10.length, 10);
 issues[0].body = issues[0].body.replace('CHAN_DUNG_KHACH_JAYT.md', '');
 const broken = planDispatch({backlog: produceInputs(issues, now).backlog, accounts, ideas, now});
 assert.deepEqual(broken.blocked[0], {itemId: 'V2-1', errors: ['BRIEF_CUSTOMER_REQUIRED']});
});

test('untrusted issues and pull requests cannot inject READY work; duplicate IDs fail', () => {
 const source = issue('V2-1', 'brief');
 assert.equal(produceInputs([{...source, author_association: 'CONTRIBUTOR'}, {...source, pull_request: {}}], now).backlog.length, 0);
 assert.throws(() => produceInputs([source, source], now), /DUPLICATE_BACKLOG_ISSUE/);
 assert.equal(produceInputs([{...source, labels: []}], now).backlog[0].status, 'OPEN');
 assert.equal(produceInputs([{...source, state: 'closed', state_reason: 'completed'}], now).backlog[0].status, 'DONE');
});

test('only completed closures unlock dependencies, regardless of READY labels or brief claims', () => {
 const ideas = [{id: 'KH-1'}];
 const brief = 'Tuân thủ SO_Y_TUONG_CHU_TICH.md, mục: KH-1\nCHAN_DUNG_KHACH_JAYT.md\nLuật cứng: nguồn thật, affiliate JayT.\nTự động: dữ liệu máy sinh, kiểm và quay lui.';
 const accounts = [quotaAccount({id: 'one', environment: 'codex-one', maxParallel: 2}, quota(25), now)];
 for (const reason of ['completed', 'not_planned', null, undefined, 'duplicate', 'reopened']) {
  const inputs = produceInputs([
   issue('V2-1', brief + '\nTrạng thái: DONE\nBằng chứng: claimed complete', {state: 'closed', state_reason: reason}),
   issue('V2-2', brief + '\nPhụ thuộc: V2-1'),
  ], now);
  // Exercise the published backlog contract consumed by dispatch as well.
  const backlog = parseBacklog(JSON.stringify(inputs.backlog));
  assert.equal(backlog[0].status, reason === 'completed' ? 'DONE' : 'CLOSED');
  const plan = planDispatch({backlog, accounts, ideas, now});
  assert.deepEqual(plan.waiting, []);
  assert.deepEqual(plan.assignments.map(row => row.itemId), reason === 'completed' ? ['V2-2'] : []);
  assert.deepEqual(plan.blocked, reason === 'completed' ? [] : [{itemId: 'V2-2', errors: ['DEPENDENCY_NOT_DONE']}]);
  const batch = planDispatch({backlog, accounts: [{id: 'one', status: 'idle', remainingTasks: 2,
   checkedAt: observedAt, quotaExpiresAt: new Date(now + 3600000).toISOString()}], now});
  assert.equal(batch.ok, reason === 'completed');
  assert.deepEqual(batch.batches.flatMap(row => row.tasks.map(task => task.id)), reason === 'completed' ? ['V2-2'] : []);
  assert.equal(batch.reason, reason === 'completed' ? null : 'DEPENDENCY_NOT_DONE');
 }
 const reopened = produceInputs([issue('V2-1', brief, {state_reason: 'completed'})], now);
 assert.equal(reopened.backlog[0].status, 'READY', 'open issue must not inherit an old completion reason');
});

test('Q10 machine result preserves evidence times and rejects missing distances or dimensions', () => {
 const round = prepareRound({status: 'DONE', selfReview: {reference: 'BO_LOC_TINH_TE_JAYT.md', evidence: 'Argon report'},
  dimensions: DIMENSIONS.map(dimension => ({dimension, ...Object.fromEntries(['jayt', ...PLATFORMS].map(platform =>
   [platform, {score: 100, evidence: `${platform}/${dimension}`, checkedAt: observedAt}]))}))});
 const report = value => issue('Argon Q10', '```json\n' + JSON.stringify({round: value, proposals: []}) + '\n```', {labels: ['autonomy-q10']});
 assert.equal(produceInputs([report(round)], now).evaluation.ok, true);
 const broken = {...round}; delete broken.distanceTo100;
 assert.ok(produceInputs([report(broken)], now).evaluation.errors.includes('Q10_COMPLETION_FORBIDDEN'));
 assert.ok(produceInputs([report({...round, dimensions: round.dimensions.slice(1)})], now).evaluation.errors.includes('FIVE_COMMERCIAL_DIMENSIONS_REQUIRED'));
 assert.equal(produceInputs([report(round)], now + 86400001).evaluation.ok, false);
 const invalid = produceInputs([issue('V2-290', 'brief'), issue('Q10', 'invalid', {labels: ['autonomy-q10']})], now);
 assert.equal(invalid.evaluation.ok, false);
 assert.ok(invalid.source.missing.includes('Q10_INVALID_ASSESSMENT'));
 assert.equal(invalid.backlog.length, 1, 'malformed Q10 cannot hide existing work');
 assert.ok(produceInputs([report({...round, dimensions: [null]})], now).source.missing.includes('Q10_INVALID_ASSESSMENT'));
});

test('quota fails closed for exhaustion, missing telemetry and elapsed reset windows', () => {
 const account = {id: 'one', environment: 'codex-one', maxParallel: 2};
 assert.equal(quotaAccount(account, quota(99), now).remaining, 2);
 assert.equal(quotaAccount(account, quota(100), now).remaining, 0);
 assert.equal(quotaAccount(account, null, now).enabled, false);
 assert.equal(quotaAccount(account, quota(-1), now).enabled, false);
 assert.equal(quotaAccount(account, quota(0), now + 86400000).enabled, false);
 const weeklyExhausted = quota(0); weeklyExhausted.rateLimits.secondary.usedPercent = 100;
 assert.equal(quotaAccount(account, weeklyExhausted, now).remaining, 0);
 assert.throws(() => accountRegistry([account, account]), /INVALID_ACCOUNT_REGISTRY/);
 assert.throws(() => accountRegistry([{...account, environment: '../../bad'}]), /INVALID_ACCOUNT_REGISTRY/);
});

test('live quota collector initializes app-server and reads rate limits without executing a task', async () => {
 const requests = [];
 const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => {};
 child.stdin = new Writable({write(chunk, encoding, callback) {
  const request = JSON.parse(chunk); requests.push(request);
  if (request.id) queueMicrotask(() => child.stdout.write(JSON.stringify({id: request.id, result: request.id === 1 ? {} : quota(20)}) + '\n'));
  callback();
 }});
 assert.deepEqual(await readQuota(() => child), quota(20));
 assert.deepEqual(requests.map(row => row.method), ['initialize', 'initialized', 'account/rateLimits/read']);
});

test('quota authentication error is rejected without exposing provider error details', async () => {
 const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => {};
 child.stdin = new Writable({write(chunk, encoding, callback) {
  queueMicrotask(() => child.stdout.write(JSON.stringify({id: 1, error: {message: 'private provider detail'}}) + '\n'));
  callback();
 }});
 await assert.rejects(readQuota(() => child), /^Error: QUOTA_INITIALIZE_FAILED$/);
});

test('producer publishes every consumer input and preserves previous content on replacement', () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-producer-'));
 try {
  const inputs = produceInputs([issue('V2-290', 'original brief')], now);
  publishInputs(dir, inputs, []);
  assert.equal(parseBacklog(fs.readFileSync(path.join(dir, 'BACKLOG.md'), 'utf8'))[0].id, 'V2-290');
  for (const name of ['design-round.json', 'design-result.json', 'argon-proposals.json', 'codex-accounts.json', 'sources.json']) assert.ok(fs.existsSync(path.join(dir, name)));
  publishInputs(dir, produceInputs([], now), []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'BACKLOG.md.previous'))).length, 1);
 } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('workflow creates current-run inputs before gates, including when quota probes fail', () => {
 const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/autonomy-gates.yml'), 'utf8');
 assert.match(workflow, /needs: \[tests, sources, quota\]/);
 assert.match(workflow, /if: always\(\) && vars.OPS_PLAN_ENABLED == 'true' && needs.sources.result == 'success'/); // 11/12 M3: plan tắt mặc định
 assert.match(workflow, /--quota --out state\/quota\/account.json/);
 assert.match(workflow, /name: autonomy-inputs/);
 assert.ok(workflow.indexOf('--issues state/autonomy-source/issues.json') < workflow.indexOf('id: ideas'));
 assert.ok(!workflow.includes('gh run download'), 'never read a previous successful quota run');
});

test('published producer contract reaches both CLI gates and dispatch without legacy checkout inputs', () => {
 const {spawnSync} = require('node:child_process');
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-tick-'));
 const repository = path.resolve(__dirname, '..');
 const run = (script, args = []) => spawnSync(process.execPath, [path.join(repository, 'scripts', script), ...args],
  {cwd: dir, encoding: 'utf8'});
 try {
  fs.mkdirSync(path.join(dir, 'docs-argon'));
  fs.mkdirSync(path.join(dir, 'src'));
  const ideas = Array.from({length: 5}, (_, i) => 'KH-' + (i + 1));
  fs.writeFileSync(path.join(dir, 'docs-argon/SO_Y_TUONG_CHU_TICH.md'),
   '| ID | Trạng thái | Nội dung | Phòng chủ trì | Đã giao | Ghi chú |\n|---|---|---|---|---|---|\n' +
   ideas.map((id, i) => `| ${id} | CHƯA CÓ | Cổng vận hành | Dữ liệu | Codex V2-${i + 1} | ARGON: kiểm chân dung khách |`).join('\n'));
  fs.writeFileSync(path.join(dir, 'src/site-snapshot.json'), JSON.stringify({schema: 'site-snapshot-v1',
   fixtureOnly: false, generatedAt: observedAt, shelves: [{id: 'deals', items: []}]}));
  const issues = ideas.map((id, i) => issue(`V2-${i + 1}`,
   `Tuân thủ SO_Y_TUONG_CHU_TICH.md, mục: ${id}\nCHAN_DUNG_KHACH_JAYT.md\nLuật cứng: nguồn thật, affiliate JayT.\nTự động: máy sinh, cổng kiểm, quay lui.\nNgười làm: Codex\nMốc: 2026-11-11T08:00:00Z\nGiao lúc: ${observedAt}\nTiến triển lúc: ${observedAt}\nSnapshot không áp dụng: Công cụ điều hành, không sửa giao diện.`));
  const round = prepareRound({status: 'DONE', selfReview: {reference: 'BO_LOC_TINH_TE_JAYT.md', evidence: 'fixture Argon'},
   dimensions: DIMENSIONS.map(dimension => ({dimension, ...Object.fromEntries(['jayt', ...PLATFORMS].map(platform =>
    [platform, {score: 100, evidence: `fixture ${platform}/${dimension}`, checkedAt: observedAt}]))}))});
  issues.push(issue('Argon Q10', '```json\n' + JSON.stringify({round, proposals: []}) + '\n```', {labels: ['autonomy-q10']}));
  const accounts = [2, 2, 1].map((maxParallel, i) => quotaAccount({id: `acct-${i}`, environment: `codex-${i}`, maxParallel}, quota(25), now));
  publishInputs(path.join(dir, 'state/autonomy'), produceInputs(issues, now), accounts);
  for (const script of ['so-y-tuong-kiem.cjs', 'vong-thiet-ke.cjs', 'dispatch-ready-codex.cjs']) {
   const result = run(script, ['--now', observedAt]);
   assert.equal(result.status, 0, script + ': ' + result.stderr + result.stdout);
   const output = JSON.parse(result.stdout);
   assert.equal(output.ok, true);
   if (script === 'dispatch-ready-codex.cjs') {
    assert.equal(output.assignments.length, 5);
    assert.equal(new Set(output.assignments.map(row => row.accountId)).size, 3);
    assert.deepEqual(output.waiting, []);
   }
  }
  assert.equal(fs.existsSync(path.join(dir, 'SO_Y_TUONG.md')), false);
  assert.equal(fs.existsSync(path.join(dir, 'BACKLOG.md')), false);
  assert.equal(fs.existsSync(path.join(dir, 'state/operations')), false);
 } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
