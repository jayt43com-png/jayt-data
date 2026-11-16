import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

const script = resolve('qa/ngan-sach.ps1');
const now = '2026-11-16T12:00:00.000Z';
const at = hours => new Date(Date.parse(now) + hours * 3600000).toISOString();
// Fixtures live in this test to keep the change to exactly two source files.
// Each run materializes tests/fixtures/V2-10545 under an isolated temporary root.
const quota = (used = 60, extra = {}) => ({source: 'fixture', observed_at: now, weekly_used_pct: used, ...extra});
const entry = (extra = {}) => ({source: 'fixture', observed_at: now, event: 'quota', account: 'codex-1', ...extra});
const request = (id, extra = {}) => entry({event: 'request', item_id: id, phase: 'BUILD', effort: 'xhigh', file_count: 3, ...extra});
const findings = ['Mã thiếu nguồn', 'Sai giá', 'Thiếu giờ kiểm', 'Link chưa bọc', 'Không có ảnh'];
const builds = (id, values = [findings, findings, findings], hours = [-3, -2, -1]) => values.map((value, i) =>
 entry({event: 'build', item_id: id, build_id: `${id}-${i}`, observed_at: at(hours[i]), findings: value, phase: 'FIX', fix_round: i + 1, effort: 'xhigh', file_count: 3}));

function fixture(t, {ledger = [], quotas = {'codex-1': quota()}} = {}) {
 const temporary = mkdtempSync(join(tmpdir(), 'jayt-budget-'));
 t.after(() => rmSync(temporary, {recursive: true, force: true}));
 const root = join(temporary, 'tests', 'fixtures', 'V2-10545');
 mkdirSync(join(root, 'state'), {recursive: true});
 mkdirSync(join(root, 'quota'));
 writeFileSync(join(root, 'state', 'quota-ledger.jsonl'), ledger.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n') + '\n');
 for (const [account, value] of Object.entries(quotas)) {
  writeFileSync(join(root, 'quota', `${account}.json`), typeof value === 'string' ? value : JSON.stringify(value));
 }
 return root;
}

function run(root, {clock = now, program = script} = {}) {
 const child = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', program, '-Root', root, '-Now', clock],
  {encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1024 * 1024});
 assert.ifError(child.error);
 assert.equal(child.status, 0, child.stderr || child.stdout);
 assert.equal(child.stderr, '');
 return JSON.parse(child.stdout.replace(/^\uFEFF/, ''));
}

const item = (result, id) => result.items.find(row => row.item_id === id);
const account = (result, id = 'codex-1') => result.accounts.find(row => row.account === id);
function contents(root) {
 return Object.fromEntries(readdirSync(root, {recursive: true, withFileTypes: true}).filter(row => row.isFile()).map(row => {
  const path = join(row.parentPath ?? row.path, row.name);
  return [path.slice(root.length), readFileSync(path, 'utf8')];
 }));
}

test('quota ba ngày: mẫu thật trong 72 giờ -> tốc độ và giờ hết chính xác', t => {
 const root = fixture(t, {ledger: [-72, -48, -24].map((hours, i) => entry({observed_at: at(hours), weekly_used_pct: [10, 20, 40][i]}))});
 const result = account(run(root));
 assert.equal(result.quota_units_per_hour, 50 / 72);
 assert.equal(result.hours_to_exhaustion, 57.6);
 assert.equal(Date.parse(result.exhaustion_at), Date.parse(now) + 57.6 * 3600000);
 assert.equal(Date.parse(result.stop_at), Date.parse(now) + 43.2 * 3600000);
});

test('quota ba ngày: thiếu phần trăm hoặc thời gian -> không bịa tốc độ', t => {
 const result = run(fixture(t, {ledger: [entry({weekly_used_pct: null}), entry({observed_at: null, weekly_used_pct: 20})]}));
 assert.equal(account(result).quota_units_per_hour, null);
 assert.equal(account(result).hours_to_exhaustion, null);
 assert.equal(account(result).exhaustion_at, null);
});

