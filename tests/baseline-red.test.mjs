import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const script = fileURLToPath(new URL('../qa/baseline-red.ps1', import.meta.url));
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const sha = 'a'.repeat(40), nextSha = 'b'.repeat(40);
const start = '2026-11-16T00:00:00Z';
const red = ['tests/alpha.test.mjs:12:3', 'tests/beta.test.cjs:24:1', 'tests/tiếng Việt.test.js:36:9'];
const quote = value => "'" + value.replaceAll("'", "''") + "'";
function output(locations = red, {complete = true, cancelled = 0, fail = locations.length} = {}) {
 return locations.map(location => `test at ${location}\n✖ fixture failure`).join('\n') +
  `\nℹ tests ${Math.max(fail, 1)}\nℹ pass ${fail ? 0 : 1}\nℹ fail ${fail}\nℹ cancelled ${cancelled}\n` +
  (complete ? 'ℹ duration_ms 5.25\n' : '');
}
function run(cycles, {previous, locked = false, source = script, nativeSuite, missingScript = false} = {}) {
 mkdirSync(fixtures, {recursive: true});
 const root = mkdtempSync(join(fixtures, 'V2-10544-'));
 try {
  mkdirSync(join(root, 'state'));
  if (cycles.some(cycle => cycle.install) && !missingScript) {
   mkdirSync(join(root, 'qa'));
   writeFileSync(join(root, 'qa/baseline-red.ps1'), readFileSync(source));
  }
  if (previous !== undefined) writeFileSync(join(root, 'state/baseline-red.txt'), previous);
  if (nativeSuite) {
   mkdirSync(join(root, 'tests'));
   writeFileSync(join(root, 'tests/native.test.mjs'), nativeSuite);
  }
  writeFileSync(join(root, 'input.json'), JSON.stringify({source: 'fixture', observed_at: start, cycles}));
  const driver = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
. ${quote(source)}
$script:runTests = (Get-Command Invoke-BaselineTests).ScriptBlock
$root = ${quote(root)}
$fixture = Get-Content -LiteralPath (Join-Path $root 'input.json') -Encoding UTF8 -Raw | ConvertFrom-Json
$script:calls = New-Object 'Collections.Generic.List[object]'
$global:baselineSchedule = New-Object 'Collections.Generic.List[object]'
function New-ScheduledTaskAction {
 param($Execute, $Argument, $WorkingDirectory)
 return @{ Execute = $Execute; Argument = $Argument; WorkingDirectory = $WorkingDirectory }
}
function New-ScheduledTaskTrigger {
 param([switch]$Once, [datetime]$At, [timespan]$RepetitionInterval, $RepetitionDuration)
 return @{ Once = [bool]$Once; At = $At.ToString('o'); Minutes = $RepetitionInterval.TotalMinutes; Duration = $RepetitionDuration }
}
function New-ScheduledTaskPrincipal {
 param($UserId, $LogonType, $RunLevel)
 return @{ UserId = $UserId; LogonType = $LogonType; RunLevel = $RunLevel }
}
function New-ScheduledTaskSettingsSet {
 param([switch]$StartWhenAvailable, $MultipleInstances)
 return @{ StartWhenAvailable = [bool]$StartWhenAvailable; MultipleInstances = $MultipleInstances }
}
function Register-ScheduledTask {
 [CmdletBinding()]
 param($TaskName, $Action, $Trigger, $Principal, $Settings, [switch]$Force)
 if ($global:baselineScheduleError) { throw 'fixture scheduler denied' }
 $global:baselineSchedule.Add(@{ Name = $TaskName; Action = $Action; Trigger = $Trigger; Principal = $Principal;
  Settings = $Settings; Force = [bool]$Force; ErrorAction = [string]$ErrorActionPreference })
}
function git { throw 'Unexpected git during task installation' }
function Invoke-BaselineGit {
 param([string[]]$Arguments)
 $script:calls.Add($Arguments)
 if ($script:cycle.gitError -and $Arguments[2] -eq $script:cycle.gitError) { throw 'fixture git failure' }
 switch ($Arguments[2]) {
  'rev-parse' { if ($script:cycle.sha) { return $script:cycle.sha }; return '${sha}' }
  'worktree' { return '' }
  'log' { if ($script:cycle.owner -eq 'missing') { return '' }; return 'Chủ tệp <owner@fixture.invalid>' }
  default { throw "Unexpected git arguments: $Arguments" }
 }
}
function Invoke-BaselineTests {
 param([string]$Worktree)
 $script:calls.Add(@('node', '--test', $Worktree))
 if ($script:cycle.crash) { throw 'fixture test runner failure' }
 if ($script:cycle.nativeRunner) { return & $script:runTests -Worktree $root }
 return @{ Output = $script:cycle.output.Replace('$WORKTREE', $Worktree); ExitCode = [int]$script:cycle.exit }
}
$heldLock = $null
if (${locked ? '$true' : '$false'}) {
 $heldLock = [IO.File]::Open((Join-Path $root 'state/.baseline-red.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
}
$snapshots = @()
try {
 foreach ($script:cycle in $fixture.cycles) {
  $global:baselineScheduleError = $script:cycle.scheduleError
  $message = $null; $errorText = $null
  try {
   if ($script:cycle.install) { $message = & ${quote(source)} -InstallTask -RepoRoot $root -Now ([datetimeoffset]::Parse($script:cycle.now)) }
   else { $message = Invoke-BaselineRed -RepoRoot $root -Now ([datetimeoffset]::Parse($script:cycle.now)) }
  }
  catch { $errorText = $_.Exception.Message }
  $path = Join-Path $root 'state/baseline-red.txt'
  $text = $null; $ticks = $null
  if (Test-Path -LiteralPath $path) { $text = [IO.File]::ReadAllText($path); $ticks = (Get-Item -LiteralPath $path).LastWriteTimeUtc.Ticks.ToString() }
  $tasks = @()
  $directory = Join-Path $root 'state/SUA-TEST-DO'
  if (Test-Path -LiteralPath $directory) {
   $tasks = @(Get-ChildItem -LiteralPath $directory -Filter '*.json' | Sort-Object Name | ForEach-Object {
    Get-Content -LiteralPath $_.FullName -Encoding UTF8 -Raw | ConvertFrom-Json
   })
  }
  $snapshots += @{ message = $message; error = $errorText; text = $text; ticks = $ticks; tasks = $tasks }
 }
} finally { if ($heldLock) { $heldLock.Dispose() } }
$result = @{ snapshots = $snapshots; calls = @($script:calls.ToArray()); schedule = @($global:baselineSchedule.ToArray()) }
[IO.File]::WriteAllText((Join-Path $root 'result.json'), ($result | ConvertTo-Json -Depth 12), (New-Object Text.UTF8Encoding($false)))
`;
  const child = spawnSync(process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
   ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(driver, 'utf16le').toString('base64')],
   {encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024});
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.status, 0, child.stderr || child.stdout);
  return JSON.parse(readFileSync(join(root, 'result.json'), 'utf8'));
 } finally { rmSync(root, {recursive: true, force: true}); }
}
const cycle = (locations = red, now = start, extra = {}) => ({now, output: output(locations), exit: locations.length ? 1 : 0, ...extra});
const rows = snapshot => snapshot.text.trim().split('\n').filter(Boolean).map(row => row.split('\t'));

test('baseline: ba lỗi có vị trí -> ba dòng có SHA và ngày UTC', () => {
 const {snapshots: [snapshot], calls} = run([cycle()]);
 assert.equal(snapshot.error, null);
 assert.deepEqual(rows(snapshot).map(row => row[0]), red.map(location => location.replace(/:\d+$/, '')));
 assert.ok(rows(snapshot).every(row => row[1] === sha && Date.parse(row[2]) === Date.parse(start)));
 assert.deepEqual(snapshot.tasks, []);
 assert.deepEqual(calls[0].slice(2), ['rev-parse', '--verify', 'refs/heads/main^{commit}']);
 assert.equal(calls[1][4], '--detach');
 assert.equal(calls[1].at(-1), sha);
 assert.deepEqual(calls.at(-1).slice(2, 5), ['worktree', 'remove', '--force']);
});

test('suite thật: Node chạy toàn bộ tệp fixture -> phân tích đúng ba lỗi từ reporter spec', () => {
 const nativeSuite = "import {test} from 'node:test';\n" +
  "test('đỏ một', () => { throw Error('fixture'); });\n" +
  "test('đỏ hai', () => { throw Error('fixture'); });\n" +
  "test('đỏ ba', () => { throw Error('fixture'); });\n" +
  "test('xanh', () => {});\n";
 const {snapshots: [snapshot]} = run([cycle(red, start, {nativeRunner: true})], {nativeSuite});
 assert.equal(snapshot.error, null);
 assert.deepEqual(rows(snapshot).map(row => row[0]), ['tests/native.test.mjs:2', 'tests/native.test.mjs:3', 'tests/native.test.mjs:4']);
});

test('baseline: hai chu kỳ không đổi -> không trùng dòng và không ghi lại tệp', () => {
 const {snapshots: [first, second]} = run([cycle(), cycle(red, '2026-11-16T00:10:00Z')]);
 assert.equal(second.error, null);
 assert.equal(second.text, first.text);
 assert.equal(second.ticks, first.ticks);
});

test('baseline: test xanh trở lại -> gỡ đúng lỗi, rồi gỡ hết khi toàn bộ xanh', () => {
 const {snapshots: [first, second, third]} = run([cycle(), cycle([red[1]]), cycle([])]);
 assert.equal(first.error, null);
 assert.equal(second.error, null);
 assert.deepEqual(rows(second).map(row => row[0]), ['tests/beta.test.cjs:24']);
 assert.equal(third.error, null);
 assert.equal(third.text, '');
});

test('baseline: main đổi SHA -> kiểm main mới và giữ tuổi lỗi còn đỏ', () => {
 const {snapshots: [, second], calls} = run([cycle(), cycle(red, '2026-11-16T01:00:00Z', {sha: nextSha})]);
 assert.equal(second.error, null);
 assert.ok(rows(second).every(row => row[1] === nextSha && Date.parse(row[2]) === Date.parse(start)));
 assert.equal(calls.filter(args => args[2] === 'worktree' && args[3] === 'add').at(-1).at(-1), nextSha);
});

test('vị trí: đường dẫn tuyệt đối, dấu gạch ngược, ANSI và lặp -> một khóa mỗi lỗi', () => {
 const locations = [red[0], '$WORKTREE/tests/alpha.test.mjs:12:7', 'tests\\beta.test.cjs:24', '\x1b[31mtest at tests/ignored.test.mjs:1:1\x1b[0m'];
 const text = output(locations.slice(0, 3)) + '\x1b[31mtest at tests/tiếng Việt.test.js:36:9\x1b[0m\n';
 const {snapshots: [snapshot]} = run([cycle(red, start, {output: text})]);
 assert.equal(snapshot.error, null);
 assert.deepEqual(rows(snapshot).map(row => row[0]), red.map(location => location.replace(/:\d+$/, '')));
});

test('lần chạy lỗi: thiếu tổng kết, hủy, mã thoát sai -> giữ baseline cũ', () => {
 const old = `tests/old.test.mjs:1\t${sha}\t2026-11-15T00:00:00.0000000+00:00\n`;
 for (const extra of [
  {output: output(red, {complete: false})},
  {output: output(red, {cancelled: 1})},
  {exit: 2}, {exit: 0},
  {output: output([], {fail: 1})},
  {output: output(red, {fail: 0}), exit: 0},
 ]) {
  const {snapshots: [snapshot]} = run([cycle(red, start, extra)], {previous: old});
  assert.match(snapshot.error, /Incomplete|no locations|Inconsistent/);
  assert.equal(snapshot.text, old);
  assert.deepEqual(snapshot.tasks, []);
 }
});

test('vị trí: đường dẫn thoát tests hoặc ngoài worktree -> giữ bản cũ', () => {
 for (const location of ['tests/../private.test.mjs:1:1', 'src/other.js:1:1', 'C:/outside/tests/alpha.test.mjs:1:1']) {
  const {snapshots: [snapshot]} = run([cycle([location])], {previous: ''});
  assert.match(snapshot.error, /Unsafe test location/);
  assert.equal(snapshot.text, '');
 }
});

test('tuổi lỗi: trước 24 giờ không sinh, đúng 24 giờ sinh một lần cho chủ tệp', () => {
 const {snapshots: [first, before, boundary, repeat], calls} = run([
  cycle([red[0]]), cycle([red[0]], '2026-11-16T23:59:59Z'),
  cycle([red[0]], '2026-11-17T00:00:00Z'), cycle([red[0]], '2026-11-17T00:10:00Z'),
 ]);
 assert.deepEqual(first.tasks, []);
 assert.deepEqual(before.tasks, []);
 assert.equal(boundary.error, null);
 assert.equal(boundary.tasks.length, 1);
 assert.equal(boundary.tasks[0].type, 'SUA-TEST-DO');
 assert.equal(boundary.tasks[0].owner, 'Chủ tệp <owner@fixture.invalid>');
 assert.equal(boundary.tasks[0].file, 'tests/alpha.test.mjs');
 assert.equal(boundary.tasks[0].test, 'tests/alpha.test.mjs:12');
 assert.equal(boundary.tasks[0].sha, sha);
 assert.equal(Date.parse(boundary.tasks[0].first_seen), Date.parse(start));
 assert.deepEqual(repeat.tasks, boundary.tasks);
 assert.equal(repeat.text, boundary.text);
 assert.deepEqual(calls.filter(args => args[2] === 'log').map(args => args.slice(2)),
  [['log', '-1', '--format=%an <%ae>', '--', 'tests/alpha.test.mjs']]);
});

test('tuổi lỗi: đã xanh rồi đỏ lại -> tính tuổi mới và sinh mục mới sau 24 giờ', () => {
 const {snapshots} = run([
  cycle([red[0]]), cycle([red[0]], '2026-11-17T00:00:00Z'), cycle([], '2026-11-17T01:00:00Z'),
  cycle([red[0]], '2026-11-17T02:00:00Z'), cycle([red[0]], '2026-11-18T02:00:00Z'),
 ]);
 assert.equal(snapshots[3].tasks.length, 1);
 assert.equal(Date.parse(rows(snapshots[3])[0][2]), Date.parse('2026-11-17T02:00:00Z'));
 assert.equal(snapshots[4].tasks.length, 2);
 assert.notEqual(snapshots[4].tasks[0].id, snapshots[4].tasks[1].id);
});

test('tự sinh việc: test của baseline đỏ quá hạn -> vẫn ghi baseline, không giao lại cho chính nó', () => {
 const own = ['tests/baseline-red.test.mjs:1:1'];
 const {snapshots: [, second], calls} = run([cycle(own), cycle(own, '2026-11-18T00:00:00Z')]);
 assert.equal(second.error, null);
 assert.equal(rows(second)[0][0], 'tests/baseline-red.test.mjs:1');
 assert.deepEqual(second.tasks, []);
 assert.equal(calls.filter(args => args[2] === 'log').length, 0);
});

test('chủ tệp: thiếu git log -> không bịa người nhận, giữ baseline', () => {
 const {snapshots: [first, second]} = run([cycle([red[0]]), cycle([red[0]], '2026-11-17T00:00:00Z', {owner: 'missing'})]);
 assert.match(second.error, /Missing file owner/);
 assert.equal(second.text, first.text);
 assert.deepEqual(second.tasks, []);
});

test('khóa: tác vụ trước còn chạy -> không chạy suite thứ hai và không sửa baseline', () => {
 const {snapshots: [snapshot], calls} = run([cycle()], {previous: '', locked: true});
 assert.equal(snapshot.error, null);
 assert.equal(snapshot.message, 'BUSY');
 assert.equal(snapshot.text, '');
 assert.deepEqual(calls, []);
});

test('dọn dẹp: runner ném lỗi -> xóa đúng worktree tạm và chu kỳ sau vẫn chạy', () => {
 const {snapshots: [failed, next], calls} = run([cycle(red, start, {crash: true}), cycle()]);
 assert.match(failed.error, /fixture test runner failure/);
 assert.equal(next.error, null);
 const added = calls.filter(args => args[2] === 'worktree' && args[3] === 'add');
 const removed = calls.filter(args => args[2] === 'worktree' && args[3] === 'remove');
 assert.equal(added.length, 2);
 assert.deepEqual(removed.map(args => args.at(-1)), added.map(args => args.at(-2)));
});

test('main: tham chiếu không hợp lệ -> không chạy suite hoặc cập nhật baseline', () => {
 for (const extra of [{sha: 'not-a-commit'}, {gitError: 'rev-parse'}]) {
  const {snapshots: [snapshot], calls} = run([cycle(red, start, extra)], {previous: ''});
  assert.match(snapshot.error, /Invalid main commit|fixture git failure/);
  assert.equal(snapshot.text, '');
  assert.equal(calls.filter(args => args[0] === 'node').length, 0);
 }
});

test('tải: nhiều lỗi trùng, tất cả đỏ -> giữ đủ khóa và một mục cho từng lỗi quá hạn', () => {
 const locations = Array.from({length: 80}, (_, i) => `tests/load-${i}.test.mjs:${i + 1}:1`);
 const {snapshots: [, second]} = run([cycle([...locations, ...locations]), cycle(locations, '2026-11-17T00:00:00Z')]);
 assert.equal(second.error, null);
 assert.equal(rows(second).length, locations.length);
 assert.equal(second.tasks.length, locations.length);
 assert.equal(new Set(second.tasks.map(task => task.id)).size, locations.length);
});

test('hợp đồng: đổi ngưỡng 24 giờ thành 25 -> ca biên phát hiện lỗi', () => {
 const root = mkdtempSync(join(fixtures, 'V2-10544-mutation-'));
 try {
  const mutated = join(root, 'baseline-red.ps1');
  const original = readFileSync(script, 'utf8');
  assert.ok(original.includes('.TotalHours -lt 24'));
  writeFileSync(mutated, original.replace('.TotalHours -lt 24', '.TotalHours -lt 25'));
  const {snapshots: [, boundary]} = run([cycle([red[0]]), cycle([red[0]], '2026-11-17T00:00:00Z')], {source: mutated});
  assert.equal(boundary.error, null);
  assert.throws(() => assert.equal(boundary.tasks.length, 1), assert.AssertionError);
 } finally { rmSync(root, {recursive: true, force: true}); }
});

test('lịch: cài qua điểm vào script -> đăng ký tác vụ gọi đúng script và thư mục', () => {
 const {snapshots: [snapshot], schedule: [task], calls} = run([cycle([], start, {install: true})]);
 assert.equal(snapshot.error, null);
 assert.equal(snapshot.message, 'BASELINE_RED_TASK JayT-Baseline-Red');
 assert.equal(task.Name, 'JayT-Baseline-Red');
 assert.match(task.Action.Execute, /[\\/]powershell\.exe$/);
 assert.equal(task.Action.Argument,
  `-NoProfile -NonInteractive -File "${join(task.Action.WorkingDirectory, 'qa/baseline-red.ps1')}" -RepoRoot "${task.Action.WorkingDirectory}"`);
 assert.equal(task.Action.Argument.includes('-InstallTask'), false);
 assert.equal(task.Action.Argument.includes('-Now'), false);
 assert.equal(snapshot.text, null);
 assert.deepEqual(calls, []);
});

test('lịch: chu kỳ mười phút -> không hết hạn và chạy khi tài khoản đăng xuất', () => {
 const {snapshots: [snapshot], schedule: [task]} = run([cycle([], start, {install: true})]);
 assert.equal(snapshot.error, null);
 assert.equal(task.Trigger.Once, true);
 assert.equal(task.Trigger.Minutes, 10);
 assert.equal(task.Trigger.Duration, null);
 assert.equal(Date.parse(task.Trigger.At) - Date.parse(start), 60000);
 assert.equal(task.Principal.LogonType, 'S4U');
 assert.equal(task.Principal.RunLevel, 'Limited');
 assert.ok(task.Principal.UserId.length > 0);
 assert.equal(task.Settings.StartWhenAvailable, true);
 assert.equal(task.Settings.MultipleInstances, 'IgnoreNew');
 assert.equal(task.ErrorAction, 'Stop');
});

test('lịch: cài hai lần liên tiếp -> thay thế cùng tên, không tạo tên tác vụ thứ hai', () => {
 const {snapshots, schedule} = run([cycle([], start, {install: true}), cycle([], start, {install: true})]);
 assert.ok(snapshots.every(snapshot => snapshot.error === null));
 assert.equal(schedule.length, 2);
 assert.equal(new Set(schedule.map(task => task.Name)).size, 1);
 assert.ok(schedule.every(task => task.Force === true));
 assert.deepEqual(schedule[1], schedule[0]);
});

test('lịch: thiếu script đích -> từ chối đăng ký và không chạy suite', () => {
 const {snapshots: [snapshot], schedule, calls} = run([cycle([], start, {install: true})], {missingScript: true});
 assert.match(snapshot.error, /Missing baseline script/);
 assert.deepEqual(schedule, []);
 assert.deepEqual(calls, []);
 assert.equal(snapshot.text, null);
});

test('lịch: Windows từ chối đăng ký -> báo lỗi, giữ nguyên baseline', () => {
 const previous = `tests/old.test.mjs:1\t${sha}\t${start}\n`;
 const {snapshots: [snapshot], schedule, calls} = run([cycle([], start, {install: true, scheduleError: true})], {previous});
 assert.match(snapshot.error, /fixture scheduler denied/);
 assert.equal(snapshot.text, previous);
 assert.deepEqual(schedule, []);
 assert.deepEqual(calls, []);
});

test('hợp đồng lịch: đổi mười phút thành mười một -> ca chu kỳ phát hiện lỗi', () => {
 const root = mkdtempSync(join(fixtures, 'V2-10544-mutation-'));
 try {
  const source = join(root, 'baseline-red.ps1');
  const original = readFileSync(script, 'utf8');
  assert.ok(original.includes('[timespan]::FromMinutes(10)'));
  writeFileSync(source, original.replace('[timespan]::FromMinutes(10)', '[timespan]::FromMinutes(11)'));
  const {snapshots: [snapshot], schedule: [task]} = run([cycle([], start, {install: true})], {source});
  assert.equal(snapshot.error, null);
  assert.throws(() => assert.equal(task.Trigger.Minutes, 10), assert.AssertionError);
 } finally { rmSync(root, {recursive: true, force: true}); }
});
