'use strict';

const {nonempty, done, ids, parseIdeas, parseBacklog, read, json, args, output} = require('../lib/autonomy-input.cjs');

function checkBrief(task, ideas) {
 const errors = [];
 const brief = task.brief || '';
 const known = new Set((ideas || []).map(idea => idea.id));
 if (!brief.includes('CHAN_DUNG_KHACH_JAYT.md')) errors.push('BRIEF_CUSTOMER_REQUIRED');
 const cited = ids(brief.match(/Tuân thủ SO_Y_TUONG_CHU_TICH\.md,\s*mục:\s*([^\n]+)/iu)?.[1]);
 if (!task.ideaIds?.length || !cited.length || cited.some(id => !known.has(id) || !task.ideaIds.includes(id)) ||
     task.ideaIds.some(id => !cited.includes(id) || !known.has(id))) errors.push('BRIEF_IDEA_REQUIRED');
 if (!/Tự động:\s*\S/iu.test(brief)) errors.push('AUTOMATION_REQUIRED');
 if (!/Luật cứng:\s*\S/iu.test(brief)) errors.push('HARD_RULES_REQUIRED');
 return errors;
}

function checkIdeas(input) {
 if (Object.hasOwn(input, 'progress')) return checkOperationalIdeas(input);
 const {ideas, backlog, snapshot, proposals, now = Date.now()} = input;
 if (!Number.isFinite(now)) throw Error('VALID_CHECK_TIME_REQUIRED');
 const errors = [];
 const add = (id, code) => errors.push({id, code});
 if (!Array.isArray(ideas) || !ideas.length) add('INPUT', 'IDEAS_REQUIRED');
 if (!Array.isArray(backlog) || !backlog.length) add('INPUT', 'BACKLOG_REQUIRED');
 const shelves = new Map((snapshot?.shelves || []).map(shelf => [shelf.id, shelf]));
 if (snapshot?.schema !== 'site-snapshot-v1' || !shelves.size || snapshot.fixtureOnly !== false ||
     !Number.isFinite(Date.parse(snapshot.generatedAt)) || Date.parse(snapshot.generatedAt) > now ||
     now - Date.parse(snapshot.generatedAt) > 24 * 60 * 60 * 1000) add('INPUT', 'LIVE_SNAPSHOT_REQUIRED');
 const tasks = new Map();
 for (const task of backlog || []) {
  if (!/^V2-\d+$/.test(task.id) || tasks.has(task.id)) add(task.id, 'INVALID_OR_DUPLICATE_TASK');
  tasks.set(task.id, task);
 }
 const ideaMap = new Map((ideas || []).map(idea => [idea.id, idea]));
 if (ideaMap.size !== (ideas || []).length) add('INPUT', 'DUPLICATE_IDEA');
 for (const task of backlog || []) {
  for (const code of checkBrief(task, ideas)) add(task.id, code);
  if (!nonempty(task.snapshotNotApplicable) && !task.snapshotRefs?.length) add(task.id, 'SNAPSHOT_MAPPING_REQUIRED');
  for (const ref of task.snapshotRefs || []) {
   const shelf = shelves.get(ref.shelfId);
   const item = ref.itemId && shelf?.items?.find(item => item.id === ref.itemId);
   if (!shelf || (done(task.status) && (!item || item.status !== 'AVAILABLE' ||
       !Number.isFinite(Date.parse(item.expiresAt)) || Date.parse(item.expiresAt) <= now))) add(task.id, 'SNAPSHOT_EVIDENCE_MISSING');
  }
  if (done(task.status) && !nonempty(task.evidence)) add(task.id, 'RUNNING_EVIDENCE_REQUIRED');
 }
 for (const idea of ideas || []) {
  if (!/\bARGON:\s*\S/u.test(idea.notes || '')) add(idea.id, 'ARGON_REQUIRED');
  const linked = (idea.taskIds || []).map(id => tasks.get(id));
  if (!done(idea.status)) {
   if (!idea.taskIds?.length || idea.taskIds.some(id => !/^V2-\d+$/.test(id))) add(idea.id, 'OPEN_WITHOUT_V2');
   if (!nonempty(idea.owner)) add(idea.id, 'OWNER_REQUIRED');
  }
  for (let i = 0; i < linked.length; i++) {
   const task = linked[i];
   if (!task) { add(idea.id, 'BACKLOG_TASK_MISSING'); continue; }
   if (!task.ideaIds?.includes(idea.id)) add(idea.id, 'BACKLOG_IDEA_MISMATCH');
   if (!done(idea.status) && !done(task.status)) {
    if (!nonempty(task.owner) || !Number.isFinite(Date.parse(task.dueAt))) add(task.id, 'OWNER_OR_DEADLINE_REQUIRED');
    const progress = Date.parse(task.updatedAt || task.assignedAt);
    if (!Number.isFinite(progress) || progress > now) add(task.id, 'PROGRESS_TIME_REQUIRED');
    else if (now - progress > 24 * 60 * 60 * 1000) add(task.id, 'NO_PROGRESS_24H');
   }
  }
  if (done(idea.status) && (!linked.length || linked.some(task => !task || !done(task.status)))) add(idea.id, 'IDEA_COMPLETION_UNPROVEN');
 }
 const proposalIds = new Set();
 if (!Array.isArray(proposals)) add('QL-01', 'PROPOSAL_LEDGER_REQUIRED');
 for (const proposal of Array.isArray(proposals) ? proposals : []) {
  if (!nonempty(proposal.id) || proposalIds.has(proposal.id) || !ideaMap.has(proposal.ideaId) ||
      !['ACCEPT', 'REJECT', 'CHAIR'].includes(proposal.decision) || !nonempty(proposal.reason)) add('QL-01', 'PROPOSAL_DECISION_REQUIRED');
  proposalIds.add(proposal.id);
  if (proposal.decision === 'ACCEPT' && !tasks.get(proposal.taskId)?.ideaIds?.includes(proposal.ideaId)) add('QL-01', 'ACCEPTED_PROPOSAL_WITHOUT_TASK');
 }
 return {ok: errors.length === 0, checkedAt: new Date(now).toISOString(), checkedIdeas: ideas?.length || 0, errors};
}

