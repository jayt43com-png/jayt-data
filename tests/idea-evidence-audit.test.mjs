import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditIdeaEvidence, parseIdeas, parseBacklog, groupOf} from '../scripts/idea-evidence-audit.mjs';

const BOOK = `# Sổ
## VIỆC MỞ
| ID | Trạng thái | Nội dung |
|---|---|---|
| AA-01 | MỘT PHẦN | Ý tưởng có đủ bằng chứng trong kho |
| BB-02 | MỘT PHẦN | Ý tưởng chỉ có mục mà thiếu tệp test |
| CC-03 | CHƯA CÓ | Ý tưởng chưa ai nhận |
## PHỤ LỤC
| ID | Nội dung ý tưởng | Nguồn |
|---|---|---|
| **AA-01** | nhắc lại một ý đã có ở bảng trên | 07/11 |
| **DD-04** | ý chỉ có ở phụ lục | 07/11 |
`;
const BACKLOG = `- [DONE] V2-1 | Làm AA-01 bằng lib/aa.mjs [x]
  Mục tiêu: lib/aa.mjs, tests/aa.test.mjs. Tuân thủ SO_Y_TUONG_CHU_TICH.md, mục: AA-01.
  RESULT: DONE
- [DONE] V2-2 | Làm BB-02 bằng lib/bb.mjs
  Mục tiêu: lib/bb.mjs. mục BB-02 (không nói tệp test)
  RESULT: DONE
- [READY] V2-3 | Việc khác nhắc AA-011 (không phải AA-01)
`;

async function repo() {
 const dir = await mkdtemp(join(tmpdir(), 'idea-audit-'));
 await mkdir(join(dir, 'repo/lib'), {recursive: true}); await mkdir(join(dir, 'repo/tests'), {recursive: true}); await mkdir(join(dir, 'state'), {recursive: true});
 for (const file of ['lib/aa.mjs', 'tests/aa.test.mjs', 'lib/bb.mjs']) await writeFile(join(dir, 'repo', file), '// fixture\n');
 await writeFile(join(dir, 'ideas.md'), BOOK); await writeFile(join(dir, 'BACKLOG.md'), BACKLOG);
 return dir;
}
const run = (dir, extra = {}) => auditIdeaEvidence({ideasPath: join(dir, 'ideas.md'), backlogPath: join(dir, 'BACKLOG.md'), repoRoot: join(dir, 'repo'), stateDir: join(dir, 'state'), outPath: join(dir, 'out/idea-evidence.json'), ...extra});

