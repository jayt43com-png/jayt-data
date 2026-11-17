import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildSnapshot, snapshotInputs, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import {venue, now} from './fixtures/V2-10616/venue.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const LEDGER = 'state/cloud/images/danang-photo-ledger.json';
const photo = (venue_id = 'osm-node-1', patch = {}) => ({venue_id, status: 'ACTIVE', aiGenerated: false,
 file: `state/cloud/images/danang/${venue_id}.webp`, source_url: 'https://venue.example/photo.webp',
 page_url: 'https://www.openstreetmap.org/node/1', source: 'fixture', observed_at: new Date(now).toISOString(),
 fetched_at: new Date(now).toISOString(), ...patch});
const items = snapshot => snapshot.shelves.filter(s => ['danang-places', 'danang-coffee'].includes(s.id)).flatMap(s => s.items);
const build = input => buildSnapshot(input, {now, allowFixtures: true});

async function fixture(t, records = [photo()], venues = [venue()]) {
 const base = resolve('tests/fixtures'); await mkdir(base, {recursive: true});
 const root = await mkdtemp(join(base, 'V2-10627-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const old = process.env.JAYT_DANANG_PHOTO_LEDGER;
 delete process.env.JAYT_DANANG_PHOTO_LEDGER;
 t.after(() => { if (old === undefined) delete process.env.JAYT_DANANG_PHOTO_LEDGER; else process.env.JAYT_DANANG_PHOTO_LEDGER = old; });
 for (const dir of ['state/cloud/images/danang', 'state/out']) await mkdir(join(root, dir), {recursive: true});
 await writeFile(join(root, LEDGER), JSON.stringify({schema: 'jayt-danang-photo-ledger-v1', records}));
 await writeFile(join(root, 'state/out/danang-osm-venues.json'), JSON.stringify({schema: 'jayt-dn-venues-v1', fixtureOnly: true, venues}));
 for (const row of records) if (/^state\/cloud\/images\/danang\/[A-Za-z0-9_-]+\.webp$/.test(row?.file)) {
  await writeFile(join(root, row.file), Buffer.from('RIFF0000WEBPfixture'));
 }
 return {root, input: () => snapshotInputs({root, now})};
}

function assertMissing(item) {
 assert.equal(item.image, null);
 assert.equal(Object.hasOwn(item, 'photo_credit'), false);
 assert.equal(item.media.src, null);
 assert.equal(item.media.fallback.active, true);
 assert.equal(item.media.fallback.excludeFromImageRow, true);
}

test('ảnh ledger: ACTIVE và có tệp ở hai kệ -> URL tĩnh, media và credit đúng', async t => {
 const restaurant = {...venue(), id: 'osm-node-2', category: 'restaurant', name: 'Quán ăn Đà Nẵng'};
 const f = await fixture(t, [photo(), photo(restaurant.id)], [venue(), restaurant]);
 const input = await f.input(), snapshot = build(input), output = items(snapshot);
 assert.equal(output.length, 2);
 for (const item of output) {
  const expected = `/img/danang/${item.venueId}.webp`;
  assert.equal(item.image, expected); assert.equal(item.media.src, expected);
  assert.deepEqual(item.photo_credit, {source_url: photo().source_url, page_url: photo().page_url});
  assert.deepEqual([item.media.ratio, item.media.width, item.media.height], ['3:2', 480, 320]);
  assert.equal(item.media.srcset, ''); assert.equal(item.media.fallback.active, false);
  assert.equal(item.media.fallback.excludeFromImageRow, false);
  assert.equal(item.goPath, null); assert.equal(item.source.goPath, null);
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
 assert.ok(!JSON.stringify({input, snapshot}).includes('RIFF0000WEBPfixture'));
 assert.ok(!JSON.stringify({input, snapshot}).includes('base64'));
});

test('ảnh ledger: MISSING hoặc REMOVED dù còn tệp -> ảnh null, giữ quán và lý do', async t => {
 for (const status of ['MISSING', 'REMOVED']) {
  const f = await fixture(t, [photo('osm-node-1', {status})]);
  const item = items(build(await f.input()))[0]; assertMissing(item);
  assert.equal(item.status, 'NEEDS_AFFILIATE'); assert.ok(item.reason.includes('OpenStreetMap'));
 }
});

test('ảnh ledger: ACTIVE thiếu tệp -> media fallback, không mất giờ mở cửa', async t => {
 const f = await fixture(t); await rm(join(f.root, photo().file));
 const item = items(build(await f.input()))[0]; assertMissing(item);
 assert.equal(item.venueId, 'osm-node-1'); assert.equal(item.open_now, true);
});

test('ảnh ledger: không có ledger -> snapshot cũ vẫn qua schema', async t => {
 const f = await fixture(t); await rm(join(f.root, LEDGER));
 const snapshot = build(await f.input()); assertMissing(items(snapshot)[0]);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('ảnh ledger: biến môi trường trỏ đường tương đối hoặc tuyệt đối -> đọc ledger được chọn', async t => {
 const f = await fixture(t, []), custom = 'custom-photos.json';
 await writeFile(join(f.root, custom), JSON.stringify({records: [photo()]}));
 await writeFile(join(f.root, photo().file), 'fixture');
 for (const file of [custom, join(f.root, custom)]) {
  process.env.JAYT_DANANG_PHOTO_LEDGER = file;
  assert.equal(items(build(await f.input()))[0].image, '/img/danang/osm-node-1.webp');
 }
});

test('ảnh ledger: đường vượt thư mục, URL ngoài hoặc thư mục giả tệp -> không xuất ảnh', async t => {
 for (const file of ['state/cloud/images/danang/../../secret.webp', 'https://venue.example/a.webp',
  '/state/cloud/images/danang/a.webp', 'state\\cloud\\images\\danang\\a.webp', 'state/cloud/images/danang/folder.webp']) {
  const f = await fixture(t, [photo('osm-node-1', {file})]);
  if (file.endsWith('/folder.webp')) { await rm(join(f.root, file)); await mkdir(join(f.root, file)); }
  assertMissing(items(build(await f.input()))[0]);
 }
});

test('ảnh ledger: thiếu nguồn, credit không an toàn hoặc ảnh AI -> fallback', async t => {
 for (const patch of [{source_url: undefined}, {page_url: undefined}, {source_url: '/local.webp'},
  {page_url: 'http://venue.example/'}, {source_url: 'https://u:p@venue.example/photo.webp'},
  {aiGenerated: true}, {aiGenerated: undefined}]) {
  const f = await fixture(t, [photo('osm-node-1', patch)]);
  assertMissing(items(build(await f.input()))[0]);
 }
});

test('ảnh ledger: tên quán trùng và id có tiền tố chung -> chỉ ghép đúng venue_id', async t => {
 const other = {...venue(), id: 'osm-node-10'};
 const f = await fixture(t, [photo()], [venue(), other]);
 const output = items(build(await f.input()));
 assert.equal(output.find(item => item.venueId === 'osm-node-1').image, '/img/danang/osm-node-1.webp');
 assertMissing(output.find(item => item.venueId === 'osm-node-10'));
});

test('ảnh ledger: mảng rỗng, envelope sai hoặc nhiều dòng lỗi -> các quán vẫn còn', async t => {
 const f = await fixture(t);
 for (const records of [[], null, {}, Array.from({length: 1000}, (_, i) => photo(`bad-${i}`, {status: 'MISSING'}))]) {
  await writeFile(join(f.root, LEDGER), JSON.stringify({records}));
  const output = items(build(await f.input())); assert.equal(output.length, 1); assertMissing(output[0]);
 }
});

test('ảnh ledger: nhiều dòng lỗi trước dòng ACTIVE -> vẫn lấy đúng ảnh hợp lệ', async t => {
 const f = await fixture(t, [...Array.from({length: 1000}, (_, i) => photo(`bad-${i}`, {file: null, status: 'MISSING'})), photo()]);
 assert.equal(items(build(await f.input()))[0].media.src, '/img/danang/osm-node-1.webp');
});

test('photo_credit schema: thiếu trường, thêm khóa, sai kiểu hoặc URL -> cổng bắt lỗi', async t => {
 const f = await fixture(t), snapshot = build(await f.input());
 for (const credit of [{source_url: photo().source_url}, {page_url: photo().page_url},
  {...photo(), ...items(snapshot)[0].photo_credit}, {source_url: 0, page_url: photo().page_url},
  {source_url: 'data:image/webp;base64,fixture', page_url: photo().page_url}]) {
  const broken = structuredClone(snapshot); items(broken)[0].photo_credit = credit;
  assert.ok(schemaErrors(broken, schema).some(error => error.includes('photo_credit')));
 }
});

test('feed-jobs: gộp nguồn không giữ trường mới -> bước xuất đọc lại ledger và tệp hiện tại', async t => {
 const f = await fixture(t), input = mergeSnapshotFeeds(await f.input(), undefined, {}, {}, {now});
 assert.equal(input.danangPhotos, undefined);
 const outputFile = join(f.root, 'public/site-snapshot.json');
 const run = () => runBuildSnapshot({input, root: f.root, outputFile, routesFile: join(f.root, 'public/routes.json'), now, allowFixtures: true});
 await run();
 let output = JSON.parse(await readFile(outputFile, 'utf8'));
 assert.equal(items(output)[0].image, '/img/danang/osm-node-1.webp');
 assert.deepEqual(items(output)[0].photo_credit, {source_url: photo().source_url, page_url: photo().page_url});
 await rm(join(f.root, photo().file));
 await run(); output = JSON.parse(await readFile(outputFile, 'utf8'));
 assertMissing(items(output)[0]);
});

test('hợp đồng ảnh: cố ý đảo ACTIVE thành MISSING -> phép so đầu ra phát hiện lỗi', async t => {
 const f = await fixture(t), sourceFile = resolve('scripts/build-snapshot.mjs');
 const original = await readFile(sourceFile, 'utf8'), needle = "photo?.status !== 'ACTIVE'";
 assert.ok(original.includes(needle));
 const mutantFile = resolve('scripts', `.V2-10627-mutant-${process.pid}.mjs`);
 try {
  await writeFile(mutantFile, original.replace(needle, "photo?.status !== 'MISSING'"));
  const mutant = await import(pathToFileURL(mutantFile).href);
  const broken = mutant.buildSnapshot(await mutant.snapshotInputs({root: f.root, now}), {now, allowFixtures: true});
  assert.throws(() => assert.equal(items(broken)[0].image, '/img/danang/osm-node-1.webp'), assert.AssertionError);
 } finally { await rm(mutantFile, {force: true}); }
});
