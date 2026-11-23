import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditIdeaEvidence, parseIdeas, parseBacklog} from '../scripts/idea-evidence-audit.mjs';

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
 assert.deepEqual(result.counts, {DONE_CO_BANG_CHUNG: 1, DONE_THIEU: 1, CHUA: 2});
 assert.equal(result.counts.DONE_CO_BANG_CHUNG + result.counts.DONE_THIEU + result.counts.CHUA, result.total);
 assert.deepEqual(result.ideas[0].evidence, {item: 'V2-1', status: 'DONE', ket_qua: true, code: ['lib/aa.mjs'], tests: ['tests/aa.test.mjs']});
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
 assert.equal(result.counts.DONE_CO_BANG_CHUNG + result.counts.DONE_THIEU + result.counts.CHUA, ids.length);
 assert.deepEqual(result.ideas.map(idea => idea.id), ids);
});
