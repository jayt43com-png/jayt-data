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
 return {ideas, backlog, snapshot, accounts, now};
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

test('exhausted/busy/stale accounts alert without dropping other available work', () => {
 const input = fixture(); input.accounts[0].remaining = 0; input.accounts[1].busy = true;
 const plan = planDispatch(input);
 assert.equal(plan.ok, false); assert.equal(plan.assignments.length, 1); assert.equal(plan.waiting.length, 4); assert.ok(plan.alert);
 input.accounts[2].observedAt = '2026-11-09T07:29:59Z';
 assert.equal(planDispatch(input).assignments.length, 0);
 assert.equal(planDispatch(input).status, 'CAPACITY_OR_FRESH_QUOTA_REQUIRED');
});

test('claims avoid duplicate launches; failed worker retries, missing result keeps claim', () => {
 const input = fixture(); const plan = planDispatch(input);
 const previous = settleClaims({assignments: []}, plan, [{...plan.assignments[0], success: false}]);
 assert.equal(previous.assignments.length, 4);
 const retry = planDispatch({...input, previous});
 assert.equal(retry.assignments.length, 1); assert.equal(retry.assignments[0].itemId, plan.assignments[0].itemId);
 assert.equal(retry.skipped.length, 4);
 assert.throws(() => planDispatch({...input, accounts: [...input.accounts, input.accounts[0]]}), /DUPLICATE/);
 input.backlog[0].dependsOn = ['V2-2'];
 assert.throws(() => planDispatch(input), /DEPENDENCY_NOT_DONE/);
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
