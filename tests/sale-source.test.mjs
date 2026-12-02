import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fetchSaleSources, importLazadaCampaigns} from '../scripts/sale-source-job.mjs';
import {decide} from '../lib/decide.mjs';
import {buildSaleCalendar, refreshSaleCalendar, validateSaleHonesty} from '../lib/sale-calendar.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const source = {platform: 'shopee', url: 'https://shopee.vn/sale-listing'};
const now = Date.parse('2026-11-09T15:00:00+07:00');
const event = { '@type': 'Event', name: 'Sale 11.11', startDate: '2026-11-11T00:00:00+07:00', endDate: '2026-11-12T00:00:00+07:00'};
const response = rows => new Response('<script type="application/ld+json">' + JSON.stringify({'@graph': rows}) + '</script>', {headers: {'content-type': 'text/html'}});
const fetchRows = rows => async () => response(rows);

// V2-11586: exercise the public build output, with every source request injected.
test('mốc sale tương lai: nguồn đủ giờ -> snapshot giữ giờ thật và hành trình 14 ngày', async () => {
 const result = await fetchSaleSources({sources: [source]}, {now, fetchImpl: fetchRows([event])});
 const snapshot = buildSnapshot({saleCalendar: result.calendar}, {now});
 assert.deepEqual(snapshot.nextSaleWindow, {platform: 'shopee', event: event.name, date: '2026-11-11',
  starts_at: new Date(event.startDate).toISOString(), ends_at: new Date(event.endDate).toISOString(),
  source_type: 'campaign_page', observed_at: new Date(now).toISOString(), label: 'Sale 11.11 · 11/11/2026'});
 assert.equal(snapshot.rolling14DayJourney.at(-1).date, '2026-11-22');
 assert.equal(snapshot.rolling14DayJourney[0].countdownSeconds, 118800);
 assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
 assert.doesNotMatch(JSON.stringify(snapshot.nextSaleWindow), /https?:\/\//);
});

test('mốc sale tương lai: thiếu giờ nguồn -> trường vắng và không đếm ngược', async () => {
 for (const key of ['startDate', 'endDate']) {
  const row = {...event}; delete row[key];
  const result = await fetchSaleSources({sources: [source]}, {now, fetchImpl: fetchRows([row])});
  assert.equal(result.status, 'HELD');
  const snapshot = buildSnapshot({saleCalendar: result.calendar}, {now});
  assert.equal(Object.hasOwn(snapshot, 'nextSaleWindow'), false);
  assert.ok(snapshot.rolling14DayJourney.every(day => day.countdownSeconds === null));
 }
});

test('mốc sale tương lai: chỉ có ngày dân sự -> có nhãn ngày, không bịa giờ sale', () => {
 const calendar = importLazadaCampaigns({nguon: 'LazAffiliate adsense.lazada.vn > Offer > Campaign Offer',
  doc_luc: '2026-11-09', chien_dich: [{ten: 'Sale 11.11', tu: '2026-11-11', den: '2026-11-12'}]}, {now});
 const snapshot = buildSnapshot({saleCalendar: calendar}, {now});
 assert.equal(snapshot.nextSaleWindow.label, 'Sale 11.11 · 11/11/2026');
 for (const key of ['source', 'starts_at', 'ends_at']) assert.equal(Object.hasOwn(snapshot.nextSaleWindow, key), false);
 assert.ok(snapshot.rolling14DayJourney.every(day => day.countdownSeconds === null && !day.timeSlots.length));
 assert.equal(snapshot.rolling14DayJourney.find(day => day.date === '2026-11-11').dateRanges[0].endsOn, '2026-11-12');
 assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
});

test('mốc sale tương lai: đúng hạn kết thúc -> bỏ mốc và giữ đủ ngày kế hoạch', async () => {
 const result = await fetchSaleSources({sources: [source]}, {now, fetchImpl: fetchRows([event])});
 const end = Date.parse(event.endDate);
 const before = buildSnapshot({saleCalendar: result.calendar}, {now: end - 1});
 assert.equal(before.nextSaleWindow.ends_at, new Date(end).toISOString());
 const expired = buildSnapshot({saleCalendar: result.calendar}, {now: end});
 assert.equal(Object.hasOwn(expired, 'nextSaleWindow'), false);
 assert.equal(expired.rolling14DayJourney[0].date, '2026-11-12');
 assert.equal(expired.rolling14DayJourney.at(-1).date, '2026-11-25');
 assert.ok(expired.rolling14DayJourney.every(day => !day.verified && day.countdownSeconds === null));
});

test('nguồn sale: 19 nguồn lỗi trước nguồn đúng thứ 20 -> vẫn tới snapshot', async () => {
 let calls = 0;
 const result = await fetchSaleSources({sources: Array.from({length: 20}, (_, i) => ({...source, url: source.url + '/' + i}))},
  {now, fetchImpl: async () => { calls++; return calls < 20 ? new Response(null, {status: 503}) : response([event]); }});
 assert.equal(calls, 20);
 assert.equal(result.held.length, calls - 1);
 assert.equal(result.status, 'READY_OFFLINE');
 const snapshot = buildSnapshot({saleCalendar: result.calendar}, {now});
 assert.equal(snapshot.nextSaleWindow.event, event.name);
 assert.equal(snapshot.rolling14DayJourney[0].targetEventId, result.calendar.records[0].id);
});

test('nguồn sale: vượt trần 20 -> từ chối trước mọi yêu cầu', async () => {
 let calls = 0;
 await assert.rejects(fetchSaleSources({sources: Array(21).fill(source)},
  {now, fetchImpl: async () => { calls++; return response([event]); }}), /SALE_SOURCE_CONFIG_INVALID/);
 assert.equal(calls, 0);
});

test('nguồn sale: cả 20 nguồn lỗi -> giữ mốc đã duyệt, không đổi giờ kiểm', async () => {
 const first = await fetchSaleSources({sources: [source]}, {now, fetchImpl: fetchRows([event])});
 const later = now + 3600000;
 const failed = await fetchSaleSources({sources: Array(20).fill(source), previous: first.calendar},
  {now: later, fetchImpl: async () => new Response(null, {status: 503})});
 assert.equal(failed.status, 'HELD');
 assert.equal(failed.held.length, 20);
 const snapshot = buildSnapshot({saleCalendar: failed.calendar}, {now: later});
 assert.equal(snapshot.nextSaleWindow.observed_at, new Date(now).toISOString());
 assert.equal(snapshot.rolling14DayJourney[0].countdownSeconds, 115200);
 assert.equal(validateSnapshot(snapshot, schema, {now: later}).status, 'PASS');
});

test('hành trình: phá giá trị đếm ngược trên snapshot -> cổng bắt lỗi', async () => {
 const result = await fetchSaleSources({sources: [source]}, {now, fetchImpl: fetchRows([event])});
 const snapshot = buildSnapshot({saleCalendar: result.calendar}, {now});
 assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
 snapshot.rolling14DayJourney[0].countdownSeconds++;
 assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'FAIL');
});

