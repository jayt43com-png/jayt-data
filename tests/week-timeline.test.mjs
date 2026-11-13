import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWeekTimeline, TIMELINE_KINDS, DAY} from '../lib/week-timeline.mjs';

const HOUR = 3600000;
const NOW = Date.parse('2026-11-10T10:00:00+07:00');
const iso = time => new Date(time).toISOString();

test('V2-325: week-timeline drops expired milestones and milestones past 7 days', () => {
 const input = {
  entertainment: {
   events: [
    {id: 'e1', title: 'Sự kiện quá giờ', starts_at: iso(NOW - HOUR), source_url: 'https://danang.gov.vn/e1', status: 'verified'},
    {id: 'e2', title: 'Sự kiện đúng hạn', starts_at: iso(NOW + 2 * HOUR), source_url: 'danang.gov.vn/e2', status: 'verified'},
    {id: 'e3', title: 'Sự kiện quá 7 ngày', starts_at: iso(NOW + 8 * DAY), source_url: 'https://danang.gov.vn/e3', status: 'verified'}
   ]
  }
 };
 const timeline = buildWeekTimeline(input, {now: NOW});
 assert.equal(timeline.length, 1);
 assert.equal(timeline[0].label, 'Sự kiện đúng hạn');
 assert.equal(timeline[0].source_ref, 'danang.gov.vn/e2');
 assert.equal(timeline[0].kind, 'event');
});

test('V2-325: mọi mốc có source_ref, mốc thiếu nguồn không vào', () => {
 const input = {
  entertainment: {
   events: [
    {id: 'e1', title: 'Có nguồn đầy đủ', starts_at: iso(NOW + HOUR), source_url: 'https://danang.gov.vn/e1', status: 'verified'},
    {id: 'e2', title: 'Thiếu nguồn null', starts_at: iso(NOW + 2 * HOUR), source_url: null, status: 'verified'},
    {id: 'e3', title: 'Thiếu nguồn chuỗi rỗng', starts_at: iso(NOW + 3 * HOUR), source_url: '   ', status: 'verified'}
   ]
  }
 };
 const timeline = buildWeekTimeline(input, {now: NOW});
 assert.equal(timeline.length, 1);
 assert.equal(timeline[0].label, 'Có nguồn đầy đủ');
 assert.ok(timeline.every(m => typeof m.source_ref === 'string' && m.source_ref.length > 0));
});

test('V2-325: đúng thứ tự thời gian tăng dần', () => {
 const input = {
  saleCalendar: {
   records: [
    {id: 's1', event: '11.11', title: 'Sale 11.11', start: iso(NOW + 5 * HOUR), evidence: {source_url: 'https://shopee.vn/sale'}, status: 'verified'}
   ]
  },
  entertainment: {
   events: [
    {id: 'e1', title: 'Sự kiện trưa', starts_at: iso(NOW + 2 * HOUR), source_url: 'https://danang.gov.vn/e1', status: 'verified'},
    {id: 'e2', title: 'Sự kiện tối', starts_at: iso(NOW + 9 * HOUR), source_url: 'danang.gov.vn/e2', status: 'verified'}
   ],
   films: [
    {id: 'f1', movie: 'Phim Chiều', showtimes: [iso(NOW + 4 * HOUR)], source_url: 'https://cgv.vn/f1', status: 'verified'}
   ]
  },
  payday: [
   {at: iso(NOW + 7 * HOUR), label: 'Ngày lương', source_ref: 'https://shopee.vn/payday'}
  ]
 };
 const timeline = buildWeekTimeline(input, {now: NOW});
 assert.equal(timeline.length, 5);
 for (let i = 1; i < timeline.length; i++) {
  assert.ok(Date.parse(timeline[i].at) >= Date.parse(timeline[i - 1].at), 'thời gian phải tăng dần');
 }
 assert.deepEqual(timeline.map(m => m.kind), ['event', 'movie', 'sale', 'payday', 'event']);
});

test('V2-325: kind không có dữ liệu thì vắng mặt (không mốc "tùy chọn")', () => {
 const onlySale = {
  saleCalendar: {
   records: [
    {id: 's1', event: '11.11', title: 'Sale 11.11', start: iso(NOW + HOUR), evidence: {source_url: 'https://shopee.vn/sale'}, status: 'verified'}
   ]
  }
 };
 const timeline = buildWeekTimeline(onlySale, {now: NOW});
 assert.equal(timeline.length, 1);
 assert.equal(timeline[0].kind, 'sale');
 assert.equal(timeline.some(m => m.kind === 'event'), false);
 assert.equal(timeline.some(m => m.kind === 'movie'), false);
 assert.equal(timeline.some(m => m.kind === 'payday'), false);

 assert.deepEqual(buildWeekTimeline({}, {now: NOW}), []);
});

