'use strict';
const {checkIdeas, loadInputs} = require('./so-y-tuong-kiem.cjs');
const {evaluateRound} = require('./vong-thiet-ke.cjs');

function planDispatch({backlog, accounts, now = Date.now()}) {
 if (!Array.isArray(backlog) || !Array.isArray(accounts)) throw Error('DISPATCH_INPUT_MISSING');
 const ready = backlog.filter(item => item.status === 'READY');
 if (new Set(ready.map(item => item.id)).size !== ready.length || ready.some(item => !/^V2-\d+$/.test(item.id))) throw Error('TASK_ID_INVALID');
 if (new Set(accounts.map(account => account.id)).size !== accounts.length) throw Error('ACCOUNT_DUPLICATE');
 const available = accounts.filter(account => account.status === 'idle' && Number.isInteger(account.remainingTasks) &&
  account.remainingTasks > 0 && Date.parse(account.quotaExpiresAt) > now &&
  Date.parse(account.checkedAt) <= now && now - Date.parse(account.checkedAt) <= 30 * 60000);
 if (available.some(account => !/^[a-z0-9-]+$/.test(account.id))) throw Error('ACCOUNT_ID_INVALID');
 const batches = available.map(account => ({accountId: account.id, tasks: [], capacity: account.remainingTasks}));
 const unassigned = [];
 let cursor = 0;
 for (const item of ready) {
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
 return {ok: unassigned.length === 0, reason: unassigned.length ? 'CODEX_QUOTA_EXHAUSTED_OR_STALE' : null,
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
 const plan = planDispatch({backlog: input.backlog, accounts, now});
 if (!plan.ok) throw Error(plan.reason + ':' + plan.unassigned.join(','));
 return plan;
}

if (require.main === module) {
 (async () => {
  try {
   if (process.argv[2] === '--run-batch') {
    const batch = JSON.parse(process.env.CODEX_BATCH);
    // Recheck source, quota and brief gates immediately before execution.
    const current = prepare();
    const expected = current.batches.find(row => row.accountId === batch.accountId);
    if (!expected || JSON.stringify(batch) !== JSON.stringify(expected)) throw Error('DISPATCH_PLAN_CHANGED');
    await dispatch({ok: true, batches: [expected]}, runAdapter);
    console.log('CODEX_BATCH_COMPLETED');
   } else console.log(JSON.stringify(prepare(process.argv[2])));
  } catch (error) {
   console.error(error.code === 'ENOENT' ? 'OPERATIONAL_INPUT_MISSING' : error.message);
   process.exitCode = 1;
  }
 })();
}
module.exports = {planDispatch, dispatch, prepare, runAdapter};
