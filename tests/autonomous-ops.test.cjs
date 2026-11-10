'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('../fixtures/autonomous-ops.sample.cjs');
const {parseIdeas, parseBacklog, checkIdeas} = require('../scripts/so-y-tuong-kiem.cjs');
const {DIMENSIONS, MARKETS, evaluateRound} = require('../scripts/vong-thiet-ke.cjs');
const {planDispatch, dispatch, prepare, runAdapter} = require('../scripts/dispatch-ready-codex.cjs');

test('all five open ideas without V2 or ARGON and every brief without customer context are rejected', () => {
 const input = fixture();
 assert.equal(checkIdeas(input).ok, true);
 for (const idea of input.ideas) { idea.assignment = '—'; idea.notes = ''; }
 for (const task of input.backlog) task.brief = task.brief.replace('CHAN_DUNG_KHACH_JAYT.md', '');
 const result = checkIdeas(input);
 for (const code of ['OPEN_WITHOUT_V2', 'ARGON_MISSING', 'BRIEF_CUSTOMER_MISSING']) {
  assert.equal(new Set(result.errors.filter(error => error.code === code).map(error => error.id)).size, 5);
 }
});

test('checks every brief, linkage, automation, ownership, stalled work and stale progress', () => {
 const mutations = [
  [data => { data.backlog[0].brief = data.backlog[0].brief.replace('TEST-1', 'TEST-2'); }, 'BRIEF_IDEA_MISSING'],
  [data => { data.backlog[0].brief = data.backlog[0].brief.replace('Tự động:', 'Không có:'); }, 'BRIEF_AUTOMATION_MISSING'],
  [data => { data.ideas[0].owner = '—'; }, 'OWNER_MISSING'],
  [data => { data.backlog.shift(); }, 'TASK_NOT_IN_BACKLOG:V2-901'],
  [data => { data.progress.items[0].assignedAt = data.progress.items[0].updatedAt = new Date(data.now - 86400000).toISOString(); }, 'TASK_STALLED_24H:V2-901'],
  [data => { data.progress.generatedAt = new Date(data.now - 1800001).toISOString(); }, 'PROGRESS_STALE'],
  [data => { data.progress.items[0].dueAt = new Date(data.now - 1).toISOString(); }, 'TASK_OVERDUE:V2-901']
 ];
 for (const [mutate, code] of mutations) {
  const input = fixture(); mutate(input);
  assert.ok(checkIdeas(input).errors.some(error => error.code === code), code);
 }
});

test('done requires evidence resolving to an actual snapshot item; source objects remain unchanged', () => {
 const input = fixture(); input.ideas[0].status = 'ĐÃ CÓ';
 assert.equal(checkIdeas(input).ok, false);
 input.progress.items[0].snapshotItemIds = ['invented'];
 assert.equal(checkIdeas(input).ok, false);
 input.progress.items[0].snapshotItemIds = ['TESTONLY-evidence'];
 const before = JSON.stringify(input);
 assert.equal(checkIdeas(input).ok, true);
 assert.equal(JSON.stringify(input), before);
});

test('Markdown parser reads operational table once, accents and CRLF, plus each READY heading', () => {
 const markdown = '# Sổ\r\n| ID | Trạng thái | Nội dung | Phòng chủ trì | Đã giao | Ghi chú |\r\n' +
  '|---|---|---|---|---|---|\r\n| **QL-01** | CHƯA CÓ | Ý | Dữ liệu | V2-901 | ARGON: soi |\r\n' +
  '\r\n| ID | Nội dung | Trạng thái |\r\n| QL-01 | Chép ở phụ lục | CHƯA CÓ |\r\n';
 assert.deepEqual(parseIdeas(markdown).map(row => row.id), ['QL-01']);
 const backlog = '# BACKLOG\n## [READY] V2-901\nNội dung\n### Tiêu chí\nGiữ\n## V2-902 [DONE]\nXong';
 assert.deepEqual(parseBacklog(backlog).map(row => [row.id, row.status]), [['V2-901', 'READY'], ['V2-902', 'DONE']]);
 assert.match(parseBacklog(backlog)[0].brief, /Tiêu chí/);
});

test('Q10 permits another round at 85 but rejects completion and absent distance table', () => {
 const {round} = fixture();
 assert.equal(evaluateRound(round).ok, true);
 assert.equal(evaluateRound(round).complete, false);
 round.complete = true;
 assert.ok(evaluateRound(round).errors.includes('Q10_TARGET_NOT_REACHED'));
 delete round.distanceTo100;
 assert.ok(evaluateRound(round).errors.includes('DISTANCE_TO_100_MISSING_OR_INCORRECT'));
});

test('Q10 rejects each missing dimension, benchmark, evidence and forged gap', () => {
 for (const dimension of DIMENSIONS) {
  const {round} = fixture();
  round.commercial = round.commercial.filter(row => row.dimension !== dimension);
  assert.equal(evaluateRound(round).ok, false, dimension);
 }
 for (const market of MARKETS) {
  const {round} = fixture(); delete round.commercial[0].benchmarks[market];
  assert.equal(evaluateRound(round).ok, false, market);
 }
 const {round} = fixture(); round.distanceTo100[0].gap = 0;
 assert.equal(evaluateRound(round).ok, false);
 round.distanceTo100[0].gap = 15; round.commercial[0].evidence = '';
 assert.equal(evaluateRound(round).ok, false);
});