test('parseIdeas: distinct IDs of every ID table, bold stripped, repeats dropped, order kept', () => {
 assert.deepEqual(parseIdeas(BOOK).map(idea => idea.id), ['AA-01', 'BB-02', 'CC-03', 'DD-04']);
 assert.equal(parseIdeas(BOOK)[0].status_written, 'MỘT PHẦN');
});
test('parseBacklog: status, id and indented lines', () => {
 const items = parseBacklog(BACKLOG);
 assert.deepEqual(items.map(item => item.id + ':' + item.status), ['V2-1:DONE', 'V2-2:DONE', 'V2-3:READY']);
 assert.match(items[0].text, /RESULT: DONE/);
});
test('three branches: full proof -> DONE_CO_BANG_CHUNG, item without test -> DONE_THIEU, no item -> CHUA (AA-011 is not AA-01)', async () => {
 const dir = await repo(), result = await run(dir), by = Object.fromEntries(result.ideas.map(idea => [idea.id, idea.classification]));
 assert.deepEqual(by, {'AA-01': 'DONE_CO_BANG_CHUNG', 'BB-02': 'DONE_THIEU', 'CC-03': 'CHUA', 'DD-04': 'CHUA'});
 assert.deepEqual(result.counts, {DONE_CO_BANG_CHUNG: 1, DONE_UI_CO_DIEM_ARGON: 0, DONE_THIEU: 1, CHUA: 2, DA_CO_THEO_SO: 0, BO_DE_SAU: 0});
 assert.equal(Object.values(result.counts).reduce((a, b) => a + b, 0), result.total);
 assert.deepEqual(result.ideas[0].evidence, {item: 'V2-1', status: 'DONE', via: 'item', commit: null, ket_qua: true, code: ['lib/aa.mjs'], tests: ['tests/aa.test.mjs']});
});
test('a code file that does not exist is not evidence; a KET_QUA report file counts', async () => {
 const dir = await repo();
 await writeFile(join(dir, 'BACKLOG.md'), '- [DONE] V2-9 | AA-01 lib/missing.mjs tests/aa.test.mjs\n');
 assert.equal((await run(dir)).ideas[0].classification, 'DONE_THIEU');
 await writeFile(join(dir, 'BACKLOG.md'), '- [DONE] V2-9 | AA-01 lib/aa.mjs tests/aa.test.mjs\n'); await writeFile(join(dir, 'state/V2-9.report.md'), '# KET_QUA\n');
 assert.equal((await run(dir)).ideas[0].classification, 'DONE_CO_BANG_CHUNG');
});
test('an item that is not DONE never gives full evidence even with every file', async () => {
 const dir = await repo();
 await writeFile(join(dir, 'BACKLOG.md'), '- [READY] V2-9 | AA-01 lib/aa.mjs tests/aa.test.mjs\n  RESULT: DONE\n');
 assert.equal((await run(dir)).ideas[0].classification, 'DONE_THIEU');
});
test('convention test file tests/<name>.test.mjs counts for a named code file', async () => {
 const dir = await repo();
 await writeFile(join(dir, 'BACKLOG.md'), '- [DONE] V2-9 | AA-01 lib/aa.mjs\n  RESULT: DONE\n');
 assert.deepEqual((await run(dir)).ideas[0].evidence.tests, ['tests/aa.test.mjs']);
});
test('two runs give byte-identical JSON and the file is written to the temp directory', async () => {
 const dir = await repo(); await run(dir); const first = await readFile(join(dir, 'out/idea-evidence.json'), 'utf8');
 await run(dir); assert.equal(await readFile(join(dir, 'out/idea-evidence.json'), 'utf8'), first);
 assert.equal(JSON.parse(first).total, 4);
});
test('real book: every idea of SO_Y_TUONG_CHU_TICH.md is classified exactly once (skipped when the book is not on this machine)', async t => {
 const book = 'D:/Công Việc MMO/OPC JayT/00_COMMAND_CENTER/SO_Y_TUONG_CHU_TICH.md';
 try { await access(book); } catch { return t.skip('book not found'); }
 const dir = await repo(), ids = parseIdeas(await readFile(book, 'utf8')).map(idea => idea.id);
 const result = await run(dir, {ideasPath: book});
 assert.equal(result.total, ids.length); assert.equal(new Set(ids).size, ids.length); assert.ok(ids.length >= 80);
 assert.equal(Object.values(result.counts).reduce((a, b) => a + b, 0), ids.length);
 assert.deepEqual(result.ideas.map(idea => idea.id), ids);
});

