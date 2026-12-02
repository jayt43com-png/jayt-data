import test from 'node:test';
import {compactPayloadBody} from '../lib/payload-compact.mjs';
// 21/11 payload diet: the published snapshot lacks copyFields (server-side only) and null entries of id->offer maps.
const compact = snapshot => compactPayloadBody({snapshot}).snapshot;
import './fable-b-contract.test.mjs';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildSnapshot, runBuildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot, currentSnapshot, SHELVES} from '../lib/site-snapshot.mjs';
import {interfaceErrors, runSnapshotGate} from '../scripts/snapshot-gate.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import {renderSnapshot} from '../snapshot-render-demo.js';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {selectDeals} from '../scripts/deal-selector.mjs';
import {couponMultiSample, sampleNow} from '../fixtures/coupon-multi.sample.mjs';
import {SNAPSHOT_READ, SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';
import worker from '../src/index.js';
import {D1Sim} from '../test/d1-sim.mjs';
import {fixture as retentionFixture} from '../fixtures/client-personalization.sample.cjs';
import {d1Client} from '../scripts/price-feed-job.mjs';
import {buildSaleCalendar} from '../lib/sale-calendar.mjs';
import {evidenceSample, historyFor, quickRow} from './fixtures/V2-335/evidence.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {captureLeadWeek} from '../lib/platform-lead-week.mjs';
import {categoryRows, now as leadNow} from './fixtures/V2-322/catalog.mjs';

test('verified sale calendar feeds the snapshot without exposing its source', () => {
 const clock = Date.parse('2026-11-10T12:00:00Z');
 const event = {id: 'sale', platform: 'shopee', event: '11.11', title: '11.11'};
 const proof = {platform: 'shopee', event: '11.11', start: '2026-11-10T17:00:00Z', end: '2026-11-11T16:00:00Z', source_url: 'https://shopee.vn/fixture', verified_at: '2026-11-10T10:00:00Z'};
 const saleCalendar = buildSaleCalendar({events: [event], editorial: [proof]}, {now: clock});
 const snapshot = buildSnapshot({saleCalendar}, {now: clock});
 assert.equal(snapshot.nextSaleWindow.event, '11.11');
 assert.equal(Date.parse(snapshot.nextSaleWindow.ends_at), Date.parse(proof.end));
 assert.equal(Object.hasOwn(snapshot.nextSaleWindow, 'source'), false);
});

const weeklySnapshot = records => buildSnapshot({
 fixtureOnly: true, platformLeadWeek: captureLeadWeek(records, null, {now: leadNow, allowFixtures: true})
}, {now: leadNow, allowFixtures: true});

test('sàn rẻ theo tuần: năm cặp thật trong fixture -> snapshot đúng trung vị và qua cổng trung thực', () => {
 const snapshot = weeklySnapshot([...categoryRows('sách', 5), ...categoryRows('phụ kiện', 4)]);
 assert.deepEqual(snapshot.platform_lead_by_category, {
  'sách': {platform: 'tiki', median_gap_vnd: 5000, pairs: 5, as_of: new Date(leadNow).toISOString()}
 });
 assert.equal(validateSnapshot(snapshot, schema, {now: leadNow, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(currentSnapshot(snapshot, {now: leadNow}).platform_lead_by_category, {});
});

const mediaBuild = input => buildSnapshot(input, {now, allowFixtures: true});
const mediaEvent = snapshot => snapshot.shelves.find(s => s.id === 'danang-events').items[0];
const registryPhoto = () => ({url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg',
 sourceUrl: 'https://commons.wikimedia.org/wiki/File:Photo.jpg', source: 'fixture', observed_at: new Date(now).toISOString(),
 observedAt: new Date(now).toISOString(), license: 'CC BY-SA 4.0', creator: 'Nguyễn Văn An', aiGenerated: false,
 quality: {width: 720, height: 720, whiteRatio: .5, topBandRatio: 0, sharpness: 100,
  contentHash: 'a'.repeat(64), perceptualHash: '0123456789abcdef'},
 derivatives: {'1x': '/media/fixture-1.webp', '2x': '/media/fixture-2.webp'}});
const mediaInput = async () => {
 const input = await snapshotSample(), photo = registryPhoto();
 input.entertainment.events[0].image = photo.url;
 input.imageRegistry = {images: [photo]};
 return input;
};

test('snapshot media: approved flat registry -> exact WebP output and valid old contract', async () => {
 const input = await mediaInput(), snapshot = mediaBuild(input), item = mediaEvent(snapshot);
 assert.equal(item.media.src, '/media/fixture-1.webp');
 assert.equal(item.media.srcset, '/media/fixture-1.webp 1x, /media/fixture-2.webp 2x');
 assert.equal(item.media.fallback.active, false);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 for (const shelf of snapshot.shelves) for (const row of shelf.items) { delete row.media; delete row.visual; }
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('snapshot media: missing registry or derivative -> fallback without losing action', async () => {
 for (const missing of ['registry', 'derivative', 'license']) {
  const input = await mediaInput(), goPath = mediaEvent(mediaBuild(input)).goPath;
  if (missing === 'registry') input.imageRegistry.images = [];
  else if (missing === 'derivative') delete input.imageRegistry.images[0].derivatives['2x'];
  else delete input.imageRegistry.images[0].license;
  const item = mediaEvent(mediaBuild(input));
  assert.equal(item.media.src, null); assert.equal(item.media.srcset, '');
  assert.equal(item.media.fallback.active, true); assert.equal(item.goPath, goPath);
 }
});

test('snapshot media: exactly 30 days and one millisecond older -> accept then fallback', async () => {
 const input = await mediaInput(), photo = input.imageRegistry.images[0];
 photo.observedAt = new Date(now - 30 * 86400000).toISOString();
 assert.equal(mediaEvent(mediaBuild(input)).media.fallback.active, false);
 photo.observedAt = new Date(now - 30 * 86400000 - 1).toISOString();
 assert.equal(mediaEvent(mediaBuild(input)).media.fallback.active, true);
});

test('snapshot media: large rejected registry -> every published item retains fallback and schema', async () => {
 const input = await mediaInput();
 input.imageRegistry.images = Array.from({length: 2000}, () => ({...registryPhoto(), aiGenerated: true}));
 const snapshot = mediaBuild(input);
 for (const item of snapshot.shelves.flatMap(s => s.items)) {
  assert.equal(item.media.src, null); assert.equal(item.media.fallback.active, true);
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 const changed = structuredClone(snapshot); delete mediaEvent(changed).media.fallback;
 assert.ok(schemaErrors(changed, schema).some(e => e.includes('required:fallback')));
});

test('snapshot visual: upstream metadata -> independent copy survives JSON and schema', async () => {
 const input = await mediaInput(), visual = {variant: 'fixture', accents: {tone: 'fixture'}};
 input.entertainment.events[0].visual = visual;
 const snapshot = mediaBuild(input);
 assert.deepEqual(mediaEvent(snapshot).visual, visual);
 mediaEvent(snapshot).visual.accents.tone = 'changed';
 assert.equal(visual.accents.tone, 'fixture');
 assert.deepEqual(schemaErrors(JSON.parse(JSON.stringify(snapshot)), schema), []);
});

test('snapshot visual: absent, null and primitive values -> optional field omitted', async () => {
 for (const visual of [undefined, null, false, 0, 'fixture']) {
  const input = await mediaInput(); input.entertainment.events[0].visual = visual;
  assert.equal(Object.hasOwn(mediaEvent(mediaBuild(input)), 'visual'), false);
 }
});

test('snapshot visual: empty object and arrays -> omitted; schema mutation -> rejected', async () => {
 for (const visual of [{}, [], ['fixture']]) {
  const input = await mediaInput(); input.entertainment.events[0].visual = visual;
  const snapshot = mediaBuild(input);
  assert.equal(Object.hasOwn(mediaEvent(snapshot), 'visual'), false);
  mediaEvent(snapshot).visual = [];
  assert.ok(schemaErrors(snapshot, schema).some(e => e.includes('.visual:type')));
 }
});

test('snapshot visual: large unavailable batch -> no invented metadata or input mutation', async () => {
 const input = await mediaInput();
 input.entertainment.events = Array.from({length: 1000}, (_, i) => ({...input.entertainment.events[0], id: 'fixture-' + i, visual: {}}));
 const before = structuredClone(input), snapshot = mediaBuild(input);
 for (const item of snapshot.shelves.flatMap(s => s.items)) assert.equal(Object.hasOwn(item, 'visual'), false);
 assert.deepEqual(input, before); assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('sàn rẻ theo tuần: thiếu nguồn hoặc chỉ bốn cặp -> snapshot bỏ tiểu mục', () => {
 const records = categoryRows('sách', 5).filter(row => ['tiki', 'shopee'].includes(row.platform));
 delete records[0].source;
 for (const rows of [records, categoryRows('sách', 4)]) {
  const snapshot = weeklySnapshot(rows);
  assert.deepEqual(snapshot.platform_lead_by_category, {});
  assert.equal(validateSnapshot(snapshot, schema, {now: leadNow, allowFixtures: true}).status, 'PASS');
 }
});

test('sàn rẻ theo tuần: đúng 72 giờ và quá một mili giây -> cổng giữ rồi chặn', () => {
 const rows = categoryRows('sách', 5).map(row => ({...row,
  observed_at: new Date(leadNow - 72 * 3600000).toISOString()}));
 const snapshot = weeklySnapshot(rows);
 assert.equal(snapshot.platform_lead_by_category['sách'].pairs, 5);
 assert.equal(validateSnapshot(snapshot, schema, {now: leadNow, allowFixtures: true}).status, 'PASS');
 const expired = validateSnapshot(snapshot, schema, {now: leadNow + 1, allowFixtures: true});
 assert.equal(expired.status, 'FAIL');
 assert.ok(expired.errors.includes('PLATFORM_LEAD_HONESTY_WINDOW'));
 assert.deepEqual(weeklySnapshot(rows.map(row => ({...row,
  observed_at: new Date(leadNow - 72 * 3600000 - 1).toISOString()}))).platform_lead_by_category, {});
});

test('sàn rẻ theo tuần: tải lớn toàn nguồn lỗi -> snapshot không bịa tiểu mục', () => {
 const snapshot = weeklySnapshot(categoryRows('sách', 200).map(row => ({...row, source: ''})));
 assert.deepEqual(snapshot.platform_lead_by_category, {});
 assert.equal(validateSnapshot(snapshot, schema, {now: leadNow, allowFixtures: true}).status, 'PASS');
});

test('sàn rẻ theo tuần: sửa số cặp hoặc đồng hồ trên đầu ra -> schema và honesty chặn', () => {
 const snapshot = weeklySnapshot(categoryRows('sách', 5));
 const belowThreshold = structuredClone(snapshot);
 belowThreshold.platform_lead_by_category['sách'].pairs = 4;
 assert.equal(validateSnapshot(belowThreshold, schema, {now: leadNow, allowFixtures: true}).status, 'FAIL');
 for (const clock of [leadNow + 1, leadNow - 72 * 3600000 - 1]) {
  const changed = structuredClone(snapshot);
  changed.platform_lead_by_category['sách'].as_of = new Date(clock).toISOString();
  const gate = validateSnapshot(changed, schema, {now: leadNow, allowFixtures: true});
  assert.equal(gate.status, 'FAIL');
  assert.ok(gate.errors.includes('PLATFORM_LEAD_HONESTY_WINDOW'));
 }
});

const copy = value => structuredClone(value);
const evidenceBuild = (input, evidenceDiagnostics = {}) => buildSnapshot(input, {now, allowFixtures: true, evidenceDiagnostics});
const quickItems = snapshot => snapshot.shelves.find(shelf => shelf.id === 'quick-picks').items;
const cash = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';

test('evidence: fixture trên 40 deal -> một nhãn đúng giá niêm yết cho mỗi món', async () => {
 const input = await evidenceSample(), snapshot = evidenceBuild(input);
 const deals = snapshot.shelves.find(shelf => shelf.id === 'deals').items;
 assert.ok(deals.length >= 40);
 for (const item of [...deals, ...quickItems(snapshot)]) {
  const raw = [...input.catalog.records, ...input.quickPicks.records].find(row => item.id === row.platform + ':' + row.id);
  assert.equal(item.evidence_level, 'original');
  assert.equal(item.price_original, raw.listingPrice);
  // Keep the exact price evidence while removing wording forbidden by copy-gate.
  assert.equal(item.evidence_label, `Giá ${cash(item.priceVnd)}, so với giá niêm yết ${cash(raw.listingPrice)}.`);
  assert.ok(copyGate(item.evidence_label));
  assert.equal(Object.hasOwn(item, 'price_min_30d'), false);
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

for (const count of [0, 2, 6, 7]) test(`evidence min30: ${count} điểm cùng nguồn -> chỉ đủ 7 mới chiếu min30`, async () => {
 const input = await evidenceSample(), row = input.catalog.records[0];
 row.listingPrice = null; row.discountEvidence = null;
 input.quickPicks.records = [quickRow(input, row)];
 input.catalog.priceObservations = historyFor(row, count);
 const snapshot = evidenceBuild(input), item = quickItems(snapshot).find(item => item.id === row.platform + ':' + row.id);
 if (count < 7) {
  assert.equal(item, undefined);
  assert.ok(snapshot.shelves.flatMap(shelf => shelf.items).every(item => !Object.hasOwn(item, 'price_min_30d')));
 } else {
  assert.equal(item.evidence_level, 'min30');
  assert.equal(item.price_min_30d, 90000);
  assert.equal(item.evidence_label, 'Giá thấp nhất đã ghi nhận trong 30 ngày: 90.000đ.');
 }
});

for (const corruption of ['source', 'variant', 'duplicate', 'stale', 'future']) test(`evidence min30: 7 điểm ${corruption} -> không nâng bậc`, async () => {
 const input = await evidenceSample(), row = input.catalog.records[0];
 row.listingPrice = null; row.discountEvidence = null;
 input.quickPicks.records = [quickRow(input, row)];
 const points = historyFor(row, 7);
 if (corruption === 'source') points[0].source_url = 'https://example.com/other';
 if (corruption === 'variant') points[0].variant_key = 'other';
 if (corruption === 'duplicate') points[0] = {...points[1]};
 if (corruption === 'stale') points[0].observed_at = new Date(now - 31 * 86400000).toISOString();
 if (corruption === 'future') points[0].observed_at = new Date(now + 1000).toISOString();
 input.catalog.priceObservations = points;
 assert.equal(quickItems(evidenceBuild(input)).some(item => item.id === row.platform + ':' + row.id), false);
});

test('evidence: có cả niêm yết và 7 điểm -> ưu tiên original, vẫn giữ min30 đúng số', async () => {
 const input = await evidenceSample(), row = input.catalog.records[0];
 input.catalog.priceObservations = historyFor(row, 7, {price: 110000});
 const item = evidenceBuild(input).shelves[0].items.find(item => item.id === row.platform + ':' + row.id);
 assert.equal(item.evidence_level, 'original');
 assert.equal(item.price_min_30d, 110000);
 assert.equal(item.price_original, 200000);
});

for (const condition of ['valid', 'variant', 'stale', 'same-platform']) test(`evidence cross_platform: ${condition} -> chỉ cùng mẫu và hai sàn mới có bằng chứng`, async () => {
 const input = await evidenceSample(), row = input.catalog.records[0];
 const other = input.catalog.records.find(other => other.platform !== row.platform);
 row.brand = other.brand = 'Fixture'; row.model = other.model = 'V2-335';
 row.listingPrice = null; row.discountEvidence = null;
 if (condition === 'variant') other.color = 'đỏ';
 if (condition === 'stale') other.observed_at = new Date(now - 73 * 3600000).toISOString();
 if (condition === 'same-platform') other.platform = row.platform;
 input.quickPicks.records = [quickRow(input, row)];
 const item = quickItems(evidenceBuild(input)).find(item => item.id === row.platform + ':' + row.id);
 if (condition !== 'valid') { assert.equal(item, undefined); return; }
 assert.equal(item.evidence_level, 'cross_platform');
 assert.equal(item.price_by_platform.length, 2);
 assert.equal(item.evidence_label, 'Giá đã kiểm cùng mẫu: shopee: 100.000đ; tiktokshop: 100.000đ.');
 for (const price of item.price_by_platform) {
  assert.equal(price.price_vnd, 100000);
  assert.ok(price.source.goPath.startsWith('/go/snapshot-'));
  assert.ok(price.source.checkedAt);
 }
});

for (const condition of ['valid', 'equal', 'too-old', 'too-recent']) test(`evidence drop_week: ${condition} -> chỉ giảm so với mốc tuần trước`, async () => {
 const input = await evidenceSample(), row = input.catalog.records[0];
 row.listingPrice = null; row.discountEvidence = null;
 input.quickPicks.records = [quickRow(input, row)];
 const point = historyFor(row, 1, {price: condition === 'equal' ? row.salePrice : 150000})[0];
 point.observed_at = new Date(Date.parse(row.observed_at) - (condition === 'too-old' ? 9 : condition === 'too-recent' ? 6 : 7) * 86400000).toISOString();
 input.catalog.priceObservations = [point];
 const item = quickItems(evidenceBuild(input)).find(item => item.id === row.platform + ':' + row.id);
 if (condition !== 'valid') { assert.equal(item, undefined); return; }
 assert.equal(item.evidence_level, 'drop_week');
 assert.equal(item.evidence_label, 'Giảm 50.000đ so với giá đã kiểm tuần trước.');
 assert.equal(Object.hasOwn(item, 'price_min_30d'), false);
});

test('evidence none: mọi món lỗi và nhãn đầu vào giả -> loại hết, báo đúng số, không mất lý do rỗng', async () => {
 const input = await evidenceSample(), row = input.catalog.records[0], diagnostics = {};
 input.catalog.records = []; input.books.records = []; input.feeds.records = [];
 input.quickPicks.records = Array.from({length: 45}, (_, index) => ({...quickRow(input, row), id: 'none-' + index,
  name: 'Món lỗi ' + index, title: 'Món lỗi ' + index,
  listingPrice: null, discountEvidence: null, evidence_level: 'original', evidence_label: 'Giá 1đ', price_min_30d: 1}));
 const snapshot = evidenceBuild(input, diagnostics), shelf = snapshot.shelves.find(s => s.id === 'quick-picks');
 assert.equal(diagnostics.excluded['quick-picks'], input.quickPicks.records.length);
 assert.equal(shelf.status, 'EMPTY'); assert.ok(shelf.emptyReason); assert.deepEqual(shelf.items, []);
});

test('evidence schema: sửa hỏng từng trường -> cổng bắt được; copy-bank qua copy-gate', async () => {
 const snapshot = evidenceBuild(await evidenceSample());
 for (const [key, value] of Object.entries({evidence_level: 'fake', evidence_label: '', price_original: 0,
  price_min_30d: -1, price_by_platform: [{platform: 'shopee', price_vnd: 100000}]})) {
  const changed = copy(snapshot); changed.shelves[0].items[0][key] = value;
  assert.ok(schemaErrors(changed, schema).length, key);
 }
 for (const [level, values] of [['original', {price: '100.000đ', original: '200.000đ'}], ['min30', {minimum: '90.000đ'}],
  ['cross_platform', {prices: 'shopee: 100.000đ; tiki: 120.000đ'}], ['drop_week', {saving: '50.000đ'}]]) {
  assert.ok(copyGate(renderCopy('evidence:' + level, 0, values)));
  assert.equal(renderCopy('evidence:' + level, 0, {}), null);
 }
});

test('current repo builds offline; all shelves exist and missing data stays explicit', async () => {
 const snapshot = buildSnapshot(await snapshotInputs());
 assert.deepEqual(snapshot.shelves.map(s => s.id), Object.keys(SHELVES));
 assert.equal(validateSnapshot(snapshot, schema).status, 'PASS');
 for (const shelf of snapshot.shelves.filter(s => !s.items.length)) assert.ok(shelf.emptyReason);
 assert.equal(snapshot.shelves.at(-1).items.length, 0);
});
test('normalized catalog uses V2-267 order; feeds project without raw outbound links', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 assert.ok(snapshot.shelves[0].items.length);
 assert.deepEqual(snapshot.shelves[0].items.map(item => item.id), selectDeals(input.catalog, {now, allowFixtures: true}).ranking.map(row => row.platform + ':' + row.id));
 for (const id of Object.keys(SHELVES).filter(id => id !== 'my-cabinet')) {
  assert.ok(snapshot.shelves.find(s => s.id === id).items.length, id);
 }
 assert.ok(snapshot.shelves.some(s => s.items.some(item => item.goPath)));
 assert.ok(!JSON.stringify(snapshot).includes('go.isclix.com'));
 assert.throws(() => buildSnapshot(input, {now}), /FIXTURE_FORBIDDEN/);
 const nested = copy(input); delete nested.fixtureOnly; delete nested.catalog.fixtureOnly;
 assert.throws(() => buildSnapshot(nested, {now}), /FIXTURE_FORBIDDEN/);
});
test('schema, honesty and affiliate gates reject mutations', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const check = s => validateSnapshot(s, schema, {now, links: input.links, allowFixtures: true}).status;
 for (const mutate of [
  s => { s.shelves.pop(); }, s => { s.shelves[0].items[0].priceVnd = -1; },
  s => { s.shelves[0].items[0].source.checkedAt = '2026-11-07T04:01:00Z'; },
  s => { s.shelves[0].items[0].expiresAt = '2026-11-07T03:00:00Z'; },
  s => { s.shelves[0].items[0].goPath = 'https://shopee.vn/TESTONLY'; },
  s => { s.shelves[0].items[0].source.goPath = '/go/UNREGISTERED'; },
  s => { s.shelves[0].items[0].href = 'https://tiki.vn/TESTONLY'; },
  s => { s.shelves[0].items[0].rank = 1.5; },
  s => { s.shelves[0].items[0].title = '<script>bad</script>'; }
 ]) { const changed = copy(snapshot); mutate(changed); assert.equal(check(changed), 'FAIL'); }
 assert.ok(schemaErrors({...snapshot, unexpected: true}, schema).length);
 const badLinks = copy(input.links); for (const link of badLinks) link.redirect_report.results[0].final_url = link.destination_url;
 const held = buildSnapshot({...input, links: badLinks}, {now, allowFixtures: true});
 assert.ok(held.shelves.flatMap(s => s.items).every(item => item.goPath === null && item.status === 'NEEDS_AFFILIATE'));
 const expired = buildSnapshot(input, {now: now + 80 * 3600000, allowFixtures: true});
 assert.ok(expired.shelves.every(s => !s.items.length));
});
test('V2-253/266 local inbox normalizes all voucher platforms without emitting unverified links', () => {
 const data = buildSnapshot({couponInput: couponMultiSample()}, {now: sampleNow, allowFixtures: true});
 const shelves = data.shelves.filter(shelf => shelf.id.startsWith('vouchers-'));
 assert.equal(shelves.length, 5);
 for (const shelf of shelves) {
  assert.ok(shelf.items.length);
  assert.ok(shelf.items.every(item => item.code && item.terms && item.goPath === null && item.status === 'NEEDS_AFFILIATE'));
 }
});
test('runtime endpoint rejects fixtures, unsupported methods and expires data without network', async () => {
 const data = buildSnapshot({}), req = path => new Request('https://jayt.local' + path);
 assert.equal((await snapshotFetch(req('/studio-api/snapshot'), {data, routes: []})).status, 200);
 assert.equal((await snapshotFetch(new Request(req('/studio-api/snapshot'), {method: 'POST'}), {data, routes: []})).status, 405);
 assert.equal(await snapshotFetch(req('/unrelated'), {data, routes: []}), null);
 const fixture = buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
 assert.equal((await snapshotFetch(req('/studio-api/snapshot'), {data: fixture, routes: [], now})).status, 503);
 assert.ok(currentSnapshot(fixture, {now}).shelves.every(s => !s.items.length));
});

test('snapshot namespace never reads storage or captures legacy discovery on D1 failure', async () => {
 const req = (path, method = 'GET') => new Request('https://jayt.local' + path, {method});
 const broken = {prepare() { assert.fail('legacy route must not read snapshot storage'); }};
 for (const path of ['/go/discovery?id=TESTONLY', '/go/other', '/go/snapshot']) {
  for (const method of ['GET', 'POST']) assert.equal(await snapshotFetch(req(path, method), {db: broken}), null);
 }
 for (const failure of ['no such table: site_snapshot_current', 'D1 unavailable']) {
  let reads = 0;
  const db = {prepare(sql) {
   if (sql === SNAPSHOT_READ) throw Error(failure);
   assert.match(sql, /FROM discovery_records/); reads++;
   return {bind() { return {async all() { return {results: []}; }}; }};
  }};
  const response = await worker.fetch(req('/go/discovery?id=TESTONLY'), {JAYT_DATA_DB: db});
  assert.equal(response.status, 410);
  assert.equal(reads, 1);
  assert.equal((await snapshotFetch(req('/go/snapshot-TESTONLY'), {db})).status, 503);
 }
});
test('go handler resolves only the registered affiliate, then rejects expired or altered evidence', async () => {
 const input = await snapshotSample(), data = buildSnapshot(input, {now, allowFixtures: true});
 // Simulate host captures entirely in memory; never write these synthetic artifacts.
 data.fixtureOnly = false;
 const routes = copy(input.links).map(link => ({...link, fixtureOnly: false,
  redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 const path = data.shelves.flatMap(s => s.items).find(item => item.goPath)?.goPath;
 const request = new Request('https://jayt.local' + path);
 const response = await snapshotFetch(request, {data, routes, now});
 assert.equal(response.status, 302);
 assert.equal(response.headers.get('Location'), routes.find(link => link.goPath === path).aff_link);
 assert.equal((await snapshotFetch(request, {data, routes, now: now + 100 * 3600000})).status, 410);
 for (const route of routes) route.redirect_report.results[0].final_url = route.destination_url;
 assert.equal((await snapshotFetch(request, {data, routes, now})).status, 410);
});

test('legacy registry paths migrate with every item and source to routable snapshot namespace', async () => {
 const input = await snapshotSample();
 for (const link of input.links) link.goPath = link.goPath.replace('/go/snapshot-', '/go/legacy-');
 const original = copy(input), dir = await mkdtemp(join(tmpdir(), 'jayt-snapshot-namespace-'));
 try {
  const outputFile = join(dir, 'snapshot.json'), routesFile = join(dir, 'routes.json');
  const data = await runBuildSnapshot({input, root: dir, outputFile, routesFile, now, allowFixtures: true});
  const routes = JSON.parse(await readFile(routesFile, 'utf8'));
  const items = data.shelves.flatMap(s => s.items).filter(item => item.goPath);
  assert.ok(items.length);
  for (const item of items) {
   assert.match(item.goPath, /^\/go\/snapshot-legacy-/);
   assert.equal(item.source.goPath, item.goPath);
   assert.ok(routes.some(link => link.goPath === item.goPath));
  }
  assert.deepEqual(input, original);
  data.fixtureOnly = false;
  for (const link of routes) { link.fixtureOnly = false; link.redirect_report.fixtureOnly = false; link.redirect_report.mode = 'HOST'; }
  for (const item of items) {
   const response = await snapshotFetch(new Request('https://jayt.local' + item.goPath), {data, routes, now});
   assert.equal(response.status, 302);
   assert.equal(response.headers.get('Location'), routes.find(link => link.goPath === item.goPath).aff_link);
  }
  // An existing stored pair is migrated on read too, without capturing legacy routes.
  for (const shelf of data.shelves) for (const item of shelf.items) {
   if (item.goPath) item.goPath = item.source.goPath = item.goPath.replace('/go/snapshot-', '/go/');
  }
  for (const link of routes) link.goPath = link.goPath.replace('/go/snapshot-', '/go/');
  const response = await snapshotFetch(new Request('https://jayt.local/studio-api/snapshot'), {data, routes, now});
  const current = await response.json();
  const item = current.shelves.flatMap(s => s.items).find(item => item.goPath);
  assert.match(item.goPath, /^\/go\/snapshot-legacy-/);
  assert.equal((await snapshotFetch(new Request('https://jayt.local' + item.goPath), {data, routes, now})).status, 302);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('one malformed local source can be retained without discarding other fresh inputs', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-snapshot-inputs-'));
 const {mkdir} = await import('node:fs/promises');
 try {
  await mkdir(join(dir, 'state/entertainment'), {recursive: true});
  await writeFile(join(dir, 'state/books.status.json'), '{broken');
  await writeFile(join(dir, 'state/entertainment/inventory.json'), '{"events":[]}');
  await assert.rejects(snapshotInputs({root: dir}));
  const input = await snapshotInputs({root: dir, tolerateSourceErrors: true});
  assert.equal(input.books, undefined);
  assert.deepEqual(input.entertainment, {events: []});
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('build publications reach the worker and go registry without rebundling; storage failures stay held', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-snapshot-store-'));
 const realNow = Date.now, runtimeNow = Date.now();
 Date.now = () => runtimeNow;
 let payload;
 const publish = async (sql, params) => {
  if (sql === SNAPSHOT_WRITE) payload = params[1];
 };
 const db = {prepare(sql) {
  assert.equal(sql, SNAPSHOT_READ);
  return {async first() { return payload ? {payload} : null; }};
 }};
 const req = path => new Request('https://jayt.local' + path);
 try {
  assert.equal((await worker.fetch(req('/studio-api/snapshot'), {JAYT_DATA_DB: db})).status, 503);
  const options = {root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'), publish};
  const first = await runBuildSnapshot({...options, input: {}, now});
  assert.deepEqual(await (await worker.fetch(req('/studio-api/snapshot'), {JAYT_DATA_DB: db})).json(), currentSnapshot(compact(first)));
  const second = await runBuildSnapshot({...options, input: {}, now: now + 1000});
  assert.deepEqual(await (await worker.fetch(req('/studio-api/snapshot'), {JAYT_DATA_DB: db})).json(), currentSnapshot(compact(second)));
  assert.notEqual(first.generatedAt, second.generatedAt);
  await assert.rejects(runBuildSnapshot({...options, input: await snapshotSample(), now, allowFixtures: true}), /FIXTURE_FORBIDDEN/);
  assert.deepEqual(JSON.parse(payload).snapshot, compact(second));
  // Registry is read from the very same row as the public data on every request.
  const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
  snapshot.fixtureOnly = false;
  const routes = copy(input.links).map(link => ({...link, fixtureOnly: false,
   redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
  const route = routes.find(link => snapshot.shelves.some(s => s.items.some(i => i.goPath === link.goPath)));
  payload = JSON.stringify({snapshot, routes});
  const response = await snapshotFetch(req(route.goPath), {db, now});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), route.aff_link);
  payload = JSON.stringify({snapshot: second, routes: []});
  assert.equal(await snapshotFetch(req(route.goPath), {db, now}), null);
  payload = '{broken';
  assert.equal((await snapshotFetch(req('/studio-api/snapshot'), {db, now})).status, 503);
  assert.equal((await snapshotFetch(req('/studio-api/snapshot'), {now})).status, 503);
 } finally { Date.now = realNow; await rm(dir, {recursive: true, force: true}); }
});

test('D1 publication SQL preserves the latest pair on older builds and failed writes', async () => {
 const sim = new D1Sim(), dir = await mkdtemp(join(tmpdir(), 'jayt-snapshot-sql-'));
 const publish = d1Client({CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
  CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000269', CLOUDFLARE_API_TOKEN_V3: 'fixture-only'}, sim.fetch);
 const options = {input: {}, root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'), publish};
 try {
  const latest = await runBuildSnapshot({...options, now: now + 1000});
  await runBuildSnapshot({...options, now});
  const read = () => JSON.parse(sim.db.prepare(SNAPSHOT_READ).get().payload);
  const expected = {snapshot: compact(latest), routes: [], resolver: {fixtureOnly: false, catalog: [], coupons: [], links: [], templates: {}, issuedLinks: []}};
  assert.deepEqual(read(), expected);
  sim.inject({match: query => query.sql === SNAPSHOT_WRITE});
  await assert.rejects(runBuildSnapshot({...options, now: now + 2000}));
  assert.deepEqual(read(), expected);
 } finally { sim.close(); await rm(dir, {recursive: true, force: true}); }
});
test('interface gate accepts demo and rejects embedded products and bare links', async () => {
 const html = await readFile('snapshot-render-demo.html', 'utf8'), js = await readFile('snapshot-render-demo.js', 'utf8');
 assert.deepEqual(interfaceErrors(html, js), []);
 assert.ok(interfaceErrors(html + '<a href="https://shopee.vn/TESTONLY">Mua</a>', js).length);
 assert.ok(interfaceErrors(html, js + '\nconst items = [{title: "Nhúng cứng", priceVnd: 1000}];').length);
 assert.ok(interfaceErrors(html, js.replace('action.href = item.goPath', 'action.href = item.source.label')).length);
 assert.ok(interfaceErrors(html, js.replace("'/studio-api/snapshot'", "'/another-api'")).length);
});

test('interface fixtures reject HTML catalog text, attributes, templates and attribute href setters', async () => {
 const html = await readFile('snapshot-render-demo.html', 'utf8'), js = await readFile('snapshot-render-demo.js', 'utf8');
 for (const embedded of [
  '<article><h3>Sản phẩm nhúng</h3><p>99.000 đồng</p></article>',
  '<p>Mã giảm giá TESTONLY</p>', '<div data-price="99000"></div>',
  '<div data-items=\'[{"title":"Nhúng cứng"}]\'></div>',
  '<template><p>Deal nhúng cứng</p></template>', '<!-- {"priceVnd":99000} -->'
 ]) assert.ok(interfaceErrors(html.replace('</main>', embedded + '</main>'), js).includes('EMBEDDED_HTML_DATA'), embedded);
 for (const setter of [
  "action.setAttribute('href', item.source.label)", 'action.setAttribute("href", item.image)',
  "action.setAttribute('href', '/go/unregistered')", "action.setAttribute(attr, value)",
  "action.setAttributeNS(null, 'href', value)", "action['href'] = item.image",
  "action['h'+'ref'] = item.image", 'action[`h${"ref"}`] = item.image',
  'action[key] = item.image', "action['h' + 'ref'] ||= item.image"
 ]) assert.ok(interfaceErrors(html, js + '\n' + setter).includes('BARE_HREF'), setter);
});

test('interface fixtures reject JavaScript product copy outside object literals', async () => {
 const html = await readFile('snapshot-render-demo.html', 'utf8'), js = await readFile('snapshot-render-demo.js', 'utf8');
 for (const embedded of [
  "node('h3', 'Sản phẩm 99000 đồng')", 'node("p", "Mã giảm TESTONLY")',
  'node(`h3`, `Sản phẩm 99000 đồng`)', "const label = 'Sản phẩm 99000 đồng'; node('h3', label)",
  "card.textContent = 'Sản phẩm 99000 đồng'", "node('h3', 'Sản phẩm ' + '99000 đồng')"
 ]) assert.ok(interfaceErrors(html, js + '\n' + embedded).includes('EMBEDDED_DATA_OR_HTML'), embedded);
});

test('interface gate failure makes zero D1 mutations and preserves the previous publication', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-snapshot-prepublish-'));
 let payload, writes = 0;
 const publish = async (sql, params) => { writes++; if (sql === SNAPSHOT_WRITE) payload = params[1]; };
 const options = {input: {}, root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'), now, publish};
 try {
  await runBuildSnapshot(options);
  const previous = payload; writes = 0;
  const htmlFile = join(dir, 'bad.html');
  await writeFile(htmlFile, await readFile('snapshot-render-demo.html', 'utf8'));
  await writeFile(join(dir, 'snapshot-render-demo.js'), (await readFile('snapshot-render-demo.js', 'utf8')) + "\nnode('h3', 'Sản phẩm 99000 đồng');");
  await assert.rejects(runBuildSnapshot({...options, htmlFile, now: now + 1000}), /SNAPSHOT_GATE_FAILED/);
  assert.equal(writes, 0); assert.equal(payload, previous);
 } finally { await rm(dir, {recursive: true, force: true}); }
});
class Element {
 constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; }
 append(...children) { this.children.push(...children); }
 replaceChildren(...children) { this.children = children; }
}

for (const scenario of ['fresh', 'missing-history', 'expired', 'refresh-empty']) {
 test(`demo retention: ${scenario} -> snapshot callback reaches visible output`, async () => {
  const previous = {document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage, now: Date.now};
  const data = retentionFixture(), snapshot = data.current;
  snapshot.fixtureOnly = false; // Only exercise the production renderer with the existing offline fixture.
  const product = snapshot.shelves[0].items[0];
  const history = [{itemId: product.id, platform: product.platform, goPath: product.goPath,
   sourceLabel: product.source.label, finalPrice: 200000,
   clickedAt: new Date(data.now - 2 * 3600000).toISOString(), checkedAt: new Date(data.now - 3 * 3600000).toISOString()}];
  const values = new Map(scenario === 'missing-history' ? [] : [['localClickHistory', JSON.stringify(history)]]);
  if (scenario === 'expired') for (const shelf of snapshot.shelves) for (const item of shelf.items) item.expiresAt = new Date(data.now).toISOString();
  const shelves = new Element('div'), status = new Element('p');
  globalThis.document = {createElement: tag => new Element(tag), addEventListener() {},
   getElementById: id => id === 'shelves' ? shelves : status};
  globalThis.localStorage = {getItem: key => values.get(key), setItem: (key, value) => values.set(key, value)};
  globalThis.fetch = async url => { assert.equal(url, '/studio-api/snapshot'); return {ok: true, json: async () => snapshot}; };
  Date.now = () => data.now;
  const flatten = element => [element, ...element.children.flatMap(flatten)];
  try {
   const {loadSnapshot} = await import(`../snapshot-render-demo.js?retention-test=${scenario}`);
   await loadSnapshot();
   let output = shelves.children.at(-1);
   assert.equal(output.children[0].textContent, 'Mua Khôn trên thiết bị này');
   assert.match(output.children.at(-1).textContent, /tiềm năng 0đ/);
   const alerts = output.children.filter(child => child.tag === 'article');
   assert.equal(alerts.length, ['fresh', 'refresh-empty'].includes(scenario) ? 1 : 0);
   if (alerts.length) {
    assert.match(alerts[0].children[0].textContent, /90\.000đ/);
    assert.match(alerts[0].children[1].textContent, /Nguồn thử nghiệm · Kiểm/);
    assert.deepEqual(alerts[0].children.filter(child => child.tag === 'a').map(child => child.textContent), ['Xem ưu đãi', 'Xem điều kiện mã', 'Nguồn']);
   }
   for (const link of flatten(output).filter(child => child.tag === 'a')) {
    assert.match(link.href, /^\/go\/snapshot-[A-Za-z0-9_-]+$/);
    assert.equal(link.rel, 'sponsored noopener');
   }
   if (scenario === 'refresh-empty') {
    for (const shelf of snapshot.shelves) shelf.items = [];
    await loadSnapshot();
    output = shelves.children.at(-1);
    assert.equal(output.children.filter(child => child.tag === 'article').length, 0);
    assert.equal(shelves.children.filter(section => section.children[0]?.textContent === 'Mua Khôn trên thiết bị này').length, 1);
   }
  } finally {
   Object.assign(globalThis, {document: previous.document, fetch: previous.fetch, localStorage: previous.localStorage});
   Date.now = previous.now;
  }
 });
}
test('same renderer renders every shelf, new snapshot content and cabinet ids', async () => {
 const previous = globalThis.document; globalThis.document = {createElement: tag => new Element(tag)};
 try {
  const target = new Element('div'), data = buildSnapshot({});
  renderSnapshot(data, target); assert.equal(target.children.length, 14);
  const fixture = buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
  assert.throws(() => renderSnapshot(fixture, target, {now}), /INVALID/);
  const sample = fixture.shelves[0].items[0];
  const next = copy(data);
  for (const shelf of next.shelves) if (shelf.id !== 'my-cabinet') shelf.items = [{...sample, title: 'Nội dung đổi từ snapshot', goPath: null, status: 'NEEDS_AFFILIATE'}];
  renderSnapshot(next, target, {now, savedIds: [sample.id]});
  assert.equal(target.children.length, 14);
  for (const section of target.children) assert.ok(section.children.some(child => child.tag === 'article'));
  renderSnapshot(next, target, {now: now + 100 * 3600000});
  assert.ok(target.children.every(section => !section.children.some(child => child.tag === 'article')));
 } finally { globalThis.document = previous; }
});
test('CLI artifact and source reconciliation gate pass', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-snapshot-'));
 try {
  const snapshotFile = join(dir, 'snapshot.json'), routesFile = join(dir, 'routes.json');
  await runBuildSnapshot({input: {}, root: dir, outputFile: snapshotFile, routesFile});
  assert.equal((await runSnapshotGate({snapshotFile, routesFile, input: {}})).interface, 'PASS');
  const edited = JSON.parse(await readFile(snapshotFile, 'utf8'));
  edited.shelves[0].title = 'Nội dung sửa trực tiếp trong snapshot';
  await writeFile(snapshotFile, JSON.stringify(edited));
  await assert.rejects(runSnapshotGate({snapshotFile, routesFile, input: {}}), /SOURCE_MISMATCH/);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('V2-325: week_timeline has source_ref, drops expired, sorted chronologically', async () => {
 const HOUR = 3600000;
 const iso = time => new Date(time).toISOString();
 const input = await snapshotSample();
 const validProof = {
  platform: 'shopee', event: '11.11-2026', start: iso(now + 2 * HOUR), end: iso(now + 24 * HOUR),
  source_url: 'https://shopee.vn/fixture-sale-1111', verified_at: iso(now), fixtureOnly: true
 };
 input.saleCalendar = buildSaleCalendar({
  fixtureOnly: true,
  events: [
   {id: 'shopee-1111', platform: 'shopee', event: '11.11-2026', title: 'Sale 11.11 Shopee'},
   {id: 'shopee-payday', platform: 'shopee', event: 'payday-2026-11', title: 'Ngày lương Shopee'}
  ],
  editorial: [
   validProof,
   {platform: 'shopee', event: 'payday-2026-11', start: iso(now + 8 * HOUR), end: iso(now + 24 * HOUR),
    source_url: 'https://shopee.vn/fixture-payday', verified_at: iso(now), fixtureOnly: true}
  ]
 }, {now});
 input.entertainment = {
  events: [
   {id: 'ev-future', title: 'Cầu Rồng phun lửa', starts_at: iso(now + 5 * HOUR), ends_at: iso(now + 6 * HOUR),
    source_url: 'https://danang.gov.vn/fixture-event', status: 'verified', fixtureOnly: true},
   {id: 'ev-past', title: 'Sự kiện quá giờ', starts_at: iso(now - 3 * HOUR), ends_at: iso(now - 1 * HOUR),
    source_url: 'https://danang.gov.vn/fixture-past', status: 'verified', fixtureOnly: true},
   {id: 'ev-nosrc', title: 'Sự kiện không nguồn', starts_at: iso(now + 4 * HOUR), ends_at: iso(now + 5 * HOUR),
    source_url: null, status: 'verified', fixtureOnly: true}
  ],
  films: [
   {id: 'f-future', movie: 'Phim Mới Tuần Này', showtimes: [iso(now + 3 * HOUR)],
    source_url: 'https://cgv.vn/fixture-movie', status: 'verified', fixtureOnly: true}
  ]
 };

 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.ok(Array.isArray(snapshot.week_timeline));
 assert.equal(snapshot.week_timeline.length, 4);

 for (const m of snapshot.week_timeline) {
  assert.ok(typeof m.source_ref === 'string' && m.source_ref.length > 0, 'mọi mốc phải có source_ref');
  assert.ok(Date.parse(m.at) > now, 'không mốc quá giờ (mốc quá giờ tự rơi)');
  assert.ok(Date.parse(m.at) <= now + 7 * 24 * HOUR, 'trong vòng 7 ngày tới');
  assert.ok(['sale', 'event', 'movie', 'payday'].includes(m.kind));
 }

 assert.equal(snapshot.week_timeline.some(m => m.label === 'Sự kiện không nguồn'), false);

 for (let i = 1; i < snapshot.week_timeline.length; i++) {
  assert.ok(Date.parse(snapshot.week_timeline[i].at) >= Date.parse(snapshot.week_timeline[i - 1].at), 'đúng thứ tự thời gian');
 }

 assert.equal(snapshot.week_timeline[0].kind, 'sale');
 assert.equal(snapshot.week_timeline[1].kind, 'movie');
 assert.equal(snapshot.week_timeline[2].kind, 'event');
 assert.equal(snapshot.week_timeline[3].kind, 'payday');
});

test('V2-325: kind không có dữ liệu thì vắng mặt (không mốc "tùy chọn")', async () => {
 const HOUR = 3600000;
 const iso = time => new Date(time).toISOString();
 const eventOnly = {
  entertainment: {
   events: [
    {id: 'ev-only', title: 'Lễ hội sông Hàn', starts_at: iso(now + 10 * HOUR), ends_at: iso(now + 12 * HOUR),
     source_url: 'https://danang.gov.vn/fixture-festival', status: 'verified', fixtureOnly: true}
   ]
  }
 };
 const snapshot = buildSnapshot(eventOnly, {now, allowFixtures: true});
 assert.equal(snapshot.week_timeline.length, 1);
 assert.equal(snapshot.week_timeline[0].kind, 'event');
 assert.equal(snapshot.week_timeline.some(m => m.kind === 'sale'), false);
 assert.equal(snapshot.week_timeline.some(m => m.kind === 'movie'), false);
 assert.equal(snapshot.week_timeline.some(m => m.kind === 'payday'), false);

 const emptySnapshot = buildSnapshot({}, {now});
 assert.deepEqual(emptySnapshot.week_timeline, []);
});

// V2-441: consume the channel summary produced upstream without changing /go.
const channelSummary = {channel: 'shopee', primaryFailed: true, primary: 0, fallback: 2, held: 1};
const channelSnapshot = affiliateChannels => buildSnapshot(affiliateChannels === undefined ? {} : {affiliateChannels}, {now});

test('affiliateChannels: kết quả chọn kênh đầy đủ -> snapshot giữ đúng số và qua schema', () => {
 const snapshot = channelSnapshot([channelSummary]);
 assert.deepEqual(snapshot.affiliateChannels, [channelSummary]);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('affiliateChannels: snapshot cũ hoặc thiếu trường bắt buộc -> vắng trường hoặc bị chặn', () => {
 assert.equal(Object.hasOwn(channelSnapshot(), 'affiliateChannels'), false);
 for (const field of Object.keys(channelSummary)) {
  const invalid = {...channelSummary}; delete invalid[field];
  assert.throws(() => channelSnapshot([invalid]), /SNAPSHOT_GATE_FAILED/);
 }
});

test('affiliateChannels: mảng rỗng và bộ đếm bằng không -> vẫn hợp lệ', () => {
 assert.deepEqual(channelSnapshot([]).affiliateChannels, []);
 const zero = {...channelSummary, primaryFailed: false, primary: 0, fallback: 0, held: 0};
 assert.deepEqual(channelSnapshot([zero]).affiliateChannels, [zero]);
 for (const field of ['primary', 'fallback', 'held']) for (const invalid of [-1, 0.5, '1']) {
  assert.throws(() => channelSnapshot([{...zero, [field]: invalid}]), /SNAPSHOT_GATE_FAILED/);
 }
 assert.throws(() => channelSnapshot([{...zero, aff_link: 'https://example.com'}]), /SNAPSHOT_GATE_FAILED/);
});

test('affiliateChannels: nhiều kênh bị giữ và sửa hỏng đầu ra -> giữ số thật và schema bắt lỗi', () => {
 const channels = Array.from({length: 200}, () => ({...channelSummary, fallback: 0, held: 20}));
 const snapshot = channelSnapshot(channels);
 assert.deepEqual(snapshot.affiliateChannels, channels);
 snapshot.affiliateChannels[0] = {...snapshot.affiliateChannels[0], held: -1};
 assert.ok(schemaErrors(snapshot, schema).some(error => error.includes('affiliateChannels[0].held:minimum')));
});

// V2-458/468: build-snapshot derives affiliateChannels from links carrying affiliateRoutes (read-only, /go untouched).
test('affiliateChannels: links có affiliateRoutes -> snapshot tự tính kênh chính/dự phòng, links không đổi', async () => {
 const {snapshotSample} = await import('../fixtures/site-snapshot.sample.mjs');
 const input = await snapshotSample();
 const entry = input.links.find(link => link.platform === 'shopee');
 const aff_link = 'https://s.shopee.vn/TESTONLY1';
 const affiliateEvidence = {provider: 'SHOPEE_AFFILIATE', account: 'tritran7', issuedLink: aff_link};
 const primary = {...structuredClone(entry), priority: 1, provider: 'ACCESSTRADE', status: 'held'};
 const fallback = {...structuredClone(entry), priority: 2, provider: 'SHOPEE_AFFILIATE', aff_link, affiliateEvidence};
 Object.assign(fallback.redirect_report.results[0], {start_url: aff_link, affiliateEvidence});
 fallback.redirect_report.results[0].steps[0].url = aff_link;
 entry.affiliateRoutes = [primary, fallback];
 const before = structuredClone(input.links);
 const snap = buildSnapshot(input, {now, allowFixtures: true});
 const shopee = snap.affiliateChannels.find(channel => channel.channel === 'shopee');
 assert.deepEqual(shopee, {channel: 'shopee', primaryFailed: true, primary: 0, fallback: 1, held: 0});
 assert.deepEqual(input.links, before);
 assert.equal(Object.hasOwn(buildSnapshot({}, {now}), 'affiliateChannels'), false);
});

test('V2-312: price_after_coupon >= 0, đúng công thức, mọi best_coupon.code tồn tại trong kho mã của snapshot và còn hạn tại thời điểm dựng', async () => {
 const input = await snapshotSample();
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const dealsShelf = snapshot.shelves.find(s => s.id === 'deals');
 assert.ok(dealsShelf && dealsShelf.items.length > 0, 'Phải có deal trong snapshot');
 const matchedDeals = dealsShelf.items.filter(deal => deal.best_coupon);
 assert.ok(matchedDeals.length > 0, 'Phải có deal ghép được mã');
 for (const deal of matchedDeals) {
  assert.ok(Number.isSafeInteger(deal.price_after_coupon), 'price_after_coupon phải là số nguyên');
  assert.ok(deal.price_after_coupon >= 0, 'price_after_coupon >= 0');
  assert.equal(deal.price_after_coupon, deal.priceVnd - deal.best_coupon.discount_vnd, 'Đúng công thức price_after_coupon = priceVnd - discount_vnd');
  assert.ok(['toàn sàn', 'một shop', 'ngành'].includes(deal.coupon_scope), 'coupon_scope thuộc toàn sàn | một shop | ngành');
  assert.ok(deal.best_coupon.code, 'Phải có mã code');
  assert.ok(Number.isSafeInteger(deal.best_coupon.discount_vnd) && deal.best_coupon.discount_vnd > 0, 'discount_vnd > 0');
  assert.ok(deal.best_coupon.source && deal.best_coupon.source.label, 'source phải hợp lệ');
  const voucherShelf = snapshot.shelves.find(s => s.id === 'vouchers-' + deal.platform);
  assert.ok(voucherShelf, `Kho mã sàn ${deal.platform} phải tồn tại`);
  const voucher = voucherShelf.items.find(v => v.code === deal.best_coupon.code);
  assert.ok(voucher, `Mã ${deal.best_coupon.code} phải tồn tại trong kho mã của snapshot`);
  assert.ok(Date.parse(deal.best_coupon.expires_at) > now, 'Mã phải còn hạn tại thời điểm dựng');
 }
});

test('V2-312: mã quá 24 giờ chưa kiểm lại, mã hết hạn, mã min_spend cao hơn giá đều KHÔNG được ghép', async () => {
 const input = await snapshotSample();
 // Kiểm tra trước khi hết hạn thì có mã
 const normalSnapshot = buildSnapshot(input, {now, allowFixtures: true});
 const normalMatched = normalSnapshot.shelves.find(s => s.id === 'deals').items.filter(d => d.best_coupon);
 assert.ok(normalMatched.length > 0, 'Trước khi hết hạn thì có mã');

 // 1. Mã quá 24 giờ chưa kiểm lại (checked_at > 24h) đều KHÔNG được ghép
 const staleInput = copy(input);
 for (const coupon of staleInput.feeds.coupons.records) {
  coupon.observed_at = new Date(now - 25 * 3600000).toISOString();
 }
 const staleSnapshot = buildSnapshot(staleInput, {now, allowFixtures: true});
 const staleMatched = staleSnapshot.shelves.find(s => s.id === 'deals').items.filter(d => d.best_coupon);
 assert.equal(staleMatched.length, 0, 'Mã quá 24 giờ chưa kiểm lại không được ghép');

 // 2. Mã hết hạn đều KHÔNG được ghép
 const expiredInput = copy(input);
 for (const coupon of expiredInput.feeds.coupons.records) {
  coupon.expires_at = new Date(now - 1000).toISOString();
 }
 const expiredSnapshot = buildSnapshot(expiredInput, {now, allowFixtures: true});
 const expiredMatched = expiredSnapshot.shelves.find(s => s.id === 'deals').items.filter(d => d.best_coupon);
 assert.equal(expiredMatched.length, 0, 'Mã hết hạn không được ghép');

 // 3. Mã min_spend cao hơn giá deal đều KHÔNG được ghép
 const highMinSpendInput = copy(input);
 for (const coupon of highMinSpendInput.feeds.coupons.records) {
  coupon.classification.minimum_spend = 10000000;
 }
 const highMinSpendSnapshot = buildSnapshot(highMinSpendInput, {now, allowFixtures: true});
 const highMinSpendMatched = highMinSpendSnapshot.shelves.find(s => s.id === 'deals').items.filter(d => d.best_coupon);
 assert.equal(highMinSpendMatched.length, 0, 'Mã min_spend cao hơn giá deal không được ghép');

 // 4. Runtime: mã hết hạn tự biến mất khi thời gian trôi qua expiry
 const nonFixture = copy(normalSnapshot);
 nonFixture.fixtureOnly = false;
 const expiredRuntime = currentSnapshot(nonFixture, {now: now + 7200000, links: input.links});
 const runtimeMatched = expiredRuntime.shelves.find(s => s.id === 'deals').items.filter(d => d.best_coupon);
 assert.equal(runtimeMatched.length, 0, 'Mã hết hạn tự biến mất ở runtime');
});


test('V2-11568: cô lập 1-2 nguồn phụ bị HELD (deal-tiki, cinema-showtimes) vẫn xuất snapshot tươi <= 6 giờ kèm cảnh báo đầy đủ', async () => {
 const {SNAPSHOT_MAX_AGE_MS, snapshotFreshness} = await import('../lib/site-snapshot.mjs');
 const {heldDealTikiBatch, heldCinemaShowtimes, heldSaleCalendar} = await import('./fixtures/V2-11568/held-sources.mjs');
 const input = await snapshotSample();
 const observedAt = new Date(now - 30 * 60000).toISOString();
 // Biến catalog thành dạng batches có 1 batch deal-tiki bị HELD bên cạnh các deal khỏe mạnh.
 const healthyRecords = input.catalog.records ?? [];
 input.catalog = {
  ...input.catalog,
  batches: [
   {source_id: 'deal-healthy', records: healthyRecords, source: 'fixture:healthy', observed_at: observedAt},
   heldDealTikiBatch(observedAt)
  ]
 };
 delete input.catalog.records;
 input.cinemaShowtimes = heldCinemaShowtimes(observedAt);
 input.saleCalendar = heldSaleCalendar(observedAt);

 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.equal(snapshot.generatedAt, new Date(now).toISOString());
 assert.equal(snapshotFreshness(snapshot, {now}).fresh, true);
 assert.equal(snapshotFreshness(snapshot, {now: now + SNAPSHOT_MAX_AGE_MS}).fresh, true);
 assert.ok(snapshot.shelves.find(s => s.id === 'deals').items.length > 0, 'Kệ deals vẫn giữ các nguồn khỏe mạnh');
 assert.ok(Array.isArray(snapshot.sourceWarnings), 'Phải có danh sách sourceWarnings');
 const warningIds = snapshot.sourceWarnings.map(w => w.source_id);
 assert.ok(warningIds.includes('deal-tiki'), 'Cảnh báo phải có deal-tiki');
 assert.ok(warningIds.includes('cinema-showtimes'), 'Cảnh báo phải có cinema-showtimes');
 assert.ok(warningIds.includes('saleCalendar'), 'Cảnh báo phải có saleCalendar');
 for (const w of snapshot.sourceWarnings) {
  assert.equal(w.status, 'HELD');
  assert.ok(w.source && w.observed_at && w.reason);
 }
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('V2-11568: không có nguồn HELD/thiếu tệp -> sourceWarnings vắng mặt và snapshot hợp lệ', async () => {
 const input = await snapshotSample();
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.equal(snapshot.sourceWarnings, undefined);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('V2-11568: thiếu tệp nguồn phụ trên đĩa (cinema-showtimes, movieShowtimes) qua snapshotInputs/runBuildSnapshot vẫn xuất snapshot mới <= 6 giờ kèm cảnh báo', async () => {
 const {mkdir} = await import('node:fs/promises');
 const {snapshotFreshness} = await import('../lib/site-snapshot.mjs');
 const {heldCinemaShowtimes} = await import('./fixtures/V2-11568/held-sources.mjs');
 const dir = await mkdtemp(join(tmpdir(), 'jayt-v2-11568-'));
 try {
  await mkdir(join(dir, 'state/out'), {recursive: true});
  await writeFile(join(dir, 'state/out/cinema-showtimes.json'), JSON.stringify(heldCinemaShowtimes(new Date(now - 60000).toISOString())));
  const input = await snapshotInputs({root: dir, now});
  const snapshot = await runBuildSnapshot({
   input,
   root: dir,
   now,
   outputFile: join(dir, 'site-snapshot.json'),
   routesFile: join(dir, 'snapshot-routes.json')
  });
  assert.equal(snapshotFreshness(snapshot, {now}).fresh, true);
  assert.ok(Array.isArray(snapshot.sourceWarnings) && snapshot.sourceWarnings.length > 0);
  const cinemaWarn = snapshot.sourceWarnings.find(w => w.source_id === 'cinema-showtimes');
  const movieWarn = snapshot.sourceWarnings.find(w => w.source_id === 'movieShowtimes');
  assert.equal(cinemaWarn?.status, 'HELD');
  assert.equal(movieWarn?.status, 'MISSING');
  assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('V2-11568: kiểm tra tuổi snapshot <= 6 giờ và cổng schema cho sourceWarnings', async () => {
 const {SNAPSHOT_MAX_AGE_MS, snapshotFreshness} = await import('../lib/site-snapshot.mjs');
 const input = await snapshotSample();
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const cleanSnapshot = buildSnapshot({}, {now});
 // Đúng biên 6 giờ -> PASS
 assert.equal(snapshotFreshness(cleanSnapshot, {now: now + SNAPSHOT_MAX_AGE_MS}).code, 'FRESH');
 assert.equal(validateSnapshot(currentSnapshot(cleanSnapshot, {now: now + SNAPSHOT_MAX_AGE_MS}), schema, {now: now + SNAPSHOT_MAX_AGE_MS, maxAgeMs: SNAPSHOT_MAX_AGE_MS}).status, 'PASS');
 // Quá 6 giờ 1ms -> FAIL SNAPSHOT_STALE
 assert.equal(snapshotFreshness(cleanSnapshot, {now: now + SNAPSHOT_MAX_AGE_MS + 1}).code, 'SNAPSHOT_STALE');
 const staleCheck = validateSnapshot(currentSnapshot(cleanSnapshot, {now: now + SNAPSHOT_MAX_AGE_MS + 1}), schema, {now: now + SNAPSHOT_MAX_AGE_MS + 1, maxAgeMs: SNAPSHOT_MAX_AGE_MS});
 assert.equal(staleCheck.status, 'FAIL');
 assert.ok(staleCheck.errors.includes('SNAPSHOT_STALE'));
 // Tương lai -> FAIL SNAPSHOT_CLOCK_OR_FIXTURE
 assert.equal(snapshotFreshness(snapshot, {now: now - 1000}).code, 'SNAPSHOT_FROM_FUTURE');
 // Schema và validateSnapshot chặn sourceWarnings sai cấu trúc hoặc observed_at ở tương lai
 const badSchema = copy(snapshot);
 badSchema.sourceWarnings = [{source_id: 'deal-tiki', status: 'HELD', reason: 'HTTP_403', observed_at: new Date(now).toISOString()}];
 assert.ok(schemaErrors(badSchema, schema).some(e => e.includes('required:source')));
 const futureWarn = copy(snapshot);
 futureWarn.sourceWarnings = [{source_id: 'deal-tiki', status: 'HELD', reason: 'HTTP_403', source: 'fixture:test', observed_at: new Date(now + 60000).toISOString()}];
 const futureCheck = validateSnapshot(futureWarn, schema, {now, links: input.links, allowFixtures: true, maxAgeMs: SNAPSHOT_MAX_AGE_MS});
 assert.equal(futureCheck.status, 'FAIL');
 assert.ok(futureCheck.errors.includes('SOURCE_WARNINGS_INVALID'));
});

test('V2-11568: feeds.status=HELD do 1 job lỗi (deal-tiki) vẫn giữ coupons khỏe mạnh và lấy đúng lý do held từ cinema-showtimes', async () => {
 const {snapshotFreshness} = await import('../lib/site-snapshot.mjs');
 const input = await snapshotSample();
 const checkedAt = new Date(now - 20 * 60000).toISOString();
 const healthyCoupons = input.feeds?.coupons;
 input.feeds = {
  ...input.feeds,
  status: 'HELD',
  checked_at: checkedAt,
  jobs: {
   'deal-tiki': {status: 'HELD', failed: true, reason: 'DEAL_SOURCE_FORBIDDEN_403'},
   'coupon-shopee': {status: 'PUBLISHED', failed: false}
  },
  coupons: healthyCoupons
 };
 input.cinemaShowtimes = {
  status: 'HELD',
  held: [{cinema_id: 'cgv-dn', reason: 'HTTP_403'}],
  records: [],
  source: 'fixture:tests/fixtures/V2-11568/held-sources.mjs#cinema-held-array',
  observed_at: checkedAt
 };
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.equal(snapshotFreshness(snapshot, {now}).fresh, true);
 const shopeeVouchers = snapshot.shelves.find(s => s.id === 'vouchers-shopee');
 assert.ok(shopeeVouchers.items.length > 0, 'Kệ voucher khỏe mạnh không bị xóa khi 1 job khác trong feeds bị HELD');
 const tikiWarn = snapshot.sourceWarnings?.find(w => w.source_id === 'deal-tiki');
 assert.equal(tikiWarn?.status, 'HELD');
 assert.equal(tikiWarn?.reason, 'DEAL_SOURCE_FORBIDDEN_403');
 assert.equal(tikiWarn?.observed_at, checkedAt);
 const cinemaWarn = snapshot.sourceWarnings?.find(w => w.source_id === 'cinema-showtimes');
 assert.equal(cinemaWarn?.status, 'HELD');
 assert.equal(cinemaWarn?.reason, 'HTTP_403');
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('V2-11568: state/cloud/status.json có deal-tiki HELD + thiếu cinema-showtimes qua snapshotInputs/runBuildSnapshot vẫn xuất snapshot tươi <= 6 giờ', async () => {
 const {mkdir} = await import('node:fs/promises');
 const {snapshotFreshness} = await import('../lib/site-snapshot.mjs');
 const dir = await mkdtemp(join(tmpdir(), 'jayt-v2-11568-cloud-'));
 const checkedAt = new Date(now - 15 * 60000).toISOString();
 try {
  await mkdir(join(dir, 'state/cloud'), {recursive: true});
  await writeFile(join(dir, 'state/cloud/status.json'), JSON.stringify({
   schema: 'jayt-cloud-feed-jobs-v1',
   checked_at: checkedAt,
   status: 'HELD',
   jobs: {
    'deal-tiki': {status: 'HELD', failed: true, consecutiveFailures: 1, reason: 'DEAL_SOURCE_FORBIDDEN_403'},
    'coupon-shopee': {status: 'PUBLISHED', failed: false, consecutiveFailures: 0}
   }
  }));
  const input = await snapshotInputs({root: dir, now});
  assert.ok(input.sourceWarnings.every(w => Boolean(w.source && w.observed_at)), 'Mọi cảnh báo ở snapshotInputs đều có source và observed_at');
  const snapshot = await runBuildSnapshot({
   input,
   root: dir,
   now,
   outputFile: join(dir, 'site-snapshot.json'),
   routesFile: join(dir, 'snapshot-routes.json')
  });
  assert.equal(snapshotFreshness(snapshot, {now}).fresh, true);
  const tikiWarn = snapshot.sourceWarnings.find(w => w.source_id === 'deal-tiki');
  const cinemaWarn = snapshot.sourceWarnings.find(w => w.source_id === 'cinema-showtimes');
  assert.equal(tikiWarn?.status, 'HELD');
  assert.equal(tikiWarn?.observed_at, checkedAt);
  assert.equal(cinemaWarn?.status, 'MISSING');
  assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('V2-11568: CLI scripts/build-snapshot.mjs lỗi đối số hoặc thiếu đầu vào -> exit khác 0 kèm LEO_THANG', async () => {
 const {spawnSync} = await import('node:child_process');
 const badArg = spawnSync(process.execPath, ['scripts/build-snapshot.mjs', '--unknown', 'x'], {encoding: 'utf8'});
 assert.notEqual(badArg.status, 0);
 assert.match(badArg.stderr, /LEO_THANG/);
 assert.match(badArg.stderr, /SNAPSHOT_ARGUMENT_INVALID/);
 const missingInput = spawnSync(process.execPath, ['scripts/build-snapshot.mjs', '--input', 'state/khong-ton-tai-v2-11568.json'], {encoding: 'utf8'});
 assert.notEqual(missingInput.status, 0);
 assert.match(missingInput.stderr, /LEO_THANG/);
 assert.match(missingInput.stderr, /SNAPSHOT_INPUT_MISSING/);
});
