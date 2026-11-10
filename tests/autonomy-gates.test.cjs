'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {parseIdeas, parseBacklog, atomicWrite} = require('../lib/autonomy-input.cjs');
const {checkIdeas} = require('../scripts/so-y-tuong-kiem.cjs');
const {DIMENSIONS, PLATFORMS, prepareRound, checkRound} = require('../scripts/vong-thiet-ke.cjs');
const {planDispatch, executePlan, settleClaims} = require('../scripts/dispatch-ready-codex.cjs');

const now = Date.parse('2026-11-09T08:00:00Z');
const timestamp = new Date(now).toISOString();
function fixture(count = 5) {
 const ideas = Array.from({length: count}, (_, i) => ({id: 'KH-' + (i + 1), status: 'CHƯA CÓ',
  owner: 'Dữ liệu', taskIds: ['V2-' + (i + 1)], notes: 'ARGON: phân tích theo chân dung khách'}));
 const backlog = ideas.map((idea, i) => ({id: idea.taskIds[0], status: 'READY', ideaIds: [idea.id],
  brief: `Tuân thủ SO_Y_TUONG_CHU_TICH.md, mục: ${idea.id}\nCHAN_DUNG_KHACH_JAYT.md\nLuật cứng: nguồn thật, link affiliate JayT\nTự động: máy sinh, cổng kiểm, quay lui; giao diện đọc snapshot.`,
  owner: 'Codex', dueAt: '2026-11-10T08:00:00Z', assignedAt: timestamp,
  snapshotRefs: [{shelfId: 'deals', itemId: 'item-' + i}]}));
 const snapshot = {schema: 'site-snapshot-v1', fixtureOnly: false, generatedAt: timestamp,
  shelves: [{id: 'deals', items: backlog.map((_, i) => ({id: 'item-' + i, status: 'AVAILABLE', expiresAt: '2026-11-10T08:00:00Z'}))}]};
 const accounts = [2, 2, 1].map((remaining, i) => ({id: 'codex-' + i, environment: 'codex-' + i,
  enabled: true, busy: false, remaining, maxParallel: remaining, observedAt: timestamp}));
 return {ideas, backlog, snapshot, accounts, proposals: [], now};
}
const codes = result => result.errors.map(error => error.code || error);

test('all open ideas missing V2, ARGON or customer brief are found (5/5 each)', () => {
 const input = fixture();
 assert.equal(checkIdeas(input).ok, true);
 input.ideas.forEach(idea => { idea.taskIds = []; idea.notes = ''; });
 input.backlog.forEach(task => { task.brief = task.brief.replace('CHAN_DUNG_KHACH_JAYT.md', ''); });
 const result = checkIdeas(input);
 for (const code of ['OPEN_WITHOUT_V2', 'ARGON_REQUIRED', 'BRIEF_CUSTOMER_REQUIRED']) {
  assert.equal(result.errors.filter(error => error.code === code).length, 5, code);
 }
});

test('brief must cite real idea IDs, hard rules and automation', () => {
 const input = fixture(1);
 input.backlog[0].brief = 'CHAN_DUNG_KHACH_JAYT.md\nTuân thủ SO_Y_TUONG_CHU_TICH.md, mục: KH-999';
 const result = codes(checkIdeas(input));
 for (const code of ['BRIEF_IDEA_REQUIRED', 'HARD_RULES_REQUIRED', 'AUTOMATION_REQUIRED']) assert.ok(result.includes(code));
});

test('open ideas require V2 IDs rather than arbitrary nonempty assignments', () => {
 const input = fixture(2);
 input.ideas[0].taskIds = ['KH-1'];
 input.ideas[1].taskIds = ['V2-2', 'not-a-task'];
 assert.equal(checkIdeas(input).errors.filter(error => error.code === 'OPEN_WITHOUT_V2').length, 2);
 input.ideas.push({...input.ideas[0]});
 assert.ok(codes(checkIdeas(input)).includes('DUPLICATE_IDEA'));
});

