'use strict';

const {parseIdeas, parseBacklog, read, json, args, output} = require('../lib/autonomy-input.cjs');
const {checkBrief} = require('./so-y-tuong-kiem.cjs');
const fs = require('node:fs');
const {spawn} = require('node:child_process');

function planDispatch(input) {
 const {backlog, accounts, ideas, previous = {assignments: []}, now = Date.now()} = input;
 if (accounts?.length && accounts.every(account => Object.hasOwn(account, 'remainingTasks') && !Object.hasOwn(account, 'enabled'))) return planBatchDispatch(input);
 if (!Number.isFinite(now)) throw Error('VALID_CHECK_TIME_REQUIRED');
 if (!Array.isArray(backlog) || !Array.isArray(accounts)) throw Error('BACKLOG_AND_ACCOUNTS_REQUIRED');
 const unique = (rows, pattern) => rows.every(row => pattern.test(row.id)) && new Set(rows.map(row => row.id)).size === rows.length;
 if (!unique(backlog, /^V2-\d+$/) || !unique(accounts, /^[a-zA-Z0-9_-]+$/)) throw Error('INVALID_OR_DUPLICATE_ID');
 // One environment carries one account credential; aliases must not multiply its quota.
 const enabledEnvironments = accounts.filter(account => account.enabled === true).map(account => account.environment);
 if (new Set(enabledEnvironments).size !== enabledEnvironments.length) throw Error('DUPLICATE_ACCOUNT_ENVIRONMENT');
 const ready = backlog.filter(item => item.status === 'READY');
 const claimed = new Set((previous.assignments || []).map(item => item.itemId));
 const available = accounts.filter(account => account.enabled === true && account.busy === false &&
  Number.isInteger(account.remaining) && account.remaining > 0 && Number.isInteger(account.maxParallel) && account.maxParallel > 0 &&
  /^[a-zA-Z0-9_-]+$/.test(account.environment) && Number.isFinite(Date.parse(account.observedAt)) &&
  Date.parse(account.observedAt) <= now && now - Date.parse(account.observedAt) <= 30 * 60 * 1000)
  .map(account => {
   const claims = (previous.assignments || []).filter(assignment => assignment.accountId === account.id);
   return {...account,
    assigned: claims.filter(assignment => !assignment.workerFinished && backlog.some(item => item.id === assignment.itemId && item.status !== 'DONE')).length,
    reserved: [...claims, ...(previous.failedAttempts || []).filter(attempt => attempt.accountId === account.id)]
     .filter(assignment => Date.parse(assignment.assignedAt) >= Date.parse(account.observedAt)).length};
  });
 const assignments = [], waiting = [], skipped = [], blocked = [];
 for (const item of ready) {
  if (claimed.has(item.id)) { skipped.push(item.id); continue; }
  const errors = checkBrief(item, ideas);
  if ((item.dependsOn || []).some(id => !backlog.some(task => task.id === id && task.status === 'DONE'))) errors.push('DEPENDENCY_NOT_DONE');
  if (errors.length) { blocked.push({itemId: item.id, errors}); continue; }
  available.sort((a, b) => a.assigned - b.assigned || a.id.localeCompare(b.id));
  const account = available.find(account => account.reserved < account.remaining && account.assigned < account.maxParallel);
  if (!account) { waiting.push(item.id); continue; }
  account.assigned++;
  account.reserved++;
  assignments.push({itemId: item.id, accountId: account.id, environment: account.environment, assignedAt: new Date(now).toISOString()});
 }
 const fresh = accounts.filter(account => account.enabled === true && Number.isInteger(account.remaining) && account.remaining >= 0 &&
  Number.isFinite(Date.parse(account.observedAt)) && Date.parse(account.observedAt) <= now && now - Date.parse(account.observedAt) <= 30 * 60 * 1000);
 const exhausted = waiting.length > 0 && fresh.length > 0 && fresh.every(account => account.remaining === 0 ||
  available.some(slot => slot.id === account.id && slot.reserved >= slot.remaining));
 return {ok: waiting.length === 0 && blocked.length === 0, status: waiting.length ? exhausted ? 'QUOTA_EXHAUSTED' : 'CAPACITY_OR_FRESH_QUOTA_REQUIRED' : blocked.length ? 'INVALID_READY_ITEMS' : 'DISPATCHED',
  checkedAt: new Date(now).toISOString(), assignments, waiting, skipped, blocked,
  alert: waiting.length ? 'Còn việc READY: cần tài khoản rảnh có hạn mức mới hoặc tăng số lượt song song đã xác nhận.' : null};
}

// The matrix runs these independently. Injection keeps the parallel execution test offline.
async function executePlan(plan, run) {
 return Promise.all(plan.assignments.map(async assignment => {
  try { return {...assignment, success: await run(assignment) === 0}; }
  catch { return {...assignment, success: false}; }
 }));
}

