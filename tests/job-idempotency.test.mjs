import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm, rename, symlink, utimes} from 'node:fs/promises';
import {join, resolve, dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {dirHash, hashDirectoryFiles} from '../lib/dir-hash.mjs';
import {runDanangMedia} from '../scripts/danang-media-job.mjs';
import {runVenueEventsJob} from '../scripts/venue-events-job.mjs';
import {auditVenueDuplicates} from '../scripts/danang-venue-dedupe.mjs';
import {auditDanangGeoBounds} from '../lib/danang-geo-bounds.mjs';

const NOW = Date.parse('2026-11-19T06:00:00Z');
const observed_at = new Date(NOW).toISOString();
let identicalJobs = 0;
after(() => console.log(`Job Đà Nẵng giống hệt: ${identicalJobs}/4 job kiểm.`));

async function fixture(t) {
 const base = resolve('tests/fixtures/V2-10753');
 await mkdir(base, {recursive: true});
 const root = await mkdtemp(join(base, 'run-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 let networkCalls = 0;
 t.mock.method(globalThis, 'fetch', () => {
  networkCalls++;
  throw Error('NETWORK_FORBIDDEN');
 });
 t.after(() => assert.equal(networkCalls, 0, 'không được gọi mạng thật'));
 return root;
}

async function writeJson(file, value) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file, JSON.stringify(value, null, 1) + '\n');
}

async function snapshot(directory) {
 return {hash: await dirHash(directory), files: await hashDirectoryFiles(directory)};
}

function assertUnchanged(job, before, after) {
 const changed = [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])]
  .filter(name => before.files[name] !== after.files[name]).sort();
 assert.equal(after.hash, before.hash, `${job}: tệp khác: ${changed.join(', ')}`);
}

async function twice(t, job, output, run) {
 await run();
 const first = await snapshot(output);
 assert.ok(Object.keys(first.files).length > 0, `${job}: phải có đầu ra thật`);
 await run(); // Same input, same time, same destination, including the first run's state.
 const second = await snapshot(output);
 if (first.hash !== second.hash) {
  const names = [...new Set([...Object.keys(first.files), ...Object.keys(second.files)])]
   .filter(name => first.files[name] !== second.files[name]).sort();
  t.diagnostic(`${job}: tệp khác: ${names.join(', ')}`);
 }
 assertUnchanged(job, first, second);
 identicalJobs++;
}

const venue = (i, extra = {}) => ({id: `osm-node-${i}`, name: `Quán fixture ${i}`, category: 'cafe',
 lat: 16.05, lon: 108.2, source: 'fixture', observed_at, tags: {}, ...extra});

test('danang-media-job: cùng fixture và giờ -> đầu ra hai lần giống hệt', async t => {
 const root = await fixture(t), input = join(root, 'state/out/danang-osm-venues.json');
 const photoUrl = 'https://venue.example/fixture.png';
 await writeJson(input, {fixtureOnly: true, venues: Array.from({length: 15}, (_, i) =>
  venue(i + 1, i === 0 ? {tags: {image: photoUrl}} : {}))});
 const original = await readFile(input);
 // Fixed offline image I/O stand-ins; the real job still measures pixels and writes its ledger/WebP.
 const source = Buffer.from('fixture image bytes'), webp = Buffer.from('RIFF0000WEBPfixture');
 const pixels = Buffer.alloc(32 * 32 * 4);
 for (let i = 0; i < pixels.length; i += 4) {
  pixels[i] = (i * 13) % 220; pixels[i + 1] = (i * 7) % 220;
  pixels[i + 2] = (i * 3) % 220; pixels[i + 3] = 255;
 }
 const requests = [];
 const fetchImpl = async url => {
  requests.push(url);
  if (url === 'https://venue.example/robots.txt') return new Response('User-agent: *\nAllow: /');
  assert.equal(url, photoUrl);
  return new Response(source, {headers: {'content-type': 'image/png'}});
 };
 const options = {root, execute: true, now: NOW, fetchImpl, wait: async () => {},
  optimize: async () => webp, decode: async bytes => {
   if (bytes.equals(webp)) return {width: 480, height: 320};
   assert.deepEqual(bytes, source);
   return {width: 32, height: 32, originalWidth: 1080, originalHeight: 720, data: pixels};
  }};
 await twice(t, 'danang-media-job', join(root, 'state/cloud/images'), async () => {
  const result = await runDanangMedia(options);
  assert.equal(result.status, 'READY');
  assert.equal(result.active, 1);
  assert.equal(result.missing, result.total - result.active);
  assert.deepEqual(await readFile(join(root, 'state/cloud/images/danang/osm-node-1.webp')), webp);
 });
 assert.equal(requests.length, 4, 'cả hai lần đều thực thi nhánh nguồn ảnh');
 assert.deepEqual(await readFile(input), original);
});