test('quota ba ngày: reset tuần và mẫu tương lai, quá 72 giờ -> bỏ đoạn không hợp lệ', t => {
 const ledger = [entry({observed_at: at(-73), weekly_used_pct: 0}), entry({observed_at: at(-48), weekly_used_pct: 90}),
  entry({observed_at: at(-24), weekly_used_pct: 10}), entry({observed_at: at(1), weekly_used_pct: 99})];
 assert.equal(account(run(fixture(t, {ledger, quotas: {'codex-1': quota(34)}}))).quota_units_per_hour, 1);
});

test('quota ba ngày: đổi mã cửa sổ dù phần trăm tăng -> không trộn hai tuần', t => {
 const ledger = [entry({observed_at: at(-48), weekly_used_pct: 10, weekly_reset_at: at(-24)}),
  entry({observed_at: at(-24), weekly_used_pct: 20, weekly_reset_at: at(144)})];
 const result = run(fixture(t, {ledger, quotas: {'codex-1': quota(44, {weekly_reset_at: at(144)})}}));
 assert.equal(account(result).quota_units_per_hour, 1);
});

test('quota ba ngày: toàn bộ mẫu lỗi, lặp, thiếu hoặc đứng yên -> không dự báo giả', t => {
 const ledger = ['{broken', ...Array.from({length: 60}, () => entry({observed_at: at(-24), weekly_used_pct: 60}))];
 const result = run(fixture(t, {ledger}));
 assert.equal(account(result).quota_units_per_hour, 0);
 assert.equal(account(result).exhaustion_at, null);
 assert.deepEqual(result.warnings, ['LEDGER_INVALID:1']);
});

test('Pick-Account: tuần từ 90% kể cả 100% -> loại khỏi lựa chọn', t => {
 const result = run(fixture(t, {quotas: {'codex-1': quota(90), 'codex-2': quota(100), 'codex-3': quota(89.999)}}));
 assert.equal(result.picked_account, 'codex-3');
 assert.equal(account(result).eligible, false);
 assert.equal(account(result).reason, 'WEEKLY_90');
 assert.equal(account(result, 'codex-2').eligible, false);
});

test('Pick-Account: thiếu quota tuần và JSON hỏng -> loại, giữ tài khoản tốt', t => {
 const result = run(fixture(t, {quotas: {'codex-1': quota(null), 'codex-2': '{bad', 'codex-3': quota(50)}}));
 assert.equal(result.picked_account, 'codex-3');
 assert.equal(account(result).weekly_used_pct, null);
 assert.equal(account(result).reason, 'QUOTA_MISSING');
 assert.ok(result.warnings.includes('QUOTA_INVALID:codex-2'));
});

test('Pick-Account: 0%, 89.999% và định dạng quota Codex -> giữ ranh giới và chọn ít dùng nhất', t => {
 const result = run(fixture(t, {quotas: {'codex-1': {source: 'fixture', observed_at: now, rate_limit: {secondary_window: {used_percent: 89.999}}}, 'codex-2': quota(0)}}));
 assert.equal(result.picked_account, 'codex-2');
 assert.equal(account(result).eligible, true);
 assert.equal(account(result, 'codex-2').weekly_used_pct, 0);
});

test('Pick-Account: 60 tài khoản lỗi -> không chọn và khóa phân việc', t => {
 const invalid = [null, -1, 101, 'NaN', 'Infinity', true, [], {}, ''];
 const quotas = Object.fromEntries(Array.from({length: 60}, (_, i) => [`codex-${i}`, quota(invalid[i % invalid.length])]));
 const result = run(fixture(t, {quotas, ledger: [request('blocked')]}));
 assert.equal(result.picked_account, null);
 assert.ok(result.accounts.every(row => row.eligible === false));
 assert.equal(item(result, 'blocked').dispatch_allowed, false);
 assert.equal(item(result, 'blocked').reason, 'NO_ELIGIBLE_ACCOUNT');
});

test('builder: tài khoản 70% hoặc mục một, hai tệp -> xhigh hạ high', t => {
 const ledger = [request('quota', {account: 'codex-2'}), request('one', {file_count: 1}), request('two', {file_count: 2})];
 const result = run(fixture(t, {ledger, quotas: {'codex-1': quota(69.999), 'codex-2': quota(70)}}));
 for (const id of ['quota', 'one', 'two']) assert.equal(item(result, id).effort, 'high', id);
});