test('V2-325: phân loại payday từ saleCalendar khi tên hoặc event có payday/ngày lương', () => {
 const input = {
  saleCalendar: {
   records: [
    {id: 's1', event: 'payday-2026-11', title: 'Ngày lương sàn', start: iso(NOW + HOUR), evidence: {source_url: 'https://shopee.vn/payday'}, status: 'verified'},
    {id: 's2', event: '11.11-2026', title: 'Mega Sale 11.11', start: iso(NOW + 2 * HOUR), evidence: {source_url: 'https://shopee.vn/1111'}, status: 'verified'}
   ]
  }
 };
 const timeline = buildWeekTimeline(input, {now: NOW});
 assert.equal(timeline.length, 2);
 assert.equal(timeline[0].kind, 'payday');
 assert.equal(timeline[1].kind, 'sale');
});

test('V2-325: phim có nhiều suất chiếu mở rộng các mốc hợp lệ', () => {
 const input = {
  entertainment: {
   films: [
    {id: 'f1', movie: 'Phim Hot', showtimes: [iso(NOW - HOUR), iso(NOW + HOUR), iso(NOW + 3 * HOUR), iso(NOW + 10 * DAY)], source_url: 'https://metiz.vn/f1', status: 'verified'}
   ]
  }
 };
 const timeline = buildWeekTimeline(input, {now: NOW});
 assert.equal(timeline.length, 2);
 assert.equal(timeline[0].at, iso(NOW + HOUR));
 assert.equal(timeline[1].at, iso(NOW + 3 * HOUR));
 assert.ok(timeline.every(m => m.kind === 'movie' && m.label === 'Phim Hot'));
});

test('V2-325: đồng hồ không hợp lệ ném lỗi TIMELINE_CLOCK_INVALID', () => {
 assert.throws(() => buildWeekTimeline({}, {now: NaN}), /TIMELINE_CLOCK_INVALID/);
 assert.throws(() => buildWeekTimeline({}, {now: 'invalid'}), /TIMELINE_CLOCK_INVALID/);
});

 test('nạp dự phòng: trường chính vắng mặt -> dùng dữ liệu thay thế', () => {
  const row = {at: iso(NOW + HOUR), name: 'Sự kiện', booking_url: 'https://example.test/event'};
  const result = buildWeekTimeline({events: [row]}, {now: NOW});
  assert.deepEqual(result, [{at: row.at, kind: 'event', label: row.name, source_ref: 'example.test/event'}]);
 });

 test('nạp dự phòng: thiếu nguồn -> không tạo mốc', () => {
  const row = {at: iso(NOW + HOUR), name: 'Sự kiện'};
  assert.deepEqual(buildWeekTimeline({events: [row]}, {now: NOW}), []);
 });

 test('nạp dự phòng: trùng mốc và đúng ranh giới -> chỉ giữ mốc hợp lệ', () => {
  const row = {at: iso(NOW + 7 * DAY), name: 'Sự kiện', source_ref: 'fixture'};
  const result = buildWeekTimeline({events: [row, row, {...row, at: iso(NOW)}, {...row, at: iso(NOW + 7 * DAY + 1)}]}, {now: NOW});
  assert.deepEqual(result, [{at: row.at, kind: 'event', label: row.name, source_ref: row.source_ref}]);
 });

 test('nạp dự phòng: nhiều mốc lỗi trước mốc hợp lệ -> vẫn giữ mốc hợp lệ', () => {
  const valid = {at: iso(NOW + HOUR), name: 'Sự kiện', source_ref: 'fixture'};
  const invalid = Array.from({length: 100}, () => ({...valid, source_ref: ''}));
  const result = buildWeekTimeline({events: [...invalid, valid]}, {now: NOW});
  const expected = [{at: valid.at, kind: 'event', label: valid.name, source_ref: valid.source_ref}];
  assert.deepEqual(result, expected);
  assert.throws(() => assert.deepEqual(buildWeekTimeline({events: [...invalid, {...valid, source_ref: ''}]}, {now: NOW}), expected), assert.AssertionError);
 });