// ---- V2-10827: studio repo, Argon scores, groups, `missing`, gate evidence for rule ideas ----
const UI_BOOK = `## UI\n| ID | Trạng thái | Nội dung |\n|---|---|---|\n| UX-01 | MỘT PHẦN | Luật 1-1-1 trên thẻ quyết định |\n| UX-02 | MỘT PHẦN | Nhãn bốn bậc trên Hero |\n| UX-03 | MỘT PHẦN | Ý giao diện chưa có tệp |\n| QD-01 | MỘT PHẦN | Luật cổng dữ liệu |\n| QD-02 | MỘT PHẦN | Luật chưa có cổng |\n`;
async function studioCase(backlog, extra = {}) {
 const dir = await repo(); await writeFile(join(dir, 'ideas.md'), UI_BOOK); await writeFile(join(dir, 'BACKLOG.md'), backlog);
 await writeFile(join(dir, 'lib/data-rule-gate.mjs'.replace('lib/', 'repo/lib/')), '// gate\n'); await writeFile(join(dir, 'repo/tests/data-rule-gate.test.mjs'), '// t\n');
 await writeFile(join(dir, 'diem.json'), JSON.stringify([{sha: 'aaaa1111', ketluan: 'VERDICT: DAT', diem: ['Tong=8,6']}, {sha: 'bbbb2222', ketluan: 'VERDICT: CHUA DAT', diem: []}]));
 const files = new Set(['assets/card.css', 'hero.js']);
 return run(dir, {studioRoot: dir, studioFiles: files, diemPath: join(dir, 'diem.json'), fileAtSha: (sha, file) => sha === 'aaaa1111' && file === 'hero.js', ...extra});
}
test('groupOf: prefix -> group, unknown prefix -> khac', () => {
 assert.equal(groupOf('UX-01'), 'giao_dien'); assert.equal(groupOf('QD-01'), 'luat'); assert.equal(groupOf('ZZ-01'), 'khac');
});
test('UI idea with a studio file scored VERDICT: DAT -> DONE_UI_CO_DIEM_ARGON; scored only CHUA DAT -> DONE_THIEU naming DIEM_ARGON', async () => {
 const result = await studioCase('- [DONE] V2-20 | UX-02 sua hero.js\n  RESULT: DONE\n- [DONE] V2-21 | UX-01 sua assets/card.css\n  RESULT: DONE\n'), by = Object.fromEntries(result.ideas.map(i => [i.id, i]));
 assert.equal(by['UX-02'].classification, 'DONE_UI_CO_DIEM_ARGON'); assert.equal(by['UX-02'].nhom, 'giao_dien'); assert.deepEqual(by['UX-02'].missing, []);
 assert.deepEqual(by['UX-02'].evidence.argon, {sha: 'aaaa1111', ketluan: 'VERDICT: DAT'}); assert.deepEqual(by['UX-02'].evidence.studio, ['hero.js']);
 assert.equal(by['UX-01'].classification, 'DONE_THIEU'); assert.deepEqual(by['UX-01'].missing, ['DIEM_ARGON']);
});
test('UI idea whose studio file is not in the studio repo, or whose item is not DONE, never gets the Argon status; missing says what', async () => {
 const result = await studioCase('- [DONE] V2-20 | UX-02 sua nowhere.js\n  RESULT: DONE\n- [READY] V2-21 | UX-01 sua hero.js\n'), by = Object.fromEntries(result.ideas.map(i => [i.id, i]));
 assert.equal(by['UX-02'].classification, 'DONE_THIEU'); assert.ok(by['UX-02'].missing.includes('CODE_STUDIO'));
 assert.equal(by['UX-01'].classification, 'DONE_THIEU'); assert.ok(by['UX-01'].missing.includes('DONE_STATUS'));
 assert.equal(by['UX-03'].classification, 'CHUA'); assert.deepEqual(by['UX-03'].missing, ['BACKLOG_ITEM']);
});
test('rule idea named by an item whose lib/*gate*.mjs and test exist -> evidenced via gate, even if the item is still HOLD; absent gate -> DONE_THIEU', async () => {
 const result = await studioCase('- [HOLD] V2-30 | QD-01 cong lib/data-rule-gate.mjs\n- [HOLD] V2-31 | QD-02 cong lib/no-such-gate.mjs\n'), by = Object.fromEntries(result.ideas.map(i => [i.id, i]));
 assert.equal(by['QD-01'].classification, 'DONE_CO_BANG_CHUNG'); assert.equal(by['QD-01'].evidence.via, 'gate'); assert.deepEqual(by['QD-01'].missing, []);
 assert.equal(by['QD-02'].classification, 'DONE_THIEU'); assert.ok(by['QD-02'].missing.includes('CODE'));
});
test('without a readable studio or score file nothing is invented: UI ideas stay DONE_THIEU and say STUDIO_UNREADABLE / DIEM_ARGON', async () => {
 const dir = await repo(); await writeFile(join(dir, 'ideas.md'), UI_BOOK); await writeFile(join(dir, 'BACKLOG.md'), '- [DONE] V2-20 | UX-02 sua hero.js\n  RESULT: DONE\n');
 const row = (await run(dir, {studioRoot: join(dir, 'nope'), studioFiles: null, diemPath: join(dir, 'nope.json')})).ideas.find(i => i.id === 'UX-02');
 assert.equal(row.classification, 'DONE_THIEU'); assert.ok(row.missing.includes('STUDIO_UNREADABLE') && row.missing.includes('DIEM_ARGON'));
});
test('two runs with studio options stay byte-identical', async () => {
 const a = await studioCase('- [DONE] V2-20 | UX-02 sua hero.js\n  RESULT: DONE\n'), b = await studioCase('- [DONE] V2-20 | UX-02 sua hero.js\n  RESULT: DONE\n');
 assert.equal(JSON.stringify(a), JSON.stringify(b));
});test('a studio commit whose subject names the item id proves the studio files that item changed (item text names no file)', async () => {
 const result = await studioCase('- [DONE] V2-40 | UX-02 nhan bon bac tren Hero\n  RESULT: DONE\n', {studioCommits: new Map([['V2-40', new Set(['hero.js', 'not-in-studio.js'])]])});
 const row = result.ideas.find(i => i.id === 'UX-02');
 assert.equal(row.classification, 'DONE_UI_CO_DIEM_ARGON'); assert.deepEqual(row.evidence.studio, ['hero.js']);
});test('UI Argon evidence does not need a KET_QUA line (the Argon score is the review)', async () => {
 const row = (await studioCase('- [DONE] V2-41 | UX-02 sua hero.js\n')).ideas.find(i => i.id === 'UX-02');
 assert.equal(row.classification, 'DONE_UI_CO_DIEM_ARGON');
});

