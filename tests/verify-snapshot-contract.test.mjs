import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {verifySnapshotContract} from '../scripts/verify-snapshot-contract.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11615/snapshot.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.generatedAt), platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const sample = () => structuredClone(fixture);
const check = input => verifySnapshotContract(input, {now});
const failed = (result, source_id, reason) => result.failedSources.some(row => row.source_id === source_id && row.reason === reason);

test('hợp đồng: đủ năm sàn -> PASS, đúng số lượng và không sửa đầu vào', () => {
 const input = sample(), before = structuredClone(input), result = check(input);
 assert.equal(result.status, 'PASS');
 assert.equal(result.action, 'NONE');
 assert.equal(result.ageHours, 0);
 assert.deepEqual(result.failedSources, []);
 for (const platform of platforms) assert.deepEqual(result.platforms[platform], {vouchers: 1, deals: 1});
 assert.deepEqual(input, before);
});

for (const age of [0, 6 * 3600000, 6 * 3600000 + 1, -1]) test(`tuổi: ${age} ms -> kiểm chính xác biên sáu giờ`, () => {
 const result = verifySnapshotContract(sample(), {now: now + age});
 assert.equal(result.status, age >= 0 && age <= 6 * 3600000 ? 'PASS' : 'FAIL');
 assert.equal(result.ageHours, age / 3600000);
});

for (const generatedAt of [undefined, null, '', 'hỏng', '2026-02-30T06:00:00Z', '2026-12-03', 123])
 test(`tuổi: mốc ${String(generatedAt)} -> lỗi nguồn snapshot`, () => {
  const result = check({...sample(), generatedAt});
  assert.equal(result.status, 'FAIL');
  assert.equal(result.ageHours, null);
  assert.equal(failed(result, 'snapshot', 'GENERATED_AT_INVALID'), true);
 });

test('tuổi: múi giờ Việt Nam -> cùng thời điểm, PASS', () => {
 assert.equal(check({...sample(), generatedAt: '2026-12-03T13:00:00+07:00'}).status, 'PASS');
});

test('tuổi: đồng hồ không hợp lệ -> từ chối thay vì kết luận PASS', () => {
 for (const value of [NaN, Infinity, null, '2026-12-03', 1e20])
  assert.throws(() => verifySnapshotContract(sample(), {now: value}), /SNAPSHOT_CONTRACT_CLOCK_INVALID/);
});

test('đột biến: đổi biên sáu giờ từ > sang >= -> test bắt được lỗi', async () => {
 const url = new URL('../scripts/verify-snapshot-contract.mjs', import.meta.url);
 const source = await readFile(url, 'utf8'), condition = 'age > MAX_AGE_MS';
 assert.equal(source.split(condition).length, 2);
 const changed = source.replace(condition, 'age >= MAX_AGE_MS').replace(
  /from '(\.\.?\/[^']+)'/g, (_, path) => "from '" + new URL(path, url).href + "'");
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const boundary = fn => assert.equal(fn(sample(), {now: now + 21600000}).status, 'PASS');
 boundary(verifySnapshotContract);
 assert.throws(() => boundary(mutant.verifySnapshotContract), assert.AssertionError);
});

for (const platform of platforms) {
 test(`mã ${platform}: không dòng -> FAIL và chỉ rõ nguồn rỗng`, () => {
  const input = sample(); input.shelves.find(row => row.id === 'vouchers-' + platform).items = [];
  const result = check(input);
  assert.equal(result.platforms[platform].vouchers, 0);
  assert.equal(failed(result, 'vouchers-' + platform, 'EMPTY'), true);
  assert.equal(result.action, 'LEO_THANG');
 });
 test(`deal ${platform}: không dòng -> FAIL dù sàn khác vẫn có deal`, () => {
  const input = sample(); input.shelves[0].items = input.shelves[0].items.filter(row => row.platform !== platform);
  const result = check(input);
  assert.equal(result.platforms[platform].deals, 0);
  assert.equal(failed(result, 'deals-' + platform, 'EMPTY'), true);
  assert.equal(result.status, 'FAIL');
 });
}

for (const id of ['deals', 'vouchers-tiki']) test(`khối ${id}: thiếu -> MISSING và FAIL`, () => {
 const input = sample(); input.shelves = input.shelves.filter(row => row.id !== id);
 const result = check(input);
 assert.equal(result.status, 'FAIL');
 assert.equal(failed(result, id, 'SHELF_MISSING'), true);
});

for (const items of [null, {}, '1', [null], [{platform: 'unknown'}]]) test(`khối mã: items ${JSON.stringify(items)} -> không được tính là có mã`, () => {
 const input = sample(); input.shelves[1].items = items;
 const result = check(input);
 assert.equal(result.status, 'FAIL');
 assert.equal(result.platforms.shopee.vouchers, 0);
});

test('khối mã: món của sàn khác và kệ trùng -> FAIL, không lấy số lượng che lỗi', () => {
 const input = sample(); input.shelves[1].items[0].platform = 'tiki';
 input.shelves.push(structuredClone(fixture.shelves[1]));
 const result = check(input);
 assert.equal(result.status, 'FAIL');
 assert.equal(failed(result, 'vouchers-shopee', 'SHELF_DUPLICATE'), true);
});

