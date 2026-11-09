'use strict';
const fs = require('node:fs');

const text = value => typeof value === 'string' && value.trim().length > 0;
const ids = value => [...new Set(String(value).match(/\bV2-\d+\b/g) || [])];
const clean = value => value.replace(/[*`]/g, '').trim();

// Only the operational table is authoritative; appendix copies are not new ideas.
function parseIdeas(markdown) {
 const rows = [];
 let columns;
 for (const line of markdown.split(/\r?\n/)) {
  if (!line.trim().startsWith('|')) { columns = undefined; continue; }
  const cells = line.trim().slice(1, -1).split(/(?<!\\)\|/).map(clean);
  if (cells[0] === 'ID') { columns = cells; continue; }
  if (!columns || cells.every(cell => /^:?-+:?$/.test(cell))) continue;
  const get = name => cells[columns.indexOf(name)] || '';
  if (!columns.includes('Đã giao')) continue;
  if (!/^[A-Z]+-\d+$/.test(cells[0])) continue;
  rows.push({id: cells[0], status: get('Trạng thái'), owner: get('Phòng chủ trì'),
   assignment: get('Đã giao'), notes: get('Ghi chú')});
 }
 return rows;
}

function parseBacklog(markdown) {
 const sections = markdown.split(/(?=^#{1,6}\s+.*\bV2-\d+\b)/m);
 return sections.flatMap(section => {
  const heading = section.split(/\r?\n/, 1)[0];
  const id = ids(heading)[0];
  return id ? [{id, status: /\[([^\]]+)\]/.exec(heading)?.[1] || '', brief: section}] : [];
 });
}

function checkBrief(item, ideaIds) {
 const errors = [];
 const brief = item.brief || '';
 if (!brief.includes('CHAN_DUNG_KHACH_JAYT.md')) errors.push('BRIEF_CUSTOMER_MISSING');
 const references = /Tuân thủ SO_Y_TUONG(?:_CHU_TICH)?\.md,\s*mục:\s*([^\n]+)/i.exec(brief)?.[1] || '';
 if (![...ideaIds].some(id => new RegExp('(?:^|[^A-Z0-9-])' + id + '(?![A-Z0-9-])').test(references))) errors.push('BRIEF_IDEA_MISSING');
 if (!/^\s*(?:[-*]\s*)?Tự động:\s*\S+/m.test(brief)) errors.push('BRIEF_AUTOMATION_MISSING');
 return errors.map(code => ({id: item.id, code}));
}

function checkIdeas({ideas, backlog, snapshot, progress, now = Date.now()}) {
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
  errors.push(...checkBrief(task, new Set(all.map(idea => idea.id))));
 }
 const seen = new Set();
 for (const idea of all) {
  const fail = code => errors.push({id: idea.id, code});
  if (seen.has(idea.id)) fail('IDEA_DUPLICATE');
  seen.add(idea.id);
  if (!/ARGON:\s*\S+/.test(idea.notes || '')) fail('ARGON_MISSING');
  const taskIds = ids(idea.assignment);
  if (idea.status !== 'ĐÃ CÓ') {
   if (!text(idea.owner) || /^[-—]+$/.test(idea.owner)) fail('OWNER_MISSING');
   if (!taskIds.length) fail('OPEN_WITHOUT_V2');
  }
  for (const taskId of taskIds) {
   if (!byTask.has(taskId)) { fail('TASK_NOT_IN_BACKLOG:' + taskId); continue; }
   errors.push(...checkBrief(byTask.get(taskId), new Set([idea.id])));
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
  const result = checkIdeas(loadInputs(process.argv[2]));
  console.log(JSON.stringify(result)); process.exitCode = result.ok ? 0 : 1;
 } catch { console.error('INPUT_MISSING_OR_INVALID'); process.exitCode = 1; }
}
module.exports = {parseIdeas, parseBacklog, checkBrief, checkIdeas, loadInputs};