// ---- V2-10829: real commit per item, idea -> item overrides ----
test('evidence.commit is the real sha found by item id, null when there is none (never filled in)', async () => {
 const dir = await repo();
 const hit = (await run(dir, {commitIndex: new Map([['V2-1', 'abc1234']])})).ideas.find(i => i.id === 'AA-01');
 assert.equal(hit.evidence.commit, 'abc1234');
 assert.equal((await run(dir, {commitIndex: new Map()})).ideas.find(i => i.id === 'AA-01').evidence.commit, null);
});
test('overrides: items replaces a wrong text match, exclude drops one, chua forces CHUA and keeps the note', async () => {
 const dir = await repo();
 await writeFile(join(dir, 'BACKLOG.md'), '- [DONE] V2-1 | AA-01 BB-02 lib/aa.mjs\n  RESULT: DONE\n- [DONE] V2-2 | thuc su la BB-02 lib/bb.mjs tests/aa.test.mjs\n  RESULT: DONE\n- [HOLD] V2-3 | CC-03 cho\n');
 await writeFile(join(dir, 'map.json'), JSON.stringify({overrides: {'BB-02': {items: ['V2-2'], note: 'dung la V2-2'}, 'AA-01': {exclude: ['V2-1']}, 'CC-03': {chua: true, note: 'viec V2-3 dang HOLD'}}}));
 const by = Object.fromEntries((await run(dir, {mapPath: join(dir, 'map.json'), commitIndex: new Map()})).ideas.map(i => [i.id, i]));
 assert.deepEqual(by['BB-02'].backlog_items, ['V2-2:DONE']); assert.equal(by['BB-02'].map_note, 'dung la V2-2');
 assert.equal(by['AA-01'].classification, 'CHUA');
 assert.equal(by['CC-03'].classification, 'CHUA'); assert.deepEqual(by['CC-03'].missing, ['VIEC_CHUA_XONG']); assert.equal(by['CC-03'].map_note, 'viec V2-3 dang HOLD');
});
test('a missing or broken map file changes nothing', async () => {
 const dir = await repo(); await writeFile(join(dir, 'bad.json'), '{not json');
 const a = await run(dir, {commitIndex: new Map()}), b = await run(dir, {mapPath: join(dir, 'bad.json'), commitIndex: new Map()});
 assert.equal(JSON.stringify(a), JSON.stringify(b));
});
const BOOK2 = `# So
| ID | Trạng thái | Nội dung | Ghi chú |
|---|---|---|---|
| EE-05 | ĐÃ GIAO | giao cho Argon | |
| FF-06 | DA CO (Argon 20/11) | ý đã làm | [20/11 Argon: da lam, bang chung: V2-1, V2-3, V2-99, ui/x.css, ui/gone.css] |
| GG-07 | CHƯA CÓ | ý chủ tịch bỏ | |
| HH-08 | CHƯA CÓ | ý chưa làm | |
## Kiểm
| ID | Nội dung | Nguồn | Hiện trạng | Bằng chứng |
|---|---|---|---|---|
| **EE-05** | ý đã thấy trên bản thật | 07/11 | **ĐÃ CÓ** | Ảnh D3 chạy đúng ở 375px. |
`;
test('V2-10847: the status cell is read from any column; a written ĐÃ CÓ / DA CO without a BACKLOG item is DA_CO_THEO_SO with its own evidence text, never CHUA', async () => {
 assert.equal(parseIdeas(BOOK2).find(idea => idea.id === 'EE-05').status_written, 'ĐÃ CÓ');
 const dir = await repo(); await writeFile(join(dir, 'ideas.md'), BOOK2);
 const result = await run(dir, {studioFiles: new Set(['ui/x.css'])}), by = Object.fromEntries(result.ideas.map(idea => [idea.id, idea]));
 assert.equal(by['EE-05'].classification, 'DA_CO_THEO_SO'); assert.equal(by['EE-05'].evidence.so_bang_chung, 'Ảnh D3 chạy đúng ở 375px.');
 assert.equal(by['FF-06'].classification, 'DA_CO_THEO_SO');
 assert.deepEqual(by['FF-06'].evidence.checked, {items: {'V2-1': 'DONE', 'V2-3': 'READY', 'V2-99': 'KHONG_CO_TRONG_BACKLOG'}, files_on_studio: ['ui/x.css'], files_missing: ['ui/gone.css']});
 assert.equal(by['HH-08'].classification, 'CHUA'); assert.equal(by['GG-07'].classification, 'CHUA');
});
test('V2-10847: a Chairman decision override (BO / DE_SAU) is its own class and does not count as unfinished', async () => {
 const dir = await repo(); await writeFile(join(dir, 'ideas.md'), BOOK2); await writeFile(join(dir, 'map.json'), JSON.stringify({overrides: {'GG-07': {decision: 'BO', note: 'Chu tich 20/11'}}}));
 const result = await run(dir, {mapPath: join(dir, 'map.json')}), row = result.ideas.find(idea => idea.id === 'GG-07');
 assert.equal(row.classification, 'BO_DE_SAU'); assert.deepEqual(row.evidence, {decision: 'BO', note: 'Chu tich 20/11'});
 assert.equal(Object.values(result.counts).reduce((a, b) => a + b, 0), result.total);
});
const BOOK3 = `| ID | Trạng thái | Nội dung |
|---|---|---|
| UX-77 | CHƯA CÓ | Một nút chính trên màn đầu |
| UX-78 | CHƯA CÓ | Khối không có điểm |
`;
const DIEM = [{at: '2026-11-21T06:37:17+07:00', sha: '0c3166b3', review: 'jobs/x/REVIEW.md', ketluan: 'VERDICT: DAT', diem: ['Hero=9.0', 'Thẻ deal=8.5', 'Khối Đà Nẵng=8.3']}];
test('V2-10850: an idea mapped to an Argon block takes that block score from the newest VERDICT: DAT row; no row or no block -> still missing DIEM_ARGON', async () => {
 const dir = await repo();
 await writeFile(join(dir, 'ideas.md'), BOOK3); await writeFile(join(dir, 'BACKLOG.md'), '- [DONE] V2-5 | Làm UX-77 và UX-78\n');
 await writeFile(join(dir, 'diem.json'), JSON.stringify(DIEM)); await writeFile(join(dir, 'map.json'), JSON.stringify({overrides: {'UX-77': {argon: {khoi: 'Hero'}}, 'UX-78': {argon: {khoi: 'Chi tiết món'}}}}));
 const result = await run(dir, {diemPath: join(dir, 'diem.json'), mapPath: join(dir, 'map.json'), studioFiles: new Set()}), by = Object.fromEntries(result.ideas.map(idea => [idea.id, idea]));
 assert.equal(by['UX-77'].classification, 'DONE_UI_CO_DIEM_ARGON'); assert.deepEqual(by['UX-77'].missing, []);
 assert.deepEqual(by['UX-77'].evidence.argon, {sha: '0c3166b3', ketluan: 'VERDICT: DAT', khoi: 'Hero', diem: 9, review: 'jobs/x/REVIEW.md'});
 assert.equal(by['UX-78'].classification, 'DONE_THIEU'); assert.ok(by['UX-78'].missing.includes('DIEM_ARGON'));
 const none = await run(dir, {diemPath: join(dir, 'missing.json'), mapPath: join(dir, 'map.json'), studioFiles: new Set()});
 assert.equal(none.ideas.find(idea => idea.id === 'UX-77').classification, 'DONE_THIEU');
});
test('V2-10851: an idea mapped to a frame reads state/frame-queue.json: done + commit on the studio ref -> DONE_THIEU waiting for Argon, not CHUA; unfinished or off-ref frame says so', async () => {
 const dir = await repo();
 await writeFile(join(dir, 'ideas.md'), BOOK3);
 await writeFile(join(dir, 'queue.json'), JSON.stringify({items: [{id: 'F1', status: 'done', commit: 'aaaa1111'}, {id: 'F2', status: 'pending', commit: null}]}));
 await writeFile(join(dir, 'map.json'), JSON.stringify({overrides: {'UX-77': {frame: 'F1'}, 'UX-78': {frame: 'F2'}}}));
 const result = await run(dir, {queuePath: join(dir, 'queue.json'), mapPath: join(dir, 'map.json'), studioFiles: new Set(), frameInRef: sha => sha === 'aaaa1111'}), by = Object.fromEntries(result.ideas.map(idea => [idea.id, idea]));
 assert.equal(by['UX-77'].classification, 'DONE_THIEU'); assert.deepEqual(by['UX-77'].missing, ['DIEM_ARGON']);
 assert.deepEqual(by['UX-77'].evidence.frame, {id: 'F1', status: 'done', commit: 'aaaa1111', in_ref: true});
 assert.equal(by['UX-78'].classification, 'DONE_THIEU'); assert.deepEqual(by['UX-78'].missing, ['FRAME_CHUA_XONG']);
 const off = await run(dir, {queuePath: join(dir, 'queue.json'), mapPath: join(dir, 'map.json'), studioFiles: new Set(), frameInRef: () => false});
 assert.deepEqual(off.ideas.find(idea => idea.id === 'UX-77').missing, ['FRAME_NGOAI_NHANH_GOP', 'DIEM_ARGON']);
});
test('V2-10852: files of an item are looked up in the repo the item names (repo: cc-cloud / studio), tests may be test/*.test.js or qa/*.cjs', async () => {
 const dir = await repo();
 await mkdir(join(dir, 'cc/lib'), {recursive: true}); await mkdir(join(dir, 'cc/test'), {recursive: true});
 for (const file of ['lib/cc.js', 'test/cc.test.js']) await writeFile(join(dir, 'cc', file), '// fixture\n');
 await writeFile(join(dir, 'ideas.md'), `| ID | Trạng thái | Nội dung |\n|---|---|---|\n| UT-91 | MỘT PHẦN | cc |\n| UT-92 | MỘT PHẦN | studio |\n| UT-93 | MỘT PHẦN | wrong repo |\n`);
 await writeFile(join(dir, 'BACKLOG.md'), [
  '- [DONE] V2-7 | Làm UT-91', '  repo: cc-cloud', '  KET_QUA: 11 test PASS (test/cc.test.js); ma: lib/cc.js',
  '- [DONE] V2-8 | Làm UT-92', '  repo: studio', '  KET_QUA: PASS (qa/y.cjs); ma: assets/specs/y.js',
  '- [DONE] V2-9 | Làm UT-93', '  repo: jayt-data', '  KET_QUA: PASS (test/cc.test.js); ma: lib/cc.js', ''].join('\n'));
 const result = await run(dir, {repoRoots: {'cc-cloud': join(dir, 'cc')}, studioFiles: new Set(['assets/specs/y.js', 'qa/y.cjs'])}), by = Object.fromEntries(result.ideas.map(idea => [idea.id, idea.classification]));
 assert.deepEqual(by, {'UT-91': 'DONE_CO_BANG_CHUNG', 'UT-92': 'DONE_CO_BANG_CHUNG', 'UT-93': 'DONE_THIEU'});
});
test('V2-10853: a repo marker written in a head-line note ("[repo: cc-cloud]") also tells where the files are', async () => {
 const dir = await repo();
 await mkdir(join(dir, 'cc/lib'), {recursive: true}); await mkdir(join(dir, 'cc/test'), {recursive: true});
 for (const file of ['lib/cc.js', 'test/cc.test.js']) await writeFile(join(dir, 'cc', file), '// fixture\n');
 await writeFile(join(dir, 'ideas.md'), `| ID | Trạng thái | Nội dung |\n|---|---|---|\n| UT-94 | MỘT PHẦN | cc |\n`);
 await writeFile(join(dir, 'BACKLOG.md'), '- [DONE] V2-6 | Làm UT-94 [repo: cc-cloud] KET_QUA: PASS (test/cc.test.js); ma: lib/cc.js\n');
 const result = await run(dir, {repoRoots: {'cc-cloud': join(dir, 'cc')}});
 assert.equal(result.ideas[0].classification, 'DONE_CO_BANG_CHUNG');
});
import {truthGroup, soStatusOf} from '../scripts/idea-evidence-audit.mjs';
test('V2-10951: the status column of the idea book is the truth; ĐÃ CÓ / DA CO / MỘT PHẦN / CHƯA CÓ normalise, anything else is unknown', () => {
 assert.deepEqual(['ĐÃ CÓ', 'DA CO (Argon 20/11)', 'MỘT PHẦN', 'CHƯA CÓ', 'CHƯA', '', 'ĐÃ GIAO'].map(soStatusOf), ['DA_CO', 'DA_CO', 'MOT_PHAN', 'CHUA_CO', 'CHUA_CO', null, null]);
});
test('V2-10951: truthGroup - done only with a DONE item + test + commit and, for what a shopper sees, a passing shopper-click row', () => {
 const ok = {classification: 'DONE_CO_BANG_CHUNG', evidence: {commit: 'abc1234'}};
 assert.equal(truthGroup({...ok, nhom: 'luat', so: 'CHUA_CO'}), 'xong_that');
 assert.equal(truthGroup({...ok, nhom: 'giao_dien', so: 'MOT_PHAN', bam: true}), 'xong_that');
 assert.equal(truthGroup({...ok, nhom: 'giao_dien', so: 'MOT_PHAN', bam: false}), 'mot_phan');
 assert.equal(truthGroup({...ok, nhom: 'giao_dien', so: 'CHUA_CO', bam: false}), 'chua_co');
 assert.equal(truthGroup({...ok, nhom: 'giao_dien', so: 'MOT_PHAN', bam: null}), 'cho_khach_bam');
 assert.equal(truthGroup({...ok, nhom: 'du_lieu', so: 'CHUA_CO'}), 'cho_khach_bam');
 assert.equal(truthGroup({classification: 'DONE_CO_BANG_CHUNG', evidence: {commit: null}, nhom: 'luat', so: 'MOT_PHAN'}), 'mot_phan');
});
test('V2-10951: without proof the book column decides; a written ĐÃ CÓ without proof waits for the shopper-click check when shoppers see it', () => {
 assert.equal(truthGroup({classification: 'CHUA', nhom: 'giao_dien', so: 'CHUA_CO'}), 'chua_co');
 assert.equal(truthGroup({classification: 'DONE_THIEU', nhom: 'giao_dien', so: 'CHUA_CO'}), 'chua_co');
 assert.equal(truthGroup({classification: 'DONE_THIEU', nhom: 'luat', so: 'MOT_PHAN'}), 'mot_phan');
 assert.equal(truthGroup({classification: 'DA_CO_THEO_SO', nhom: 'giao_dien', so: 'DA_CO'}), 'cho_khach_bam');
 assert.equal(truthGroup({classification: 'DA_CO_THEO_SO', nhom: 'luat', so: 'DA_CO'}), 'mot_phan');
 assert.equal(truthGroup({classification: 'CHUA', nhom: 'khac', so: null}), 'chua_co');
 assert.equal(truthGroup({classification: 'BO_DE_SAU', nhom: 'luat', so: 'MOT_PHAN'}), 'bo_de_sau');
});