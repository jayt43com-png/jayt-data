import test from 'node:test';
import assert from 'node:assert/strict';
import {projectDanangVenues} from '../lib/danang-venues.mjs';

const now = Date.parse('2026-06-01T15:00:00Z'); // Monday, 22:00 in Da Nang
const evidence = {source: 'fixture', source_url: 'https://example.test/menu', observed_at: '2026-05-01T00:00:00Z', expires_at: '2026-07-01T00:00:00Z'};
const price = () => ({...evidence, currency: 'VND', unit: 'person', min: 50000, max: 80000});
const hours = () => ({...evidence, intervals: [{days: [1], open: '21:00', close: '01:00', closes_next_day: true}]});
const venue = () => ({id: 'quan', name: 'Quán Việt', dishes: [{id: 'bun', name: 'Bún', price_per_person: price()}], hours: hours()});
const run = (venues, at = now) => projectDanangVenues({fixtureOnly: true, venues}, {now: at});

test('giá: đủ nguồn và giá hợp lệ -> giữ đúng khoảng giá', () => {
 const result = run([venue()]);
 assert.equal(result.venues[0].dishes[0].price_per_person.min, 50000);
 assert.equal(result.venues[0].dishes[0].price_per_person.max, 80000);
 assert.equal(result.prices, 1);
 assert.equal(result.writes, 0);
});

test('giá: thiếu nguồn hoặc giá sai -> không công bố giá, giữ giờ', () => {
 for (const change of [p => delete p.source_url, p => {p.min = 0;}, p => {p.max = p.min - 1;}, p => {p.min = 1.5;}, p => {p.unit = 'dish';}]) {
  const item = venue(); change(item.dishes[0].price_per_person);
  const result = run([item]).venues[0];
  assert.equal(result.dishes[0].price_per_person, null);
  assert.equal(result.dishes[0].priceState, 'MISSING');
  assert.equal(result.hoursState, 'AVAILABLE');
 }
});

test('nguồn: đúng ranh giới hết hạn và 90 ngày -> không còn hiệu lực', () => {
 const item = venue();
 item.dishes[0].price_per_person.expires_at = new Date(now).toISOString();
 item.hours.observed_at = new Date(now - 90 * 86400000).toISOString();
 const result = run([item]).venues[0];
 assert.equal(result.dishes[0].priceReason, 'MENU_SOURCE_MISSING_OR_EXPIRED');
 assert.equal(result.hoursReason, 'HOURS_SOURCE_MISSING_OR_EXPIRED');
 item.dishes[0].price_per_person.expires_at = new Date(now + 1).toISOString();
 item.hours.observed_at = new Date(now - 90 * 86400000 + 1).toISOString();
 const valid = run([item]).venues[0];
 assert.equal(valid.dishes[0].priceState, 'AVAILABLE');
 assert.equal(valid.hoursState, 'AVAILABLE');
});

test('giờ: qua nửa đêm -> mở đến trước thời điểm đóng', () => {
 const item = venue();
 const before = run([item], Date.parse('2026-06-01T17:59:59.999Z')).venues[0].hours;
 const boundary = run([item], Date.parse('2026-06-01T18:00:00Z')).venues[0].hours;
 assert.equal(before.isOpen, true);
 assert.equal(before.closesAt, '2026-06-01T18:00:00.000Z');
 assert.equal(before.openLate, false); // Tuesday has no scheduled interval
 assert.equal(boundary.isOpen, false);
 assert.equal(boundary.closesAt, null);
});

test('giờ: mốc mở muộn và đóng sai -> tính đúng hoặc từ chối', () => {
 const item = venue();
 item.hours.intervals = [{days: [1], open: '20:00', close: '21:00', closes_next_day: false}];
 assert.equal(run([item]).venues[0].openLate, false);
 item.hours.intervals[0].close = '21:01';
 assert.equal(run([item]).venues[0].openLate, true);
 item.hours.intervals[0].close = '20:00';
 assert.equal(run([item]).venues[0].hoursReason, 'HOURS_INVALID');
 item.hours.intervals = [];
 assert.equal(run([item]).venues[0].hoursReason, 'HOURS_INVALID');
});

test('danh tính: trùng và thiếu tên -> giữ bản hợp lệ, ghi lý do', () => {
 const first = venue();
 first.dishes.push({...first.dishes[0]}, {id: 'bad', name: ''});
 const result = run([first, venue(), {id: 'bad', name: ''}]);
 assert.deepEqual(result.venues.map(v => v.name), ['Quán Việt']);
 assert.deepEqual(result.venues[0].dishes.map(d => d.name), ['Bún']);
 assert.equal(result.held.filter(row => row.reason === 'DISH_ID_OR_NAME_INVALID').length, 2);
 assert.equal(result.held.filter(row => row.reason === 'VENUE_ID_OR_NAME_INVALID').length, 2);
});

test('tải: toàn bộ bản ghi sai -> giữ lý do cho từng dòng', () => {
 const input = Array.from({length: 101}, (_, id) => ({id: String(id), name: ''}));
 const result = run(input);
 assert.equal(result.venues.length, 0);
 assert.equal(result.held.length, input.length);
 assert.deepEqual(result.held.map(row => row.row), input.map((_, index) => index + 1));
 assert.ok(result.held.every(row => row.reason === 'VENUE_ID_OR_NAME_INVALID'));
 assert.throws(() => projectDanangVenues({venues: null}, {now}), /DN_VENUES_INPUT_INVALID/);
});

test('đột biến: sửa giá hợp lệ thành không -> phép kiểm giá phát hiện lỗi', () => {
 const item = venue();
 const check = output => assert.equal(output.venues[0].dishes[0].priceState, 'AVAILABLE');
 check(run([item]));
 item.dishes[0].price_per_person.min = 0;
 assert.throws(() => check(run([item])), assert.AssertionError);
});
