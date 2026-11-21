import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseMetizShowtimes, METIZ_BOOKING_URL} from '../lib/metiz-showtimes.mjs';
import {runMovieShowtimesJob} from '../scripts/movie-showtimes-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const slot = (time, room, f = '2D') => `<a href="javascript:void(0)" onclick="goBooking('x?d=2026-11-21&amp;f=${f}&amp;r=${room.slice(-2)}&amp;ts=${time}&amp;s=1&amp;l=T16')" class="ticket-btn showtime-slot"> <div> <div class="t">${time}</div><div class="r">${room}</div> </div></a>`;
const block = (title, slots) => `<div class="row g-4"><h4 class="mb-10" style="font-weight:800;"> ${title} </h4><div class="showtime-group mt-10"><div class="showtime-slots">${slots.join('')}</div></div></div>`;
const html = block('(LỒNG TIẾNG) CH&#192;NG M&#200;O MANG MŨ (P)', []) + block('KẺ HỒI SINH (T16)', [slot('17:30', 'Rạp 03'), slot('20:05', 'Rạp 01', '3D')]) + block('ROSETTA (EUFF) (T16)', [slot('19:00', 'Rạp 02')]);

test('movies with slots keep title, rating, room, format and 24h time; a movie with no slot left today is dropped', () => {
 const out = parseMetizShowtimes(html, '2026-11-21');
 assert.deepEqual(out.map(m => m.title), ['KẺ HỒI SINH', 'ROSETTA (EUFF)']);
 assert.deepEqual(out[0].rating, 'T16');
 assert.deepEqual(out[0].slots, [{time: '17:30', room: 'Rạp 03', format: '2D'}, {time: '20:05', room: 'Rạp 01', format: '3D'}]);
});
test('html entities in titles are decoded; a title with no slots anywhere yields an empty list, not an error', () => {
 assert.equal(parseMetizShowtimes(block('CH&#192;NG M&#200;O (P)', [slot('10:00', 'Rạp 01')]), '2026-11-21')[0].title, 'CHÀNG MÈO');
 assert.deepEqual(parseMetizShowtimes('<html></html>', '2026-11-21'), []); assert.deepEqual(parseMetizShowtimes(null, '2026-11-21'), []);
});
test('malformed times are ignored (never guessed)', () => {
 assert.deepEqual(parseMetizShowtimes(block('PHIM (T13)', [slot('25:99', 'Rạp 01'), slot('9:5', 'Rạp 01')]), '2026-11-21'), []);
});
test('job: writes observed_at, source and the official booking page; sends a clear User-Agent; only today and tomorrow', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'mz-')), calls = [];
 const fetchImpl = async (url, options) => { calls.push([url, options?.headers?.['user-agent']]); return new Response(html, {status: 200}); };
 const now = Date.parse('2026-11-21T10:30:00Z');
 const out = await runMovieShowtimesJob({outputFile: join(dir, 'm.json')}, {fetchImpl, now: () => now});
 const metizCalls = calls.filter(call => call[0].includes('metiz.vn')); assert.equal(metizCalls.length, 2); assert.match(metizCalls[0][0], /sId=1&date=2026-11-21$/); assert.match(metizCalls[1][0], /date=2026-11-22$/); assert.match(metizCalls[0][1], /JayT/);
 const saved = JSON.parse(await readFile(join(dir, 'm.json'), 'utf8'));
 assert.equal(saved.observed_at, '2026-11-21T10:30:00.000Z'); assert.equal(saved.cinemas[0].source_url.startsWith('https://metiz.vn/'), true); assert.equal(saved.cinemas[0].booking_url, METIZ_BOOKING_URL);
 assert.equal(saved.cinemas[0].days[0].movies.length, 2); assert.deepEqual(out, saved);
});
test('job: a failed fetch keeps the previous file untouched and throws', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'mz-')), file = join(dir, 'm.json');
 await runMovieShowtimesJob({outputFile: file}, {fetchImpl: async () => new Response(html), now: () => Date.parse('2026-11-21T10:30:00Z')});
 const before = await readFile(file, 'utf8');
 await assert.rejects(() => runMovieShowtimesJob({outputFile: file}, {fetchImpl: async () => new Response('x', {status: 500}), now: () => Date.parse('2026-11-21T12:00:00Z')}), /SHOWTIMES_ALL_SOURCES_FAILED/);
 assert.equal(await readFile(file, 'utf8'), before);
});
