import test from 'node:test';
import assert from 'node:assert/strict';
import {collectShowtimes, officialBooking, parseShowtimesCsv, SHOWTIME_COLUMNS} from '../lib/showtimes.mjs';

const now = Date.parse('2026-11-14T12:00:00Z');
const row = (extra = {}) => ({cinema_id: 'cgv', movie: 'Phim Việt', age_rating: 'T13', show_date: '2026-11-14', showtimes: '19:00|20:00', booking_url: 'https://cgv.vn/book', source_url: 'https://cgv.vn/source', source_type: 'official_site', verified_by: 'fixture', verified_at: '2026-11-14T10:00:00Z', status: 'verified', ...extra});
const collect = (rows, options = {}) => collectShowtimes(rows, {now, ...options});

test('đầu vào: sai kiểu hoặc thời điểm không hữu hạn -> báo lỗi', () => {
 for (const input of [null, {}, 'rows']) assert.throws(() => collect(input), /SHOWTIMES_INPUT_INVALID/);
 for (const value of [NaN, Infinity, -Infinity]) assert.throws(() => collect([], {now: value}), /SHOWTIMES_INPUT_INVALID/);
 assert.deepEqual(collect([]).records, []);
});

test('giờ chiếu: hai đầu khoảng hợp lệ -> xuất đúng giờ sắp tới', () => {
 const result = collect([row({showtimes: '22:00|18:00|19:01'})], {now: Date.parse('2026-11-14T10:00:00Z')});
 assert.deepEqual(result.records[0].showtimes, ['2026-11-14T11:00:00.000Z', '2026-11-14T12:01:00.000Z', '2026-11-14T15:00:00.000Z']);
 assert.deepEqual(result.held, []);
});

test('giờ chiếu: ngoài khoảng, trùng hoặc thiếu -> giữ đúng dòng', () => {
 const values = ['17:59', '22:01', '19:00|19:00', '', '18:60', null];
 const result = collect(values.map(showtimes => row({showtimes})));
 assert.equal(result.records.length, 0);
 assert.deepEqual(result.held.map(x => [x.row, x.reason]), values.map((_, i) => [i + 2, 'SHOWTIME_OUTSIDE_18_22']));
});

test('hạn bằng chứng: trước ranh giới còn hiệu lực, đúng ranh giới hết hạn', () => {
 const verified_at = '2026-11-13T12:00:00Z';
 assert.equal(collect([row({verified_at})], {now: now - 1}).records.length, 1);
 assert.equal(collect([row({verified_at})]).held[0].reason, 'EXPIRED_24H');
 assert.equal(collect([row({verified_at: '2026-11-14T12:00:01Z'})]).held[0].reason, 'SHOWTIME_TIME_INVALID');
});

test('bằng chứng: thiếu người kiểm hoặc URL không chính thức -> giữ lại', () => {
 const result = collect([row({verified_by: ''}), row({booking_url: 'https://evil.example/cgv.vn'}), row({source_url: 'http://cgv.vn'})]);
 assert.deepEqual(result.held.map(x => x.reason), Array(3).fill('SHOWTIME_EVIDENCE_INVALID'));
 assert.equal(officialBooking('https://www.cgv.vn/book', 'cgv'), true);
 assert.equal(officialBooking('https://cgv.vn.evil.example/', 'cgv'), false);
 assert.equal(officialBooking('https://cgv.example.invalid/', 'cgv', true), true);
 assert.equal(officialBooking('https://cgv.example.invalid/', 'cgv'), false);
});

test('fixture: địa chỉ thử chỉ được chấp nhận khi bật cờ', () => {
 const fixture = row({booking_url: 'https://cgv.example.invalid/book', source_url: 'https://cgv.example.invalid/source', fixtureOnly: true});
 assert.equal(collect([fixture]).held[0].reason, 'SHOWTIME_EVIDENCE_INVALID');
 assert.equal(collect([fixture], {fixtureOnly: true}).records[0].movie, 'Phim Việt');
 assert.equal(collect([row({fixtureOnly: true})]).held[0].reason, 'SHOWTIME_EVIDENCE_INVALID');
});

test('suất sắp tới: đúng giờ bị loại, retainElapsed giữ cả giờ đã qua', () => {
 const input = row({showtimes: '18:00|19:00|20:00'});
 assert.deepEqual(collect([input]).records[0].showtimes, ['2026-11-14T13:00:00.000Z']);
 assert.deepEqual(collect([input], {retainElapsed: true}).records[0].showtimes, ['2026-11-14T11:00:00.000Z', '2026-11-14T12:00:00.000Z', '2026-11-14T13:00:00.000Z']);
 assert.equal(collect([row({showtimes: '18:00|19:00'})]).held[0].reason, 'NO_UPCOMING_SHOWTIMES');
 assert.equal(collect([row({showtimes: '18:00'})], {retainElapsed: true}).records.length, 1);
});

test('evidenceOnly: ngày khác được giữ và không lọc giờ đã qua', () => {
 const input = row({show_date: '2026-11-13', showtimes: '18:00'});
 assert.equal(collect([input]).held[0].reason, 'NOT_TODAY');
 assert.deepEqual(collect([input], {evidenceOnly: true}).records[0].showtimes, ['2026-11-13T11:00:00.000Z']);
});

test('khóa phim: mọi bản trùng bị giữ, phim khác vẫn xuất', () => {
 const result = collect([row(), row({movie: 'Khác'}), row(), row()]);
 assert.deepEqual(result.records.map(x => x.movie), ['Khác']);
 assert.deepEqual(result.held.map(x => [x.row, x.reason]), [2, 4, 5].map(i => [i, 'DUPLICATE_CINEMA_MOVIE']));
});

test('CSV: đọc dấu tiếng Việt và dấu phẩy trong ô được trích dẫn', () => {
 const csv = `${SHOWTIME_COLUMNS.join(',')}\ncgv,"Phim Việt, phần 2",T13,19:00,https://cgv.vn/book,https://cgv.vn/source,official_site,fixture,2026-11-14T10:00:00Z,verified\n`;
 const rows = parseShowtimesCsv(Buffer.from(csv));
 assert.equal(collect(rows.map(x => ({...x, show_date: '2026-11-14'}))).held[0].reason, 'NO_UPCOMING_SHOWTIMES');
 assert.equal(collect(rows.map(x => ({...x, show_date: '2026-11-14'})), {retainElapsed: true}).records[0].movie, 'Phim Việt, phần 2');
});