test('missing task, owner, deadline and progress older than 24h block', () => {
 const input = fixture(3);
 input.backlog.pop();
 input.ideas[0].owner = '';
 input.backlog[0].dueAt = '';
 input.backlog[1].assignedAt = '2026-11-08T07:59:59Z';
 const result = codes(checkIdeas(input));
 for (const code of ['BACKLOG_TASK_MISSING', 'OWNER_REQUIRED', 'OWNER_OR_DEADLINE_REQUIRED', 'NO_PROGRESS_24H']) assert.ok(result.includes(code), code);
});

test('completion requires actual unexpired snapshot item and running evidence', () => {
 const input = fixture(1);
 input.ideas[0].status = 'ĐÃ CÓ'; input.backlog[0].status = 'DONE';
 assert.ok(codes(checkIdeas(input)).includes('RUNNING_EVIDENCE_REQUIRED'));
 input.backlog[0].evidence = 'CI artifact: verified run';
 assert.equal(checkIdeas(input).ok, true);
 input.snapshot.shelves[0].items = [];
 assert.ok(codes(checkIdeas(input)).includes('SNAPSHOT_EVIDENCE_MISSING'));
 input.snapshot.fixtureOnly = true;
 assert.ok(codes(checkIdeas(input)).includes('LIVE_SNAPSHOT_REQUIRED'));
});

test('QL-01 accepted proposals cannot disappear without linked work', () => {
 const input = {...fixture(1), proposals: [{id: 'ARGON-1', ideaId: 'KH-1', decision: 'ACCEPT', reason: 'Hợp chân dung khách'}]};
 assert.ok(codes(checkIdeas(input)).includes('ACCEPTED_PROPOSAL_WITHOUT_TASK'));
 input.proposals[0].taskId = 'V2-1';
 assert.equal(checkIdeas(input).ok, true);
});

test('QL-01 requires an explicit proposal ledger, even when it is empty', () => {
 const input = fixture(1);
 delete input.proposals;
 assert.ok(codes(checkIdeas(input)).includes('PROPOSAL_LEDGER_REQUIRED'));
 input.proposals = [];
 assert.equal(checkIdeas(input).ok, true);
});

test('invalid monitor time cannot bypass source freshness checks', () => {
 const input = fixture();
 assert.throws(() => checkIdeas({...input, now: NaN}), /VALID_CHECK_TIME_REQUIRED/);
 assert.throws(() => checkRound(roundFixture(), NaN), /VALID_CHECK_TIME_REQUIRED/);
 assert.throws(() => planDispatch({...input, now: NaN}), /VALID_CHECK_TIME_REQUIRED/);
});

test('snapshot evidence must be refreshed within 24 hours, including infrastructure tasks', () => {
 const input = fixture(1);
 input.snapshot.generatedAt = new Date(now - 24 * 60 * 60 * 1000).toISOString();
 assert.equal(checkIdeas(input).ok, true);
 input.snapshot.generatedAt = new Date(now - 24 * 60 * 60 * 1000 - 1).toISOString();
 assert.ok(codes(checkIdeas(input)).includes('LIVE_SNAPSHOT_REQUIRED'));
 input.backlog[0].snapshotRefs = [];
 input.backlog[0].snapshotNotApplicable = 'Internal governance tool';
 assert.ok(codes(checkIdeas(input)).includes('LIVE_SNAPSHOT_REQUIRED'));
});

