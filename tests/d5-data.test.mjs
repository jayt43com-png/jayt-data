import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {collectMarketplaceCoupons} from '../scripts/marketplace-coupon-job.mjs';
import {collectD5Data, runD5DataJob} from '../scripts/d5-data-job.mjs';
import {projectDanangVenues} from '../lib/danang-venues.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-07T10:00:00Z');
const coupon = (input = fixture, options = {}) => collectMarketplaceCoupons(input, {job: 'coupon-tiktokshop', now, ...options});
function patched(patch, feedPatch = {}) {
 const input = structuredClone(fixture);
 input.accessTrade = {...input.accessTrade, data: [{...input.accessTrade.data[0], ...patch}], ...feedPatch};
 delete input.lazAffiliateCsv;
 return input;
}
function venue({open = '17:00', close = '22:00', next = false, days = [0, 1, 2, 3, 4, 5, 6]} = {}, at = now) {
 const input = structuredClone(fixture.venues);
 input.venues[0].hours.intervals = [{open, close, closes_next_day: next, days}];
 return projectDanangVenues(input, {now: at}).venues[0];
}

test('approved Lazada dry-run covers marketplaces and freeship without publishing fixtures', () => {
 const result = collectD5Data(fixture, {now});
 assert.equal(result.opc.status, 'READY_OFFLINE');
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(result.writes, 0);
 assert.equal(result.opc.honestyGate, 'PASS');
 assert.equal(result.opc.affiliateGate, 'PASS');
 assert.equal(result.opc.redirectVerification, 'NOT_CHECKED_OFFLINE');
 for (const job of result.coupons) {
  assert.ok(job.records.length > 0, job.job);
  assert.equal(job.publication, 'HELD_FIXTURE');
  for (const record of job.records) {
   assert.ok(sourceTime(record.expires_at) > now);
   assert.ok(sourceTime(record.stop_display_at) <= now + 48 * 3600000);
   assert.equal(record.expiry_known, true);
   assert.equal(record.publicLinks.source, record.affiliate_url);
   assert.equal(record.affiliateVerification, 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED');
  }
 }
 assert.deepEqual(result.coupons[0].held.map(row => row.reason), []);
 assert.deepEqual(result.coupons.map(job => job.records.length), [2, 3, 2]);
 assert.equal(result.coupons[0].records.find(row => row.provider === 'LAZAFFILIATE').affiliateEvidence.memberId, permissions.channels.lazaffiliate.memberId);
 const codes = result.coupons[1].records.map(row => row.code);
 assert.ok(codes.includes('TESTONLY_GOOD'));
 assert.ok(!codes.includes('TESTONLY_BAD'));
 assert.equal(result.coupons[1].held.filter(row => row.reason === 'BENEFIT_INVALID').length, 2);
 assert.ok(result.coupons[2].records.every(row => row.kind === 'FREESHIP'));
 assert.ok(result.coupons[2].records.some(row => row.merchant === 'tiktokshop'));
 assert.ok(result.venues.venues[0].name.includes('Quán'));
});

test('each invalid code is held independently without discarding valid neighbours', () => {
 for (const [patch, reason] of [
  [{discount_percentage: 101}, 'BENEFIT_INVALID'], [{discount_value: -1}, 'BENEFIT_INVALID'],
  [{discount_value: 10.5}, 'BENEFIT_INVALID'], [{minimum_spend: '10K'}, 'BENEFIT_INVALID'],
  [{max_value: 1000}, 'BENEFIT_INVALID'], [{discount_value: 1000000001}, 'BENEFIT_INVALID'],
  [{discount_percentage: 'Infinity'}, 'BENEFIT_INVALID'],
  [{start_time: '2026/11/08 00:00'}, 'NOT_STARTED'],
  [{start_time: '2026/11/09 00:00'}, 'TIME_WINDOW_INVALID'],
  [{end_time: '2026/11/07 17:00'}, 'EXPIRED'], [{end_time: '2042/01/01 00:00'}, 'SUSPICIOUS_EXPIRY'],
  [{end_time: '2026/11/31 00:00'}, 'TIME_WINDOW_INVALID'], [{end_time: ''}, 'TIME_WINDOW_INVALID'],
  [{end_time: '2026-11-08T10:00:00'}, 'TIME_WINDOW_INVALID'],
  [{coupons: []}, 'CODE_INVALID'], [{coupons: [{coupon_code: 'BAD CODE'}]}, 'CODE_INVALID'],
  [{campaign_id: permissions.channels.shopee.campaignId}, 'CAMPAIGN_MISMATCH'],
  [{status: 0}, 'PROVIDER_STATUS_NOT_ACTIVE'], [{time_left: 'Đã hết hạn'}, 'PROVIDER_STATUS_NOT_ACTIVE'],
  [{observed_at: '2026-11-05T10:00:00Z'}, 'SOURCE_STALE_OR_FUTURE'],
  [{observed_at: '2026-11-07T10:00:01Z'}, 'SOURCE_STALE_OR_FUTURE'],
  [{name: 'Mã thực phẩm chức năng'}, 'EXCLUDED_OFFER']
 ]) {
  const input = patched(patch);
  input.accessTrade.data.push(structuredClone(fixture.accessTrade.data[0]));
  const result = coupon(input);
  assert.equal(result.records.length, 1, JSON.stringify(patch));
  assert.equal(result.held[0].reason, reason, JSON.stringify(patch));
 }
});

test('discount above the minimum spend remains valid for a larger order', () => {
 const result = coupon(patched({discount_value: 150000, minimum_spend: 100000}));
 assert.equal(result.records.length, 1);
 assert.deepEqual(result.held, []);
 assert.equal(result.records[0].discount_value, 150000);
 assert.equal(result.records[0].minimum_spend, 100000);
});

test('all affiliate ownership/destination checks include public source links', () => {
 const base = fixture.accessTrade.data[0];
 for (const aff_link of [base.link, 'https://example.invalid/redirect', base.aff_link.replace(permissions.publisherId, '123'),
  base.aff_link.replace(permissions.channels.tiktokshop.campaignId, permissions.channels.shopee.campaignId),
  base.aff_link.replace(encodeURIComponent(base.link), encodeURIComponent('https://tiktok.com/other')), base.aff_link + '&url=' + encodeURIComponent(base.link)]) {
  assert.equal(coupon(patched({aff_link})).records.length, 0);
 }
 const csv = fixture.lazAffiliateCsv.replace(',262501305,', ',123,');
 assert.equal(collectMarketplaceCoupons({lazAffiliateCsv: csv}, {job: 'coupon-lazada', now}).held[0].reason, 'AFFILIATE_OWNERSHIP_UNVERIFIED');
});

test('coupon snapshots require actual coupon endpoint; product feeds never imply voucher availability', () => {
 for (const endpoint of [undefined, 'https://api.accesstrade.vn/v1/tiktokshop_product_feeds',
  fixture.accessTrade.endpoint.replace('false', 'true'), 'https://example.invalid/v1/offers_informations/coupon?is_next_day_coupon=false']) {
  assert.equal(coupon(patched({}, {endpoint})).held[0].reason, 'COUPON_ENDPOINT_REQUIRED');
 }
 for (const observed_at of ['2026-11-05T10:00:00Z', '2026-11-07T10:00:01Z', 'not-a-date']) {
  assert.equal(coupon(patched({}, {observed_at})).held[0].reason, 'SOURCE_STALE_OR_FUTURE');
 }
 assert.throws(() => coupon({accessTrade: {success: false, data: []}}), /COUPON_FEED_INVALID/);
 assert.throws(() => coupon(fixture, {job: 'coupon-other'}), /COUPON_ARGUMENT_INVALID/);
});

test('approved Lazada accepts AT and an explicitly disabled flag still holds it', () => {
 const input = patched(fixture.accessTrade.data.find(row => row.merchant === 'lazada'));
 assert.equal(coupon(input, {job: 'coupon-lazada', config: {...permissions, lazada_at_approved: false, channels: {...permissions.channels, lazada: {...permissions.channels.lazada, campaign: 'PENDING_APPROVAL', publication: 'HELD'}}}}).records.length, 0);
 assert.equal(coupon(input, {job: 'coupon-lazada'}).records.length, 1);
 const result = coupon(input, {job: 'coupon-lazada', config: {...permissions, lazada_at_approved: true}});
 assert.equal(result.records.length, 1);
 assert.equal(result.affiliateGate.status, 'PASS');
 assert.equal(permissions.lazada_at_approved, true);
});

test('deduplication does not hide a later valid code after an invalid duplicate', () => {
 const input = patched({discount_percentage: 101});
 input.accessTrade.data.push(fixture.accessTrade.data[0], fixture.accessTrade.data[0]);
 const result = coupon(input);
 assert.equal(result.records.length, 1);
 assert.deepEqual(result.held.map(row => row.reason), ['BENEFIT_INVALID', 'DUPLICATE_CODE']);
});

test('real source expiry is preserved independently of the 48 hour freshness cutoff', () => {
 const input = patched({end_time: '2026/11/15 23:59'});
 const record = coupon(input).records[0];
 assert.equal(record.expires_at, '2026-11-15T16:59:00.000Z');
 assert.equal(record.stop_display_at, '2026-11-09T10:00:00.000Z');
 assert.equal(coupon(input, {now: now + 48 * 3600000}).records.length, 0);
 const withoutFixture = patched({}, {fixtureOnly: false});
 assert.equal(coupon(withoutFixture).publication, 'HELD_REDIRECT_NOT_CHECKED');
});

test('real-shaped numeric IDs and zero provider discount placeholders preserve sourced title benefits', () => {
 const result = coupon(patched({id: 123, name: 'Giảm 30K mã mẫu', discount_value: 0, discount_percentage: 0}));
 assert.equal(result.records.length, 1);
 assert.equal(result.records[0].discount_value, 30000);
 assert.ok(result.records[0].id.includes(':123:'));
 assert.equal(coupon(patched({name: 'Giảm 120% mã mẫu', discount_percentage: 0})).held[0].reason, 'BENEFIT_INVALID');
});

test('per-person menu prices require source, amount, portion unit and a current review window', () => {
 const projected = projectDanangVenues(fixture.venues, {now});
 const price = projected.venues[0].dishes[0].price_per_person;
 assert.equal(price.min, fixture.venues.venues[0].dishes[0].price_per_person.min);
 assert.equal(price.source_url, 'https://example.invalid/fixture-only-menu');
 for (const patch of [{source_url: ''}, {observed_at: '2026-11-07T10:00:01Z'}, {expires_at: '2026-11-07T10:00:00Z'},
  {observed_at: '2026-01-01T00:00:00Z'}, {unit: 'dish'}, {currency: 'USD'}, {min: 0}, {min: 45001}, {max: null}]) {
  const input = structuredClone(fixture.venues);
  Object.assign(input.venues[0].dishes[0].price_per_person, patch);
  const result = projectDanangVenues(input, {now}).venues[0];
  assert.equal(result.dishes[0].price_per_person, null, JSON.stringify(patch));
  assert.equal(result.dishes[0].priceLabel, 'chưa có');
  assert.equal(result.hoursState, 'AVAILABLE');
 }
});

test('openLate is strictly after 21h; openNight strictly after 23h; close time remains sourced', () => {
 assert.equal(venue({close: '21:00'}).openLate, false);
 assert.equal(venue({close: '21:01'}).openLate, true);
 assert.equal(venue({close: '23:00'}).openNight, false);
 assert.equal(venue({close: '23:01'}).openNight, true);
 assert.equal(venue({close: '22:00'}).closeTime, '22:00');
 assert.equal(venue({open: '00:00', close: '04:00'}).openLate, false);
 assert.equal(venue({days: [0]}).openLate, false); // snapshot is Saturday, not Sunday
 const input = structuredClone(fixture.venues);
 input.venues[0].hours.intervals.push({days: [0, 1, 2, 3, 4, 5, 6], open: '11:00', close: '14:00', closes_next_day: false});
 const split = projectDanangVenues(input, {now}).venues[0];
 assert.equal(split.openLate, true);
 assert.equal(split.closeTime, '02:00');
});

test('overnight schedule uses Vietnamese days, including the previous Saturday on Sunday', () => {
 const hours = {open: '18:00', close: '02:00', next: true, days: [6]};
 let result = venue(hours, Date.parse('2026-11-07T18:00:00Z')); // Sunday 01:00 VN
 assert.equal(result.hours.isOpen, true);
 assert.equal(result.hours.closesAt, '2026-11-07T19:00:00.000Z');
 assert.equal(result.closeTime, '02:00');
 assert.equal(venue(hours, Date.parse('2026-11-07T19:00:00Z')).hours.isOpen, false);
 assert.equal(venue(hours, Date.parse('2026-11-07T10:00:00Z')).hours.isOpen, false);
 assert.equal(venue(hours, Date.parse('2026-11-07T11:00:00Z')).hours.isOpen, true);
 const allDay = venue({open: '00:00', close: '00:00', next: true});
 assert.equal(allDay.hours.isOpen, true);
 assert.equal(allDay.openNight, true);
});

test('bad or expired hours hide only hours; explicitly closed venues hide both fields', () => {
 for (const interval of [{open: '25:00'}, {close: '22:70'}, {days: [7]}, {days: []}, {open: '02:00', close: '01:00', closes_next_day: false}, {closes_next_day: undefined}]) {
  const input = structuredClone(fixture.venues);
  Object.assign(input.venues[0].hours.intervals[0], interval);
  const result = projectDanangVenues(input, {now}).venues[0];
  assert.equal(result.hours, null, JSON.stringify(interval));
  assert.equal(result.openLate, null);
  assert.equal(result.dishes[0].priceState, 'AVAILABLE');
 }
 const expired = structuredClone(fixture.venues);
 expired.venues[0].hours.expires_at = '2026-11-07T10:00:00Z';
 assert.equal(projectDanangVenues(expired, {now}).venues[0].hours, null);
 expired.venues[0].closed = true;
 const closed = projectDanangVenues(expired, {now}).venues[0];
 assert.equal(closed.dishes[0].price_per_person, null);
 assert.equal(closed.hoursReason, 'VENUE_CLOSED');
});

test('strict date parsing rejects impossible civil/ISO dates and host timezone guesses', () => {
 for (const date of ['2026/02/30 12:00', '2026-02-30T12:00:00Z', '2026/11/07 24:00', '2026-11-07T10:00:00+14:01', '2026-11-07T10:00:00']) assert.ok(Number.isNaN(sourceTime(date)), date);
 assert.equal(sourceTime('2026/11/07 17:00'), now);
 assert.equal(sourceTime('2026-11-07T17:00:00+07:00'), now);
});

test('empty data is explicitly missing and never treated as current live coverage', async () => {
 const empty = collectD5Data({}, {now});
 assert.equal(empty.opc.status, 'NEEDS_DATA');
 assert.equal(empty.opc.result, 'DONE');
 assert.equal(empty.opc.scope, 'OFFLINE_DATA_CONTRACT');
 assert.equal(empty.opc.needsData.length, 5);
 for (const need of empty.opc.needsData) {
  assert.equal(need.status, 'NEEDS_DATA');
  assert.ok(need.owner && need.instruction);
  assert.ok(need.inputFiles.length && need.requiredFields.length);
 }
 assert.ok(empty.coupons.every(job => job.honestyGate.status === 'NO_DATA' && job.affiliateGate.status === 'NO_DATA'));
 assert.equal(empty.opc.honestyGate, 'NO_DATA');
 assert.equal(empty.opc.affiliateGate, 'NO_DATA');
 assert.ok(empty.opc.sources.every(source => source.status === 'MISSING' && source.label === 'chưa có'));
 const actual = await runD5DataJob({now});
 assert.equal(actual.opc.status, 'NEEDS_DATA');
 assert.equal(actual.venues.venues[0].dishes[0].price_per_person, null);
 assert.equal(actual.venues.venues[0].hours, null);
 assert.equal(actual.fixtureOnly, false);
});

test('partial menu coverage lists the exact missing dish without hiding valid prices or hours', () => {
 const input = structuredClone(fixture);
 input.venues.venues[0].dishes.push({id: 'missing-menu', name: 'Món mẫu chưa có nguồn', price_per_person: null});
 const result = collectD5Data(input, {now});
 assert.equal(result.opc.status, 'NEEDS_DATA');
 assert.equal(result.opc.sources.find(source => source.job === 'dn-menu-prices').status, 'PARTIAL');
 assert.equal(result.opc.needsData.length, 1);
 assert.deepEqual(result.opc.needsData[0].missingRecords, [{venue_id: input.venues.venues[0].id, dish_id: 'missing-menu', reason: 'MENU_SOURCE_MISSING_OR_EXPIRED'}]);
 assert.ok(result.venues.venues[0].dishes[0].price_per_person);
 assert.equal(result.venues.venues[0].dishes[1].price_per_person, null);
 assert.equal(result.venues.venues[0].hoursState, 'AVAILABLE');
 assert.equal(result.opc.affiliateGate, 'PASS');
});

test('OPC status persists DONE scope and actionable NEEDS_DATA independently of fixture validation', async () => {
 const dir = await mkdtemp('.tmp-d5-248-');
 try {
  const statusFile = join(dir, 'status.json');
  await runD5DataJob({statusFile, now});
  const status = JSON.parse(await readFile(statusFile, 'utf8'));
  assert.equal(status.result, 'DONE');
  assert.equal(status.status, 'NEEDS_DATA');
  assert.equal(status.writes, 0);
  assert.equal(status.publication, 'HELD_REDIRECT_NOT_CHECKED');
  assert.equal(status.redirectVerification, 'NOT_CHECKED_OFFLINE');
  const prices = status.needsData.find(need => need.job === 'dn-menu-prices');
  assert.deepEqual(prices.missingRecords, [{venue_id: 'mi-quang-1a', dish_id: 'mi-quang', reason: 'MENU_SOURCE_MISSING_OR_EXPIRED'}]);
  await runD5DataJob({inputFile: 'fixtures/d5-data.sample.json', statusFile, now});
  const sample = JSON.parse(await readFile(statusFile, 'utf8'));
  assert.equal(sample.status, 'READY_OFFLINE');
  assert.equal(sample.publication, 'HELD_FIXTURE');
  assert.deepEqual(sample.needsData, []);
  assert.ok(sample.assumptions.every(note => note.startsWith('GIẢ ĐỊNH:')));
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('CLI rejects Execute and unrecognized flags; dry-run reads the fixture without network', () => {
 const script = fileURLToPath(new URL('../scripts/marketplace-coupon-job.mjs', import.meta.url));
 for (const flags of [['--Execute'], ['--unknown'], ['--job'], ['--job', 'coupon-tiktokshop']]) {
  const result = spawnSync(process.execPath, [script, '--job', 'coupon-tiktokshop', ...flags], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'MARKETPLACE_COUPON_JOB_FAILED');
 }
 const dry = spawnSync(process.execPath, ['scripts/d5-data-job.mjs', '--dry-run', '--input', 'fixtures/d5-data.sample.json', '--now', '2026-11-07T10:00:00Z'], {encoding: 'utf8'});
 assert.equal(dry.status, 0, dry.stderr);
 assert.equal(JSON.parse(dry.stdout).publication, 'HELD_FIXTURE');
});
