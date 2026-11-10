import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile, writeFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {collectVenueSources, collectVenueDetails} from '../scripts/venue-source-job.mjs';
import {readVenueGeoIndex} from '../scripts/venue-geo-index.mjs';
import {collectFeedJobs} from '../scripts/feed-jobs.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/v2-340/venue.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.observed_at);
const input = () => structuredClone(fixture);
const row = data => data.sources[0].snapshot.body.venues[0];
const collect = data => collectVenueSources(data, {now}).details;

test('nguồn quán: đủ chứng cứ -> giữ đúng tọa độ, quận, giờ và giá', () => {
 const result = collect(input()), venue = result.venues[0];
 assert.equal(result.located, 1);
 assert.deepEqual([venue.lat, venue.lng, venue.district], [16.05, 108.2, 'Hải Châu']);
 assert.equal(venue.source, fixture.sources[0].source_url);
 assert.equal(venue.observed_at, fixture.observed_at);
 assert.equal(venue.hours.isOpen, true);
 assert.equal(venue.dishes[0].price_per_person.min, 25000);
 assert.deepEqual(result.missing, []);
});

test('nguồn quán: thiếu bằng chứng hoặc sai chi nhánh -> không nạp', () => {
 for (const field of ['source', 'observed_at', 'id']) {
  const data = input(); delete row(data)[field];
  assert.deepEqual(collect(data).venues, [], field);
 }
 for (const patch of [{id: 'other-branch'}, {source: 'https://other.example/menu'}, {observed_at: '2026-11-11T03:00:01Z'}]) {
  const data = input(); Object.assign(row(data), patch);
  assert.equal(collect(data).located, 0);
 }
});

test('nguồn quán: thiếu từng trường -> không điền mặc định, giữ phần độc lập', () => {
 for (const [field, reason] of [['lat', 'coordinates'], ['lng', 'coordinates'], ['district', 'district'], ['hours', 'hours'], ['dishes', 'price']]) {
  const data = input(); delete row(data)[field];
  const result = collect(data);
  assert.ok(result.missing[0].fields.includes(reason));
  if (reason === 'coordinates' || reason === 'district') assert.equal(result.venues[0].lat, undefined);
  else assert.equal(result.located, 1);
 }
});

test('nguồn quán: biên 72 giờ và ngày lỗi -> loại bằng chứng hết mới', () => {
 for (const observed_at of ['2026-11-08T03:00:00Z', '2026-02-30T03:00:00Z', '2026-11-11']) {
  const data = input(); row(data).observed_at = observed_at;
  assert.equal(collect(data).located, 0);
 }
 const data = input(); row(data).observed_at = '2026-11-08T03:00:01Z';
 assert.equal(collect(data).located, 1);
});

test('nguồn quán: biên địa lý -> nhận biên, loại số không hợp lệ', () => {
 for (const [lat, lng, located] of [[15.8, 107.8, 1], [16.3, 108.4, 1], [0, 0, 0], [16.301, 108.2, 0], ['16.05', 108.2, 0]]) {
  const data = input(); Object.assign(row(data), {lat, lng});
  assert.equal(collect(data).located, located);
 }
});

test('nguồn quán: HTTP lỗi, snapshot tương lai, host chưa duyệt -> không nạp', () => {
 for (const mutate of [source => source.snapshot.status = 503, source => source.reviewed_by = null,
  source => source.snapshot.observed_at = '2026-11-11T03:00:01Z', source => source.snapshot.body = '{bad']) {
  const data = input(); mutate(data.sources[0]);
  assert.equal(collect(data).located, 0);
 }
});

test('nguồn quán: giá và giờ thiếu nguồn, giá 0, hết hạn -> giữ tọa độ', () => {
 for (const mutate of [venue => delete venue.hours.source_url, venue => delete venue.hours.observed_at,
  venue => venue.hours.expires_at = fixture.observed_at, venue => venue.dishes[0].price_per_person.min = 0,
  venue => delete venue.dishes[0].price_per_person.observed_at]) {
  const data = input(); mutate(row(data));
  const result = collect(data);
  assert.equal(result.located, 1);
  assert.ok(result.missing[0].fields.includes('hours') || result.missing[0].fields.includes('price'));
 }
});

test('nguồn quán: trùng mã và tải lớn lỗi -> giữ quán tốt cuối, không lặp', () => {
 const data = input(), good = data.sources[0];
 data.sources = [...Array.from({length: 2000}, (_, i) => ({...good, id: `bad-${i}`, snapshot: null})), good, good];
 const result = collect(data);
 assert.equal(result.located, 1);
 assert.equal(result.missing.length, data.sources.length - result.venues.length);
 assert.deepEqual(collect({sources: []}).venues, []);
});

test('nguồn quán: feed-jobs gọi nhánh mới -> giữ fixture và chứng cứ', async () => {
 const result = await collectFeedJobs({venueSources: input()}, {jobs: ['venue-source'], now});
 assert.equal(result.venueSources.details.located, 1);
 assert.equal(result.publication, 'HELD_FIXTURE');
});

test('nguồn quán: sổ nguồn -> chỉ mục truy đúng khóa, bỏ fixture và giữ danh sách thiếu thật', async t => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-venue-source-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 const data = input(); data.fixtureOnly = false;
 // Only enable the synthetic document inside this isolated test workspace.
 await writeFile(join(root, 'state/inbox/venue-source.json'), JSON.stringify(data));
 const result = await readVenueGeoIndex({root, now});
 const venue = result.venues[0];
 assert.deepEqual(result.missing, []);
 assert.equal(venue.lat, row(data).lat);
 assert.equal(venue.source, 'state/inbox/venue-source.json:sources[0].snapshot.body.venues[0]');
 data.fixtureOnly = true;
 await writeFile(join(root, 'state/inbox/venue-source.json'), JSON.stringify(data));
 assert.deepEqual((await readVenueGeoIndex({root, now})).venues, []);
 const live = await readVenueGeoIndex({now});
 assert.ok(live.missing.some(item => item.id === 'mi-quang-1a'));
});

test('nguồn quán: làm hỏng điều kiện nguồn -> phép thử bắt được lỗi', () => {
 const data = input(); delete row(data).observed_at;
 assert.throws(() => assert.equal(collectVenueDetails(data, {now}).located, 1), assert.AssertionError);
});