const fs = require('node:fs');

const text = value => typeof value === 'string' && value.trim().length > 0;

function checkOperationalBrief(item, ideaIds) {
 const errors = [];
 const brief = item.brief || '';
 if (!brief.includes('CHAN_DUNG_KHACH_JAYT.md')) errors.push('BRIEF_CUSTOMER_MISSING');
 const references = /Tuân thủ SO_Y_TUONG(?:_CHU_TICH)?\.md,\s*mục:\s*([^\n]+)/i.exec(brief)?.[1] || '';
 if (![...ideaIds].some(id => new RegExp('(?:^|[^A-Z0-9-])' + id + '(?![A-Z0-9-])').test(references))) errors.push('BRIEF_IDEA_MISSING');
 if (!/^\s*(?:[-*]\s*)?Tự động:\s*\S+/m.test(brief)) errors.push('BRIEF_AUTOMATION_MISSING');
 return errors.map(code => ({id: item.id, code}));
}

function checkOperationalIdeas({ideas, backlog, snapshot, progress, now = Date.now()}) {
 const errors = [];
 if (!Array.isArray(ideas) || !ideas.length) errors.push({code: 'IDEAS_MISSING'});
 if (!Array.isArray(backlog) || !backlog.length) errors.push({code: 'BACKLOG_MISSING'});
 if (!snapshot || snapshot.schema !== 'site-snapshot-v1' || !Array.isArray(snapshot.shelves) ||
  !Number.isFinite(Date.parse(snapshot.generatedAt))) errors.push({code: 'SNAPSHOT_MISSING'});
 if (!progress || !Array.isArray(progress.items) || !Number.isFinite(Date.parse(progress.generatedAt)) ||
  now - Date.parse(progress.generatedAt) > 30 * 60000 || Date.parse(progress.generatedAt) > now) errors.push({code: 'PROGRESS_STALE'});
 const all = ideas || [];
 const byTask = new Map();
 for (const task of backlog || []) {
  if (byTask.has(task.id)) errors.push({id: task.id, code: 'BACKLOG_DUPLICATE'});
  byTask.set(task.id, task);
  errors.push(...checkOperationalBrief(task, new Set(all.map(idea => idea.id))));
 }
 const seen = new Set();
 for (const idea of all) {
  const fail = code => errors.push({id: idea.id, code});
  if (seen.has(idea.id)) fail('IDEA_DUPLICATE');
  seen.add(idea.id);
  if (!/ARGON:\s*\S+/.test(idea.notes || '')) fail('ARGON_MISSING');
  const taskIds = ids(idea.assignment).filter(id => /^V2-\d+$/.test(id));
  if (idea.status !== 'ĐÃ CÓ') {
   if (!text(idea.owner) || /^[-—]+$/.test(idea.owner)) fail('OWNER_MISSING');
   if (!taskIds.length) fail('OPEN_WITHOUT_V2');
  }
  for (const taskId of taskIds) {
   if (!byTask.has(taskId)) { fail('TASK_NOT_IN_BACKLOG:' + taskId); continue; }
   errors.push(...checkOperationalBrief(byTask.get(taskId), new Set([idea.id])));
   const state = progress?.items?.find(row => row.id === taskId);
   if (idea.status === 'ĐÃ CÓ') continue;
   if (!state || !text(state.assignee) || !Number.isFinite(Date.parse(state.dueAt)) ||
    !Number.isFinite(Date.parse(state.updatedAt)) || !Number.isFinite(Date.parse(state.assignedAt))) {
    fail('TASK_PROGRESS_MISSING:' + taskId); continue;
   }
   if (Date.parse(state.updatedAt) > now || Date.parse(state.assignedAt) > now ||
    Date.parse(state.updatedAt) < Date.parse(state.assignedAt)) fail('TASK_TIME_INVALID:' + taskId);
   if (now - Date.parse(state.updatedAt) >= 24 * 3600000) fail('TASK_STALLED_24H:' + taskId);
   if (now > Date.parse(state.dueAt)) fail('TASK_OVERDUE:' + taskId);
  }
  // A claim of completion must resolve to actual data in the supplied snapshot.
  if (idea.status === 'ĐÃ CÓ') {
   const evidence = progress?.items?.filter(row => taskIds.includes(row.id)).flatMap(row => row.snapshotItemIds || []) || [];
   const present = new Set((snapshot?.shelves || []).flatMap(shelf => (shelf.items || []).map(item => item.id)));
   if (!evidence.length || evidence.some(id => !present.has(id))) fail('DONE_WITHOUT_SNAPSHOT_EVIDENCE');
  }
 }
 return {ok: errors.length === 0, errors};
}

