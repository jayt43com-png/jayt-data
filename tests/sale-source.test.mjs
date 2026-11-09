import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchSaleSources} from '../scripts/sale-source-job.mjs';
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

test('scheduled source discovers a later campaign on the same official listing and reaches the snapshot', async () => {
 let calls = 0;
 const first = await fetchSaleSources({sources: [source]}, {now, fetchImpl: async (url, options) => {
  calls++; assert.equal(url, source.url); assert.equal(options.redirect, 'manual'); return response([event]);
 }});
 assert.equal(calls, 1); assert.equal(first.status, 'READY_OFFLINE');
 const jobs = {'sale-source': {status: 'READY_OFFLINE'}};
 const merged = mergeSnapshotFeeds({}, undefined, {'sale-source': first.calendar}, jobs, {now});
 const snapshot = buildSnapshot(merged, {now});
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
 assert.ok(!JSON.stringify(buildSnapshot({saleCalendar: next.calendar}, {now: nextNow})).includes('https://'));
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