test('Markdown tables, appended ideas and BACKLOG sections parse without historical overrides', () => {
 const text = '| ID | Trạng thái | Nội dung | Phòng chủ trì | Đã giao | Ghi chú |\n|---|---|---|---|---|---|\n| KH-01 | CHƯA CÓ | x | Dữ liệu | Codex V2-1 | ARGON: x |\n| KH-01 | ĐÃ CÓ | cũ | x | x | |\n- MS-01 | ĐÃ GIAO | x | Codex | V2-2 | ARGON: x';
 const parsed = parseIdeas(text);
 assert.equal(parsed.length, 2); assert.equal(parsed[0].status, 'CHƯA CÓ');
 assert.deepEqual(parsed[1].taskIds, ['V2-2']);
 const backlog = parseBacklog('## Mục V2-1: kiểm [READY]\nTuân thủ SO_Y_TUONG_CHU_TICH.md, mục: KH-01\nSnapshot: deals/item-0\n');
 assert.equal(backlog[0].status, 'READY'); assert.deepEqual(backlog[0].ideaIds, ['KH-01']);
 assert.deepEqual(backlog[0].snapshotRefs, [{shelfId: 'deals', itemId: 'item-0'}]);
 const shorthand = parseIdeas(text.replace('Codex V2-1', 'Codex V2-1..3, 5'));
 assert.deepEqual(shorthand[0].taskIds, ['V2-1', 'V2-2', 'V2-3', 'V2-5']);
 assert.equal(parseBacklog('## [READY] V2-2: kiểm\n')[0].status, 'READY');
});

test('real ledger supplements retain assignee V2 IDs, dates and separate ARGON notes', () => {
 const text = fs.readFileSync(path.join(__dirname, '../docs-argon/SO_Y_TUONG_CHU_TICH.md'), 'utf8');
 const ideas = parseIdeas(text);
 const find = id => ideas.find(idea => idea.id === id);
 assert.deepEqual(find('VH-01').taskIds, ['V2-268', 'V2-267']);
 assert.deepEqual(find('TD-01').taskIds, ['V2-268', 'V2-271', 'V2-272']);
 assert.ok(find('TN-01'));
 assert.equal(find('TN-01').taskIds.length, 0);
 assert.equal(find('VH-01').notes, '');
 const input = fixture();
 input.ideas = ideas;
 const errors = checkIdeas(input).errors;
 for (const idea of ideas) {
  assert.equal(errors.some(error => error.id === idea.id && error.code === 'OPEN_WITHOUT_V2'),
   !/^(ĐÃ CÓ|DONE|COMPLETE|XONG|ĐÃ LÀM)$/iu.test(idea.status) && idea.taskIds.length === 0, idea.id);
  assert.equal(errors.some(error => error.id === idea.id && error.code === 'ARGON_REQUIRED'), !/\bARGON:\s*\S/u.test(idea.notes), idea.id);
 }
 const noted = parseIdeas('- VH-01 | MỞ | nội dung | Codex V2-268 | 09/11 | ARGON: đã phân tích |');
 assert.equal(noted[0].notes, 'ARGON: đã phân tích');
 // A task mentioned only in commentary is not an assignment.
 assert.deepEqual(parseIdeas('- KH-99 | MỞ | x | Codex | 09/11 | xem V2-9 |')[0].taskIds, []);
});

test('Markdown dependencies block dispatch and empty fields cannot consume the following line', () => {
 const input = fixture(1);
 const text = '## [READY] V2-1: kiểm\n' + input.backlog[0].brief +
  '\nNgười làm: Codex\nMốc:\nGiao lúc: ' + timestamp + '\nPhụ thuộc: V2-2, V2-3\n';
 input.backlog = parseBacklog(text);
 assert.equal(input.backlog[0].dueAt, '');
 assert.equal(input.backlog[0].assignedAt, timestamp);
 assert.deepEqual(input.backlog[0].dependsOn, ['V2-2', 'V2-3']);
 assert.deepEqual(planDispatch(input).blocked, [{itemId: 'V2-1', errors: ['DEPENDENCY_NOT_DONE']}]);
 input.backlog.push({id: 'V2-2', status: 'DONE'}, {id: 'V2-3', status: 'DONE'});
 assert.equal(planDispatch(input).assignments.length, 1);
});

