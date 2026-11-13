import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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
