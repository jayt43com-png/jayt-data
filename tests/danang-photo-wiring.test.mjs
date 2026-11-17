import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {resolve, dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {snapshotInputs, buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {venue, now} from './fixtures/V2-10616/venue.mjs';
import audit from '../qa/img-audit.cjs';

{

const ledgerPath = 'state/cloud/images/danang-photo-ledger.json';
const photoPath = 'state/cloud/images/danang/osm-node-1.webp';
const credit = {source_url: 'https://venue.example/photo.webp', page_url: 'https://venue.example/quan'};
const record = (patch = {}) => ({venue_id: 'osm-node-1', status: 'ACTIVE', aiGenerated: false, file: photoPath,
 source: 'fixture', observed_at: new Date(now).toISOString(), ...credit, ...patch});
const minimalRecord = (patch = {}) => ({venue_id: 'osm-node-1', file: photoPath, ...credit,
 fetched_at: new Date(now).toISOString(), status: 'ACTIVE', ...patch});
const items = s => s.shelves.filter(row => ['danang-places', 'danang-coffee'].includes(row.id)).flatMap(row => row.items);
const build = input => buildSnapshot(input, {now, allowFixtures: true});

async function fixture(t, {records = [record()], photo = true, ledger = ledgerPath, category = 'cafe'} = {}) {
 const root = await mkdtemp(resolve('tests/fixtures/V2-10628-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const save = async (file, value) => { await mkdir(dirname(join(root, file)), {recursive: true}); await writeFile(join(root, file), value); };
 const place = venue(); place.category = category;
 await save('state/out/danang-osm-venues.json', JSON.stringify({schema: 'jayt-dn-venues-v1', fixtureOnly: true, venues: [place]}));
 if (records !== null) await save(ledger, JSON.stringify({schema: 'jayt-danang-photo-ledger-v1', records}));
 if (photo) await save(photoPath, Buffer.from('RIFFfixtureWEBP'));
 const input = await snapshotInputs({root, now});
 return {root, input, snapshot: build(input)};
}

function expectPhoto(snapshot) {
 const [item] = items(snapshot);
 assert.equal(item.image, '/img/danang/osm-node-1.webp');
 assert.equal(item.media.src, item.image);
 assert.equal(item.media.ratio, '3:2');
 assert.equal(item.media.srcset, '');
 assert.equal(item.media.fallback.active, false);
 assert.deepEqual(item.photo_credit, credit);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 assert.deepEqual(audit.auditSnapshot(snapshot), []);
 assert.doesNotMatch(JSON.stringify(snapshot), /base64|RIFFfixtureWEBP|state\/cloud\/images/);
}

function expectFallback(snapshot) {
 const [item] = items(snapshot);
 assert.ok(item, 'quán vẫn có thẻ');
 assert.equal(item.image, null);
 assert.equal(item.media.src, null);
 assert.equal(item.media.fallback.active, true);
 assert.equal(item.media.fallback.excludeFromImageRow, true);
 assert.equal(Object.hasOwn(item, 'photo_credit'), false);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
}

for (const category of ['cafe', 'restaurant']) test(`ảnh ledger: ACTIVE có tệp cho ${category} -> ảnh tĩnh, media và credit đúng`, async t => {
 expectPhoto((await fixture(t, {category})).snapshot);
});

test('ledger tối thiểu: ACTIVE có fetched_at và tệp -> ảnh, media và credit qua bước xuất', async t => {
 const f = await fixture(t, {records: [minimalRecord()]});
 expectPhoto(f.snapshot);
 const merged = mergeSnapshotFeeds(f.input, undefined, {}, {}, {now});
 const outputFile = join(f.root, 'public/site-snapshot.json');
 await runBuildSnapshot({input: merged, root: f.root, now, allowFixtures: true, failedPlatforms: [],
  outputFile, routesFile: join(f.root, 'public/routes.json')});
 expectPhoto(JSON.parse(await readFile(outputFile, 'utf8')));
});

test('ledger tối thiểu: MISSING, thiếu nguồn hoặc thiếu tệp -> ảnh null và giữ thẻ', async t => {
 for (const options of [{records: [minimalRecord({status: 'MISSING'})]},
  {records: [minimalRecord({source_url: undefined})]}, {records: [minimalRecord()], photo: false}]) {
  expectFallback((await fixture(t, options)).snapshot);
 }
});

test('ledger tối thiểu: aiGenerated khai báo sai -> không xuất ảnh', async t => {
 for (const aiGenerated of [true, null, 'false', 0]) {
  expectFallback((await fixture(t, {records: [minimalRecord({aiGenerated})]})).snapshot);
 }
});

test('ledger tối thiểu: 1000 dòng MISSING trước ACTIVE -> chỉ xuất ảnh hợp lệ, không nhúng tệp', async t => {
 const records = [...Array.from({length: 1000}, (_, i) => minimalRecord({venue_id: 'missing-' + i, status: 'MISSING'})), minimalRecord()];
 expectPhoto((await fixture(t, {records})).snapshot);
});

test('ledger tối thiểu: ép aiGenerated bắt buộc -> phép thử bắt được ảnh bị mất', async t => {
 const file = resolve('scripts/build-snapshot.mjs'), original = await readFile(file, 'utf8');
 const mutated = original.replace('(row.aiGenerated === undefined || row.aiGenerated === false)', 'row.aiGenerated === false');
 assert.notEqual(mutated, original);
 const source = mutated.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,
  (_, start, path, end) => start + pathToFileURL(resolve(dirname(file), path)).href + end);
 const broken = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const f = await fixture(t, {records: [minimalRecord()]});
 const snapshot = broken.buildSnapshot(await broken.snapshotInputs({root: f.root, now}), {now, allowFixtures: true});
 assert.throws(() => expectPhoto(snapshot), assert.AssertionError);
});

for (const category of ['cafe', 'restaurant']) test(`ledger tối thiểu: ACTIVE không có aiGenerated cho ${category} -> ảnh và credit đúng`, async t => {
 expectPhoto((await fixture(t, {category, records: [minimalRecord()]})).snapshot);
});

test('ledger tối thiểu: ACTIVE thiếu tệp -> fallback giữ thẻ', async t => {
 expectFallback((await fixture(t, {records: [minimalRecord()], photo: false})).snapshot);
});

test('ledger tối thiểu: thiếu status hoặc MISSING -> không xuất ảnh', async t => {
 for (const status of [undefined, 'MISSING']) expectFallback((await fixture(t, {records: [minimalRecord({status})]})).snapshot);
});

test('ledger tối thiểu: 1000 dòng MISSING trùng id trước ACTIVE -> lấy ảnh hợp lệ', async t => {
 const records = [...Array.from({length: 1000}, () => minimalRecord({status: 'MISSING'})), minimalRecord()];
 expectPhoto((await fixture(t, {records})).snapshot);
});

test('ledger tối thiểu: feed-jobs gộp nguồn -> bước xuất đọc lại ảnh và credit', async t => {
 const f = await fixture(t, {records: [minimalRecord()]});
 const input = mergeSnapshotFeeds(f.input, undefined, {}, {}, {now});
 const outputFile = join(f.root, 'snapshot.json');
 await runBuildSnapshot({input, root: f.root, now, allowFixtures: true, failedPlatforms: [],
  outputFile, routesFile: join(f.root, 'routes.json')});
 expectPhoto(JSON.parse(await readFile(outputFile, 'utf8')));
});

for (const status of ['MISSING', 'REMOVED', undefined]) test(`ảnh ledger: trạng thái ${status} -> fallback giữ thẻ`, async t => {
 expectFallback((await fixture(t, {records: [record({status})]})).snapshot);
});

test('ảnh ledger: ACTIVE thiếu tệp -> fallback giữ nguyên hành động và lý do', async t => {
 const {snapshot, input} = await fixture(t, {photo: false});
 const baseline = build({...input, danangPhotos: undefined});
 expectFallback(snapshot);
 for (const key of ['goPath', 'status', 'statusReason', 'source', 'reason']) assert.deepEqual(items(snapshot)[0][key], items(baseline)[0][key]);
});

for (const field of ['source_url', 'page_url', 'file', 'venue_id']) test(`ảnh ledger: thiếu ${field} -> không xuất ảnh hoặc credit`, async t => {
 expectFallback((await fixture(t, {records: [record({[field]: undefined})]})).snapshot);
});

test('ảnh ledger: đường dẫn vượt thư mục, URL dữ liệu hoặc thư mục -> không dùng làm ảnh', async t => {
 for (const file of ['state/cloud/images/danang/../osm-node-1.webp', '/img/danang/osm-node-1.webp', 'data:image/webp;base64,AA', 'state/cloud/images/danang']) {
  expectFallback((await fixture(t, {records: [record({file})]})).snapshot);
 }
 const f = await fixture(t, {photo: false});
 await mkdir(join(f.root, photoPath), {recursive: true});
 expectFallback(build(await snapshotInputs({root: f.root, now})));
});

test('ảnh ledger: id gần giống và tên tiếng Việt -> chỉ ghép đúng venue_id', async t => {
 const f = await fixture(t, {records: [record({venue_id: 'osm-node-10'}), record()]});
 expectPhoto(f.snapshot);
 assert.equal(items(f.snapshot)[0].name_vi, 'Cà phê Đà Nẵng');
});

test('ảnh ledger: thiếu ledger, records sai kiểu hoặc rỗng -> fallback hợp lệ', async t => {
 for (const records of [null, {}, []]) expectFallback((await fixture(t, {records})).snapshot);
});

test('ảnh ledger: 1000 bản ghi đều lỗi -> xử lý đủ, giữ quán và payload nhỏ', async t => {
 const records = Array.from({length: 1000}, (_, i) => record({venue_id: 'osm-node-' + i, status: 'MISSING'}));
 const f = await fixture(t, {records});
 expectFallback(f.snapshot);
 assert.deepEqual(items(f.snapshot), items((await fixture(t, {records: []})).snapshot));
});

test('ảnh ledger: biến môi trường -> đọc đúng ledger thay đường mặc định', async t => {
 const previous = process.env.JAYT_DANANG_PHOTO_LEDGER;
 process.env.JAYT_DANANG_PHOTO_LEDGER = 'custom/photos.json';
 try { expectPhoto((await fixture(t, {ledger: 'custom/photos.json'})).snapshot); }
 finally { if (previous === undefined) delete process.env.JAYT_DANANG_PHOTO_LEDGER; else process.env.JAYT_DANANG_PHOTO_LEDGER = previous; }
});

test('nối cloud: mergeSnapshotFeeds giữ nhóm danangOsm -> ảnh và credit tới snapshot', async t => {
 const f = await fixture(t);
 const merged = mergeSnapshotFeeds(f.input, undefined, {}, {}, {now});
 assert.equal(merged.danangPhotos, undefined, 'cloud không giữ trường mới ở gốc');
 expectPhoto(build(merged));
});

for (const source of ['missing', 'invalid', 'held']) for (const photo of ['ACTIVE', 'REMOVED', 'missing-file', 'missing-ledger', 'invalid-ledger'])
test(`cloud retained photos: ${source} venues, ${photo} ledger`, async t => {
 const f = await fixture(t);
 expectPhoto(f.snapshot);
 const sourcePath = join(f.root, 'state/out/danang-osm-venues.json');
 if (source === 'missing') await rm(sourcePath);
 else await writeFile(sourcePath, source === 'invalid' ? '{' : JSON.stringify({...f.input.danangOsm, status: 'ERROR'}));
 if (photo === 'REMOVED') await writeFile(join(f.root, ledgerPath), JSON.stringify({records: [record({status: 'REMOVED'})]}));
 if (photo === 'missing-file') await rm(join(f.root, photoPath));
 if (photo === 'missing-ledger') await rm(join(f.root, ledgerPath));
 if (photo === 'invalid-ledger') await writeFile(join(f.root, ledgerPath), '{');
 const fresh = await snapshotInputs({root: f.root, now, tolerateSourceErrors: true});
 const merged = mergeSnapshotFeeds(fresh, f.input, {}, {}, {now});
 assert.deepEqual(merged.danangOsm, f.input.danangOsm, 'cloud retains the previous venue envelope');
 const snapshot = await runBuildSnapshot({input: merged, root: f.root, now, allowFixtures: true, failedPlatforms: [],
  outputFile: join(f.root, 'snapshot.json'), routesFile: join(f.root, 'routes.json')});
 if (photo === 'ACTIVE') expectPhoto(snapshot);
 else expectFallback(snapshot);
});

test('photo_credit schema: đủ nguồn -> đạt; thiếu, sai URL hoặc thêm khóa -> lỗi', async t => {
 const {snapshot} = await fixture(t);
 expectPhoto(snapshot);
 for (const value of [{source_url: credit.source_url}, {page_url: credit.page_url}, {...credit, source_url: 'data:abc'}, {...credit, page_url: ''}, {...credit, extra: true}]) {
  const changed = structuredClone(snapshot); items(changed)[0].photo_credit = value;
  assert.ok(schemaErrors(changed, schema).length > 0);
 }
});

test('đột biến ACTIVE: đổi thành MISSING -> phép thử ảnh phát hiện lỗi', async t => {
 const file = resolve('scripts/build-snapshot.mjs'), original = await readFile(file, 'utf8');
 const mutated = original.replace("row?.status === 'ACTIVE'", "row?.status === 'MISSING'");
 assert.notEqual(mutated, original);
 const source = mutated.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,
  (_, start, path, end) => start + pathToFileURL(resolve(dirname(file), path)).href + end);
 const broken = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const f = await fixture(t);
 const snapshot = broken.buildSnapshot(await broken.snapshotInputs({root: f.root, now}), {now, allowFixtures: true});
 assert.throws(() => expectPhoto(snapshot), assert.AssertionError);
});
}

{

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
  {aiGenerated: true}, {aiGenerated: null}, {aiGenerated: 'false'}]) { // V2-10640: the minimal ledger omits aiGenerated; explicit invalid metadata is rejected.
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
 const original = await readFile(sourceFile, 'utf8'), needle = "row?.status === 'ACTIVE'";
 assert.ok(original.includes(needle));
 const mutantFile = resolve('scripts', `.V2-10627-mutant-${process.pid}.mjs`);
 try {
  await writeFile(mutantFile, original.replace(needle, "row?.status === 'MISSING'"));
  const mutant = await import(pathToFileURL(mutantFile).href);
  const broken = mutant.buildSnapshot(await mutant.snapshotInputs({root: f.root, now}), {now, allowFixtures: true});
  assert.throws(() => assert.equal(items(broken)[0].image, '/img/danang/osm-node-1.webp'), assert.AssertionError);
 } finally { await rm(mutantFile, {force: true}); }
});
}