function roundFixture(score = 85) {
 return prepareRound({status: 'REVIEW', selfReview: {reference: 'BO_LOC_TINH_TE_JAYT.md', evidence: 'Argon tự soi: artifact'},
  dimensions: DIMENSIONS.map(dimension => ({dimension, ...Object.fromEntries(['jayt', ...PLATFORMS].map(platform =>
   [platform, {score: platform === 'jayt' ? score : 95, evidence: 'artifact/' + platform + '/' + dimension, checkedAt: timestamp}]))}))});
}

test('Q10 exposes 5 measured distances and 10 actions; 85 is not completion', () => {
 const round = roundFixture();
 const result = checkRound(round, now);
 assert.equal(result.ok, true); assert.equal(result.status, 'CONTINUE');
 assert.equal(result.minimum85Passed, true);
 assert.equal(result.distanceTo100.length, 5); assert.equal(result.next10.length, 10);
 assert.equal(result.distanceTo100[0].gap, 15); assert.equal(result.distanceTo100[0].competitorGap, 10);
 round.status = 'COMPLETE';
 assert.ok(checkRound(round, now).errors.includes('Q10_COMPLETION_FORBIDDEN'));
});

test('Q10 rejects missing distance table, every missing dimension, forged distance, missing comparison and actions', () => {
 for (const dimension of DIMENSIONS) {
  const round = roundFixture(100); round.status = 'COMPLETE';
  round.dimensions = round.dimensions.filter(row => row.dimension !== dimension);
  assert.equal(checkRound(round, now).ok, false, dimension);
 }
 for (const mutate of [r => delete r.distanceTo100, r => { r.distanceTo100[0].gap = 0; },
  r => delete r.dimensions[0].lazada, r => r.next10.pop(), r => delete r.selfReview,
  r => { r.dimensions[0].jayt.checkedAt = '2026-11-01T00:00:00Z'; }]) {
  const round = roundFixture(); mutate(round); assert.equal(checkRound(round, now).ok, false);
 }
 const complete = roundFixture(100); complete.status = 'COMPLETE';
 assert.equal(checkRound(complete, now).status, 'ELIGIBLE_FOR_CHAIR_REVIEW');
});

test('five READY tasks start in parallel across three Codex accounts, none waiting', async () => {
 const plan = planDispatch(fixture());
 assert.equal(plan.ok, true); assert.equal(plan.waiting.length, 0);
 assert.equal(plan.assignments.length, 5); assert.equal(new Set(plan.assignments.map(item => item.accountId)).size, 3);
 let active = 0, peak = 0;
 const results = await executePlan(plan, async () => {
  active++; peak = Math.max(peak, active);
  await new Promise(resolve => setImmediate(resolve)); active--; return 0;
 });
 assert.equal(peak, 5); assert.ok(results.every(result => result.success));
});

test('Q10 requires next actions to cover all five measured dimensions', () => {
 const round = roundFixture(100); round.status = 'COMPLETE';
 round.next10.forEach(action => { action.dimension = DIMENSIONS[0]; });
 const result = checkRound(round, now);
 assert.ok(result.errors.includes('TEN_NEXT_ACTIONS_REQUIRED'));
 assert.ok(result.errors.includes('Q10_COMPLETION_FORBIDDEN'));
});

test('Q10 prioritizes the largest commercial deficit and reports measured gaps in next actions', () => {
 const round = roundFixture();
 round.dimensions[3].jayt.score = 60;
 const prepared = prepareRound(round);
 assert.equal(prepared.next10.length, 10);
 assert.equal(prepared.next10[0].dimension, 'interaction');
 assert.match(prepared.next10[1].action, /40/);
 assert.match(prepared.next10[1].action, /35/);
 assert.equal(checkRound(prepared, now).ok, true);
 assert.equal(checkRound(prepared, now).status, 'CONTINUE');
});