function runCodex(brief) {
 return new Promise((resolve, reject) => {
  const child = spawn('codex', ['exec', '--full-auto', '--json', '-'], {stdio: ['pipe', 'inherit', 'inherit'], timeout: 40 * 60 * 1000});
  child.on('error', reject);
  child.on('close', code => resolve(code ?? 1));
  child.stdin.on('error', () => {});
  child.stdin.end(brief + '\nChỉ sửa mục được giao. Không commit, không deploy, không sửa giao diện. Tuân thủ quy định trong kho.\n');
 });
}

function settleClaims(previous, plan, results) {
 const claims = new Map((previous.assignments || []).map(assignment => [assignment.itemId, assignment]));
 const attemptKey = assignment => JSON.stringify([assignment.itemId, assignment.accountId, assignment.assignedAt]);
 const failedAttempts = new Map((previous.failedAttempts || []).map(attempt => [attemptKey(attempt), attempt]));
 for (const assignment of plan.assignments) {
  const matching = results.filter(result => attemptKey(result) === attemptKey(assignment));
  const result = matching.length === 1 ? matching[0] : undefined;
  // No result is ambiguous (e.g. interrupted worker): retain the claim, never duplicate work.
  if (result?.success === false) {
   claims.delete(assignment.itemId);
   // A failed execution can still consume quota. Only a confirmed pre-launch failure is free.
   if (result.started !== false) failedAttempts.set(attemptKey(assignment), assignment);
  }
  else claims.set(assignment.itemId, {...assignment, workerFinished: result?.success === true});
 }
 return {ok: true, assignments: [...claims.values()], failedAttempts: [...failedAttempts.values()]};
}

const {checkIdeas, loadInputs} = require('./so-y-tuong-kiem.cjs');
const {evaluateRound} = require('./vong-thiet-ke.cjs');

function planBatchDispatch({backlog, accounts, now = Date.now()}) {
 if (!Array.isArray(backlog) || !Array.isArray(accounts)) throw Error('DISPATCH_INPUT_MISSING');
 const ready = backlog.filter(item => item.status === 'READY');
 if (new Set(ready.map(item => item.id)).size !== ready.length || ready.some(item => !/^V2-\d+$/.test(item.id))) throw Error('TASK_ID_INVALID');
 if (new Set(accounts.map(account => account.id)).size !== accounts.length) throw Error('ACCOUNT_DUPLICATE');
 const available = accounts.filter(account => account.status === 'idle' && Number.isInteger(account.remainingTasks) &&
  account.remainingTasks > 0 && Date.parse(account.quotaExpiresAt) > now &&
  Date.parse(account.checkedAt) <= now && now - Date.parse(account.checkedAt) <= 30 * 60000);
 if (available.some(account => !/^[a-z0-9-]+$/.test(account.id))) throw Error('ACCOUNT_ID_INVALID');
 const batches = available.map(account => ({accountId: account.id, tasks: [], capacity: account.remainingTasks}));
 const unassigned = [], blocked = [];
 let cursor = 0;
 for (const item of ready) {
  if ((item.dependsOn || []).some(id => !backlog.some(task => task.id === id && task.status === 'DONE'))) {
   blocked.push(item.id); unassigned.push(item.id); continue;
  }
  const choices = batches.filter(batch => batch.tasks.length < batch.capacity);
  if (!choices.length) { unassigned.push(item.id); continue; }
  let selected;
  for (let attempt = 0; attempt < batches.length; attempt++) {
   const batch = batches[cursor++ % batches.length];
   if (batch.tasks.length < batch.capacity) { selected = batch; break; }
  }
  selected.tasks.push({id: item.id, brief: item.brief});
 }
 // No partial publish: retain the caller's previous allocation when capacity is short.
 return {ok: unassigned.length === 0, reason: blocked.length ? 'DEPENDENCY_NOT_DONE' : unassigned.length ? 'CODEX_QUOTA_EXHAUSTED_OR_STALE' : null,
  unassigned, batches: unassigned.length ? [] : batches.filter(batch => batch.tasks.length).map(({capacity, ...batch}) => batch)};
}

async function dispatch(plan, runTask) {
 if (!plan.ok) throw Error(plan.reason);
 // Start every account before awaiting any account. Each account has one active task.
 return Promise.all(plan.batches.map(async batch => {
  const completed = [];
  for (const task of batch.tasks) {
   await runTask({accountId: batch.accountId, ...task});
   completed.push(task.id);
  }
  return {accountId: batch.accountId, completed};
 }));
}

