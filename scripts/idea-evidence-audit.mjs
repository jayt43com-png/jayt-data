import {readFile, writeFile, mkdir, access} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// Idea evidence audit (V2-10806): the Chairman's idea book lists its ideas by ID; this module does NOT trust the hand-written status column.
// Each idea is classified from the BACKLOG and the repository:
//   DONE_CO_BANG_CHUNG  a DONE BACKLOG item names the idea id AND has a KET_QUA (state/<V2-id>.report.md or a RESULT/KET_QUA line)
//                       AND names a code file that exists in the repo AND a test file that exists in the repo
//   DONE_THIEU          some BACKLOG item names the idea id (any status) but one of the four proofs is missing
//   CHUA                no BACKLOG item names the idea id
// Output is deterministic (ideas in book order, evidence arrays sorted), so a re-run gives byte-identical JSON.

const CODE_FILE = /\b((?:lib|scripts|src|qa|config)\/[\w./-]+\.(?:mjs|cjs|js|ps1))\b/g;
const TEST_FILE = /\b(tests\/[\w./-]+\.test\.(?:mjs|cjs|js))\b/g;
const exists = async path => { try { await access(path); return true; } catch { return false; } };
const cells = line => line.split('|').slice(1, -1).map(cell => cell.trim());
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Ideas = every distinct ID found in the first column of every table whose header starts with "ID" (open items, decisions, the 17 audit sections, the 10 implicit YN ideas).
// 17/11 count of the book: 132 table rows, 80 distinct IDs (open-items rows repeat audit rows). The brief said 81; the file has 80, so the module reports what it finds and the test compares against the file itself.
export function parseIdeas(markdown) {
 const ideas = [], seen = new Set();
 let inTable = false;
 for (const line of String(markdown).split(/\r?\n/)) {
  if (!line.startsWith('|')) { inTable = false; continue; }
  const row = cells(line);
  if (/^ID$/i.test(row[0] ?? '')) { inTable = true; continue; }
  if (!inTable) continue;
  const id = (row[0] ?? '').replace(/[*`\s]/g, '');
  if (!/^[A-Z]{2,4}-\d{1,3}$/.test(id) || seen.has(id)) continue;
  seen.add(id);
  const text = row.slice(1).map(cell => cell.replace(/[*`]/g, '')).filter(Boolean);
  ideas.push({id, status_written: /^(ĐÃ CÓ|MỘT PHẦN|CHƯA CÓ|CHƯA)/iu.test(text[0] ?? '') ? text[0] : '', title: (text.find(value => value.length > 24) ?? text[0] ?? '').slice(0, 160)});
 }
 return ideas;
}
// A BACKLOG item = a "- [STATUS] V2-N | title" line plus its indented lines.
export function parseBacklog(text) {
 const items = [];
 let current = null;
 for (const line of String(text).split(/\r?\n/)) {
  const head = /^- \[([A-Z]+)\] (V2-\d+) \| (.*)$/.exec(line);
  if (head) { current = {status: head[1], id: head[2], lines: [line]}; items.push(current); }
  else if (current && /^\s/.test(line)) current.lines.push(line);
  else if (line.trim() === '') continue;
  else current = null;
 }
 return items.map(item => ({status: item.status, id: item.id, text: item.lines.join('\n')}));
}

const unique = list => [...new Set(list)].sort();
const matchAll = (text, pattern) => unique([...text.matchAll(pattern)].map(match => match[1]));

export async function auditIdeaEvidence({ideasPath, backlogPath, repoRoot = '.', stateDir, outPath, now = null} = {}) {
 const ideas = parseIdeas(await readFile(ideasPath, 'utf8'));
 const items = parseBacklog(await readFile(backlogPath, 'utf8'));
 const states = stateDir ?? join(dirname(resolve(backlogPath)), 'state');
 const root = resolve(repoRoot);
 const proofs = new Map();
 const proofFor = async item => {
  if (proofs.has(item.id)) return proofs.get(item.id);
  const report = await exists(join(states, item.id + '.report.md')), resultLine = /KET_QUA|RESULT:\s*DONE/.test(item.text);
  const code = [], tests = [];
  for (const file of matchAll(item.text, CODE_FILE)) if (await exists(join(root, file))) code.push(file);
  for (const file of matchAll(item.text, TEST_FILE)) if (await exists(join(root, file))) tests.push(file);
  // The repo convention tests/<basename>.test.<ext> counts as the test of a named code file when it exists.
  for (const file of code) { const base = file.split('/').pop().replace(/\.[^.]+$/, ''); for (const ext of ['mjs', 'cjs']) { const guess = 'tests/' + base + '.test.' + ext; if (!tests.includes(guess) && await exists(join(root, guess))) tests.push(guess); } }
  tests.sort();
  const proof = {ket_qua: report || resultLine, code, tests};
  proofs.set(item.id, proof);
  return proof;
 };
 const rows = [];
 for (const idea of ideas) {
  const pattern = new RegExp('(?<![A-Z0-9-])' + escape(idea.id) + '(?![A-Z0-9-])');
  const mentioning = items.filter(item => pattern.test(item.text));
  let classification = 'CHUA', best = null;
  if (mentioning.length) {
   classification = 'DONE_THIEU';
   for (const item of mentioning) {
    const proof = await proofFor(item), full = item.status === 'DONE' && proof.ket_qua && proof.code.length && proof.tests.length;
    if (full) { classification = 'DONE_CO_BANG_CHUNG'; best = {item, proof}; break; }
    if (!best) best = {item, proof};
   }
  }
  rows.push({id: idea.id, status_written: idea.status_written, classification,
   backlog_items: mentioning.map(item => item.id + ':' + item.status).sort(),
   evidence: best ? {item: best.item.id, status: best.item.status, ket_qua: best.proof.ket_qua, code: best.proof.code, tests: best.proof.tests} : null});
 }
 const counts = {DONE_CO_BANG_CHUNG: 0, DONE_THIEU: 0, CHUA: 0};
 for (const row of rows) counts[row.classification]++;
 const result = {schema: 'jayt-idea-evidence-v1', total: rows.length, counts, ideas: rows, ...(now ? {generated_at: new Date(now).toISOString()} : {})};
 if (outPath) { await mkdir(dirname(resolve(outPath)), {recursive: true}); await writeFile(outPath, JSON.stringify(result, null, 1) + '\n'); }
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const arg = name => process.argv.find(value => value.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
  const ideasPath = arg('ideas') ?? 'D:/Công Việc MMO/OPC JayT/00_COMMAND_CENTER/SO_Y_TUONG_CHU_TICH.md';
  const backlogPath = arg('backlog') ?? '../BACKLOG.md';
  const result = await auditIdeaEvidence({ideasPath, backlogPath, repoRoot: arg('root') ?? '.', outPath: arg('out') ?? 'state/idea-evidence.json'});
  console.log(JSON.stringify({total: result.total, counts: result.counts}));
 } catch (error) { console.error('IDEA_EVIDENCE_AUDIT_FAILED', error.message); process.exitCode = 1; }
}