test('account aliases cannot duplicate credentials, quota or parallel slots', () => {
 const input = fixture();
 input.accounts[1].environment = input.accounts[0].environment;
 assert.throws(() => planDispatch(input), /DUPLICATE_ACCOUNT_ENVIRONMENT/);
 input.accounts[1].enabled = false;
 const plan = planDispatch(input);
 assert.equal(plan.assignments.length, 3);
 assert.equal(plan.waiting.length, 2);
});

test('exhausted/busy/stale accounts alert without dropping other available work', () => {
 const input = fixture(); input.accounts[0].remaining = 0; input.accounts[1].busy = true;
 const plan = planDispatch(input);
 assert.equal(plan.ok, false); assert.equal(plan.assignments.length, 1); assert.equal(plan.waiting.length, 4); assert.ok(plan.alert);
 input.accounts[2].observedAt = '2026-11-09T07:29:59Z';
 assert.equal(planDispatch(input).assignments.length, 0);
 assert.equal(planDispatch(input).status, 'CAPACITY_OR_FRESH_QUOTA_REQUIRED');
});

test('claims avoid duplicate launches; pre-launch failure retries, missing result keeps claim', () => {
 const input = fixture(); const plan = planDispatch(input);
 const previous = settleClaims({assignments: []}, plan, [{...plan.assignments[0], success: false, started: false}]);
 assert.equal(previous.assignments.length, 4);
 const retry = planDispatch({...input, previous});
 assert.equal(retry.assignments.length, 1); assert.equal(retry.assignments[0].itemId, plan.assignments[0].itemId);
 assert.equal(retry.skipped.length, 4);
 assert.throws(() => planDispatch({...input, accounts: [...input.accounts, input.accounts[0]]}), /DUPLICATE/);
 input.backlog[0].dependsOn = ['V2-2'];
 const blocked = planDispatch(input);
 assert.equal(blocked.assignments.length, 4);
 assert.deepEqual(blocked.blocked, [{itemId: 'V2-1', errors: ['DEPENDENCY_NOT_DONE']}]);
});

test('dispatcher validates each brief independently; workflow enforces global gates', () => {
 const input = fixture();
 input.ideas.forEach(idea => { idea.taskIds = []; idea.notes = ''; });
 assert.equal(checkIdeas(input).ok, false);
 assert.equal(checkRound({status: 'COMPLETE'}, now).ok, false);
 input.backlog[0].brief = input.backlog[0].brief.replace('CHAN_DUNG_KHACH_JAYT.md', '');
 input.backlog[1].brief = input.backlog[1].brief.replace('mục: KH-2', 'mục: KH-999');
 const plan = planDispatch(input);
 assert.equal(plan.ok, false);
 assert.deepEqual(plan.blocked.map(item => item.itemId), ['V2-1', 'V2-2']);
 assert.equal(plan.assignments.length, 3);
 assert.equal(plan.waiting.length, 0);
 const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/autonomy-gates.yml'), 'utf8');
 for (const id of ['ideas', 'q10']) assert.match(workflow, new RegExp('id: ' + id + '\\s+continue-on-error: true'));
 assert.match(workflow, /if: always\(\) && needs\.plan\.outputs\.hasAssignments == 'true'/);
 assert.ok(!workflow.includes('AUTONOMY_INPUT_RUN_ID'));
 assert.match(workflow, /name: autonomy-inputs/);
 assert.match(workflow, /node scripts\/produce-autonomy-inputs\.cjs --issues/);
});

