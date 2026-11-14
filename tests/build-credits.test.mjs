import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildCredits, runBuildCredits} from '../scripts/build-credits.mjs';
import {runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';

const registry = JSON.parse(await readFile(new URL('./fixtures/V2-368/registry.json', import.meta.url), 'utf8'));
const good = registry.images[0], now = Date.parse(good.observedAt);
const build = images => buildCredits({...registry, images}, {now, fixtureOnly: true});
const expected = {url: good.url, sourceUrl: good.sourceUrl, creator: good.creator, license: good.license,
 licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', title: good.title, attributionDisplay: 'info-icon'};

test('credits: CC có tác giả -> đầy đủ ghi công và nguồn', () => {
 assert.deepEqual(build([good]), {fixtureOnly: true, images: [expected]});
});

test('giờ kiểm: số hữu hạn -> ghi công đúng dữ liệu fixture', () => {
 assert.deepEqual(buildCredits(registry, {now}), {fixtureOnly: false, images: [expected]});
});

test('giờ kiểm: NaN, vô cực và sai kiểu -> từ chối thay vì xuất rỗng', () => {
 for (const clock of [NaN, Infinity, -Infinity, null, '2026-11-10T00:00:00Z', {}, []]) {
  assert.throws(() => buildCredits(registry, {now: clock}), /IMAGE_CREDITS_TIME_INVALID/);
 }
});

test('giờ kiểm: mốc 0 hợp lệ -> không nhầm với thiếu giờ', () => {
 const image = {...good, observedAt: '1970-01-01T00:00:00.000Z'};
 assert.deepEqual(buildCredits({...registry, images: [image]}, {now: 0}),
  {fixtureOnly: false, images: [expected]});
});

test('giờ kiểm: lần ghi tiếp có đồng hồ lỗi -> giữ nguyên tệp trước', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-credits-clock-'));
 try {
  await runBuildCredits({root, registry, now, fixtureOnly: true});
  const file = join(root, 'state/credits.json');
  const before = await readFile(file, 'utf8');
  await assert.rejects(runBuildCredits({root, registry, now: NaN}), /IMAGE_CREDITS_TIME_INVALID/);
  assert.equal(await readFile(file, 'utf8'), before);
  await assert.rejects(readFile(file + '.tmp'), {code: 'ENOENT'});
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('credits: không CC hoặc thiếu trường bắt buộc -> loại', () => {
 const invalid = [null, ...['creator', 'sourceUrl', 'license', 'observedAt', 'quality'].map(key => ({...good, [key]: undefined})),
  {...good, creator: '  '}, {...good, aiGenerated: true},
  {...good, url: 'https://salt.tikicdn.com/a.jpg', license: 'WRITTEN_PERMISSION'},
  {...good, license: 'https://creativecommons.org/publicdomain/zero/1.0/'}];
 assert.deepEqual(build([...invalid, good]).images, [expected]);
});

test('credits: tiếng Việt, trùng và đảo thứ tự -> sắp theo creator ổn định', () => {
 const entries = [{...good, creator: '  Trần Bình  '}, good, {...good, creator: 'Đặng An'}, {...good}];
 const result = build(entries);
 assert.deepEqual(result.images.map(row => row.creator), ['Đặng An', 'Nguyễn Văn An', 'Trần Bình']);
 assert.deepEqual(build(entries.reverse()), result);
});

test('credits: cùng tác giả, khác ảnh, nguồn hoặc giấy phép -> thứ tự không phụ thuộc đầu vào', () => {
 const entries = [
  {...good, url: good.url.replace('Photo.jpg', 'Z.jpg')},
  {...good, sourceUrl: good.sourceUrl.replace('Photo.jpg', 'Z.jpg')},
  good,
  {...good, license: 'CC BY 4.0'},
  {...good, license: 'https://creativecommons.org/licenses/by/4.0/'},
 ];
 const result = build(entries);
 assert.deepEqual(result.images.map(({url, sourceUrl, license}) => ({url, sourceUrl, license})), [
  {url: good.url, sourceUrl: good.sourceUrl, license: good.license},
  {url: good.url, sourceUrl: good.sourceUrl, license: 'CC BY 4.0'},
  {url: good.url, sourceUrl: entries[1].sourceUrl, license: good.license},
  {url: entries[0].url, sourceUrl: good.sourceUrl, license: good.license},
 ]);
 assert.deepEqual(build(entries.reverse()), result);
});

test('credits: đúng 30 ngày, cũ hơn, tương lai và rỗng -> giữ đúng ranh giới', () => {
 const dated = offset => ({...good, observedAt: new Date(now - offset).toISOString()});
 assert.deepEqual(build([dated(30 * 86400000)]).images, [expected]);
 assert.deepEqual(build([dated(30 * 86400000 + 1), dated(-1)]).images, []);
 assert.deepEqual(build([]).images, []);
 for (const bad of [null, {}, {...registry, images: {}}, {...registry, schema: 'other'}]) {
  assert.throws(() => buildCredits(bad), /IMAGE_REGISTRY_INVALID/);
 }
});

test('credits: tải lớn toàn lỗi xen ảnh hợp lệ -> giữ đủ tác giả và bỏ lỗi', () => {
 const entries = Array.from({length: 2001}, (_, index) => ({...good, creator: `Creator ${index}`}));
 assert.deepEqual(new Set(build([...Array(2001).fill(null), ...entries]).images.map(row => row.creator)),
  new Set(entries.map(row => row.creator)));
 assert.deepEqual(build(Array(2001).fill(null)).images, []);
});

test('writer: đọc sổ -> state/credits.json; sổ hỏng -> giữ tệp trước', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-credits-'));
 try {
  await writeFile(join(root, 'IMAGE_REGISTRY.json'), JSON.stringify(registry));
  const result = await runBuildCredits({root, now, fixtureOnly: true});
  const file = join(root, 'state/credits.json');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), result);
  assert.deepEqual(result, build([good]));
  await writeFile(join(root, 'IMAGE_REGISTRY.json'), '{}');
  await assert.rejects(runBuildCredits({root, now}), /IMAGE_REGISTRY_INVALID/);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), result);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('writer fixtureOnly: đổi chế độ và dữ liệu -> tệp ghi đúng chế độ thực tế', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-credits-mode-'));
 try {
  const file = join(root, 'state/credits.json');
  for (const [images, fixtureOnly, expectedImages] of [
   [[good], true, [expected]],
   [[good], false, [expected]],
   [[], true, []],
   [Array(100).fill({...good, creator: undefined}), false, []]
  ]) {
   await runBuildCredits({root, registry: {...registry, images}, now, fixtureOnly});
   assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {fixtureOnly, images: expectedImages});
  }
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('snapshot: kỳ build -> state credits và đầu ra cũ cùng dữ liệu', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-credits-snapshot-'));
 try {
  const input = await snapshotSample();
  input.imageRegistry = {...registry, images: [{...good, observedAt: new Date(snapshotNow).toISOString()}]};
  await runBuildSnapshot({root, input, now: snapshotNow, allowFixtures: true,
   outputFile: join(root, 'site-snapshot.json'), routesFile: join(root, 'routes.json')});
  const state = JSON.parse(await readFile(join(root, 'state/credits.json'), 'utf8'));
  assert.deepEqual(state, build([good]));
  assert.deepEqual(JSON.parse(await readFile(join(root, 'image-credits.json'), 'utf8')), state);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('credits: CC BY và BY-SA mọi phiên bản hỗ trợ -> tên và URL giấy phép chuẩn', () => {
 for (const type of ['BY', 'BY-SA']) for (const version of ['2.0', '2.5', '3.0', '4.0']) {
  const license = `CC ${type} ${version}`;
  const licenseUrl = `https://creativecommons.org/licenses/${type.toLowerCase()}/${version}/`;
  for (const value of [license, licenseUrl]) {
   assert.deepEqual(build([{...good, license: value}]).images, [{...expected, license, licenseUrl}]);
  }
 }
});

test('credits: giấy phép hạn chế, giả mạo hoặc thiếu creator -> không xuất ghi công', () => {
 const invalid = ['CC BY-NC 4.0', 'CC BY-ND 4.0', 'CC BY 5.0',
  'https://creativecommons.org.evil.test/licenses/by/4.0/',
  'https://creativecommons.org/licenses/by/4.0/?fake=1'].map(license => ({...good, license}));
 invalid.push(...[null, '', ' \t ', [], {}].map(creator => ({...good, creator})));
 assert.deepEqual(build([...invalid, good]).images, [expected]);
});

test('credits: cùng creator -> sắp tiếp theo URL ảnh, nguồn rồi giấy phép', () => {
 const entries = [
  {...good, url: good.url.replace('Photo.jpg', 'Z.jpg')},
  {...good, sourceUrl: good.sourceUrl.replace('Photo.jpg', 'Z.jpg')},
  good,
  {...good, license: 'CC BY 4.0'}
 ];
 const sorted = [
  expected,
  {...expected, license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/'},
  {...expected, sourceUrl: entries[1].sourceUrl},
  {...expected, url: entries[0].url}
 ];
 assert.deepEqual(build(entries).images, sorted);
 assert.deepEqual(build(entries.reverse()).images, sorted);
});

test('credits: khoảng trắng và giấy phép tương đương -> khử trùng, giữ tên nhiều tác giả', () => {
 const multiple = {...good, creator: 'An, Bình'};
 assert.deepEqual(build([good, {...good, creator: ` ${good.creator} `,
  license: expected.licenseUrl}, multiple, {...multiple}]).images,
 [{...expected, creator: 'An, Bình'}, expected]);
});

test('credits: đầu vào đóng băng -> không sửa sổ và mặc định không đánh dấu fixture', () => {
 const images = Object.freeze([Object.freeze({...good, quality: Object.freeze({...good.quality})})]);
 const input = Object.freeze({...registry, images});
 assert.deepEqual(buildCredits(input, {now}), {fixtureOnly: false, images: [expected]});
 assert.equal(input.images, images);
 assert.equal(input.images[0].creator, good.creator);
});

test('tiêu đề: có title và name -> giữ title trên đầu ra', () => {
 assert.deepEqual(build([{...good, title: 'Ảnh gốc', name: 'Tên dự phòng'}]).images,
  [{...expected, title: 'Ảnh gốc'}]);
});

test('tiêu đề: thiếu title -> dùng name, thiếu cả hai -> chuỗi rỗng', () => {
 assert.deepEqual(build([{...good, title: undefined, name: 'Tên dự phòng'}]).images,
  [{...expected, title: 'Tên dự phòng'}]);
 assert.deepEqual(build([{...good, title: undefined, name: undefined}]).images,
  [{...expected, title: ''}]);
});

test('tiêu đề: chuỗi rỗng và dấu tiếng Việt -> giữ nguyên giá trị', () => {
 assert.deepEqual(build([{...good, title: '', name: 'Tên dự phòng'}]).images, [{...expected, title: ''}]);
 assert.deepEqual(build([{...good, title: 'Cà phê, Đà Nẵng'}]).images,
  [{...expected, title: 'Cà phê, Đà Nẵng'}]);
});

test('tiêu đề: nhiều ảnh thiếu title xen ảnh lỗi -> giữ tên của mọi ảnh hợp lệ', () => {
 const entries = Array.from({length: 200}, (_, index) =>
  ({...good, creator: `Creator ${index}`, title: undefined, name: `Ảnh ${index}`}));
 const result = build([...Array(200).fill(null), ...entries]).images;
 assert.deepEqual(new Map(result.map(row => [row.creator, row.title])),
  new Map(entries.map(row => [row.creator, row.name])));
});

test('writer: đường dẫn riêng chưa tồn tại -> tạo đúng đầu ra và dọn tệp tạm', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-credits-output-'));
 try {
  const outputFile = join(root, 'nested', 'credits.json');
  assert.deepEqual(await runBuildCredits({root, registry, now, outputFile}),
   {fixtureOnly: false, images: [expected]});
  const text = await readFile(outputFile, 'utf8');
  assert.deepEqual(JSON.parse(text), {fixtureOnly: false, images: [expected]});
  assert.equal(text.endsWith('\n'), true);
  assert.equal(text.includes('\r'), false);
  await assert.rejects(readFile(outputFile + '.tmp'), {code: 'ENOENT'});
  await assert.rejects(readFile(join(root, 'state/credits.json')), {code: 'ENOENT'});
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('cli: sổ hợp lệ -> sinh state; JSON hỏng, sai schema, thiếu sổ -> thoát lỗi và giữ bản cũ', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-credits-cli-'));
 try {
  const file = join(root, 'IMAGE_REGISTRY.json');
  const outputFile = join(root, 'state/credits.json');
  const fresh = {...registry, images: [{...good, observedAt: new Date().toISOString()}]};
  await writeFile(file, JSON.stringify(fresh));
  const run = () => spawnSync(process.execPath,
   [fileURLToPath(new URL('../scripts/build-credits.mjs', import.meta.url))],
   {cwd: root, encoding: 'utf8', timeout: 10000});
  const success = run();
  assert.equal(success.error, undefined);
  assert.equal(success.status, 0, success.stderr);
  const before = await readFile(outputFile, 'utf8');
  assert.deepEqual(JSON.parse(before), {fixtureOnly: false, images: [expected]});
  for (const invalid of ['{', JSON.stringify({...registry, schema: 'invalid'})]) {
   await writeFile(file, invalid);
   const failure = run();
   assert.equal(failure.error, undefined);
   assert.equal(failure.status, 1);
   assert.ok(failure.stderr.trim());
   assert.equal(await readFile(outputFile, 'utf8'), before);
  }
  await rm(file);
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /ENOENT/);
  assert.equal(await readFile(outputFile, 'utf8'), before);
  await assert.rejects(readFile(outputFile + '.tmp'), {code: 'ENOENT'});
 } finally { await rm(root, {recursive: true, force: true}); }
});
