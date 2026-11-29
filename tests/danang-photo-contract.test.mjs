import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {buildSnapshot, snapshotInputs, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {danangPhotoCoverage, danangPhotoReason, danangMenuPhotoReason, DANANG_PHOTO_REASONS} from '../lib/danang-photo-block.mjs';
import {hasAiPhotoMarker, photoImage} from '../lib/danang-photo-block.mjs';
import {landmarkJobVerdict} from '../scripts/danang-landmark-photo-job.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {venue, now} from './fixtures/V2-10616/venue.mjs';
import imgAudit from '../qa/img-audit.cjs';

const iso = new Date(now).toISOString();
const futureIso = new Date(now + 48 * 3600000).toISOString();

async function buildCoverageReport(t, root, input, builder = runBuildSnapshot, buildNow = now) {
 const logs = [];
 t.mock.method(console, 'log', (...args) => logs.push(args));
 const outputFile = join(root, 'public/site-snapshot.json');
 await builder({root, input, now: buildNow, allowFixtures: true, failedPlatforms: [],
  outputFile, routesFile: join(root, 'public/routes.json')});
 const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
 const reports = logs.filter(([name]) => name === 'SNAPSHOT_DANANG_PHOTO_COVERAGE');
 assert.equal(reports.length, 1);
 const report = JSON.parse(reports[0][1]);
 assert.deepEqual(report, {snapshotFile: outputFile, generatedAt: snapshot.generatedAt,
  fixtureOnly: snapshot.fixtureOnly, ...danangPhotoCoverage(snapshot)});
 return report;
}

const landmarkLedger = () => ({
 schema: 'jayt-danang-landmark-ledger-v1',
 generated_at: iso,
 records: [
  {
   id: 'cau-rong',
   name: 'Cầu Rồng',
   file: 'state/cloud/images/danang/aaaaaaaaaa.webp',
   width: 480,
   height: 320,
   credit: 'Tác giả A',
   license: 'CC BY-SA 4.0',
   source_url: 'https://commons.wikimedia.org/wiki/File:Cau_Rong.jpg',
   fetched_at: iso,
   observed_at: iso,
   source: 'fixture',
   aiGenerated: false,
   status: 'ACTIVE'
  },
  {
   id: 'ai-landmark',
   name: 'Địa danh AI',
   file: 'state/cloud/images/danang/bbbbbbbbbb.webp',
   width: 480,
   height: 320,
   credit: 'AI Bot',
   license: 'CC0',
   source_url: 'https://commons.wikimedia.org/wiki/File:AI.jpg',
   fetched_at: iso,
   observed_at: iso,
   source: 'fixture',
   aiGenerated: true,
   status: 'ACTIVE'
  }
 ],
 venues: [
  {
   menu_id: 'menu:43-factory-coffee-roaster-lo-422-ngo-thi-si-phuong-my-an',
   file: 'state/cloud/images/danang/1111111111.webp',
   width: 480,
   height: 320,
   credit: '43 Factory Coffee Roaster',
   license: 'Ảnh trang chính thức',
   source_url: 'https://43factory.coffee/',
   fetched_at: iso,
   observed_at: iso,
   source: 'fixture',
   aiGenerated: false,
   status: 'ACTIVE'
  }
 ],
 brands: [
  {
   slug: 'highlands',
   name: 'Highlands Coffee',
   match: ['highlands coffee', 'highlands'],
   file: 'state/cloud/images/danang/cccccccccc.webp',
   width: 480,
   height: 320,
   credit: 'Wikimedia Commons',
   license: 'CC BY-SA 4.0',
   source_url: 'https://commons.wikimedia.org/wiki/File:Highlands_DN.jpg',
   fetched_at: iso,
   observed_at: iso,
   source: 'fixture',
   aiGenerated: false,
   status: 'ACTIVE'
  },
  {
   slug: 'ai-brand',
   name: 'AI Coffee',
   match: ['ai coffee'],
   file: 'state/cloud/images/danang/dddddddddd.webp',
   width: 480,
   height: 320,
   credit: 'Bot',
   license: 'CC0',
   source_url: 'https://aicoffee.example/',
   fetched_at: iso,
   observed_at: iso,
   source: 'fixture',
   aiGenerated: true,
   status: 'ACTIVE'
  }
 ],
 misses: [
  {id: 'menu:quan-test-miss', reason: 'VENUE_PHOTO_HOST_MISMATCH', source: 'fixture', observed_at: iso}
 ]
});

async function buildDanangContractFixture(t) {
 const base = resolve('tests/fixtures/V2-11475');
 await mkdir(base, {recursive: true});
 const root = await mkdtemp(join(base, 'contract-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const save = async (rel, content) => {
  const full = join(root, rel);
  await mkdir(dirname(full), {recursive: true});
  await writeFile(full, content);
 };
 const v1 = {...venue(), id: 'osm-node-1', name: 'Quán Cà Phê Có Ảnh Riêng', category: 'cafe'};
 const v2 = {...venue(), id: 'osm-node-2', name: 'Highlands Coffee Bạch Đằng', category: 'cafe'};
 const v3 = {...venue(), id: 'osm-node-3', name: 'Quán Mì Quảng Thiếu Ảnh', category: 'restaurant'};
 const v4 = {...venue(), id: 'osm-node-4', name: 'Quán Đã Gỡ Ảnh', category: 'restaurant'};
 const v5 = {...venue(), id: 'osm-node-5', name: 'Quán Ảnh AI Bị Chặn', category: 'cafe'};
 const v6 = {...venue(), id: 'osm-node-6', name: 'AI Coffee Chi Nhánh', category: 'cafe'};

 await save('state/out/danang-osm-venues.json', JSON.stringify({
  schema: 'jayt-dn-venues-v1',
  fixtureOnly: true,
  venues: [v1, v2, v3, v4, v5, v6]
 }));
 await save('state/cloud/images/danang-photo-ledger.json', JSON.stringify({
  schema: 'jayt-danang-photo-ledger-v1',
  records: [
   {
    venue_id: 'osm-node-1',
    status: 'ACTIVE',
    aiGenerated: false,
    file: 'state/cloud/images/danang/osm-node-1.webp',
    source_url: 'https://venue.example/real-photo.webp',
    page_url: 'https://venue.example/quan-1',
    fetched_at: iso,
    observed_at: iso,
    source: 'fixture'
   },
   {
    venue_id: 'osm-node-3',
    status: 'MISSING',
    file: null,
    source_url: null,
    page_url: null,
    fetched_at: iso,
    observed_at: iso,
    source: 'fixture',
    reason: 'OSM_IMAGE_COMMONS_WEBSITE_TAGS_MISSING'
   },
   {
    venue_id: 'osm-node-4',
    status: 'REMOVED',
    file: null,
    source_url: null,
    page_url: null,
    fetched_at: iso,
    observed_at: iso,
    source: 'fixture',
    reason: 'OWNER_REMOVAL_REQUEST'
   },
   {
    venue_id: 'osm-node-5',
    status: 'ACTIVE',
    aiGenerated: true,
    file: 'state/cloud/images/danang/osm-node-5.webp',
    source_url: 'https://venue.example/ai-generated-photo.webp',
    page_url: 'https://venue.example/quan-5',
    fetched_at: iso,
    observed_at: iso,
    source: 'fixture'
   }
  ]
 }));
 await save('state/cloud/images/danang/osm-node-1.webp', Buffer.from('RIFF0000WEBPfixture'));
 await save('state/cloud/images/danang/osm-node-5.webp', Buffer.from('RIFF0000WEBPfixture'));
 await save('state/cloud/images/danang-landmark-ledger.json', JSON.stringify(landmarkLedger()));

 const input = await snapshotInputs({root, now});
 input.entertainment = {
  events: [
   {
    id: 'dn-event-no-img',
    title: 'Lễ hội không có ảnh nguồn',
    status: 'verified',
    source: 'fixture',
    source_type: 'gov_portal',
    source_url: 'https://danangfantasticity.com/event-1/',
    verified_by: 'fixture-verifier',
    fixtureOnly: true,
    verified_at: iso,
    observed_at: iso,
    expires_at: futureIso,
    selection_reason: 'Sự kiện Đà Nẵng từ cổng du lịch'
   },
   {
    id: 'dn-event-unverified-img',
    title: 'Sự kiện có ảnh chưa qua sổ đăng ký',
    status: 'verified',
    source: 'fixture',
    source_type: 'gov_portal',
    source_url: 'https://danangfantasticity.com/event-2/',
    image_url: 'https://danangfantasticity.com/uploads/event-2.jpg',
    verified_by: 'fixture-verifier',
    fixtureOnly: true,
    verified_at: iso,
    observed_at: iso,
    expires_at: futureIso,
    selection_reason: 'Sự kiện Đà Nẵng có URL ảnh chưa đăng ký'
   },
   {
    id: 'dn-event-ai-img',
    title: 'Sự kiện gắn ảnh AI bị từ chối',
    status: 'verified',
    source: 'fixture',
    source_type: 'gov_portal',
    source_url: 'https://danangfantasticity.com/event-3/',
    image_url: 'https://danangfantasticity.com/uploads/midjourney-poster.jpg',
    verified_by: 'fixture-verifier',
    fixtureOnly: true,
    verified_at: iso,
    observed_at: iso,
    expires_at: futureIso,
    selection_reason: 'Sự kiện Đà Nẵng có ảnh AI'
   }
  ]
 };

 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 return {root, input, snapshot};
}

test('hợp đồng ảnh Đà Nẵng: 100% mục khối Đà Nẵng có URL ảnh thật hợp lệ hoặc photo_reason minh bạch, không dùng ảnh AI', async t => {
 const {snapshot} = await buildDanangContractFixture(t);
 const coverage = danangPhotoCoverage(snapshot);

 assert.ok(coverage.total > 0, 'phải có bản ghi khối Đà Nẵng để đo');
 assert.ok(coverage.with_photo >= 1, 'phải có ít nhất 1 ảnh thật hiển thị khối Đà Nẵng (MS-05)');
 assert.equal(coverage.uncovered, 0, 'không được có mục nào thiếu cả ảnh thật lẫn photo_reason');
 assert.equal(coverage.coverage_pct, 100);
 assert.equal(coverage.with_photo + coverage.with_reason, coverage.total);

 const allVenues = snapshot.shelves
  .filter(s => ['danang-places', 'danang-coffee'].includes(s.id))
  .flatMap(s => s.items);
 const byVenueId = new Map(allVenues.map(item => [item.venueId, item]));

 // 1. Quán có ảnh riêng ACTIVE -> ưu tiên ảnh riêng, không có photo_reason
 const direct = byVenueId.get('osm-node-1');
 assert.equal(direct.image, '/img/danang/osm-node-1.webp');
 assert.equal(direct.media.src, '/img/danang/osm-node-1.webp');
 assert.equal(direct.media.fallback.active, false);
 assert.equal(Object.hasOwn(direct, 'photo_reason'), false);

 // 2. Quán chuỗi khớp thương hiệu -> gắn ảnh thương hiệu thật, không có photo_reason
 const brandVenue = byVenueId.get('osm-node-2');
 assert.equal(brandVenue.image, '/img/cccccccccc.webp');
 assert.equal(brandVenue.media.src, '/img/cccccccccc.webp');
 assert.equal(brandVenue.media.fallback.active, false);
 assert.deepEqual(brandVenue.photo_credit, {
  source_url: 'https://commons.wikimedia.org/wiki/File:Highlands_DN.jpg',
  page_url: 'https://commons.wikimedia.org/wiki/File:Highlands_DN.jpg'
 });
 assert.equal(Object.hasOwn(brandVenue, 'photo_reason'), false);

 // 3. Quán MISSING có lý do sổ -> giữ lý do sổ minh bạch
 const missingVenue = byVenueId.get('osm-node-3');
 assert.equal(missingVenue.image, null);
 assert.equal(missingVenue.media.src, null);
 assert.equal(missingVenue.photo_reason, 'OSM_IMAGE_COMMONS_WEBSITE_TAGS_MISSING');

 // 4. Quán REMOVED -> giữ lý do gỡ ảnh
 const removedVenue = byVenueId.get('osm-node-4');
 assert.equal(removedVenue.image, null);
 assert.equal(removedVenue.photo_reason, 'OWNER_REMOVAL_REQUEST');

 // 5. Quán gắn ảnh AI -> bị chặn và ghi PHOTO_AI_REJECTED
 const aiVenue = byVenueId.get('osm-node-5');
 assert.equal(aiVenue.image, null);
 assert.equal(aiVenue.photo_reason, DANANG_PHOTO_REASONS.AI_REJECTED);

 // 6. Thương hiệu AI -> bị chặn, không gắn ảnh AI
 const aiBrandVenue = byVenueId.get('osm-node-6');
 assert.equal(aiBrandVenue.image, null);
 assert.equal(aiBrandVenue.photo_reason, DANANG_PHOTO_REASONS.UNAVAILABLE_IN_LEDGER);

 // 7. Sự kiện: phân biệt không có ảnh / ảnh chưa xác minh / ảnh AI
 const events = snapshot.shelves.find(s => s.id === 'danang-events').items;
 const evNoImg = events.find(e => e.id.endsWith(':dn-event-no-img'));
 const evUnverified = events.find(e => e.id.endsWith(':dn-event-unverified-img'));
 const evAi = events.find(e => e.id.endsWith(':dn-event-ai-img'));
 assert.equal(evNoImg.photo_reason, DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);
 assert.equal(evUnverified.photo_reason, DANANG_PHOTO_REASONS.EVENT_UNVERIFIED);
 assert.equal(evAi.photo_reason, DANANG_PHOTO_REASONS.AI_REJECTED);

 // 8. Địa danh: chỉ giữ ảnh thật không AI
 assert.equal(snapshot.danangLandmarks.length, 1);
 assert.equal(snapshot.danangLandmarks[0].id, 'cau-rong');
 assert.equal(snapshot.danangLandmarks[0].image.src, '/img/aaaaaaaaaa.webp');

 // 9. Hợp đồng schema + validateSnapshot + imgAudit đạt 100%
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(imgAudit.auditSnapshot(snapshot), []);
});

test('schema photo_reason: chấp nhận lý do hợp lệ; từ chối rỗng, HTML, URL thô hoặc sai kiểu', async t => {
 const {snapshot} = await buildDanangContractFixture(t);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 const targetShelf = snapshot.shelves.find(s => s.id === 'danang-places');
 assert.ok(targetShelf.items.length > 0);
 for (const bad of ['', 'ab', '<b>x</b>', 'https://evil.example/a.jpg', 'line1\nline2', 123, null]) {
  const mutated = structuredClone(snapshot);
  mutated.shelves.find(s => s.id === 'danang-places').items[0].photo_reason = bad;
  assert.ok(schemaErrors(mutated, schema).some(e => e.includes('photo_reason')), `phải từ chối ${JSON.stringify(bad)}`);
 }
});

test('danangMenuPhotoReason & danangPhotoReason: đủ lý do sổ -> giữ đúng; thiếu -> mã chuẩn mặc định', () => {
 assert.equal(
  danangMenuPhotoReason({id: 'menu:quan-test-miss'}, landmarkLedger()),
  'VENUE_PHOTO_HOST_MISMATCH'
 );
 assert.equal(
  danangMenuPhotoReason({id: 'menu:khong-co-trong-so'}, landmarkLedger()),
  DANANG_PHOTO_REASONS.UNAVAILABLE_IN_LEDGER
 );
 assert.equal(
  danangPhotoReason({shelfId: 'danang-cinemas', raw: {}}),
  DANANG_PHOTO_REASONS.CINEMA_NOT_PROVIDED
 );
 assert.equal(
  danangPhotoReason({shelfId: 'danang-cinemas', raw: {poster: 'https://cdn.example/ai_generated_poster.jpg'}}),
  DANANG_PHOTO_REASONS.AI_REJECTED
 );
});

test('CLI danang-landmark-photo-job: lỗi cấu hình -> thoát khác 0 kèm LEO_THANG', async t => {
 const emptyRoot = await mkdtemp(join(resolve('tests/fixtures'), 'V2-11475-cli-'));
 t.after(() => rm(emptyRoot, {recursive: true, force: true}));
 const result = spawnSync(process.execPath, [resolve('scripts/danang-landmark-photo-job.mjs')], {
  cwd: emptyRoot,
  encoding: 'utf8',
  windowsHide: true
 });
 assert.notEqual(result.status, 0);
 assert.match(result.stderr, /LEO_THANG/);
});

// V2-11475 (review 1/2): AI marker in the file/URL blocks the photo even when aiGenerated is false.
test('ảnh có dấu AI trong URL/tệp: aiGenerated=false vẫn bị loại, ghi PHOTO_AI_REJECTED', async t => {
  const {root} = await buildDanangContractFixture(t);
  const ledgerPath = join(root, 'state/cloud/images/danang-photo-ledger.json');
  const ledger = JSON.parse((await import('node:fs')).readFileSync(ledgerPath, 'utf8'));
  const row = ledger.records.find(r => r.venue_id === 'osm-node-1');
  row.source_url = 'https://venue.example/ai-generated-photo.webp';
  await writeFile(ledgerPath, JSON.stringify(ledger));
  const input = await snapshotInputs({root, now});
  assert.equal(input.danangPhotos.records.some(r => r.venue_id === 'osm-node-1'), false);
  const snapshot = buildSnapshot(input, {now, allowFixtures: true});
  const items = snapshot.shelves.filter(s => ['danang-places', 'danang-coffee'].includes(s.id)).flatMap(s => s.items);
  const item = items.find(i => i.venueId === 'osm-node-1');
  assert.equal(item.image, null);
  assert.equal(item.photo_reason, DANANG_PHOTO_REASONS.AI_REJECTED);
  assert.equal(hasAiPhotoMarker({file: 'state/cloud/images/danang/a.webp', source_url: 'https://x.example/ok.webp', page_url: 'https://x.example/midjourney-1'}), true);
  assert.equal(photoImage({status: 'ACTIVE', aiGenerated: false, source_url: 'https://x.example/ai_generated.webp', credit: 'a', license: 'CC0', width: 480, height: 320, file: 'state/cloud/images/danang/aaaaaaaaaa.webp'}), null);
  assert.ok(photoImage({status: 'ACTIVE', aiGenerated: false, source_url: 'https://x.example/real.webp', credit: 'a', license: 'CC0', width: 480, height: 320, file: 'state/cloud/images/danang/aaaaaaaaaa.webp'}));
});

test('landmarkJobVerdict: 403 thất bại dù có ảnh khác thành công; có ảnh và không 403 -> không lỗi', () => {
  const mixed = landmarkJobVerdict({photos: 2, venue_photos: 0, brand_photos: 1, misses: [{id: 'x', reason: 'PHOTO_HTTP_403'}]});
  assert.equal(mixed.tag, 'LANDMARK_PHOTO_HTTP_403');
  assert.equal(landmarkJobVerdict({photos: 1, misses: [{id: 'y', reason: 'NO_LICENSED_LANDSCAPE_FILE'}]}).tag, null);
  assert.equal(landmarkJobVerdict({photos: 0, venue_photos: 0, brand_photos: 0, misses: []}).tag, 'LANDMARK_PHOTO_ZERO_ROWS');
});

test('đo sau build: có ảnh và lý do -> báo đúng snapshot vừa ghi, đánh dấu fixture', async t => {
 const {root, input} = await buildDanangContractFixture(t);
 const report = await buildCoverageReport(t, root, input);
 assert.equal(report.generatedAt, iso);
 assert.equal(report.fixtureOnly, true);
 assert.ok(report.with_photo > 0);
 assert.ok(report.with_reason > 0);
 assert.equal(report.with_photo + report.with_reason, report.total);
 assert.equal(report.coverage_pct, 100);
 assert.equal(report.uncovered, 0);
});

test('đo sau build: mất ledger ảnh quán -> đo lại lý do thiếu, không giữ số ảnh cũ', async t => {
 const {root, input, snapshot} = await buildDanangContractFixture(t);
 await rm(join(root, 'state/cloud/images/danang-photo-ledger.json'));
 const report = await buildCoverageReport(t, root, input);
 assert.ok(report.with_photo < danangPhotoCoverage(snapshot).with_photo);
 assert.ok(report.with_reason > danangPhotoCoverage(snapshot).with_reason);
 assert.equal(report.uncovered, 0);
 assert.equal(report.coverage_pct, 100);
});

test('đo sau build: nguồn rỗng và menu hết hạn -> tổng 0, phần trăm null thay vì nhận 100%', async t => {
 const {root} = await buildDanangContractFixture(t);
 const report = await buildCoverageReport(t, root, {}, runBuildSnapshot, Date.parse('2100-01-01T00:00:00Z'));
 assert.equal(report.total, 0);
 assert.equal(report.with_photo, 0);
 assert.equal(report.with_reason, 0);
 assert.equal(report.coverage_pct, null);
 assert.equal(report.fixtureOnly, false);
});

test('đo sau build: 1000 dòng ledger lỗi trước ảnh hợp lệ -> vẫn đo đúng đầu ra', async t => {
 const {root, input} = await buildDanangContractFixture(t);
 const file = join(root, 'state/cloud/images/danang-photo-ledger.json');
 const ledger = JSON.parse(await readFile(file, 'utf8'));
 ledger.records.unshift(...Array.from({length: 1000}, (_, i) => ({venue_id: 'missing-' + i,
  status: 'MISSING', source: 'fixture', observed_at: iso, reason: 'PHOTO_UNAVAILABLE_IN_LEDGER'})));
 await writeFile(file, JSON.stringify(ledger));
 const report = await buildCoverageReport(t, root, input);
 assert.ok(report.with_photo > 0);
 assert.equal(report.coverage_pct, 100);
 assert.equal(report.total, Object.values(report.by_block).reduce((sum, block) => sum + block.total, 0));
});

test('đo sau build: cố ý đo object rỗng thay snapshot -> phép so tệp đã ghi bắt lỗi', async t => {
 const file = resolve('scripts/build-snapshot.mjs'), original = await readFile(file, 'utf8');
 const mutated = original.replace('...danangPhotoCoverage(snapshot)', '...danangPhotoCoverage({})');
 assert.notEqual(mutated, original);
 const source = mutated.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,
  (_, start, path, end) => start + pathToFileURL(resolve(dirname(file), path)).href + end);
 const broken = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const {root, input} = await buildDanangContractFixture(t);
 await assert.rejects(buildCoverageReport(t, root, input, broken.runBuildSnapshot), assert.AssertionError);
});

test('CLI pha 2: nguồn rỗng -> xây lại tệp cũ, đo tổng 0 và phần trăm null', async t => {
 const root = await mkdtemp(resolve('tests/fixtures/V2-11475/phase2-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const outputFile = join(root, 'state/phase2/site-snapshot.json');
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile, JSON.stringify({generatedAt: iso, fixtureOnly: true, coverage_pct: 100}));
 const result = spawnSync(process.execPath, [resolve('scripts/build-snapshot.mjs'), '--root', '.',
  '--output', 'state/phase2/site-snapshot.json', '--routes', 'state/phase2/snapshot-routes.json',
  '--now', '2100-01-01T00:00:00Z'], {cwd: root, encoding: 'utf8', windowsHide: true});
 assert.equal(result.status, 0, result.stderr);
 const reports = result.stdout.split(/\r?\n/).filter(line => line.startsWith('SNAPSHOT_DANANG_PHOTO_COVERAGE '));
 assert.equal(reports.length, 1);
 const report = JSON.parse(reports[0].slice('SNAPSHOT_DANANG_PHOTO_COVERAGE '.length));
 const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
 assert.deepEqual(report, {snapshotFile: 'state/phase2/site-snapshot.json',
  generatedAt: snapshot.generatedAt, fixtureOnly: snapshot.fixtureOnly, ...danangPhotoCoverage(snapshot)});
 assert.equal(report.generatedAt, '2100-01-01T00:00:00.000Z');
 assert.equal(report.fixtureOnly, false);
 assert.equal(report.total, 0);
 assert.equal(report.coverage_pct, null);
});

test('CLI pha 2: nguồn đánh dấu fixture -> lỗi, không phát số đo thực tế', async t => {
 const {root} = await buildDanangContractFixture(t);
 const result = spawnSync(process.execPath, [resolve('scripts/build-snapshot.mjs'), '--root', '.',
  '--output', 'state/phase2/site-snapshot.json', '--routes', 'state/phase2/snapshot-routes.json',
  '--now', iso], {cwd: root, encoding: 'utf8', windowsHide: true});
 assert.notEqual(result.status, 0);
 assert.match(result.stderr, /SNAPSHOT_FIXTURE_FORBIDDEN/);
 assert.doesNotMatch(result.stdout, /SNAPSHOT_DANANG_PHOTO_COVERAGE/);
});