test('workflow blocks allocation, reservation and workers unless both gates succeed', () => {
 const {runInNewContext} = require('node:vm');
 const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/autonomy-gates.yml'), 'utf8');
 const condition = id => {
  const match = workflow.match(new RegExp('id: ' + id + '\\n        if: ([^\\n]+)'));
  assert.ok(match, id + ' must have a gate condition');
  return match[1];
 };
 const dispatch = condition('dispatch'), reservation = condition('reservation');
 const output = workflow.match(/hasAssignments: \$\{\{ (.+) \}\}/)[1];
 const worker = workflow.match(/  codex:\n    needs: plan\n    if: ([^\n]+)/)[1];
 const evaluate = (expression, context) => runInNewContext(expression, {always: () => true, ...context});
 for (const ideas of ['success', 'failure', 'skipped', 'cancelled']) {
  for (const q10 of ['success', 'failure', 'skipped', 'cancelled']) {
   // Even stale dispatch outputs and successful reservations cannot bypass a failed gate.
   const steps = {ideas: {outcome: ideas}, q10: {outcome: q10},
    dispatch: {outputs: {hasAssignments: 'true'}}, reservation: {outcome: 'success'}, cacheReserved: {outcome: 'success'}};
   const allowed = ideas === 'success' && q10 === 'success';
   assert.equal(evaluate(dispatch, {steps}), allowed, `dispatch: ${ideas}/${q10}`);
   assert.equal(evaluate(reservation, {steps}), allowed, `reservation: ${ideas}/${q10}`);
   const hasAssignments = evaluate(output, {steps});
   assert.equal(hasAssignments, allowed ? 'true' : 'false');
   assert.equal(evaluate(worker, {needs: {plan: {outputs: {hasAssignments}}}}), allowed);
  }
 }
});

test('finished workers free parallel slots; old quota cannot be spent again before refresh', () => {
 const input = fixture(); const plan = planDispatch(input);
 const previous = settleClaims({assignments: []}, plan, plan.assignments.map(item => ({...item, success: true})));
 input.backlog.push({...input.backlog[0], id: 'V2-6'});
 const oldQuota = planDispatch({...input, previous});
 assert.equal(oldQuota.assignments.length, 0); assert.equal(oldQuota.status, 'QUOTA_EXHAUSTED');
 input.accounts.forEach(account => { account.observedAt = new Date(now + 1).toISOString(); });
 const fresh = planDispatch({...input, previous, now: now + 1});
 assert.equal(fresh.assignments.length, 1); assert.equal(fresh.assignments[0].itemId, 'V2-6');
});

test('failed executions free slots but cannot reuse consumed quota before a fresh measurement', () => {
 const input = fixture(), plan = planDispatch(input);
 const results = plan.assignments.map(assignment => ({...assignment, success: false}));
 const previous = settleClaims({assignments: []}, plan, results);
 assert.equal(previous.assignments.length, 0);
 assert.equal(previous.failedAttempts.length, 5);
 const retry = planDispatch({...input, previous});
 assert.equal(retry.assignments.length, 0);
 assert.equal(retry.waiting.length, 5);
 assert.equal(retry.status, 'QUOTA_EXHAUSTED');
 const repeated = settleClaims(previous, plan, results);
 assert.equal(repeated.failedAttempts.length, 5, 'settlement must be idempotent');
 input.accounts.forEach(account => { account.observedAt = new Date(now + 1).toISOString(); });
 const refreshed = planDispatch({...input, previous: repeated, now: now + 1});
 assert.equal(refreshed.assignments.length, 5);
 assert.equal(refreshed.waiting.length, 0);
});

test('stale, incomplete or conflicting worker results never release a current claim', () => {
 const plan = planDispatch(fixture(1)), assignment = plan.assignments[0];
 for (const results of [
  [{...assignment, assignedAt: '2026-11-08T08:00:00Z', success: false}],
  [{itemId: assignment.itemId, accountId: assignment.accountId, success: false}],
  [{...assignment, success: true}, {...assignment, success: false}],
 ]) {
  const previous = settleClaims({assignments: []}, plan, results);
  assert.equal(previous.assignments.length, 1);
  assert.equal(previous.assignments[0].workerFinished, false);
  assert.equal(planDispatch({...fixture(1), previous}).skipped.length, 1);
 }
});