test('scheduled source discovers a later campaign on the same official listing and reaches the snapshot', async () => {
 let calls = 0;
 const first = await fetchSaleSources({sources: [source]}, {now, fetchImpl: async (url, options) => {
  calls++; assert.equal(url, source.url); assert.equal(options.redirect, 'manual'); return response([event]);
 }});
 assert.equal(calls, 1); assert.equal(first.status, 'READY_OFFLINE');
 const jobs = {'sale-source': {status: 'READY_OFFLINE'}};
 const merged = mergeSnapshotFeeds({}, undefined, {'sale-source': first.calendar}, jobs, {now});
 const snapshot = buildSnapshot(merged, {now});
 assert.deepEqual(snapshot.studio.slots, [{start: new Date(event.startDate).toISOString(),
  end: new Date(event.endDate).toISOString(), platform: source.platform, label: event.name,
  source_url: source.url, verified_at: new Date(now).toISOString()}]);
 assert.equal(snapshot.rolling14DayJourney[0].verified, true);
 const current = currentSnapshot(snapshot, {now: Date.parse('2026-11-10T23:00:00+07:00')});
 assert.equal(current.rolling14DayJourney.length, 14);
 assert.equal(current.rolling14DayJourney[0].action, 'ADD_TO_CART');
 assert.equal(current.rolling14DayJourney[0].countdownSeconds, 3600);
 assert.equal(validateSnapshot(current, schema, {now: Date.parse('2026-11-10T23:00:00+07:00')}).status, 'PASS');
 const nextNow = Date.parse('2026-12-10T23:00:00+07:00');
 const next = await fetchSaleSources({sources: [source], previous: first.calendar}, {now: nextNow, fetchImpl: fetchRows([
  {...event, name: 'Sale 12.12', startDate: '2026-12-12T00:00:00+07:00', endDate: '2026-12-13T00:00:00+07:00'}
 ])});
 assert.equal(next.status, 'READY_OFFLINE');
 assert.equal(next.calendar.studio.events.length, 1);
 assert.equal(next.calendar.studio.events[0].title, 'Sale 12.12');
 assert.equal(next.calendar.studio.rolling14DayJourney.length, 14);
 // Timeline and slots carry source provenance; all customer actions remain link-free.
 const {week_timeline: timeline, studio, ...rest} = buildSnapshot({saleCalendar: next.calendar}, {now: nextNow});
 assert.equal(studio.slots[0].source_url, source.url);
 assert.ok(!JSON.stringify(rest).includes('https://'));
});

