import test from 'node:test';
import assert from 'node:assert/strict';
import {eventDates, eventDateErrors} from '../lib/theme-combos.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const HOUR = 3600000;
test('eventDates: ngày theo lịch Việt Nam, nhiều ngày giữ đủ hai đầu', () => {
 assert.deepEqual(eventDates({starts_at: '2026-11-14T10:00:00+07:00', ends_at: '2026-11-15T22:00:00+07:00'}), {start_date: '2026-11-14', end_date: '2026-11-15'});
 assert.deepEqual(eventDates({starts_at: '2026-11-14T18:00:00Z'}), {start_date: '2026-11-15', end_date: '2026-11-15'});
 assert.deepEqual(eventDates({starts_at: '2026-11-14T10:00:00+07:00', ends_at: '2026-11-13T10:00:00+07:00'}), {start_date: '2026-11-14', end_date: '2026-11-14'});
});
test('eventDates: thiếu hoặc sai giờ bắt đầu -> không có trường (không bịa ngày)', () => {
 assert.deepEqual(eventDates({}), {}); assert.deepEqual(eventDates(null), {}); assert.deepEqual(eventDates({starts_at: 'hôm nay'}), {});
});
test('eventDateErrors: định dạng sai hoặc cuối < đầu -> EVENT_DATES_INVALID', () => {
 const ev = extra => [{id: 'danang-events', items: [{start_date: '2026-11-14', end_date: '2026-11-15', ...extra}]}];
 assert.deepEqual(eventDateErrors(ev({})), []);
 assert.deepEqual(eventDateErrors(ev({end_date: '2026-11-13'})), ['EVENT_DATES_INVALID']);
 assert.deepEqual(eventDateErrors(ev({start_date: '14/11/2026'})), ['EVENT_DATES_INVALID']);
 assert.deepEqual(eventDateErrors([{id: 'deals', items: [{start_date: 'x'}]}]), []);
});
test('build-snapshot: sự kiện có starts_at/ends_at -> thẻ có start_date/end_date, qua schema và cổng', async () => {
 const input = await snapshotSample();
 const event = input.entertainment.events[0];
 event.starts_at = new Date(now - HOUR).toISOString(); event.ends_at = new Date(now + 30 * HOUR).toISOString();
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const item = snapshot.shelves.find(s => s.id === 'danang-events').items[0];
 assert.ok(item.start_date && item.end_date && item.end_date >= item.start_date);
 assert.equal(item.event_date_label, 'Hôm nay');
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 item.end_date = '2000-01-01';
 assert.ok(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).errors.includes('EVENT_DATES_INVALID'));
});
test('build-snapshot: sự kiện không có cửa sổ thời gian -> vắng trường', async () => {
 const snapshot = buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
 const item = snapshot.shelves.find(s => s.id === 'danang-events').items[0];
 assert.equal(Object.hasOwn(item, 'start_date'), false);
 assert.equal(Object.hasOwn(item, 'event_date_label'), false);
});
test('nhãn sự kiện: ngày mai qua ranh giới Việt Nam -> Ngày mai', async () => {
 const input = await snapshotSample();
 const tomorrow = new Date((Math.floor((now + 7 * HOUR) / (24 * HOUR)) + 1) * 24 * HOUR - 7 * HOUR);
 input.entertainment.events[0].starts_at = tomorrow.toISOString();
 input.entertainment.events[0].ends_at = new Date(tomorrow.getTime() + HOUR).toISOString();
 const item = buildSnapshot(input, {now, allowFixtures: true}).shelves.find(s => s.id === 'danang-events').items[0];
 assert.equal(item.event_date_label, 'Ngày mai');
});
test('nhãn sự kiện: nhiều thẻ thiếu ngày -> không tạo nhãn', async () => {
 const input = await snapshotSample();
 input.entertainment.events.push({...input.entertainment.events[0], id: 'TESTONLY-event-2'});
 const items = buildSnapshot(input, {now, allowFixtures: true}).shelves.find(s => s.id === 'danang-events').items;
 assert.ok(items.length >= 2);
 assert.ok(items.every(item => !Object.hasOwn(item, 'event_date_label')));
});
