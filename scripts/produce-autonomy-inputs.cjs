'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {args, json, parseBacklog, atomicWrite} = require('../lib/autonomy-input.cjs');
const {prepareRound, checkRound} = require('./vong-thiet-ke.cjs');

// Only repository collaborators may supply executable briefs or assessment evidence.
const trusted = issue => !issue.pull_request && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(issue.author_association);
const labels = issue => (issue.labels || []).map(label => typeof label === 'string' ? label : label.name);

function accountRegistry(value) {
 if (!Array.isArray(value) || value.some(account => !/^[a-zA-Z0-9_-]+$/.test(account.id) ||
     !/^codex-[a-zA-Z0-9_-]+$/.test(account.environment) || !Number.isInteger(account.maxParallel) ||
     account.maxParallel < 1 || account.maxParallel > 20) ||
     new Set(value.map(account => account.id)).size !== value.length ||
     new Set(value.map(account => account.environment)).size !== value.length) throw Error('INVALID_ACCOUNT_REGISTRY');
 return value.map(({id, environment, maxParallel}) => ({id, environment, maxParallel}));
}

function produceInputs(issues, now = Date.now()) {
 if (!Array.isArray(issues)) throw Error('ISSUES_REQUIRED');
 const backlog = [], seen = new Set();
 const sources = issues.filter(trusted);
 for (const issue of sources) {
  const id = issue.title?.match(/^(?:\[\w+\]\s*)?(V2-\d+)\b/)?.[1];
  if (!id) continue;
  if (seen.has(id)) throw Error('DUPLICATE_BACKLOG_ISSUE:' + id);
  seen.add(id);
  // Closing an issue without completing it must not unlock dependent work.
  const status = issue.state === 'closed' ? (issue.state_reason === 'completed' ? 'DONE' : 'CLOSED') : labels(issue).includes('READY') ? 'READY' : 'OPEN';
  const brief = `## [${status}] ${id}\n${issue.body || ''}`;
  const task = parseBacklog(brief)[0];
  if (!task) throw Error('UNPARSEABLE_BACKLOG_ISSUE:' + id);
  // Preserve actual progress fields; an issue edit is not proof of work progress.
  backlog.push({...task, source: issue.html_url});
 }
 const report = sources.filter(issue => labels(issue).includes('autonomy-q10') && issue.state === 'open')
  .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
 let assessment, assessmentError;
 if (report) {
  try {
   const block = report.body?.match(/```json\s*\n([\s\S]*?)\n```/);
   if (!block) throw Error('Q10_JSON_REQUIRED');
   assessment = JSON.parse(block[1]);
   if (!assessment?.round || !Array.isArray(assessment.round.dimensions) || !Array.isArray(assessment.proposals)) throw Error('Q10_ROUND_AND_PROPOSALS_REQUIRED');
  } catch {
   assessment = undefined;
   assessmentError = 'Q10_INVALID_ASSESSMENT';
  }
 }
 // Missing measurements are explicit gaps, never invented scores or completion.
 let round = assessment?.round || prepareRound({status: 'REVIEW', dimensions: []}), evaluation;
 try { evaluation = checkRound(round, now); }
 catch {
  assessment = undefined;
  assessmentError = 'Q10_INVALID_ASSESSMENT';
  round = prepareRound({status: 'REVIEW', dimensions: []});
  evaluation = checkRound(round, now);
 }
 return {backlog, round, evaluation, proposals: assessment?.proposals ?? null,
  source: {checkedAt: new Date(now).toISOString(), backlogIssues: backlog.map(task => task.source),
   assessmentIssue: report?.html_url || null,
   missing: assessment ? [] : [assessmentError || 'Q10_ASSESSMENT_REQUIRED', 'PROPOSAL_LEDGER_REQUIRED']}};
}

