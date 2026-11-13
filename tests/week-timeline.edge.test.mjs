import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWeekTimeline, DAY} from '../lib/week-timeline.mjs';

const now = Date.parse('2026-11-10T03:00:00Z');
const iso = offset => new Date(now + offset).toISOString();
const row = (offset, label = 'Sự kiện') => ({at: iso(offset), kind: 'event', label, source_ref: 'https://example.org/event'});
const build = input => buildWeekTimeline(input, {now});

test('cửa sổ: ranh giới hiện tại và bảy ngày -> chỉ nhận mốc tương lai đến hết hạn', () => {
 const result = build({week_timeline: [row(0), row(1), row(7 * DAY), row(7 * DAY + 1)]});
 assert.deepEqual(result.map(item => item.at), [iso(1), iso(7 * DAY)]);
});

test('dự phòng: các tên trường thay thế -> giữ giá trị và nguồn', () => {
 const result = build({saleCalendar: {events: [{starts_at: iso(1000), label: 'Giảm giá', source_ref: 'https://example.org/sale'}]},
  events: [{start: iso(2000), name: 'Đà Nẵng', booking_url: 'https://example.org/booking'}],
  movies: [{at: iso(3000), name: 'Phim', destination_url: 'https://example.org/film'}]});
 assert.deepEqual(result.map(({kind, label, source_ref}) => ({kind, label, source_ref})), [
  {kind: 'sale', label: 'Giảm giá', source_ref: 'example.org/sale'},
  {kind: 'event', label: 'Đà Nẵng', source_ref: 'example.org/booking'},
  {kind: 'movie', label: 'Phim', source_ref: 'example.org/film'}
 ]);
});

test('dự phòng: mảng ưu tiên rỗng -> không dùng mảng cấp sau', () => {
 assert.deepEqual(build({saleCalendar: {records: [], events: [{start: iso(1), title: 'Sale', source_url: 'example.org'}]},
  entertainment: {events: []}, events: [{start: iso(1), title: 'Khác', source_url: 'example.org'}]}), []);
});

test('kiểm dữ liệu: thiếu nguồn, nhãn, loại hoặc thời gian -> loại mốc', () => {
 const valid = row(1);
 const result = build({week_timeline: [valid, {...valid, source_ref: ''}, {...valid, label: ''},
  {...valid, kind: 'unknown'}, {...valid, at: 'invalid'}, {...valid, label: '<script>'}]});
 assert.deepEqual(result, [{at: iso(1), kind: 'event', label: 'Sự kiện', source_ref: 'example.org/event'}]);
});

test('trùng lặp: cùng khóa sau chuẩn hóa -> giữ một, khác nguồn -> giữ riêng', () => {
 const first = row(1);
 const result = build({week_timeline: [first, {...first, source_ref: 'example.org/event'}, {...first, source_ref: 'example.org/other'}]});
 assert.deepEqual(result.map(item => item.source_ref), ['example.org/event', 'example.org/other']);
});

test('tải: nhiều mốc lỗi và bản thử -> vẫn giữ mốc hợp lệ theo chính sách fixture', () => {
 const events = Array.from({length: 200}, (_, i) => ({starts_at: iso(i + 1), title: 'Thiếu nguồn'}));
 events.push({starts_at: iso(500), title: 'Thật', source_url: 'example.org/real', status: 'verified'},
  {starts_at: iso(600), title: 'Thử', source_url: 'example.org/fixture', fixtureOnly: true},
  {starts_at: iso(700), title: 'Chưa duyệt', source_url: 'example.org/pending', status: 'pending'});
 assert.deepEqual(build({events}).map(item => item.label), ['Thật']);
 assert.deepEqual(buildWeekTimeline({events}, {now, allowFixtures: true}).map(item => item.label), ['Thật', 'Thử']);
});