test('builder: thiếu số tệp, quota thấp -> giữ xhigh; không tự nâng medium', t => {
 const result = run(fixture(t, {ledger: [request('missing', {file_count: null}), request('medium', {file_count: 1, effort: 'medium'})]}));
 assert.equal(item(result, 'missing').effort, 'xhigh');
 assert.equal(item(result, 'medium').effort, 'medium');
});

test('builder: dưới 70%, ba tệp hoặc số tệp lỗi -> không hạ sai', t => {
 const ledger = [3, 0, -1, 1.5, 'oops'].map((value, i) => request(`file-${i}`, {file_count: value, model: 'gpt-6.1-sol'}));
 const result = run(fixture(t, {ledger, quotas: {'codex-1': quota(69.999)}}));
 assert.ok(result.items.every(row => row.effort === 'xhigh' && row.model === 'gpt-6.1-sol'));
});

test('builder: 60 mục được đọc đầy đủ, tài khoản 90% được thay -> hạ theo tài khoản được chọn', t => {
 const ledger = Array.from({length: 60}, (_, i) => request(`load-${i}`, {account: 'codex-1', file_count: i % 2 + 1}));
 const result = run(fixture(t, {ledger, quotas: {'codex-1': quota(90), 'codex-2': quota(50)}}));
 assert.equal(result.items.length, ledger.length);
 assert.ok(result.items.every(row => row.effort === 'high' && row.account === 'codex-2'));
});

test('FIX: vòng hai trở đi với mọi mức đầu vào -> luôn medium', t => {
 const ledger = [request('two', {phase: 'FIX', fix_round: 2}), request('three', {phase: 'FIX', fix_round: 3, effort: 'high'}),
  request('four', {phase: 'FIX', fix_round: 4, effort: 'low'})];
 const result = run(fixture(t, {ledger}));
 assert.ok(result.items.every(row => row.effort === 'medium' && row.reason === 'FIX_ROUND_2'));
});

test('FIX: thiếu vòng hoặc sai pha -> không áp quy tắc vòng hai', t => {
 const result = run(fixture(t, {ledger: [request('missing', {phase: 'FIX', fix_round: null}), request('other', {phase: 'REVIEW', fix_round: 2})]}));
 assert.ok(result.items.every(row => row.effort === 'xhigh'));
});

test('FIX: vòng một và hai, không phụ thuộc quota 70% hay hai tệp -> đúng ranh giới', t => {
 const ledger = [request('first', {phase: 'FIX', fix_round: 1, file_count: 2}), request('second', {phase: 'FIX', fix_round: 2, file_count: 2})];
 const result = run(fixture(t, {ledger, quotas: {'codex-1': quota(70)}}));
 assert.equal(item(result, 'first').effort, 'xhigh');
 assert.equal(item(result, 'second').effort, 'medium');
});

test('FIX: 60 vòng lớn -> không có xhigh lọt qua', t => {
 const ledger = Array.from({length: 60}, (_, i) => request(`fix-${i}`, {phase: 'fix', fix_round: i + 2}));
 const result = run(fixture(t, {ledger}));
 assert.equal(result.items.length, ledger.length);
 assert.ok(result.items.every(row => row.effort === 'medium'));
});

test('lặp gốc rễ: ba build trong 24 giờ với findings giống đúng 80% -> HOLD-GOC-RE', t => {
 const rows = builds('loop', [findings, findings.slice(0, 4), findings.slice(0, 4)]);
 const result = item(run(fixture(t, {ledger: rows})), 'loop');
 assert.equal(result.status, 'HOLD-GOC-RE');
 assert.equal(result.dispatch_allowed, false);
 assert.equal(result.reason, 'REPEATED_FINDINGS_80');
 assert.equal(result.effort, 'medium');
});

test('lặp gốc rễ: thiếu hoặc rỗng findings, hoặc khác mục -> không HOLD', t => {
 const ledger = [...builds('missing', [findings, findings, undefined]), ...builds('empty', [[], [], []]),
  ...builds('one').slice(0, 1), ...builds('two').slice(0, 2)];
 const result = run(fixture(t, {ledger}));
 assert.ok(result.items.every(row => row.status === 'READY'));
});

