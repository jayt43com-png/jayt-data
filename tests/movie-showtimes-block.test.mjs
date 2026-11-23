import assert from 'node:assert/strict';
import {test} from 'node:test';
import {movieShowtimesBlock, SHOWTIME_WINDOW_MS} from '../lib/movie-showtimes-block.mjs';

const H = 3600000, now = Date.parse('2026-11-21T11:00:00Z'); // 18:00 Vietnam
const file = (observed = new Date(now - H).toISOString()) => ({schema: 'jayt-movie-showtimes-v1', observed_at: observed, cinemas: [{cinema_id: 'metiz-danang', name: 'Metiz Đà Nẵng', source_url: 'https://metiz.vn/Film/PartialMovieShowTime?sId=1', booking_url: 'https://metiz.vn/lich-chieu-phim.html',
 days: [{date: '2026-11-21', movies: [{title: 'KẺ HỒI SINH', rating: 'T16', slots: [{time: '17:30', room: 'Rạp 03', format: '2D'}, {time: '20:05', room: 'Rạp 01', format: '3D'}]}, {title: 'PHIM SÁNG', rating: 'P', slots: [{time: '09:00', room: 'Rạp 02', format: '2D'}]}]},
  {date: '2026-11-22', movies: [{title: 'KẺ HỒI SINH', rating: 'T16', slots: [{time: '10:00', room: 'Rạp 03', format: '2D'}]}]}, {date: '2026-11-20', movies: [{title: 'CŨ', rating: 'P', slots: [{time: '10:00', room: null, format: null}]}]}]}]});

test('only upcoming slots today, all of tomorrow; past days and finished movies are dropped; expires_at = observed + 24 h', () => {
 const out = movieShowtimesBlock(file(), now);
 assert.equal(out.length, 1); const days = out[0].days;
 assert.deepEqual(days.map(d => d.date), ['2026-11-21', '2026-11-22']);
 assert.deepEqual(days[0].movies.map(m => [m.title, m.slots.map(s => s.time)]), [['KẺ HỒI SINH', ['20:05']]]);
 assert.equal(out[0].expires_at, new Date(Date.parse(file().observed_at) + SHOWTIME_WINDOW_MS).toISOString());
 assert.equal(out[0].booking_url, 'https://metiz.vn/lich-chieu-phim.html');
});
test('an observation older than 24 h (or from the future) shows nothing at all', () => {
 assert.equal(movieShowtimesBlock(file(new Date(now - 25 * H).toISOString()), now), undefined);
 assert.equal(movieShowtimesBlock(file(new Date(now + H).toISOString()), now), undefined);
 assert.equal(movieShowtimesBlock(file(new Date(now - 24 * H).toISOString()), now) !== undefined, true);
});
test('missing, malformed or non-https sources show nothing; a cinema with no slot left is left out', () => {
 for (const bad of [null, undefined, {}, {cinemas: 'x'}, {observed_at: 'zzz', cinemas: []}]) assert.equal(movieShowtimesBlock(bad, now), undefined);
 const none = file(); none.cinemas[0].days = [{date: '2026-11-21', movies: [{title: 'X', rating: null, slots: [{time: '08:00', room: null, format: null}]}]}];
 assert.equal(movieShowtimesBlock(none, now), undefined);
 const http = file(); http.cinemas[0].source_url = 'http://metiz.vn/x'; assert.equal(movieShowtimesBlock(http, now), undefined);
});
test('the input is not mutated', () => { const input = file(), copy = structuredClone(input); movieShowtimesBlock(input, now); assert.deepEqual(input, copy); });
