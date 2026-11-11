'use strict';

const fs = require('node:fs');
const path = require('node:path');

const clean = value => String(value ?? '').replace(/[*`]/g, '').trim();
const nonempty = value => typeof value === 'string' && value.trim().length > 0 && !/^(?:—|-|chưa giao)$/iu.test(value.trim());
const done = status => /^(DONE|COMPLETE|ĐÃ CÓ|ĐÃ LÀM|XONG)$/iu.test(clean(status));
const ids = value => [...new Set(String(value ?? '').match(/\b[A-Z][A-Z0-9]*-\d+\b/g) || [])];

function taskIds(value) {
 const result = [];
 for (const match of String(value ?? '').matchAll(/\bV2-(\d+)((?:\s*(?:,|\/|\.\.)\s*(?:V2-)?\d+)*)/g)) {
  let last = Number(match[1]);
  result.push('V2-' + last);
  for (const suffix of match[2].matchAll(/(,|\/|\.\.)\s*(?:V2-)?(\d+)/g)) {
   const next = Number(suffix[2]);
   if (suffix[1] === '..') {
    if (next < last || next - last > 1000) throw Error('INVALID_V2_RANGE');
    for (let id = last + 1; id <= next; id++) result.push('V2-' + id);
   } else result.push('V2-' + next);
   last = next;
  }
 }
 return [...new Set(result)];
}

function parseIdeas(text) {
 const found = new Map();
 let headers = [];
 for (const line of text.split(/\r?\n/)) {
  if (!/^\s*(?:\||-\s+[A-Z]+-\d+\s*\|)/.test(line)) continue;
  const cells = line.replace(/^\s*-\s+/, '').split('|').map(clean);
  if (!cells[0]) cells.shift();
  if (!cells.at(-1)) cells.pop();
  if (cells[0] === 'ID') { headers = cells; continue; }
  // Dated supplements use: date | ID (title) | directive | assignee.
  if (/^\d{2}\/\d{2}(?:\/\d{4})?$/.test(cells[0])) {
   const id = cells[1]?.match(/^([A-Z][A-Z0-9]*-\d+)\b/)?.[1];
   if (id && !found.has(id)) found.set(id, {id, status: 'OPEN', owner: cells[3] || '',
    assignment: cells[3] || '', notes: cells.slice(4).join(' | '), taskIds: taskIds(cells[3])});
   continue;
  }
  if (!/^[A-Z][A-Z0-9]*-\d+$/.test(cells[0]) || found.has(cells[0])) continue;
  const get = name => cells[headers.indexOf(name)] || '';
  // The first (operational) table wins over the historical appendix.
  const bullet = !line.trim().startsWith('|');
  // Supplements put assignee + V2 IDs together, followed by a date. Older
  // six-column bullets can instead have a separate assignment column.
  const assignment = bullet ? cells.slice(3, 5).join(' | ') : get('Đã giao');
  found.set(cells[0], {
   id: cells[0], status: bullet ? cells[1] : get('Trạng thái'),
   owner: bullet ? cells[3] : get('Phòng chủ trì'),
   assignment,
   notes: bullet ? cells.slice(5).join(' | ') : get('Ghi chú'),
   taskIds: taskIds(assignment),
  });
 }
 return [...found.values()];
}

function parseBacklog(text) {
 const trimmed = text.trim();
 if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
  const data = JSON.parse(trimmed);
  if (!Array.isArray(data.items ?? data)) throw Error('BACKLOG_ITEMS_REQUIRED');
  return data.items ?? data;
 }
 const sections = text.split(/(?=^#{1,6}\s+(?:M[ụu]c\s+)?(?:\[[A-Z]+\]\s*)?V2-\d+\b)/gmu);
 return sections.flatMap(section => {
  const heading = section.match(/^#{1,6}\s+(?:M[ụu]c\s+)?(?:\[([A-Z]+)\]\s*)?(V2-\d+)\b([^\n]*)/mu);
  if (!heading) return [];
  const field = key => clean(section.match(new RegExp('^[ \\t]*(?:-[ \\t]*)?' + key + ':[ \\t]*([^\\r\\n]*)$', 'miu'))?.[1]);
  const references = section.match(/Tuân thủ SO_Y_TUONG_CHU_TICH\.md,\s*mục:\s*([^\n]+)/iu)?.[1] || '';
  return [{id: heading[2], status: heading[1] || heading[3].match(/\[(\w+)\]/)?.[1] || field('Trạng thái'),
   brief: section, ideaIds: ids(references), owner: field('Người làm'),
   dueAt: field('Mốc'), assignedAt: field('Giao lúc'), updatedAt: field('Tiến triển lúc'),
   dependsOn: taskIds(field('Phụ thuộc')),
   snapshotRefs: field('Snapshot').split(',').filter(Boolean).map(ref => {
    const [shelfId, itemId] = ref.trim().split('/');
    return {shelfId, ...(itemId ? {itemId} : {})};
   }), snapshotNotApplicable: field('Snapshot không áp dụng'), evidence: field('Bằng chứng')}];
 });
}

function read(file) { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); }
function json(file) { return JSON.parse(read(file)); }
function args(argv = process.argv.slice(2)) {
 const result = {};
 for (let i = 0; i < argv.length; i++) {
  if (!/^--[a-z-]+$/.test(argv[i])) throw Error('INVALID_ARGUMENT');
  result[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
 }
 return result;
}

// Failed validation never replaces the last usable state. Interrupted writes leave it intact.
function atomicWrite(file, value) {
 fs.mkdirSync(path.dirname(file), {recursive: true});
 const temp = file + '.' + process.pid + '.tmp';
 try {
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.previous');
  fs.renameSync(temp, file);
 } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function output(result, options) {
 if (options.out && result.ok) atomicWrite(options.out, result);
 console.log(JSON.stringify(result, null, 2));
 if (!result.ok) process.exitCode = 1;
}

module.exports = {clean, nonempty, done, ids, parseIdeas, parseBacklog, read, json, args, atomicWrite, output};
