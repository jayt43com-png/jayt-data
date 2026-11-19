import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, mkdtemp, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildVenueEventsGoPathReport, runVenueEventsGoPathReport} from '../scripts/venue-events-gopath-report.mjs';

const row = (extra = {}) => ({id: 'fixture-event', source: {label: 'fixture'},
 observed_at: '2026-11-19T00:00:00Z', source_url: 'https://danangfantasticity.com/event',
 kind: 'info', goPath: null, ...extra});
const snapshot = items => ({shelves: [{id: 'venue-events', items}]});
const report = items => buildVenueEventsGoPathReport(snapshot(items));
const sum = counts => Object.values(counts).reduce((total, value) => total + value, 0);

test('goPath: có đường dẫn, thiếu trường và chuỗi rỗng -> chỉ đếm null tường minh', () => {
 const out = report([row({goPath: '/go/snapshot-fixture'}), row({goPath: undefined}), row({goPath: ''})]);
 assert.equal(out.total_events, 3);
 assert.equal(out.null_go_path, 0);
 assert.equal(sum(out.by_reason), 0);
 assert.equal(out.by_host['danangfantasticity.com'].total_events, 3);
});

test('URL nguồn: rỗng, thiếu và toàn khoảng trắng -> SOURCE_URL_EMPTY', () => {
 const out = report([row({source_url: ''}), row({source_url: undefined}), row({source_url: '  '})]);
 assert.equal(out.null_go_path, 3);
 assert.equal(out.by_reason.SOURCE_URL_EMPTY, 3);
 assert.equal(out.by_host['(missing)'].null_go_path, 3);
});

test('host nguồn: host lạ và tên miền giả mạo -> HOST_NOT_DANANGFANTASTICITY', () => {
 const out = report(['https://example.org/event', 'https://danangfantasticity.com.evil.test/event',
  'https://evildanangfantasticity.com/event'].map(source_url => row({source_url})));
 assert.equal(out.by_reason.HOST_NOT_DANANGFANTASTICITY, 3);
 assert.equal(out.by_host['example.org'].null_go_path, 1);
 assert.equal(sum(out.by_reason), out.null_go_path);
});

test('kind: khác info, thiếu và sai chữ hoa -> KIND_NOT_INFO', () => {
 const out = report(['event', undefined, 'Info'].map(kind => row({kind})));
 assert.equal(out.by_reason.KIND_NOT_INFO, 3);
 assert.equal(out.by_reason.UNEXPLAINED_NULL, 0);
});

test('danh sách host: gốc và www được nhận, tên miền con chưa đăng ký -> HOST_NOT_IN_ALLOWLIST', () => {
 const out = report(['danangfantasticity.com', 'www.danangfantasticity.com', 'news.danangfantasticity.com']
  .map(host => row({source_url: `https://${host}/event`})));
 assert.equal(out.by_reason.HOST_NOT_IN_ALLOWLIST, 1);
 assert.equal(out.by_reason.UNEXPLAINED_NULL, 2);
 assert.equal(out.by_host['news.danangfantasticity.com'].by_reason.HOST_NOT_IN_ALLOWLIST, 1);
});

test('snapshot: không có kệ sự kiện, kệ rỗng và kệ khác -> báo cáo bằng không', () => {
 for (const input of [{}, snapshot([]), {shelves: [{id: 'books', items: [row()]}]}]) {
  const out = buildVenueEventsGoPathReport(input);
  assert.equal(out.total_events, 0);
  assert.equal(out.null_go_path, 0);
  assert.equal(sum(out.by_reason), 0);
  assert.deepEqual(out.by_host, {});
 }
});

test('URL nguồn: sai cú pháp, HTTP và chứa tài khoản -> SOURCE_URL_INVALID', () => {
 const out = report(['not a url', 'http://danangfantasticity.com/event', 'https://user@danangfantasticity.com/event']
  .map(source_url => row({source_url})));
 assert.equal(out.by_reason.SOURCE_URL_INVALID, 3);
 assert.equal(out.null_go_path, 3);
});