function quotaAccount(account, result, now = Date.now()) {
 const limits = result?.rateLimits;
 const windows = [limits?.primary, limits?.secondary].filter(Boolean);
 const measured = windows.length > 0 && windows.every(window => Number.isFinite(window.usedPercent) &&
  window.usedPercent >= 0 && window.usedPercent <= 100 && Number.isFinite(window.resetsAt) && window.resetsAt * 1000 > now);
 const available = measured && windows.every(window => window.usedPercent < 100);
 return {...account, enabled: measured, busy: false,
  // Provider percentages are not task counts. Admit at most the configured parallel
  // slots; the provider enforces consumption and the next tick measures again.
  remaining: available ? account.maxParallel : 0, observedAt: new Date(now).toISOString(),
  quotaUnit: 'parallel-admission', rateLimits: measured ? limits : null,
  error: measured ? null : 'LIVE_QUOTA_UNAVAILABLE'};
}

function readQuota(launch = () => spawn('codex', ['app-server'], {stdio: ['pipe', 'pipe', 'ignore']})) {
 return new Promise((resolve, reject) => {
  const child = launch();
  const lines = createInterface({input: child.stdout});
  const timer = setTimeout(() => finish(Error('QUOTA_TIMEOUT')), 30000);
  let finished = false;
  function finish(error, result) {
   if (finished) return;
   finished = true;
   clearTimeout(timer);
   lines.close();
   child.kill();
   if (error) reject(error); else resolve(result);
  }
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  child.on('error', error => finish(error));
  child.on('close', () => finish(Error('QUOTA_PROCESS_CLOSED')));
  child.stdin.on('error', error => finish(error));
  lines.on('line', line => {
   try {
    const message = JSON.parse(line);
    if (message.id === 1) {
     if (message.error) return finish(Error('QUOTA_INITIALIZE_FAILED'));
     send({method: 'initialized'});
     send({id: 2, method: 'account/rateLimits/read'});
    }
    if (message.id === 2) finish(message.error ? Error('QUOTA_READ_FAILED') : null, message.result);
   } catch { finish(Error('QUOTA_PROTOCOL_FAILED')); }
  });
  send({id: 1, method: 'initialize', params: {clientInfo: {name: 'jayt-autonomy', version: '1.0.0'}}});
 });
}

function publishInputs(directory, inputs, accounts) {
 accountRegistry(accounts);
 fs.mkdirSync(directory, {recursive: true});
 // Build in a new directory each run. Consumers only see the uploaded artifact
 // after every file is written; previous artifacts remain available for rollback.
 atomicWrite(path.join(directory, 'BACKLOG.md'), inputs.backlog);
 atomicWrite(path.join(directory, 'design-round.json'), inputs.round);
 atomicWrite(path.join(directory, 'design-result.json'), inputs.evaluation);
 atomicWrite(path.join(directory, 'argon-proposals.json'), inputs.proposals);
 atomicWrite(path.join(directory, 'codex-accounts.json'), accounts);
 atomicWrite(path.join(directory, 'sources.json'), inputs.source);
}

if (require.main === module) {
 (async () => { try {
  const options = args();
  if (options.quota) {
   const account = accountRegistry([JSON.parse(process.env.ACCOUNT_CONFIG)])[0];
   let result;
   try { result = await readQuota(); } catch { result = null; }
   atomicWrite(options.out, quotaAccount(account, result));
  } else if (options.registry) {
   atomicWrite(options.out, accountRegistry(JSON.parse(process.env.CODEX_ACCOUNTS || '[]')));
  } else {
   const issues = json(options.issues).flat();
   const registry = json(options.accounts);
   accountRegistry(registry);
   const measured = options.quotas && fs.existsSync(options.quotas) ? fs.readdirSync(options.quotas, {recursive: true})
    .filter(file => file.endsWith('.json')).map(file => json(path.join(options.quotas, file))) : [];
   const accounts = registry.map(account => {
    const matches = measured.filter(row => row.id === account.id && row.environment === account.environment);
    if (matches.length > 1) throw Error('DUPLICATE_QUOTA:' + account.id);
    return matches.length ? {...matches[0], ...account} : quotaAccount(account, null);
   });
   publishInputs(options.out, produceInputs(issues), accounts);
  }
 } catch (error) { console.error('AUTONOMY_PRODUCER: ' + error.message); process.exitCode = 1; } })();
}

module.exports = {accountRegistry, produceInputs, quotaAccount, readQuota, publishInputs};