for (const input of [null, {}, {shelves: null}, {...fixture, shelves: []}]) test(`cấu trúc: thiếu kệ ${JSON.stringify(input)} -> FAIL thay vì ném lỗi`, () => {
 const result = check(input);
 assert.equal(result.status, 'FAIL');
 assert.equal(result.action, 'LEO_THANG');
 for (const platform of platforms) assert.deepEqual(result.platforms[platform], {vouchers: 0, deals: 0});
});

for (const [status, reason] of [['ERROR', 'HTTP_403'], ['HELD', 'SOURCE_EMPTY'], ['MISSING', 'SOURCE_FILE_MISSING']])
 test(`nguồn ${status}: ${reason} dù kệ đủ -> FAIL và giữ nguồn, lý do`, () => {
  const warning = {source_id: 'deal-tiki', status, reason, source: 'fixture', observed_at: fixture.generatedAt};
  const result = check({...sample(), sourceWarnings: [warning]});
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.failedSources, [warning]);
 });

test('nguồn: cảnh báo sai kiểu -> FAIL; mảng rỗng -> PASS', () => {
 for (const sourceWarnings of [null, {}, [null], [{}]]) assert.equal(check({...sample(), sourceWarnings}).status, 'FAIL');
 assert.equal(check({...sample(), sourceWarnings: []}).status, 'PASS');
});

test('biên tải: 2000 nguồn chết và mọi kệ rỗng -> giữ đủ lỗi cuối', () => {
 const input = sample(); input.shelves.forEach(shelf => { shelf.items = []; });
 input.sourceWarnings = Array.from({length: 2000}, (_, i) => ({source_id: 'fixture:' + i, status: 'ERROR', reason: 'HTTP_403', source: 'fixture', observed_at: fixture.generatedAt}));
 const result = check(input);
 assert.equal(result.status, 'FAIL');
 assert.equal(result.failedSources.filter(row => row.reason === 'HTTP_403').length, input.sourceWarnings.length);
 assert.equal(failed(result, 'fixture:1999', 'HTTP_403'), true);
 for (const platform of platforms) assert.deepEqual(result.platforms[platform], {vouchers: 0, deals: 0});
});

test('CLI: đạt, rỗng, quá tuổi, 403, thiếu tệp, JSON hỏng -> JSON và mã thoát đúng', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-verify-contract-'));
 try {
  const file = join(dir, 'snapshot.json');
  const invoke = args => spawnSync(process.execPath, ['scripts/verify-snapshot-contract.mjs', '--snapshot', file, '--now', fixture.generatedAt, ...args], {encoding: 'utf8', timeout: 10000});
  const bad = sample(); bad.shelves[1].items = [];
  const dead = {...sample(), sourceWarnings: [{source_id: 'deal-tiki', status: 'ERROR', reason: 'HTTP_403', source: 'fixture', observed_at: fixture.generatedAt}]};
  for (const [input, pass] of [[sample(), true], [bad, false], [{...sample(), generatedAt: new Date(now - 21600001).toISOString()}, false], [dead, false]]) {
   await writeFile(file, JSON.stringify(input));
   const result = invoke([]), report = JSON.parse(result.stdout);
   assert.equal(result.status, pass ? 0 : 1);
   assert.equal(report.status, pass ? 'PASS' : 'FAIL');
   if (!pass) { assert.match(result.stderr, /LEO_THANG/); assert.ok(report.failedSources.length > 0); }
  }
  await writeFile(file, '{');
  const malformed = invoke([]);
  assert.equal(malformed.status, 1);
  assert.equal(JSON.parse(malformed.stdout).failedSources[0].reason, 'SNAPSHOT_READ_OR_PARSE_ERROR');
  await rm(file);
  const missing = invoke([]);
  assert.equal(missing.status, 1);
  assert.equal(JSON.parse(missing.stdout).failedSources[0].reason, 'SNAPSHOT_READ_OR_PARSE_ERROR');
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('CLI: tham số không hợp lệ -> JSON FAIL và LEO_THANG', () => {
 for (const args of [['--now', 'hỏng'], ['--unknown', 'x'], ['--snapshot'], ['--now', fixture.generatedAt, '--now', fixture.generatedAt]]) {
  const result = spawnSync(process.execPath, ['scripts/verify-snapshot-contract.mjs', ...args], {encoding: 'utf8', timeout: 10000});
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).status, 'FAIL');
  assert.match(result.stderr, /LEO_THANG/);
 }
});

test('nối dây: workflow hằng giờ chạy cổng offline trên đầu ra live, sau các báo cáo cũ', async () => {
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 const step = workflow.match(/      - name: Verify snapshot age[^\n]*\n([\s\S]*?)(?=      - name:)/)?.[1];
 assert.ok(step);
 assert.match(step, /if: always\(\) && env\.FIXTURES != 'true' && steps\.collect\.outcome != 'skipped'/);
 assert.match(step, /run: node scripts\/verify-snapshot-contract\.mjs --snapshot state\/cloud\/site-snapshot\.json/);
 assert.match(workflow, /cron: '0 \*\/2 \* \* \*'/);
 assert.match(workflow, /cron: '0 1-23\/2 \* \* \*'/);
 assert.ok(workflow.indexOf('Verify snapshot age') > workflow.indexOf('Report top eight deals'));
 assert.match(workflow.slice(workflow.indexOf('Keep logs, state and outbox')), /if: always\(\)/);
});