test('snapshot thật: nhãn host được giữ nhưng URL thiếu -> không bịa URL hay kind', () => {
 const out = buildVenueEventsGoPathReport({shelves: [{id: 'danang-events', items: [
  {goPath: null, source: {label: 'danangfantasticity.com'}}]}]});
 assert.equal(out.by_reason.SOURCE_URL_EMPTY, 1);
 assert.equal(out.by_host['danangfantasticity.com'].null_go_path, 1);
 assert.equal(out.by_reason.KIND_NOT_INFO, 0);
});

test('phân nhóm: nhiều lỗi cùng lúc và lô lớn -> một lý do mỗi null, không đổi đầu vào', () => {
 const items = [...Array.from({length: 1000}, () => row({source_url: '', kind: 'event'})),
  row({source_url: 'https://example.org/a', kind: 'event'}), row()];
 const before = structuredClone(items), out = report(items);
 assert.equal(out.by_reason.SOURCE_URL_EMPTY, 1000);
 assert.equal(out.by_reason.KIND_NOT_INFO, 1);
 assert.equal(out.by_reason.UNEXPLAINED_NULL, 1);
 assert.equal(sum(out.by_reason), out.null_go_path);
 assert.equal(sum(Object.fromEntries(Object.entries(out.by_host).map(([host, group]) => [host, group.null_go_path]))), out.null_go_path);
 assert.deepEqual(items, before);
 assert.deepEqual(report([...items].reverse()), out);
});

test('đột biến: đảo điều kiện kind -> ca hợp đồng bắt được lỗi', async () => {
 const script = new URL('../scripts/venue-events-gopath-report.mjs', import.meta.url);
 const original = await readFile(script, 'utf8');
 const changed = original.replace("event.kind !== 'info'", "event.kind === 'info'");
 assert.notEqual(changed, original);
 const code = changed.replace('../lib/venue-events.mjs', new URL('../lib/venue-events.mjs', import.meta.url).href);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
 const input = snapshot([row({kind: 'event'})]);
 const check = build => assert.equal(build(input).by_reason.KIND_NOT_INFO, 1);
 check(buildVenueEventsGoPathReport);
 assert.throws(() => check(mutant.buildVenueEventsGoPathReport), assert.AssertionError);
});

test('chạy độc lập: hai lần -> JSON và bảng giống nhau, chỉ ghi state/out, snapshot giữ nguyên', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-gopath-'));
 try {
  await mkdir(join(root, 'state'), {recursive: true});
  const input = join(root, 'state/site-snapshot.json');
  const original = '\uFEFF' + JSON.stringify(snapshot([row(), row({goPath: '/go/snapshot-fixture'})]));
  await writeFile(input, original);
  const script = fileURLToPath(new URL('../scripts/venue-events-gopath-report.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script], {cwd: root, encoding: 'utf8', timeout: 10000});
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const output = join(root, 'state/out/venue-events-gopath-report.json');
  const saved = await readFile(output, 'utf8');
  const second = run();
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.stdout, first.stdout);
  assert.match(first.stdout, /total_events/);
  assert.match(first.stdout, /reason_total/);
  assert.match(first.stdout, /danangfantasticity.com/);
  assert.equal(await readFile(output, 'utf8'), saved);
  assert.deepEqual(JSON.parse(saved), await runVenueEventsGoPathReport({root}));
  assert.equal(await readFile(input, 'utf8'), original);
  assert.deepEqual((await readdir(join(root, 'state'))).sort(), ['out', 'site-snapshot.json']);
  assert.deepEqual(await readdir(join(root, 'state/out')), ['venue-events-gopath-report.json']);
  const invalid = spawnSync(process.execPath, [script, '--output', '../outside.json'], {cwd: root, encoding: 'utf8'});
  assert.equal(invalid.status, 1);
  assert.deepEqual((await readdir(root)).sort(), ['state']);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