test('lặp gốc rễ: dưới 80%, chỉ hai build và đúng mép 24 giờ -> không HOLD', t => {
 const ledger = [...builds('below', [findings, findings.slice(0, 3), findings.slice(0, 3)]),
  ...builds('two').slice(0, 2), ...builds('old', [findings, findings, findings], [-24, -2, -1])];
 assert.ok(run(fixture(t, {ledger})).items.every(row => row.status === 'READY'));
});

test('lặp gốc rễ: chuỗi tương tự không đủ ba cặp; dấu tiếng Việt, trùng findings được chuẩn hóa', t => {
 const common = findings.slice(0, 4);
 const chain = builds('chain', [[...common, 'A'], [...common, 'A', 'B'], [...common, 'B']]);
 const normalized = builds('accent', [findings, findings.map(value => ` ${value.toUpperCase()}! `), [...findings, findings[0]]]);
 const result = run(fixture(t, {ledger: [...chain, ...normalized]}));
 assert.equal(item(result, 'chain').status, 'READY');
 assert.equal(item(result, 'accent').status, 'HOLD-GOC-RE');
});

test('lặp gốc rễ: 60 bản ghi trùng build_id không tăng số vòng; build thật còn được xử lý', t => {
 const repeated = Array.from({length: 60}, () => builds('duplicate')[0]);
 const result = run(fixture(t, {ledger: [...repeated, ...builds('real')]}));
 assert.equal(item(result, 'duplicate').status, 'READY');
 assert.equal(item(result, 'real').status, 'HOLD-GOC-RE');
});

test('hai chu kỳ: cùng dữ liệu và đồng hồ -> cùng đầu ra, không ghi thêm tệp', t => {
 const root = fixture(t, {ledger: [...builds('loop'), entry({observed_at: at(-24), weekly_used_pct: 36})]});
 const before = contents(root);
 const first = run(root);
 assert.deepEqual(run(root), first);
 assert.deepEqual(contents(root), before);
 assert.equal(item(first, 'loop').status, 'HOLD-GOC-RE');
});

test('hai chu kỳ: sau 10 phút hoặc ghi lại quyết định do script tạo -> không tự tăng vòng hay quota', t => {
 const ledger = [...builds('two').slice(0, 2), entry({observed_at: at(-24), weekly_used_pct: 36})];
 const root = fixture(t, {ledger});
 const first = run(root);
 const own = [entry({source: 'ngan-sach', event: 'build', item_id: 'two', build_id: 'own', findings, weekly_used_pct: 99}),
  entry({caused_by: 'qa/ngan-sach.ps1', weekly_used_pct: 100}),
  request('two', {actor: 'ngan-sach', phase: 'FIX', fix_round: 99})];
 writeFileSync(join(root, 'state', 'quota-ledger.jsonl'), [...ledger, ...own].map(row => JSON.stringify(row)).join('\n'));
 assert.deepEqual(run(root, {clock: at(1 / 6)}), first);
 assert.equal(item(first, 'two').status, 'READY');
});

test('hai chu kỳ: giữ HOLD có lý do sẵn, ledger thiếu hoặc toàn lỗi -> đầu ra an toàn', t => {
 const result = run(fixture(t, {ledger: [request('held', {status: 'HOLD-MISSING-SOURCE'}), '{bad', entry({observed_at: 'invalid'})]}));
 assert.equal(item(result, 'held').status, 'HOLD-MISSING-SOURCE');
 assert.equal(item(result, 'held').dispatch_allowed, false);
 const root = fixture(t, {quotas: {}});
 rmSync(join(root, 'state', 'quota-ledger.jsonl'));
 const empty = run(root);
 assert.deepEqual(empty.accounts, []);
 assert.deepEqual(empty.items, []);
 assert.deepEqual(empty.warnings, ['LEDGER_MISSING', 'ACCOUNTS_MISSING']);
});

test('hợp đồng: làm hỏng ngưỡng 90 thành 91 -> phép kiểm bắt được tài khoản lọt', t => {
 const root = fixture(t, {quotas: {'codex-1': quota(90)}});
 const mutated = join(root, 'broken-ngan-sach.ps1');
 const source = readFileSync(script, 'utf8');
 assert.ok(source.includes('$used -lt 90'));
 writeFileSync(mutated, source.replaceAll('$used -lt 90', '$used -lt 91'));
 const result = run(root, {program: mutated});
 assert.throws(() => assert.equal(result.picked_account, null), assert.AssertionError);
});