const slotFixture = JSON.parse(await readFile(new URL('./fixtures/V2-338/slots.json', import.meta.url), 'utf8'));
const slotNow = Date.parse(slotFixture.observed_at);
const slotSnapshot = (input = slotFixture, clock = slotNow) => buildSnapshot({
 saleCalendar: buildSaleCalendar({...input, fixtureOnly: true}, {now: slotNow})
}, {now: clock, allowFixtures: true});

test('studio.slots: nguồn sàn nêu giờ -> giữ đủ sáu trường và qua schema', () => {
 const snapshot = slotSnapshot(), notice = slotFixture.notices[0];
 assert.deepEqual(snapshot.studio.slots, [{start: new Date(notice.start).toISOString(), end: new Date(notice.end).toISOString(),
  platform: 'shopee', label: 'Mốc giờ 11.11', source_url: notice.source_url, verified_at: new Date(notice.verified_at).toISOString()}]);
 assert.equal(validateSnapshot(snapshot, schema, {now: slotNow, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(currentSnapshot(snapshot, {now: slotNow}).studio.slots, [], 'fixture never reaches customers');
});

test('studio.slots: thiếu bằng chứng, giờ hoặc nguồn đúng sàn -> loại slot', () => {
 for (const mutate of [
  input => { input.notices = []; },
  ...['source_url', 'start', 'end', 'verified_at'].map(key => input => { delete input.notices[0][key]; }),
  input => { input.notices[0].datePrecision = 'day'; },
  input => { input.notices[0].start = '2026/11/11'; },
  input => { input.notices[0].source_url = 'https://accesstrade.vn/sale'; input.notices[0].source_type = 'accesstrade'; },
  ...['https://shopee.vn.evil.test/sale', 'https://tiki.vn/sale', 'http://shopee.vn/sale',
   'https://user@shopee.vn/sale', 'https://shopee.vn/sale#hour'].map(url => input => { input.notices[0].source_url = url; }),
  input => { input.notices[0].verified_at = '2026-11-11T00:00:01+07:00'; }
 ]) {
  const input = structuredClone(slotFixture); mutate(input);
  assert.deepEqual(slotSnapshot(input).studio.slots, []);
 }
});

test('studio.slots: sát hạn và đúng hạn -> còn trước hạn, rơi khi hết hạn ở build và lúc đọc', () => {
 const input = structuredClone(slotFixture), end = Date.parse(input.notices[0].end);
 delete input.source; delete input.observed_at;
 const calendar = buildSaleCalendar(input, {now: slotNow});
 const before = buildSnapshot({saleCalendar: calendar}, {now: end - 1});
 assert.equal(before.studio.slots[0].end, new Date(end).toISOString());
 assert.deepEqual(buildSnapshot({saleCalendar: calendar}, {now: end}).studio.slots, []);
 assert.deepEqual(currentSnapshot(before, {now: end - 1}).studio.slots, before.studio.slots);
 const current = currentSnapshot(before, {now: end});
 assert.deepEqual(current.studio.slots, []);
 assert.equal(validateSnapshot(current, schema, {now: end}).status, 'PASS');
});

test('studio.slots: mọi sàn chính thức và nhãn có dấu -> giữ đúng nguồn và nhãn', () => {
 for (const [platform, host] of [['shopee', 'shopee.vn'], ['tiktokshop', 'shop.tiktok.com'], ['tiktokshop', 'tiktokshop.com'], ['lazada', 'pages.lazada.vn'], ['tiki', 'tiki.vn']]) {
  const input = structuredClone(slotFixture);
  input.events[0].platform = platform; input.notices[0].platform = platform;
  input.notices[0].source_url = `https://${host}/sale`;
  const snapshot = slotSnapshot(input);
  assert.equal(snapshot.studio.slots[0].platform, platform);
  assert.equal(snapshot.studio.slots[0].source_url, input.notices[0].source_url);
  assert.equal(snapshot.studio.slots[0].label, input.events[0].title);
 }
});

test('studio.slots: mảng rỗng, trùng danh tính, nhiều bản ghi lỗi -> không tạo giờ và vẫn giữ bản hợp lệ', () => {
 assert.deepEqual(buildSnapshot({}, {now: slotNow}).studio.slots, []);
 const duplicate = structuredClone(slotFixture); duplicate.events.push({...duplicate.events[0]});
 assert.deepEqual(slotSnapshot(duplicate).studio.slots, []);
 const many = structuredClone(slotFixture);
 for (let i = 0; i < 200; i++) many.events.push({...many.events[0], id: 'missing-' + i, event: 'Thiếu nguồn ' + i});
 assert.deepEqual(slotSnapshot(many).studio.slots, slotSnapshot().studio.slots);
 many.events.shift();
 assert.deepEqual(slotSnapshot(many).studio.slots, []);
});

test('studio.slots: phá một trường trên đầu ra -> cổng schema và bằng chứng bắt lỗi', () => {
 const snapshot = slotSnapshot();
 for (const mutate of [
  ...['start', 'end', 'platform', 'label', 'source_url', 'verified_at'].map(key => slot => { delete slot[key]; }),
  slot => { slot.extra = true; }, slot => { slot.label = '<b>Sale</b>'; },
  slot => { slot.platform = 'other'; }, slot => { slot.start = 'invalid'; },
  slot => { slot.end = slot.start; }, slot => { slot.end = new Date(slotNow).toISOString(); },
  slot => { slot.source_url = 'https://shopee.vn.evil.test/sale'; },
  slot => { slot.verified_at = new Date(slotNow + 1).toISOString(); }
 ]) {
  const changed = structuredClone(snapshot); mutate(changed.studio.slots[0]);
  assert.equal(validateSnapshot(changed, schema, {now: slotNow, allowFixtures: true}).status, 'FAIL');
 }
});

test('missing, blocked, malformed and unsourced dates cannot create a countdown; failure retains accepted evidence', async () => {
 const first = await fetchSaleSources({sources: [source]}, {now, fetchImpl: fetchRows([event])});
 for (const rows of [[], [{...event, startDate: '2026-11-11'}], [{...event, endDate: null}], [{...event, fixtureOnly: true}]]) {
  const failed = await fetchSaleSources({sources: [source], previous: first.calendar}, {now, fetchImpl: fetchRows(rows)});
  assert.equal(failed.status, 'HELD');
  assert.deepEqual(failed.calendar, first.calendar);
 }
 let requests = 0;
 const invalid = await fetchSaleSources({sources: [{...source, url: 'https://untrusted.example/sale'}]}, {now, fetchImpl: async () => { requests++; }});
 assert.equal(requests, 0); assert.equal(invalid.status, 'HELD');
 for (const fetchImpl of [async () => new Response('captcha', {headers: {'content-type': 'text/html'}}), async () => new Response(null, {status: 302, headers: {location: source.url}}), async () => { throw Error('offline'); }]) {
  assert.equal((await fetchSaleSources({sources: [source]}, {now, fetchImpl})).calendar, null);
 }
 const missing = await fetchSaleSources({}, {now});
 assert.equal(missing.status, 'NEEDS_DATA');
 assert.ok(buildSnapshot({}, {now}).rolling14DayJourney.every(day => day.countdownSeconds === null));
 const cancelled = await fetchSaleSources({sources: [source], previous: first.calendar}, {now, fetchImpl: fetchRows([{...event, eventStatus: 'https://schema.org/EventCancelled'}])});
 assert.equal(cancelled.status, 'READY_OFFLINE');
 assert.equal(cancelled.calendar.studio.events.length, 0);
});

test('checked-in sources roll at five clocks without networking or invented midnight countdowns', async () => {
 const sources = JSON.parse(await readFile(new URL('../config/sale-calendar-sources.json', import.meta.url), 'utf8'));
 const input = JSON.parse(await readFile(new URL('../docs-argon/lazada-campaigns-0911.json', import.meta.url), 'utf8'));
 const first = importLazadaCampaigns(input, {now});
 for (const clock of ['2026-11-09T15:00:00', '2026-11-10T23:00:00', '2026-11-11T00:05:00', '2026-11-12T09:00:00', '2026-11-24T10:00:00']) {
  const at = Date.parse(clock + '+07:00');
  const result = await fetchSaleSources({sources}, {now: at, fetchImpl: () => { throw Error('NETWORK_FORBIDDEN'); }});
  assert.equal(result.status, 'READY_OFFLINE');
  assert.equal(validateSaleHonesty(result.calendar, {now: at}), true);
  assert.deepEqual(result.calendar.studio, refreshSaleCalendar(first, {now: at}).studio);
  const snapshot = buildSnapshot({saleCalendar: result.calendar}, {now: at});
  const journey = snapshot.rolling14DayJourney;
  assert.equal(journey.length, 14);
  assert.equal(journey[0].date, clock.slice(0, 10));
  assert.equal(journey.at(-1).date, new Date(Date.parse(clock.slice(0, 10)) + 13 * 86400000).toISOString().slice(0, 10));
  assert.ok(journey.every(day => day.countdownSeconds === null && day.verifiedExpiresAt === null));
  assert.ok(journey.every(day => day.timeSlots.length === 0), 'date-only source cannot claim a release hour');
  assert.ok(journey.every(day => day.eventIds.length || day.theme === 'Chọn món đáng tiền'));
  assert.ok(result.calendar.studio.events.every(row => row.datePrecision === 'day' && row.countdownSeconds === null));
  for (const day of journey) for (const id of day.eventIds) {
   const row = result.calendar.records.find(row => row.id === id);
   assert.equal(row.status, 'verified');
   assert.equal(row.evidence.source_url, 'https://adsense.lazada.vn/');
  }
  assert.equal(validateSnapshot(snapshot, schema, {now: at}).status, 'PASS');
  const current = currentSnapshot(snapshot, {now: at + 3600000});
  assert.ok(current.rolling14DayJourney.every(day => day.countdownSeconds === null));
  assert.deepEqual(current.rolling14DayJourney[0].eventIds, journey[0].eventIds);
  assert.equal(validateSnapshot(current, schema, {now: at + 3600000}).status, 'PASS');
  const {danangMenu, ...calendarSnapshot} = snapshot;
  assert.ok((danangMenu ?? []).every(item => item.source_url.startsWith('https://')));
  assert.ok(!JSON.stringify(calendarSnapshot).includes('https://'));
  assert.ok(!result.calendar.studio.events.some(row => /Recommend Bonus/.test(row.title)));
  if (clock.startsWith('2026-11-24')) assert.ok(!result.calendar.studio.events.some(row => /11[.]11/.test(row.title)));
 }
});

test('civil campaign dates never authorize WAIT_FOR_SALE; source failures retain dates and precision', async () => {
 const input = JSON.parse(await readFile(new URL('../docs-argon/lazada-campaigns-0911.json', import.meta.url), 'utf8'));
 const civil = structuredClone(input);
 civil.chien_dich = [{ten: 'Sale 11.11', tu: '2026-11-11', den: '2026-11-13'}];
 const calendar = importLazadaCampaigns(civil, {now});
 const record = {id: 'civil', platform: 'lazada', observedAt: new Date(now).toISOString(), observedPrice: 90000, listingPrice: 100000,
  product_url: 'https://lazada.vn/test', discountEvidence: {provider: 'ACCESSTRADE_DATAFEED', sourceUrl: 'https://lazada.vn/test',
   observedAt: new Date(now).toISOString(), observedPrice: 90000, listingPrice: 100000}};
 assert.notEqual(decide(record, {now, saleCalendar: calendar}).code, 'WAIT_FOR_SALE');
 const failed = await fetchSaleSources({sources: [{format: 'lazada_campaigns', file: 'bad.json'}], previous: calendar},
  {now: now + 3600000, readLocalImpl: async () => { throw Error('INVALID_JSON'); }});
 assert.equal(failed.status, 'HELD');
 assert.deepEqual(failed.calendar, refreshSaleCalendar(calendar, {now: now + 3600000}));
 for (const patch of [{fixtureOnly: true}, {verified: false}, {tu: '2026-02-30'}, {den: '2026-11-01'}]) {
  const bad = structuredClone(civil); Object.assign(bad.chien_dich[0], patch);
  assert.throws(() => importLazadaCampaigns(bad, {now}));
 }
 const future = {...civil, doc_luc: '2026-11-10'};
 assert.throws(() => importLazadaCampaigns(future, {now}));
 const forged = structuredClone(calendar); delete forged.records[0].datePrecision;
 assert.throws(() => validateSaleHonesty(forged, {now}), /EVIDENCE/);
 const fixture = await fetchSaleSources({sources: [{format: 'sale_calendar', file: 'fixture.json'}]},
  {now, readLocalImpl: async () => ({...calendar, studio: {...calendar.studio, publication: 'HELD_FIXTURE'}})});
 assert.equal(fixture.status, 'HELD');
});

test('a civil campaign does not hide a separately verified exact sale milestone', async () => {
 const input = JSON.parse(await readFile(new URL('../docs-argon/lazada-campaigns-0911.json', import.meta.url), 'utf8'));
 const civil = importLazadaCampaigns(input, {now});
 const result = await fetchSaleSources({sources: [source], previous: civil}, {now, fetchImpl: fetchRows([event])});
 assert.equal(result.calendar.studio.rolling14DayJourney[0].verifiedExpiresAt, new Date(event.startDate).toISOString());
 const snapshot = buildSnapshot({saleCalendar: result.calendar}, {now});
 assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
 assert.equal(currentSnapshot(snapshot, {now: now + 3600000}).rolling14DayJourney[0].countdownSeconds,
  Math.floor((Date.parse(event.startDate) - now - 3600000) / 1000));
 for (const [clock, action] of [['2026-11-09T15:00:00', 'SAVE_CODES'], ['2026-11-10T23:00:00', 'ADD_TO_CART'],
  ['2026-11-11T00:05:00', 'CHECK_PRICE'], ['2026-11-12T09:00:00', 'CHECK_PRICE'], ['2026-11-24T10:00:00', 'CHECK_PRICE']]) {
  const at = Date.parse(clock + '+07:00');
  const calendar = refreshSaleCalendar(result.calendar, {now: at});
  const journey = calendar.studio.rolling14DayJourney;
  assert.equal(journey[0].action, action, clock);
  assert.equal(journey.length, 14);
  assert.ok(journey[0].dateRanges.length, 'civil campaign information remains available');
  const projected = buildSnapshot({saleCalendar: calendar}, {now: at});
  const reading = currentSnapshot(projected, {now: at + 60000});
  assert.equal(reading.rolling14DayJourney[0].action, action, 'snapshot read keeps sourced preparation');
  assert.equal(validateSnapshot(reading, schema, {now: at + 60000}).status, 'PASS');
 }
});

test('overlapping local campaign and V2-236 sources retain one event and every evidence check', async () => {
 const input = JSON.parse(await readFile(new URL('../docs-argon/lazada-campaigns-0911.json', import.meta.url), 'utf8'));
 const civil = importLazadaCampaigns(input, {now});
 const accepted = (await fetchSaleSources({sources: [source], previous: civil}, {now, fetchImpl: fetchRows([event])})).calendar;
 const sources = [{format: 'lazada_campaigns', file: 'campaigns.json'}, {format: 'sale_calendar', file: 'calendar.json'}];
 const options = {now, readLocalImpl: async file => file === 'campaigns.json' ? input : accepted,
  fetchImpl: () => { throw Error('NETWORK_FORBIDDEN'); }};
 const result = await fetchSaleSources({sources, previous: accepted}, options);
 assert.equal(result.status, 'READY_OFFLINE');
 assert.equal(result.calendar.records.length, accepted.records.length);
 assert.equal(new Set(result.calendar.records.map(row => row.id)).size, accepted.records.length);
 assert.deepEqual(result.calendar.studio, accepted.studio);
 assert.equal(validateSaleHonesty(result.calendar, {now}), true);
 const projected = buildSnapshot({saleCalendar: result.calendar}, {now});
 assert.equal(validateSnapshot(projected, schema, {now}).status, 'PASS');
 assert.equal(projected.rolling14DayJourney[0].verifiedExpiresAt, new Date(event.startDate).toISOString());
 const reread = await fetchSaleSources({sources: [...sources, source], previous: accepted},
  {...options, fetchImpl: fetchRows([event])});
 assert.equal(reread.status, 'READY_OFFLINE');
 assert.deepEqual(reread.calendar.studio, accepted.studio);

 // A second valid envelope with conflicting source dates must still stop publication.
 const notices = accepted.records.map(row => ({...row.evidence}));
 notices[0].start = new Date(Date.parse(notices[0].start) + 86400000).toISOString();
 const conflict = buildSaleCalendar({events: accepted.records, notices}, {now});
 await assert.rejects(fetchSaleSources({sources}, {...options,
  readLocalImpl: async file => file === 'campaigns.json' ? input : conflict}), /SALE_SOURCE_GATE_HELD/);
 // Sources also cannot reuse an id for another title.
 const renamed = structuredClone(accepted);
 renamed.records[0].title += ' khác';
 renamed.studio.events.find(item => item.id === renamed.records[0].id).title = renamed.records[0].title;
 await assert.rejects(fetchSaleSources({sources}, {...options,
  readLocalImpl: async file => file === 'campaigns.json' ? input : renamed}), /SALE_SOURCE_ID_CONFLICT/);
});
