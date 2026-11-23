import {readFile, writeFile, mkdir, access} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';

// V2-10827: the audit also looks in the studio repo (default ref opc/frame-gop) and at the Argon scores (state/frame-diem.json):
//   DONE_UI_CO_DIEM_ARGON  a UI idea has a DONE item (the Argon score is its review, so no KET_QUA needed) tied to a studio file by name or by a studio commit subject naming the item, that exists on the studio ref, and a "VERDICT: DAT" Argon score whose commit contains that file
//   rule ideas             an item names lib/*gate*.mjs that exists with its test -> evidenced via the gate even while the item is HOLD (evidence.via = "gate")
// Every row carries `nhom` (group by id prefix) and `missing` (what proof is absent; empty when evidenced). Nothing is invented: unreadable studio/score files are reported as STUDIO_UNREADABLE / DIEM_ARGON.
const GROUPS = {giao_dien: ['BS', 'MS', 'UX', 'CT', 'TU', 'GS', 'DN', 'TL'], du_lieu: ['CB', 'KC', 'SG', 'AF', 'YN'], noi_dung: ['ND'], luat: ['QD', 'QL', 'UT', 'HA', 'KH'], van_hanh: ['HT', 'GC']};
export const groupOf = id => Object.entries(GROUPS).find(([, prefixes]) => prefixes.includes(String(id).split('-')[0]))?.[0] ?? 'khac';
const STUDIO_FILE = /(?<![\w/.-])((?:[\w-]+\/)*[\w-]+\.(?:js|css|html))\b/g;
const GATE_FILE = /^lib\/[\w-]*gate[\w-]*\.mjs$/;
const git = (root, args) => execFileSync('git', ['-C', root, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024});
const loadStudioFiles = (root, ref) => { try { return new Set(git(root, ['ls-tree', '-r', '--name-only', ref]).split(/\r?\n/).filter(Boolean)); } catch { return null; } };
// Studio commits that name a BACKLOG item ("V2-123 ..." in the subject) prove which studio files that item changed: Map<item id, Set<file>>.
const loadStudioCommits = (root, ref) => { try { const map = new Map(); let ids = []; for (const line of git(root, ['log', ref, '--name-only', '--format=@@%s']).split(/\r?\n/)) { if (line.startsWith('@@')) { ids = [...new Set(line.match(/V2-\d+/g) ?? [])]; continue; } if (!line) continue; for (const id of ids) { if (!map.has(id)) map.set(id, new Set()); map.get(id).add(line); } } return map; } catch { return null; } };
// V2-10829: real commit per BACKLOG item: `git log --all` of the repo (and studio) -> Map<item id, newest short sha> from subject OR body naming the id. No commit found -> null, never filled in.
const loadCommitIndex = roots => { const map = new Map(); for (const root of roots.filter(Boolean)) { try { for (const block of git(root, ['log', '--all', '--format=@@%h%n%B']).split('@@').slice(1)) { const [sha, ...body] = block.split(/\r?\n/); for (const id of new Set(body.join('\n').match(/V2-\d+/g) ?? [])) if (!map.has(id)) map.set(id, sha.trim()); } } catch { /* repo unreadable: ids stay unmapped */ } } return map; };
// Idea -> item overrides (state/idea-item-map.json): {overrides: {ID: {items?: [V2-n], exclude?: [V2-n], chua?: true, note}}}. Fixes wrong text matches without editing the BACKLOG.
async function loadMap(path) { try { return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')).overrides ?? {}; } catch { return {}; } }
async function loadQueue(path) { try { const data = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')); return Array.isArray(data) ? data : data.items ?? []; } catch { return []; } }
const defaultFileAtSha = root => (sha, file) => { try { git(root, ['cat-file', '-e', sha + ':' + file]); return true; } catch { return false; } };
async function loadDiem(path) {
 try { const rows = JSON.parse((await readFile(path, 'utf8')).replace(/^﻿/, '')); return (Array.isArray(rows) ? rows : []).filter(row => typeof row?.sha === 'string' && String(row.ketluan ?? '').trim() === 'VERDICT: DAT'); } catch { return null; }
}

// Idea evidence audit (V2-10806): the Chairman's idea book lists its ideas by ID; this module does NOT trust the hand-written status column.
// Each idea is classified from the BACKLOG and the repository:
//   DONE_CO_BANG_CHUNG  a DONE BACKLOG item names the idea id AND has a KET_QUA (state/<V2-id>.report.md or a RESULT/KET_QUA line)
//                       AND names a code file that exists in the repo AND a test file that exists in the repo
//   DONE_THIEU          some BACKLOG item names the idea id (any status) but one of the four proofs is missing
//   CHUA                no BACKLOG item names the idea id and the book does not say DA CO with an evidence text\n//   DA_CO_THEO_SO       (V2-10847) the book says ĐÃ CÓ / DA CO with an evidence text but no BACKLOG item; the text is carried as is, the V2 items and studio files it names are checked (never invented)\n//   (V2-10850) an idea mapped to an Argon block in the map file gets DONE_UI_CO_DIEM_ARGON from that block score\n//   BO_DE_SAU           a Chairman decision override (state/idea-item-map.json decision: BO | DE_SAU)
// Output is deterministic (ideas in book order, evidence arrays sorted), so a re-run gives byte-identical JSON.

const CODE_FILE = /\b((?:lib|scripts|src|qa|config|functions|public|assets\/specs|migrations)\/[\w./-]+\.(?:mjs|cjs|js|ps1|sql))\b/g;
// V2-10852: tests/x.test.mjs (jayt-data), test/x.test.js (cc-cloud), qa/x.cjs (studio contract scripts).
const TEST_FILE = /\b((?:tests?\/[\w./-]+\.test|qa\/[\w-]+)\.(?:mjs|cjs|js))\b/g;
const exists = async path => { try { await access(path); return true; } catch { return false; } };
const cells = line => line.split('|').slice(1, -1).map(cell => cell.trim());
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Ideas = every distinct ID found in the first column of every table whose header starts with "ID" (open items, decisions, the 17 audit sections, the 10 implicit YN ideas).
// 17/11 count of the book: 132 table rows, 80 distinct IDs (open-items rows repeat audit rows). The brief said 81; the file has 80, so the module reports what it finds and the test compares against the file itself.
const foldText = text => String(text).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
// V2-10847: the status may sit in any column ("| **BS-01** | ... | **ĐÃ CÓ** | evidence |", "| BS-02 | DA CO (Argon 20/11) | ..."): a short cell that starts with da co / mot phan / chua co.
const STATUS_CELL = /^(da co|mot phan|chua co)\b/;
export function parseIdeas(markdown) {
 const ideas = [], byId = new Map();
 let inTable = false;
 for (const line of String(markdown).split(/\r?\n/)) {
  if (!line.startsWith('|')) { inTable = false; continue; }
  const row = cells(line);
  if (/^ID$/i.test(row[0] ?? '')) { inTable = true; continue; }
  if (!inTable) continue;
  const id = (row[0] ?? '').replace(/[*`\s]/g, '');
  if (!/^[A-Z]{2,4}-\d{1,3}$/.test(id)) continue;
  const text = row.slice(1).map(cell => cell.replace(/[*`]/g, '')).filter(Boolean);
  const at = text.findIndex(cell => cell.length <= 40 && STATUS_CELL.test(foldText(cell)));
  const written = /^(ĐÃ CÓ|MỘT PHẦN|CHƯA CÓ|CHƯA)/iu.test(text[0] ?? '') ? text[0] : at >= 0 ? text[at] : '';
  const after = at >= 0 ? text.slice(at + 1) : [], note = (after.find(cell => /bang chung/.test(foldText(cell))) ?? after.at(-1) ?? '').trim();
  const known = byId.get(id);
  if (known) {
   if (!known.status_written && written) { known.status_written = written; known.so_note = note; }
   continue;
  }
  const idea = {id, status_written: written, title: (text.find(value => value.length > 24) ?? text[0] ?? '').slice(0, 160), so_note: written ? note : ''};
  byId.set(id, idea); ideas.push(idea);
 }
 return ideas.map(({so_note, ...idea}) => ({...idea, ...(so_note ? {so_note} : {})}));
}// A BACKLOG item = a "- [STATUS] V2-N | title" line plus its indented lines.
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

// V2-10951 (Chairman 21/11): the status column of the idea book is the truth. "Done" needs a DONE item + KET_QUA + code + test + commit and, for what a shopper sees
// (giao_dien, du_lieu, noi_dung), a passing row in state/khach-bam.json (qa/kiem-khach-bam.cjs on the preview).
export const soStatusOf = text => { const s = foldText(text ?? '').trim(); return /^da co\b/.test(s) ? 'DA_CO' : /^mot phan\b/.test(s) ? 'MOT_PHAN' : /^chua( co)?\b/.test(s) ? 'CHUA_CO' : null; };
const SHOPPER_SEES = new Set(['giao_dien', 'du_lieu', 'noi_dung']);
export function truthGroup({classification, evidence, nhom, so, bam}) {
 if (classification === 'BO_DE_SAU') return 'bo_de_sau';
 const visible = SHOPPER_SEES.has(nhom), byBook = so === 'CHUA_CO' || so === null ? 'chua_co' : 'mot_phan';
 // A failed shopper-click row means it is not delivered yet: the book column decides (a written ĐÃ CÓ counts as "một phần").
 if (bam === false) return byBook;
 if (classification === 'DONE_CO_BANG_CHUNG' && evidence?.commit) return !visible || bam === true ? 'xong_that' : 'cho_khach_bam';
 if (so === 'DA_CO' || classification === 'DA_CO_THEO_SO') return visible && bam == null ? 'cho_khach_bam' : 'mot_phan';
 return byBook;
}const unique = list => [...new Set(list)].sort();
const matchAll = (text, pattern) => unique([...text.matchAll(pattern)].map(match => match[1]));

export async function auditIdeaEvidence({ideasPath, backlogPath, repoRoot = '.', stateDir, outPath, now = null, studioRoot = null, studioRef = 'opc/frame-gop', studioFiles = null, diemPath = null, fileAtSha = null, studioCommits = null, khachBamPath = null, repoRoots = {}, queuePath = null, frameInRef = null, mapPath = null, commitIndex = null, commitRoots = []} = {}) {
 const ideas = parseIdeas(await readFile(ideasPath, 'utf8'));
 const items = parseBacklog(await readFile(backlogPath, 'utf8'));
 const states = stateDir ?? join(dirname(resolve(backlogPath)), 'state');
 const root = resolve(repoRoot);
 const studio = studioFiles ?? (studioRoot ? loadStudioFiles(studioRoot, studioRef) : null);
 // V2-10851: frame work (state/frame-queue.json, Codex frames in the studio repo) that an idea names in the map file: {frame: "<queue id>"}.
 const bamRows = new Map();
 if (khachBamPath) { try { for (const row of JSON.parse((await readFile(khachBamPath, 'utf8')).replace(/^\uFEFF/, '')).rows ?? []) bamRows.set(row.id, row.pass === true); } catch { /* no shopper-click file yet */ } }
 const queue = await loadQueue(queuePath), inRefOf = frameInRef ?? (studioRoot ? sha => { try { git(studioRoot, ['merge-base', '--is-ancestor', sha, studioRef]); return true; } catch { return false; } } : null);
 const commits = studioCommits ?? (studioRoot ? loadStudioCommits(studioRoot, studioRef) : null);
 const overrides = mapPath ? await loadMap(mapPath) : {};
 const commitOf = commitIndex ?? loadCommitIndex([root, studioRoot, ...commitRoots]);
 const diem = diemPath ? await loadDiem(diemPath) : null;
 const atSha = fileAtSha ?? (studioRoot ? defaultFileAtSha(studioRoot) : () => false);
 const proofs = new Map();
 const proofFor = async item => {
  if (proofs.has(item.id)) return proofs.get(item.id);
  const report = await exists(join(states, item.id + '.report.md')), resultLine = /KET_QUA|RESULT:\s*DONE/.test(item.text);
  const code = [], tests = [];
  // The item's `repo:` line says where its files live (jayt-data = repoRoot, cc-cloud = repoRoots['cc-cloud'], studio = the studio ref listing).
  const home = /(?:^|[\s\[])repo:\s*([\w-]+)/.exec(item.text)?.[1] ?? 'jayt-data';
  const has = async file => home === 'studio' ? Boolean(studio?.has(file)) : exists(join(home === 'jayt-data' || !repoRoots[home] ? root : resolve(repoRoots[home]), file));
  const testFiles = matchAll(item.text, TEST_FILE);
  for (const file of matchAll(item.text, CODE_FILE)) if (!testFiles.includes(file) && await has(file)) code.push(file);
  for (const file of testFiles) if (await has(file)) tests.push(file);
  // The repo convention tests/<basename>.test.<ext> counts as the test of a named code file when it exists.
  const guessed = new Set();
  for (const file of code) { const base = file.split('/').pop().replace(/\.[^.]+$/, ''); for (const ext of ['mjs', 'cjs']) { const guess = 'tests/' + base + '.test.' + ext; if (await exists(join(root, guess))) { guessed.add(file); if (!tests.includes(guess)) tests.push(guess); } } }
  tests.sort();
  const studioNamed = studio ? unique([...matchAll(item.text, STUDIO_FILE), ...(commits?.get(item.id) ?? [])].filter(file => studio.has(file))) : [];
  const proof = {ket_qua: report || resultLine, code, tests, studio: studioNamed, gates: code.filter(file => GATE_FILE.test(file) && guessed.has(file))};
  proofs.set(item.id, proof);
  return proof;
 };
 const rows = [];
 for (const idea of ideas) {
  const pattern = new RegExp('(?<![A-Z0-9-])' + escape(idea.id) + '(?![A-Z0-9-])');
  const over = overrides[idea.id] ?? {}, byText = items.filter(item => pattern.test(item.text) && !(over.exclude ?? []).includes(item.id));
  const mentioning = over.chua ? [] : over.items ? items.filter(item => over.items.includes(item.id)) : byText, nhom = groupOf(idea.id), ui = nhom === 'giao_dien';
  let classification = 'CHUA', best = null, evidence = null, missing = [over.chua ? 'VIEC_CHUA_XONG' : 'BACKLOG_ITEM'];
  if (mentioning.length) {
   classification = 'DONE_THIEU';
   let rank = -1;
   for (const item of mentioning) {
    const proof = await proofFor(item), done = item.status === 'DONE';
    const argon = ui && done && proof.studio.length && diem ? diem.find(row => proof.studio.some(file => atSha(row.sha, file))) : null;
    const via = done && proof.ket_qua && proof.code.length && proof.tests.length ? 'item' : proof.gates.length ? 'gate' : argon ? 'argon' : null;
    const score = via === 'item' ? 4 : via === 'gate' ? 3 : via === 'argon' ? 2 : (done ? 1 : 0) + (proof.ket_qua ? 0.5 : 0) + (proof.code.length || proof.studio.length ? 0.25 : 0);
    if (score > rank) { rank = score; best = {item, proof, via, argon}; }
   }
   const {item, proof, via, argon} = best, gap = [];
   if (via === 'item' || via === 'gate') classification = 'DONE_CO_BANG_CHUNG'; else if (via === 'argon') classification = 'DONE_UI_CO_DIEM_ARGON';
   if (!via) {
    if (item.status !== 'DONE') gap.push('DONE_STATUS');
    if (!proof.ket_qua) gap.push('KET_QUA');
    if (ui) {
     if (!studio) gap.push('STUDIO_UNREADABLE'); else if (!proof.studio.length) gap.push('CODE_STUDIO');
     if (!argon) gap.push('DIEM_ARGON');
    } else { if (!proof.code.length) gap.push('CODE'); if (!proof.tests.length) gap.push('TEST'); }
   }
   missing = gap;
   evidence = {item: item.id, status: item.status, via: via ?? 'item', commit: commitOf.get(item.id) ?? null, ket_qua: proof.ket_qua, code: proof.code, tests: proof.tests, ...(proof.studio.length ? {studio: proof.studio} : {}), ...(argon ? {argon: {sha: argon.sha, ketluan: String(argon.ketluan).trim()}} : {})};
  } else evidence = null;
  // V2-10850: state/idea-item-map.json {argon: {khoi: "Hero"}} ties a UI idea to the Argon block that judged it; the score comes from the newest "VERDICT: DAT" row of frame-diem.json that lists that block (never typed in by hand).
  if (over.argon?.khoi && evidence && (classification === 'DONE_THIEU' || classification === 'DONE_CO_BANG_CHUNG') && evidence.status === 'DONE') {
   const blockOf = row => (row.diem ?? []).map(entry => String(entry).split('=')).find(([name]) => name.trim() === over.argon.khoi);
   const row = [...(diem ?? [])].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? ''))).find(candidate => blockOf(candidate)), score = row ? Number(String(blockOf(row)[1]).replace(',', '.')) : NaN;
   if (row && Number.isFinite(score)) {
    evidence.argon = {sha: row.sha, ketluan: String(row.ketluan).trim(), khoi: over.argon.khoi, diem: score, review: row.review};
    if (classification === 'DONE_THIEU') { classification = 'DONE_UI_CO_DIEM_ARGON'; missing = []; }
   }
  }  if (over.frame) {
   const entry = queue.find(row => row.id === over.frame);
   classification = 'DONE_THIEU';
   if (!entry || entry.status !== 'done' || !entry.commit) { missing = ['FRAME_CHUA_XONG']; evidence = {via: 'frame', frame: {id: over.frame, status: entry?.status ?? 'KHONG_CO_TRONG_HANG', commit: entry?.commit ?? null}}; }
   else { const inRef = Boolean(inRefOf?.(entry.commit)); missing = [...(inRef ? [] : ['FRAME_NGOAI_NHANH_GOP']), 'DIEM_ARGON']; evidence = {via: 'frame', frame: {id: entry.id, status: entry.status, commit: entry.commit, in_ref: inRef}}; }
  }  if (classification === 'CHUA' && !over.chua && idea.so_note && STATUS_CELL.test(foldText(idea.status_written)) && /^da co/.test(foldText(idea.status_written))) {
   classification = 'DA_CO_THEO_SO'; missing = [];
   const ids = unique(idea.so_note.match(/V2-\d+/g) ?? []), files = matchAll(idea.so_note, STUDIO_FILE);
   evidence = {so_bang_chung: idea.so_note};
   if (ids.length || files.length) evidence.checked = {items: Object.fromEntries(ids.map(id => [id, items.find(item => item.id === id)?.status ?? 'KHONG_CO_TRONG_BACKLOG'])),
    ...(studio ? {files_on_studio: files.filter(file => studio.has(file)), files_missing: files.filter(file => !studio.has(file))} : {files_unchecked: files})};
  }
  if (over.decision) { classification = 'BO_DE_SAU'; missing = []; evidence = {decision: over.decision, ...(over.note ? {note: over.note} : {})}; }
  const so = soStatusOf(idea.status_written), bam = bamRows.has(idea.id) ? bamRows.get(idea.id) : null;
  rows.push({id: idea.id, nhom, status_written: idea.status_written, so_status: so, khach_bam: bam, group: truthGroup({classification, evidence, nhom, so, bam}), classification, missing, ...(over.note ? {map_note: over.note} : {}),
   backlog_items: mentioning.map(item => item.id + ':' + item.status).sort(), evidence});
 }
 const counts = {DONE_CO_BANG_CHUNG: 0, DONE_UI_CO_DIEM_ARGON: 0, DONE_THIEU: 0, CHUA: 0, DA_CO_THEO_SO: 0, BO_DE_SAU: 0};
 for (const row of rows) counts[row.classification]++;
 const truth_counts = {xong_that: 0, cho_khach_bam: 0, mot_phan: 0, chua_co: 0, bo_de_sau: 0};
 for (const row of rows) truth_counts[row.group]++;
 const result = {schema: 'jayt-idea-evidence-v2', total: rows.length, truth_counts, counts, ideas: rows, ...(now ? {generated_at: new Date(now).toISOString()} : {})};
 if (outPath) { await mkdir(dirname(resolve(outPath)), {recursive: true}); await writeFile(outPath, JSON.stringify(result, null, 1) + '\n'); }
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const arg = name => process.argv.find(value => value.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
  const ideasPath = arg('ideas') ?? 'D:/Công Việc MMO/OPC JayT/00_COMMAND_CENTER/SO_Y_TUONG_CHU_TICH.md';
  const backlogPath = arg('backlog') ?? '../BACKLOG.md';
  const result = await auditIdeaEvidence({ideasPath, backlogPath, repoRoot: arg('root') ?? '.', commitRoots: [arg('cc')].filter(Boolean), repoRoots: arg('cc') ? {'cc-cloud': arg('cc')} : {}, mapPath: arg('map') ?? 'state/idea-item-map.json', studioRoot: arg('studio') ?? '../studio', studioRef: arg('studio-ref') ?? 'opc/frame-gop', diemPath: arg('diem') ?? '../state/frame-diem.json', queuePath: arg('queue') ?? '../state/frame-queue.json', khachBamPath: arg('bam') ?? '../state/khach-bam.json', outPath: arg('out') ?? 'state/idea-evidence.json'});
  console.log(JSON.stringify({total: result.total, counts: result.counts}));
 } catch (error) { console.error('IDEA_EVIDENCE_AUDIT_FAILED', error.message); process.exitCode = 1; }
}