test('Q10 requires ten distinct actionable next tasks and only finishes at 100 in all dimensions', () => {
 const {round} = fixture(); round.next10.pop();
 assert.equal(evaluateRound(round).ok, false);
 const complete = fixture().round;
 complete.complete = true;
 for (const row of complete.commercial) row.jayt = 100;
 for (const row of complete.distanceTo100) { row.score = 100; row.gap = 0; }
 assert.equal(evaluateRound(complete).complete, true);
});

test('five READY tasks use three idle accounts in parallel with no unassigned task', async () => {
 const input = fixture(), before = JSON.stringify(input);
 const plan = planDispatch(input);
 assert.equal(plan.ok, true);
 assert.deepEqual(plan.batches.map(batch => batch.tasks.length), [2, 2, 1]);
 assert.deepEqual(plan.unassigned, []);
 const started = [], active = new Set();
 let maxParallel = 0, release;
 const barrier = new Promise(resolve => { release = resolve; });
 const running = dispatch(plan, async task => {
  assert.equal(active.has(task.accountId), false);
  active.add(task.accountId); started.push(task.id);
  maxParallel = Math.max(maxParallel, active.size);
  if (started.length === 3) release();
  await barrier;
  active.delete(task.accountId);
 });
 const results = await running;
 assert.equal(maxParallel, 3);
 assert.equal(new Set(results.flatMap(row => row.completed)).size, 5);
 assert.equal(JSON.stringify(input), before);
});

test('quota shortage rolls back the whole proposed allocation; busy, expired and stale accounts excluded', () => {
 for (const mutate of [
  account => { account.remainingTasks = 0; }, account => { account.status = 'busy'; },
  account => { account.quotaExpiresAt = '2020-01-01'; }, account => { account.checkedAt = '2020-01-01'; }
 ]) {
  const input = fixture(); mutate(input.accounts[0]);
  const before = JSON.stringify(input);
  const plan = planDispatch(input);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.batches, []);
  assert.equal(plan.reason, 'CODEX_QUOTA_EXHAUSTED_OR_STALE');
  assert.equal(JSON.stringify(input), before);
 }
});

test('runner failure stops further work on that account and never claims success', async () => {
 const plan = planDispatch(fixture()), called = [];
 await assert.rejects(dispatch(plan, async task => {
  called.push(task.id); if (task.id === 'V2-901') throw Error('RUNNER_FAILED');
 }), /RUNNER_FAILED/);
 assert.ok(!called.includes('V2-904'));
});

test('missing live sources cannot fall back to fixture or report a successful plan', () => {
 assert.throws(() => prepare('fixtures/autonomous-ops-input-not-provided'), /ENOENT/);
});

test('account adapter round trip uses stdin, verifies durable claim and rejects a false acknowledgement', async () => {
 const task = {accountId: 'test-a', id: 'V2-901', brief: 'TESTONLY'};
 const echo = "let data=''; process.stdin.on('data', x => data += x); process.stdin.on('end', () => { const t=JSON.parse(data); console.log(JSON.stringify({status:'completed',taskId:t.id,accountId:t.accountId,idempotencyKey:t.idempotencyKey,durableClaim:true})); });";
 assert.deepEqual(await runAdapter(task, {command: process.execPath, args: ['-e', echo]}), {id: task.id, status: 'completed'});
 await assert.rejects(runAdapter(task, {command: process.execPath, args: ['-e', 'console.log("{}")']}), /CODEX_RUNNER_ACK_INVALID/);
 await assert.rejects(runAdapter(task, {command: process.execPath, args: ['-e', 'process.exit(1)']}), /CODEX_RUNNER_FAILED/);
 await assert.rejects(runAdapter(task, {command: process.execPath, args: ['-e', 'setInterval(()=>{}, 1000)'], timeout: 100}), /CODEX_RUNNER_TIMEOUT/);
});

test('Actions runs the live gates every 30 minutes and never runs authenticated accounts for pull requests', async () => {
 const {readFileSync} = require('node:fs');
 const workflow = readFileSync('.github/workflows/autonomous-ops.yml', 'utf8');
 const {lintWorkflow} = await import('../scripts/lint-workflows.mjs');
 assert.deepEqual(lintWorkflow('autonomous-ops.yml', workflow), []);
 assert.match(workflow, /cron: '\*\/30 \* \* \* \*'/);
 assert.match(workflow, /if: github.event_name != 'pull_request'/);
 assert.match(workflow, /uses: \.\/\.github\/workflows\/autonomy-gates\.yml/);
 assert.match(workflow, /secrets: inherit/);
 assert.match(workflow, /actions: read/);
 assert.match(workflow, /issues: read/);
 assert.doesNotMatch(workflow, /state\/operations|--run-batch|prepare\(\)|so-y-tuong-kiem\.cjs \./);
 const shared = readFileSync('.github/workflows/autonomy-gates.yml', 'utf8');
 assert.match(shared, /^  workflow_call:/m);
 assert.doesNotMatch(shared, /^  schedule:/m, 'only one scheduler may allocate the READY queue');
 assert.match(shared, /--issues state\/autonomy-source\/issues.json.*--out state\/autonomy/);
 assert.match(shared, /node scripts\/so-y-tuong-kiem.cjs --ideas/);
 assert.match(shared, /node scripts\/vong-thiet-ke.cjs\n/);
 assert.match(shared, /--execute.*--backlog state\/autonomy\/BACKLOG.md/);
 assert.deepEqual(lintWorkflow('autonomy-gates.yml', shared), []);
 assert.ok(lintWorkflow('bad.yml', workflow.replace('./.github/workflows/autonomy-gates.yml', 'owner/repo/workflow.yml')).includes('bad.yml:UNPINNED_ACTION'));
 assert.doesNotMatch(workflow, /git push|secrets\./);
});
