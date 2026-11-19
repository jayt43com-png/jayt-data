import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const library = resolve('v2/worktree-lib.ps1');
const build = {
 source: 'fixture',
 observed_at: '2026-11-19T08:17:00+07:00',
 model: 'gpt-6.2-sol/high',
 account: 'codex-6',
 item: 'V2-10552',
 tokens: 53947,
 result: 'DONE'
};
const entry = {
 ts: '2026-11-19T01:17:00.0000000Z',
 model: build.model,
 account: build.account,
 item: build.item,
 tokens: 53947,
 result: 'DONE'
};

function fixture(t) {
 const temporary = mkdtempSync(join(tmpdir(), 'jayt-quota-ledger-'));
 t.after(() => rmSync(temporary, {recursive: true, force: true}));
 const root = join(temporary, 'tests', 'fixtures', 'V2-10552');
 mkdirSync(root, {recursive: true});
 const runner = join(root, 'mock-run-codex.ps1');
 writeFileSync(runner, `param([string]$Library, [string]$Root, [string]$Fixture)
$ErrorActionPreference = 'Stop'
. $Library
function Run-Codex($Completion) {
    Write-QuotaLedger -Root $Root -Model $Completion.model -Account $Completion.account \`
        -Item $Completion.item -Tokens $Completion.tokens -Result $Completion.result \`
        -Timestamp ([DateTimeOffset]$Completion.observed_at)
}
Run-Codex (Get-Content -LiteralPath $Fixture -Raw -Encoding UTF8 | ConvertFrom-Json)
`);
 return {root, runner, ledger: join(root, 'state', 'quota-ledger.jsonl')};
}

function run({root, runner}, input = build, {name = 'build', program = library} = {}) {
 const fixturePath = join(root, `${name}.json`);
 writeFileSync(fixturePath, JSON.stringify(input));
 return exec('powershell.exe', [
  '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', runner,
  '-Library', program, '-Root', root, '-Fixture', fixturePath
 ], {timeout: 30000});
}

function readEntries({ledger}) {
 const content = readFileSync(ledger, 'utf8');
 assert.match(content, /\n$/);
 assert.ok(!content.startsWith('\ufeff') && !content.includes('\r'));
 return content.slice(0, -1).split('\n').map(line => JSON.parse(line));
}

test('quota ledger: một lượt Run-Codex giả lập -> đúng một dòng với sáu trường', async t => {
 const data = fixture(t);
 await run(data);
 assert.deepEqual(readEntries(data), [entry]);
});

test('quota ledger: thiếu model hoặc số token âm -> không tạo sổ', async t => {
 const data = fixture(t);
 await assert.rejects(run(data, {...build, model: undefined}), /Model/);
 await assert.rejects(run(data, {...build, tokens: -1}), /Tokens must be non-negative/);
 assert.equal(existsSync(data.ledger), false);
});

test('quota ledger: token bằng 0 hoặc chưa đo, kết quả có dấu và xuống dòng -> giữ nguyên giá trị', async t => {
 const data = fixture(t);
 const result = 'Lỗi lượt kiểm\nThoát sớm';
 await run(data, {...build, tokens: 0, result});
 await run(data, {...build, tokens: null, result});
 assert.deepEqual(readEntries(data), [{...entry, tokens: 0, result}, {...entry, tokens: null, result}]);
});

test('quota ledger: lượt xây và kiểm cùng mục -> nối dòng, giữ bản ghi cũ', async t => {
 const data = fixture(t);
 mkdirSync(join(data.root, 'state'));
 const previous = '{"event":"quota","account":"codex-2"}\n';
 writeFileSync(data.ledger, previous);
 await run(data);
 const review = {...build, model: 'gpt-6.1-terra', tokens: 100, result: 'PASS'};
 await run(data, review, {name: 'review'});
 assert.ok(readFileSync(data.ledger, 'utf8').startsWith(previous));
 assert.deepEqual(readEntries(data), [
  JSON.parse(previous), entry, {...entry, model: review.model, tokens: review.tokens, result: review.result}
 ]);
});

test('quota ledger: nhiều lượt hoàn tất đồng thời -> đủ dòng độc lập', async t => {
 const data = fixture(t);
 const items = Array.from({length: 8}, (_, i) => `V2-fixture-${i}`);
 const results = await Promise.allSettled(items.map(item => run(data, {...build, item}, {name: item})));
 for (const result of results) {
  if (result.status === 'rejected') throw result.reason;
 }
 const rows = readEntries(data);
 assert.deepEqual(rows.map(row => row.item).sort(), items);
 for (const row of rows) assert.deepEqual(row, {...entry, item: row.item});
});

test('quota ledger: đổi tên trường result -> phép kiểm sáu trường bắt được lỗi', async t => {
 const data = fixture(t);
 const program = join(data.root, 'broken-worktree-lib.ps1');
 const source = readFileSync(library, 'utf8');
 assert.ok(source.includes('result = $Result'));
 writeFileSync(program, source.replace('result = $Result', 'status = $Result'));
 await run(data, build, {program});
 assert.throws(() => assert.deepEqual(readEntries(data), [entry]), assert.AssertionError);
});
