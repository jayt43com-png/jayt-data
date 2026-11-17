import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {classifyEvent, filterLiveEvents, summarizeEvents, auditEventFreshness} from '../scripts/danang-event-freshness.mjs';

const now = '2026-11-18T00:00:00+07:00';
const row = (extra = {}) => ({id: 'fixture-event', title: 'Lễ hội Đà Nẵng', source: 'fixture', observed_at: '2026-11-17T10:00:00Z', start_date: '2026-11-18', end_date: '2026-11-19', ...extra});

test('phân loại: ngày thật tương lai, hiện tại, quá khứ -> đủ bốn trạng thái', () => {
 for (const [event, status] of [[row({start_date: '2026-11-19'}), 'UPCOMING'], [row(), 'ONGOING'],
  [row({start_date: '2026-11-16', end_date: '2026-11-17'}), 'ENDED'], [row({start_date: undefined}), 'NO_DATE']]) {
  assert.equal(classifyEvent(event, now).status, status);
 }
});

test('ngày thật: thiếu ngày, ngày sai, khoảng đảo -> NO_DATE kèm lý do, không mượn hạn làm mới', () => {
 for (const [event, reason] of [[null, 'START_DATE_MISSING_OR_INVALID'],
  [row({start_date: null}), 'START_DATE_MISSING_OR_INVALID'],
  [row({start_date: '2026-02-30'}), 'START_DATE_MISSING_OR_INVALID'],
  [row({start_date: '18/11/2026'}), 'START_DATE_MISSING_OR_INVALID'],
  [row({end_date: undefined, refresh_by: '2026-11-20', expires_at: '2026-11-20'}), 'END_DATE_MISSING_OR_INVALID'],
  [row({end_date: '2026-11-31'}), 'END_DATE_MISSING_OR_INVALID'],
  [row({end_date: '2026-11-17'}), 'END_BEFORE_START']]) {
  assert.deepEqual(classifyEvent(event, now), {status: 'NO_DATE', reason});
  assert.deepEqual(filterLiveEvents([event], now), []);
 }
});

test('ranh giới Việt Nam: ngày kết thúc bằng hôm nay -> giữ đến hết ngày, sang ngày mới -> ENDED', () => {
 const event = row({end_date: '2026-11-18'});
 assert.deepEqual(filterLiveEvents([event], '2026-11-18T16:59:59.999Z'), [event]);
 assert.deepEqual(filterLiveEvents([event], '2026-11-18T17:00:00.000Z'), []);
 assert.equal(classifyEvent(event, '2026-11-17T17:00:00Z').status, 'ONGOING');
 assert.equal(classifyEvent(event, '2026-11-17T16:59:59.999Z').status, 'UPCOMING');
});

test('venue-events: giờ có múi giờ -> ngày Việt Nam, không suy ngày thiếu', () => {
 const event = row({start_date: undefined, end_date: undefined, starts_at: '2026-11-17T18:00:00Z', ends_at: '2026-11-18T01:30:00+07:00'});
 assert.equal(classifyEvent(event, now).status, 'ONGOING');
 assert.equal(classifyEvent({...event, ends_at: undefined}, now).status, 'NO_DATE');
 assert.equal(classifyEvent({...event, starts_at: '2026-02-30T00:00:00Z'}, now).status, 'NO_DATE');
 assert.equal(classifyEvent({...event, starts_at: '2026-11-18T01:00:00'}, now).status, 'NO_DATE');
 assert.equal(classifyEvent({...event, start_date: 'bad'}, now).status, 'NO_DATE');
 assert.equal(classifyEvent({...event, starts_at: '2026-11-18', ends_at: '2026-11-18'}, now).status, 'ONGOING');
});

test('lọc: chỉ giữ UPCOMING và ONGOING -> giữ nguyên đối tượng, thứ tự, khóa trùng và đầu vào', () => {
 const future = row({start_date: '2026-11-19'}), live = row(), ended = row({start_date: '2026-11-16', end_date: '2026-11-17'});
 const events = [ended, future, null, live, future], before = structuredClone(events);
 assert.deepEqual(filterLiveEvents(events, now), [future, live, future]);
 assert.equal(filterLiveEvents(events, now)[0], future);
 assert.deepEqual(events, before);
 assert.deepEqual(filterLiveEvents([], now), []);
});