test('pre-launch reservations survive interruption and settlement releases only explicit failures', () => {
 const input = fixture(), plan = planDispatch(input);
 const reserved = settleClaims({assignments: []}, plan, []);
 assert.equal(reserved.assignments.length, 5);
 assert.equal(planDispatch({...input, previous: reserved}).assignments.length, 0);
 const settled = settleClaims(reserved, plan, [
  {...plan.assignments[0], success: false, started: false}, {...plan.assignments[1], success: true},
 ]);
 assert.equal(settled.assignments.length, 4);
 assert.equal(settled.assignments.find(item => item.itemId === plan.assignments[1].itemId).workerFinished, true);
 const retry = planDispatch({...input, previous: settled});
 assert.deepEqual(retry.assignments.map(item => item.itemId), [plan.assignments[0].itemId]);
 const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/autonomy-gates.yml'), 'utf8');
 assert.ok(workflow.indexOf('--reserve ') < workflow.indexOf('  codex:\n'));
 assert.match(workflow, /steps\.reservation\.outcome == 'success' && steps\.cacheReserved\.outcome == 'success'/);
 assert.match(workflow, /key: codex-claims-.*-reserved/);
 assert.match(workflow, /key: codex-claims-.*-settled/);
});

test('CLI persists reservations before launch and releases failed workers on settlement', () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-claims-'));
 try {
  const plan = planDispatch(fixture()), file = name => path.join(dir, name);
  fs.writeFileSync(file('plan.json'), JSON.stringify(plan));
  const reserve = spawnSync(process.execPath, ['scripts/dispatch-ready-codex.cjs', '--reserve', file('plan.json'), '--claims', file('claims.json')], {encoding: 'utf8'});
  assert.equal(reserve.status, 0, reserve.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file('claims.json'))).assignments.length, 5);
  fs.mkdirSync(file('results'));
  fs.writeFileSync(file('results/result.json'), JSON.stringify([{...plan.assignments[0], success: false}]));
  const settle = spawnSync(process.execPath, ['scripts/dispatch-ready-codex.cjs', '--settle', file('results'), '--plan', file('plan.json'), '--claims', file('claims.json')], {encoding: 'utf8'});
  assert.equal(settle.status, 0, settle.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file('claims.json.previous'))).assignments.length, 5);
  const claims = JSON.parse(fs.readFileSync(file('claims.json'))).assignments;
  assert.equal(claims.length, 4);
  assert.equal(JSON.parse(fs.readFileSync(file('claims.json'))).failedAttempts.length, 1);
  assert.ok(!claims.some(claim => claim.itemId === plan.assignments[0].itemId));
 } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('CLI failure preserves previous state; atomic replacement keeps rollback copy', () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-autonomy-'));
 try {
  const input = fixture(1), file = name => path.join(dir, name);
  atomicWrite(file('gate.json'), {last: 'usable'});
  fs.writeFileSync(file('ideas.md'), '| ID | Trạng thái | Nội dung | Phòng chủ trì | Đã giao | Ghi chú |\n| KH-1 | CHƯA CÓ | x | Dữ liệu | V2-1 | ARGON: x |\n');
  fs.writeFileSync(file('backlog.json'), JSON.stringify(input.backlog));
  fs.writeFileSync(file('snapshot.json'), JSON.stringify(input.snapshot));
  fs.writeFileSync(file('proposals.json'), '[]');
  const cli = ['scripts/so-y-tuong-kiem.cjs', '--ideas', file('ideas.md'), '--backlog', file('backlog.json'), '--snapshot', file('snapshot.json'), '--proposals', file('proposals.json'), '--now', timestamp, '--out', file('gate.json')];
  assert.equal(spawnSync(process.execPath, cli, {encoding: 'utf8'}).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file('gate.json.previous'))), {last: 'usable'});
  const last = fs.readFileSync(file('gate.json'), 'utf8');
  input.backlog[0].brief = 'thiếu chân dung khách'; fs.writeFileSync(file('backlog.json'), JSON.stringify(input.backlog));
  assert.equal(spawnSync(process.execPath, cli, {encoding: 'utf8'}).status, 1);
  assert.equal(fs.readFileSync(file('gate.json'), 'utf8'), last);
 } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
