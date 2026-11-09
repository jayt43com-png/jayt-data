'use strict';

const {nonempty, parseBacklog, read, json, args, output} = require('../lib/autonomy-input.cjs');
const fs = require('node:fs');
const {spawn} = require('node:child_process');

function planDispatch({backlog, accounts, previous = {assignments: []}, now = Date.now()}) {
 if (!Array.isArray(backlog) || !Array.isArray(accounts)) throw Error('BACKLOG_AND_ACCOUNTS_REQUIRED');
 const unique = (rows, pattern) => rows.every(row => pattern.test(row.id)) && new Set(rows.map(row => row.id)).size === rows.length;
 if (!unique(backlog, /^V2-\d+$/) || !unique(accounts, /^[a-zA-Z0-9_-]+$/)) throw Error('INVALID_OR_DUPLICATE_ID');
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
    reserved: claims.filter(assignment => Date.parse(assignment.assignedAt) >= Date.parse(account.observedAt)).length};
  });
 const assignments = [], waiting = [], skipped = [];
 for (const item of ready) {
  if (claimed.has(item.id)) { skipped.push(item.id); continue; }
  if (!nonempty(item.brief)) throw Error('BRIEF_REQUIRED:' + item.id);
  if ((item.dependsOn || []).some(id => !backlog.some(task => task.id === id && task.status === 'DONE'))) throw Error('DEPENDENCY_NOT_DONE:' + item.id);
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
 return {ok: waiting.length === 0, status: waiting.length ? exhausted ? 'QUOTA_EXHAUSTED' : 'CAPACITY_OR_FRESH_QUOTA_REQUIRED' : 'DISPATCHED',
  checkedAt: new Date(now).toISOString(), assignments, waiting, skipped,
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
 for (const assignment of plan.assignments) {
  const result = results.find(result => result.itemId === assignment.itemId && result.accountId === assignment.accountId);
  // No result is ambiguous (e.g. interrupted worker): retain the claim, never duplicate work.
  if (!result || result.success === true) claims.set(assignment.itemId, {...assignment, workerFinished: result?.success === true});
 }
 return {ok: true, assignments: [...claims.values()]};
}

if (require.main === module) {
 (async () => { try {
  const options = args();
  const {atomicWrite} = require('../lib/autonomy-input.cjs');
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
   const results = await executePlan({assignments: [assignment]}, () => runCodex(task.brief));
   atomicWrite(options.out, results);
   if (!results[0].success) process.exitCode = 1;
   return;
  }
  const result = planDispatch({backlog: parseBacklog(read(options.backlog || 'state/autonomy/BACKLOG.md')),
   accounts: json(options.accounts || 'state/autonomy/codex-accounts.json'),
   previous: options.previous ? json(options.previous) : undefined, now: options.now ? Date.parse(options.now) : Date.now()});
  // Partial dispatch remains actionable; quota exhaustion still exits nonzero and alerts CI.
  if (options.out && (result.ok || result.assignments.length)) {
   atomicWrite(options.out, result);
  }
  output(result, {...options, out: undefined});
 } catch (error) { console.error('CODEX_DISPATCH: ' + error.message); process.exitCode = 1; } })();
}

module.exports = {planDispatch, executePlan, settleClaims};