test('báo cáo: đếm từng loại -> tổng khớp đầu vào, chỉ liệt kê ENDED/NO_DATE kèm lý do', () => {
 const events = [row(), row({start_date: '2026-11-19'}), row({start_date: '2026-11-16', end_date: '2026-11-17'}), row({end_date: null})];
 const report = summarizeEvents(events, now);
 assert.deepEqual(report.counts, {UPCOMING: 1, ONGOING: 1, ENDED: 1, NO_DATE: 1});
 assert.equal(Object.values(report.counts).reduce((sum, n) => sum + n), events.length);
 assert.deepEqual(report.excluded.map(({status, reason}) => ({status, reason})), [
  {status: 'ENDED', reason: 'END_DATE_BEFORE_TODAY_VN'}, {status: 'NO_DATE', reason: 'END_DATE_MISSING_OR_INVALID'}]);
 assert.equal(report.today, '2026-11-18');
 assert.deepEqual(summarizeEvents([], now).counts, {UPCOMING: 0, ONGOING: 0, ENDED: 0, NO_DATE: 0});
});

test('biên tải: nhiều hàng lỗi và hàng hợp lệ cuối -> không bỏ hàng cuối, đếm đủ lỗi', () => {
 const invalid = Array.from({length: 2000}, () => row({start_date: undefined})), live = row();
 assert.deepEqual(filterLiveEvents([...invalid, live], now), [live]);
 assert.deepEqual(filterLiveEvents(invalid, now), []);
 assert.equal(summarizeEvents(invalid, now).counts.NO_DATE, invalid.length);
});

test('đầu vào: mảng sai kiểu hoặc giờ kiểm sai -> báo lỗi thay vì trả kệ rỗng', () => {
 for (const events of [null, {}, 'events']) {
  assert.throws(() => filterLiveEvents(events, now), /EVENTS_INPUT_INVALID/);
  assert.throws(() => summarizeEvents(events, now), /EVENTS_INPUT_INVALID/);
 }
 for (const invalidNow of ['bad', NaN, new Date(NaN)]) {
  assert.throws(() => filterLiveEvents([], invalidNow), /EVENT_NOW_INVALID/);
  assert.throws(() => summarizeEvents([], invalidNow), /EVENT_NOW_INVALID/);
 }
});

test('giờ kiểm: cùng thời điểm có múi giờ, Date hoặc số -> cùng ngày Việt Nam', () => {
 const event = row({end_date: '2026-11-18'});
 for (const value of [now, '2026-11-17T17:00:00Z', '2026-11-17T12:00:00-05:00', new Date(now), Date.parse(now)]) {
  assert.deepEqual(classifyEvent(event, value), {status: 'ONGOING', reason: null});
  assert.deepEqual(filterLiveEvents([event], value), [event]);
  assert.equal(summarizeEvents([event], value).today, '2026-11-18');
 }
});

test('giờ kiểm: thiếu múi giờ hoặc ngày không tồn tại -> báo lỗi kể cả mảng rỗng', () => {
 for (const value of ['2026-11-18T00:00:00', '2026-11-18', '2026-02-30T00:00:00Z', '2026-11-31T00:00:00+07:00']) {
  assert.throws(() => classifyEvent(row(), value), /EVENT_NOW_INVALID/);
  assert.throws(() => filterLiveEvents([], value), /EVENT_NOW_INVALID/);
  assert.throws(() => summarizeEvents([], value), /EVENT_NOW_INVALID/);
 }
});

test('CLI chỉ đọc: snapshot và venue-events thật -> báo cáo khớp hàm, không đổi dữ liệu', async () => {
 for (const input of ['state/site-snapshot.json', 'state/out/venue-events.json']) {
  const before = await readFile(input, 'utf8');
  const data = JSON.parse(before.replace(/^\uFEFF/, ''));
  const events = data.events ?? data.shelves.find(shelf => shelf.id === 'danang-events').items;
  const expected = summarizeEvents(events, now);
  assert.deepEqual(await auditEventFreshness({input, now}), expected);
  const result = spawnSync(process.execPath, ['scripts/danang-event-freshness.mjs', '--input', input, '--now', now], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), expected);
  assert.equal(await readFile(input, 'utf8'), before);
 }
});

test('CLI lỗi: tệp thiếu, tham số lạ hoặc thiếu giá trị -> thoát 1 kèm lý do', () => {
 for (const args of [['--input', 'tests/fixtures/missing-event-file.json'], ['--unknown', 'value'], ['--now'],
  ['--now', '2026-11-18T00:00:00'], ['--now', '2026-02-30T00:00:00Z']]) {
  const result = spawnSync(process.execPath, ['scripts/danang-event-freshness.mjs', ...args], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.notEqual(result.stderr.trim(), '');
  assert.equal(result.stdout, '');
 }
});