test('venue-events: cùng inbox và giờ -> đầu ra hai lần giống hệt', async t => {
 const root = await fixture(t), inboxDir = join(root, 'inbox'), output = join(root, 'output');
 await writeJson(join(inboxDir, 'latest.json'), {file: 'posts.json'});
 await writeJson(join(inboxDir, 'posts.json'), {source: 'fixture', observed_at, readAt: observed_at,
  rights: 'fixture', posts: [{title: 'Lễ hội fixture Đà Nẵng',
   content: 'Diễn ra ngày 20/11/2026 tại Cầu Rồng.', date: observed_at,
   link: 'https://danangfantasticity.com/su-kien/fixture', source: 'fixture', observed_at}]});
 const before = await dirHash(inboxDir);
 await twice(t, 'venue-events', output, async () => {
  const report = await runVenueEventsJob({inboxDir, outFile: join(output, 'venue-events.json'), now: NOW});
  assert.equal(report.status, 'READY');
  assert.equal(report.kept, 1);
  assert.equal(report.events[0].title, 'Lễ hội fixture Đà Nẵng');
 });
 assert.equal(await dirHash(inboxDir), before);
});

test('danang-venue-dedupe: cùng quán và sổ ảnh -> báo cáo hai lần giống hệt', async t => {
 const root = await fixture(t), input = join(root, 'input/venues.json');
 const ledger = join(root, 'input/ledger.json'), output = join(root, 'output');
 await writeJson(input, {venues: [venue(1, {name: 'Cà phê fixture'}), venue(2, {name: 'Cà phê fixture'})]});
 await writeJson(ledger, {records: [{venue_id: 'osm-node-2', status: 'ACTIVE', source: 'fixture', observed_at}]});
 const before = await dirHash(join(root, 'input'));
 await twice(t, 'danang-venue-dedupe', output, async () => {
  const report = await auditVenueDuplicates({input, ledger});
  assert.equal(report.duplicate_pairs, 1);
  assert.equal(report.pairs[0].keep_venue_id, 'osm-node-2');
  await writeJson(join(output, 'duplicates.json'), report);
 });
 assert.equal(await dirHash(join(root, 'input')), before);
});

test('danang-geo-bounds: cùng quán -> báo cáo hai lần giống hệt', async t => {
 const root = await fixture(t), input = join(root, 'input/venues.json'), output = join(root, 'output');
 await writeJson(input, {venues: [venue(1), venue(2, {lat: 17}), venue(3, {lat: null}),
  venue(4, {lat: 108.2, lon: 16.05}), venue(5, {lat: 15.95, lon: 108.1})]});
 const before = await readFile(input);
 await twice(t, 'danang-geo-bounds', output, async () => {
  const report = await auditDanangGeoBounds({input});
  assert.deepEqual([report.hop_le.length, report.ngoai_ranh.length, report.thieu_toa_do.length,
   report.nghi_dao_lat_lon.length], [2, 1, 1, 1]);
  await writeJson(join(output, 'bounds.json'), report);
 });
 assert.deepEqual(await readFile(input), before);
});

test('dirHash: cố ý đổi một tệp -> hash khác và bộ dò nêu đúng tên', async t => {
 const root = await fixture(t), file = join(root, 'output.json');
 await writeJson(file, {kept: 1});
 const before = await snapshot(root);
 await writeJson(file, {kept: 2});
 const after = await snapshot(root);
 assert.notEqual(after.hash, before.hash);
 assert.throws(() => assertUnchanged('fixture', before, after), /tệp khác: output\.json/);
 t.diagnostic('test bắt được lỗi khi đổi kept từ 1 thành 2: output.json');
});

test('dirHash: thư mục rỗng và chỉ có thư mục con rỗng -> SHA-256 rỗng', async t => {
 const root = await fixture(t), expected = createHash('sha256').digest('hex');
 assert.equal(await dirHash(root), expected);
 await mkdir(join(root, 'nested'));
 assert.equal(await dirHash(root), expected);
 assert.deepEqual(await hashDirectoryFiles(root), {});
});

test('dirHash: đảo thứ tự tạo, lồng thư mục, tiếng Việt và CRLF -> cùng hash', async t => {
 const root = await fixture(t), a = join(root, 'a'), b = join(root, 'b');
 for (const dir of [a, b]) await mkdir(join(dir, 'nested'), {recursive: true});
 const rows = [['z.json', '{"source":"fixture"}\n'], ['nested/Đà Nẵng.txt', 'Đáng tiền\nCùng đầu vào\n']];
 for (const [name, text] of rows) await writeFile(join(a, name), text);
 for (const [name, text] of rows.slice().reverse()) await writeFile(join(b, name), text.replace(/\n/g, '\r\n'));
 assert.equal(await dirHash(a), await dirHash(b));
 assert.deepEqual(Object.keys(await hashDirectoryFiles(a)), rows.map(([name]) => name).sort());
});

