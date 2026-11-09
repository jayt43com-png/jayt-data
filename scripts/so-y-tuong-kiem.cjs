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

function checkIdeas({ideas, backlog, snapshot, proposals, now = Date.now()}) {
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

if (require.main === module) {
 try {
  const options = args();
  const ideasFile = options.ideas || 'docs-argon/SO_Y_TUONG_CHU_TICH.md';
  output(checkIdeas({ideas: parseIdeas(read(ideasFile)),
   backlog: parseBacklog(read(options.backlog || 'state/autonomy/BACKLOG.md')),
   snapshot: json(options.snapshot || 'src/site-snapshot.json'),
   proposals: json(options.proposals || 'state/autonomy/argon-proposals.json'),
   now: options.now ? Date.parse(options.now) : Date.now()}), options);
 } catch (error) { console.error('SO_Y_TUONG_GATE: ' + error.message); process.exitCode = 1; }
}

module.exports = {checkIdeas, checkBrief};