function runAdapter(task, {command = 'jayt-codex-task', args = [], timeout = 20 * 60000} = {}) {
 const {spawn} = require('node:child_process');
 // Account credentials stay on the dedicated runner, never in a brief or matrix.
 const request = {...task, idempotencyKey: 'jayt-data:' + task.id};
 return new Promise((resolve, reject) => {
  const child = spawn(command, args, {shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']});
  let output = '', failure;
  const timer = setTimeout(() => { failure = 'CODEX_RUNNER_TIMEOUT'; child.kill(); }, timeout);
  child.on('error', () => { clearTimeout(timer); reject(Error('CODEX_RUNNER_UNAVAILABLE')); });
  child.stdin.on('error', () => {});
  child.stdout.on('data', data => {
   output += data;
   if (output.length > 65536) { failure = 'CODEX_RUNNER_OUTPUT_LIMIT'; child.kill(); }
  });
  child.on('close', code => {
   clearTimeout(timer);
   if (failure || code !== 0) { reject(Error(failure || 'CODEX_RUNNER_FAILED')); return; }
   try {
    const result = JSON.parse(output);
    if (result.status !== 'completed' || result.taskId !== task.id || result.accountId !== task.accountId ||
     result.idempotencyKey !== request.idempotencyKey || result.durableClaim !== true) throw Error();
    resolve({id: task.id, status: result.status});
   } catch { reject(Error('CODEX_RUNNER_ACK_INVALID')); }
  });
  child.stdin.end(JSON.stringify(request));
 });
}

function prepare(root = '.', now = Date.now()) {
 const fs = require('node:fs'), path = require('node:path');
 const input = loadInputs(root);
 if (input.snapshot.fixtureOnly !== false) throw Error('FIXTURE_SNAPSHOT_FORBIDDEN');
 const ideaGate = checkIdeas({...input, now});
 if (!ideaGate.ok) throw Error('IDEA_GATE_FAILED:' + JSON.stringify(ideaGate.errors));
 const round = JSON.parse(fs.readFileSync(path.join(root, 'state/operations/design-round.json'), 'utf8'));
 const q10 = evaluateRound(round);
 if (!q10.ok) throw Error('Q10_GATE_FAILED:' + q10.errors.join(','));
 const accounts = JSON.parse(fs.readFileSync(path.join(root, 'state/operations/codex-accounts.json'), 'utf8'));
 const plan = planBatchDispatch({backlog: input.backlog, accounts, now});
 if (!plan.ok) throw Error(plan.reason + ':' + plan.unassigned.join(','));
 return plan;
}


if (require.main === module) {
 (async () => { try {
  if (process.argv[2] === '--run-batch') {
   const batch = JSON.parse(process.env.CODEX_BATCH);
   const current = prepare();
   const expected = current.batches.find(row => row.accountId === batch.accountId);
   if (!expected || JSON.stringify(batch) !== JSON.stringify(expected)) throw Error('DISPATCH_PLAN_CHANGED');
   await dispatch({ok: true, batches: [expected]}, runAdapter);
   console.log('CODEX_BATCH_COMPLETED');
   return;
  }
  if (process.argv[2] && !process.argv[2].startsWith('--')) {
   console.log(JSON.stringify(prepare(process.argv[2])));
   return;
  }
  const options = args();
  const {atomicWrite} = require('../lib/autonomy-input.cjs');
  if (options.reserve) {
   const previous = fs.existsSync(options.claims) ? json(options.claims) : {assignments: []};
   atomicWrite(options.claims, settleClaims(previous, json(options.reserve), []));
   return;
  }
  if (options.settle) {
   const previous = fs.existsSync(options.claims) ? json(options.claims) : {assignments: []};
   const results = fs.readdirSync(options.settle, {recursive: true}).filter(file => file.endsWith('result.json'))
    .map(file => json(require('node:path').join(options.settle, file))).flat();
   atomicWrite(options.claims, settleClaims(previous, json(options.plan), results));
   return;
  }
  if (options.execute) {
   const plan = json(options.plan);
   const assignment = plan.assignments.find(item => item.itemId === options.execute && item.accountId === options.account);
   const task = parseBacklog(read(options.backlog)).find(item => item.id === options.execute && item.status === 'READY');
   if (!assignment || !task) throw Error('UNASSIGNED_TASK');
   if (checkBrief(task, parseIdeas(read(options.ideas || 'docs-argon/SO_Y_TUONG_CHU_TICH.md'))).length) throw Error('INVALID_BRIEF');
   const results = await executePlan({assignments: [assignment]}, () => runCodex(task.brief));
   atomicWrite(options.out, results);
   if (!results[0].success) process.exitCode = 1;
   return;
  }
  const result = planDispatch({backlog: parseBacklog(read(options.backlog || 'state/autonomy/BACKLOG.md')),
   ideas: parseIdeas(read(options.ideas || 'docs-argon/SO_Y_TUONG_CHU_TICH.md')),
   accounts: json(options.accounts || 'state/autonomy/codex-accounts.json'),
   previous: options.previous ? json(options.previous) : undefined, now: options.now ? Date.parse(options.now) : Date.now()});
  // Partial dispatch remains actionable; quota exhaustion still exits nonzero and alerts CI.
  if (options.out && (result.ok || result.assignments.length)) {
   atomicWrite(options.out, result);
  }
  output(result, {...options, out: undefined});
 } catch (error) { console.error('CODEX_DISPATCH: ' + error.message); process.exitCode = 1; } })();
}

module.exports = {planDispatch, executePlan, settleClaims, dispatch, prepare, runAdapter};