test('dirHash: tệp tạm ở mọi cấp đổi hoặc thêm -> hash giữ nguyên', async t => {
 const root = await fixture(t);
 await writeFile(join(root, 'real.json'), '{}\n');
 const before = await dirHash(root);
 for (const name of ['atomic.tmp', 'atomic.tmp-123', 'a.temp', '.a.swp', '.a.swo', 'backup~', '.#lock', '#draft#']) {
  await writeFile(join(root, name), 'leftover');
  assert.equal(await dirHash(root), before, name);
  await writeFile(join(root, name), 'changed leftover');
  assert.equal(await dirHash(root), before, name);
 }
 await mkdir(join(root, 'work.tmp'));
 await writeFile(join(root, 'work.tmp', 'partial.json'), 'partial');
 assert.equal(await dirHash(root), before);
 await writeFile(join(root, 'real.tmp.json'), 'published');
 assert.notEqual(await dirHash(root), before, 'không bỏ nhầm tệp JSON xuất bản có .tmp trong tên');
});

test('dirHash: thêm, đổi tên, xóa và phân bố lại byte -> hash khác', async t => {
 const root = await fixture(t);
 await writeFile(join(root, 'a'), 'ab');
 await writeFile(join(root, 'b'), 'c');
 const before = await dirHash(root);
 await writeFile(join(root, 'a'), 'a');
 await writeFile(join(root, 'b'), 'bc');
 assert.notEqual(await dirHash(root), before);
 await writeFile(join(root, 'a'), 'ab');
 await writeFile(join(root, 'b'), 'c');
 await rename(join(root, 'a'), join(root, 'renamed'));
 assert.notEqual(await dirHash(root), before);
 await rename(join(root, 'renamed'), join(root, 'a'));
 await writeFile(join(root, 'empty'), '');
 assert.notEqual(await dirHash(root), before);
 await rm(join(root, 'empty'));
 assert.equal(await dirHash(root), before);
 await rm(join(root, 'b'));
 assert.notEqual(await dirHash(root), before);
});

test('dirHash: byte nhị phân không hợp lệ UTF-8 hoặc có NUL -> không mất byte', async t => {
 const root = await fixture(t), file = join(root, 'photo.webp');
 for (const [before, after] of [[Buffer.from([255, 13, 10]), Buffer.from([254, 13, 10])],
  [Buffer.from([0, 13, 10]), Buffer.from([0, 10])]]) {
  await writeFile(file, before);
  const hash = await dirHash(root);
  assert.equal((await hashDirectoryFiles(root))['photo.webp'], createHash('sha256').update(before).digest('hex'));
  await writeFile(file, after);
  assert.notEqual(await dirHash(root), hash);
 }
});

test('dirHash: đường dẫn thiếu hoặc là tệp -> báo lỗi, không giả thư mục rỗng', async t => {
 const root = await fixture(t);
 await assert.rejects(dirHash(join(root, 'missing')), {code: 'ENOENT'});
 await writeFile(join(root, 'file'), 'fixture');
 await assert.rejects(dirHash(join(root, 'file')), {code: 'ENOTDIR'});
});

test('dirHash: chỉ đổi giờ sửa tệp -> hash giữ nguyên', async t => {
 const root = await fixture(t), file = join(root, 'output.json');
 await writeJson(file, {source: 'fixture', observed_at});
 const before = await dirHash(root);
 await utimes(file, new Date(0), new Date(NOW));
 assert.equal(await dirHash(root), before);
});

test('dirHash: liên kết thư mục ra ngoài đầu ra -> từ chối, không đọc theo', async t => {
 const root = await fixture(t), output = join(root, 'output'), outside = join(root, 'outside');
 await mkdir(output);
 await mkdir(outside);
 await writeJson(join(outside, 'private.json'), {source: 'fixture', observed_at});
 // Windows junctions need no symlink privilege; both types must be rejected.
 const link = join(output, 'linked');
 await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
 t.after(() => rm(link, {force: true}));
 await assert.rejects(dirHash(output), /DIR_HASH_UNSUPPORTED_ENTRY: linked/);
 await assert.rejects(hashDirectoryFiles(output), /DIR_HASH_UNSUPPORTED_ENTRY: linked/);
});

test('dirHash: nhiều tệp và tệp cuối đổi -> vẫn phát hiện đúng tên', async t => {
 const root = await fixture(t);
 for (let i = 127; i >= 0; i--) await writeJson(join(root, `${i}.json`), {source: 'fixture', observed_at, i});
 const before = await snapshot(root);
 await writeJson(join(root, '127.json'), {source: 'fixture', observed_at, i: -1});
 const after = await snapshot(root);
 assert.notEqual(after.hash, before.hash);
 assert.throws(() => assertUnchanged('batch', before, after), /tệp khác: 127\.json/);
});
