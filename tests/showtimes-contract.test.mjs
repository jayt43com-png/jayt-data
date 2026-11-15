import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseShowtimesCsv, officialBooking, collectShowtimes, SHOWTIME_COLUMNS} from '../lib/showtimes.mjs';
import {now, showtimes} from '../fixtures/entertainment.sample.mjs';

const bytes = text => new TextEncoder().encode(text);
const row = overrides => ({...showtimes[0], ...overrides});
const collect = rows => collectShowtimes(rows, {now, fixtureOnly: true});

test('CSV: quoted comma and Vietnamese text -> exact fields', () => {
 const csv = `${SHOWTIME_COLUMNS.join(',')}\ncgv,"Phim, Việt",T16,18:00,https://cgv.vn,https://cgv.vn,official_site,test,2026-12-30T00:30:00Z,verified`;
 const result = parseShowtimesCsv(bytes(csv));
 assert.equal(result[0].movie, 'Phim, Việt');
 assert.equal(result[0].showtimes, '18:00');
});

test('CSV: missing header or malformed row -> rejected', () => {
 assert.throws(() => parseShowtimesCsv(bytes('cinema_id,movie\ncgv,Film')), /CSV_HEADER_INVALID/);
 assert.throws(() => parseShowtimesCsv(bytes(`${SHOWTIME_COLUMNS.join(',')}\ncgv`)), /CSV_WIDTH_INVALID_ROW_2/);
});

test('booking: official domain and www -> accepted', () => {
 assert.equal(officialBooking('https://cgv.vn/booking', 'cgv'), true);
 assert.equal(officialBooking('https://www.cgv.vn/booking', 'cgv'), true);
});

test('booking: invalid, deceptive and fixture URLs -> rejected unless fixture enabled', () => {
 assert.equal(officialBooking('not a URL', 'cgv'), false);
 assert.equal(officialBooking('https://cgv.vn.attacker.test/', 'cgv'), false);
 assert.equal(officialBooking('https://cgv.example.invalid/', 'cgv'), false);
 assert.equal(officialBooking('https://cgv.example.invalid/', 'cgv', true), true);
 assert.equal(officialBooking('https://cgv.vn/', 'unknown'), false);
});

test('showtimes: window endpoints -> sorted exact timestamps', () => {
 const result = collect([row({showtimes: '22:00|18:00'})]);
 assert.deepEqual(result.records[0].showtimes, ['2026-12-30T11:00:00.000Z', '2026-12-30T15:00:00.000Z']);
 assert.deepEqual(result.held, []);
});

test('showtimes: missing evidence -> held with reason', () => {
 const result = collect([row({source_url: ''})]);
 assert.deepEqual(result.records, []);
 assert.equal(result.held[0].reason, 'SHOWTIME_EVIDENCE_INVALID');
});

test('showtimes: outside endpoints and repeated time -> held', () => {
 for (const showtimes of ['17:59', '22:01', '18:00|18:00', '']) {
  const result = collect([row({showtimes})]);
  assert.equal(result.held[0].reason, 'SHOWTIME_OUTSIDE_18_22');
  assert.deepEqual(result.records, []);
 }
});

test('showtimes: duplicate cinema and movie -> all duplicates held', () => {
 const result = collect([row(), row(), row({movie: 'Another film'})]);
 assert.deepEqual(result.records.map(record => record.movie), ['Another film']);
 assert.deepEqual(result.held.map(item => item.reason), ['DUPLICATE_CINEMA_MOVIE', 'DUPLICATE_CINEMA_MOVIE']);
});

test('showtimes: 24 hour expiry -> accepted before and held at boundary', () => {
 const verified_at = new Date(now - 86400000 + 1).toISOString();
 assert.equal(collect([row({verified_at})]).records.length, 1);
 const expired = collect([row({verified_at: new Date(now - 86400000).toISOString()})]);
 assert.equal(expired.held[0].reason, 'EXPIRED_24H');
});

test('showtimes: exact current time -> excluded unless elapsed retained', () => {
 const current = Date.parse('2026-12-30T11:00:00Z');
 const rows = [row({showtimes: '18:00'})];
 assert.equal(collectShowtimes(rows, {now: current, fixtureOnly: true}).held[0].reason, 'NO_UPCOMING_SHOWTIMES');
 assert.deepEqual(collectShowtimes(rows, {now: current, fixtureOnly: true, retainElapsed: true}).records[0].showtimes, ['2026-12-30T11:00:00.000Z']);
});

test('showtimes: invalid inputs and empty list -> reject or return empty', () => {
 assert.throws(() => collectShowtimes(null, {now}), /SHOWTIMES_INPUT_INVALID/);
 assert.throws(() => collectShowtimes([], {now: NaN}), /SHOWTIMES_INPUT_INVALID/);
 assert.deepEqual(collect([]), {records: [], held: [], fixtureOnly: true});
});

test('showtimes: all invalid under load -> every row held', () => {
 const rows = Array.from({length: 25}, (_, index) => row({movie: `Film ${index}`, age_rating: ''}));
 const result = collect(rows);
 assert.equal(result.held.length, rows.length);
 assert.equal(result.records.length, 0);
 assert.ok(result.held.every(item => item.reason === 'CINEMA_MOVIE_OR_RATING_INVALID'));
});
