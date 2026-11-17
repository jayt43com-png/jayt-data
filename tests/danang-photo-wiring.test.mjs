import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {resolve, dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {snapshotInputs, buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {venue, now} from './fixtures/V2-10616/venue.mjs';
import audit from '../qa/img-audit.cjs';

const ledgerPath = 'state/cloud/images/danang-photo-ledger.json';
const photoPath = 'state/cloud/images/danang/osm-node-1.webp';
const credit = {source_url: 'https://venue.example/photo.webp', page_url: 'https://venue.example/quan'};
const record = (patch = {}) => ({venue_id: 'osm-node-1', status: 'ACTIVE', file: photoPath,
 source: 'fixture', observed_at: new Date(now).toISOString(), ...credit, ...patch});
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