function loadInputs(root = '.') {
 const path = require('node:path');
 const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/^\uFEFF/, '');
 return {ideas: parseIdeas(read('SO_Y_TUONG.md')), backlog: parseBacklog(read('BACKLOG.md')),
  snapshot: JSON.parse(read('src/site-snapshot.json')), progress: JSON.parse(read('state/operations/progress.json'))};
}

if (require.main === module) {
 try {
  if (process.argv[2] && !process.argv[2].startsWith('--')) {
   output(checkIdeas(loadInputs(process.argv[2])), {});
   return;
  }
  const options = args();
  const ideasFile = options.ideas || 'docs-argon/SO_Y_TUONG_CHU_TICH.md';
  output(checkIdeas({ideas: parseIdeas(read(ideasFile)),
   backlog: parseBacklog(read(options.backlog || 'state/autonomy/BACKLOG.md')),
   snapshot: json(options.snapshot || 'src/site-snapshot.json'),
   proposals: json(options.proposals || 'state/autonomy/argon-proposals.json'),
   now: options.now ? Date.parse(options.now) : Date.now()}), options);
 } catch (error) { console.error('SO_Y_TUONG_GATE: ' + error.message); process.exitCode = 1; }
}

module.exports = {checkIdeas, checkBrief, parseIdeas, parseBacklog, loadInputs};
