import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseLotteShowtimes, LOTTE_BOOKING_URL} from '../lib/lotte-showtimes.mjs';
import {runMovieShowtimesJob} from '../scripts/movie-showtimes-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const keys = {MovieCode: '12267', FilmCode: 200, TranslationDivisionCode: 200, ScreenDivisionCode: 100, SoundTypeCode: 100, AccompanyTypeCode: 10, FourDTypeCode: 100};
const seq = (start, screen, extra = {}) => ({...keys, ViewGradeCode: 16, StartTime: start, ScreenName: screen, ...extra});
const header = (title, film = '2D', extra = {}) => ({...keys, MovieName: title, FilmName: film, ViewGradeCode: 16, ...extra});
const body = (seqs, headers) => ({IsOK: true, PlaySeqs: {ItemCount: seqs.length, Items: seqs}, PlaySeqsHeader: {ItemCount: headers.length, Items: headers}});

test('slots are joined to their movie by the code set; title, 2D/3D, room and 24h time come through', () => {
 const out = parseLotteShowtimes(body([seq('21:00', 'Screen02'), seq('21:30', 'Screen01')], [header('TRẠI GIAM HẠNH PHÚC')]));
 assert.deepEqual(out, [{title: 'TRẠI GIAM HẠNH PHÚC', rating: 'T16', slots: [{time: '21:00', room: 'Screen02', format: '2D'}, {time: '21:30', room: 'Screen01', format: '2D'}]}]);
});
test('two formats of one movie stay separate slots of the same movie; a slot with no matching header or a bad time is dropped', () => {
 const out = parseLotteShowtimes(body([seq('18:00', 'Screen01'), seq('19:00', 'Screen02', {FilmCode: 300}), seq('25:00', 'Screen01'), seq('20:00', 'Screen03', {MovieCode: '999'})],
  [header('PHIM A'), header('PHIM A', '3D', {FilmCode: 300})]));
 assert.equal(out.length, 1); assert.deepEqual(out[0].slots.map(s => [s.time, s.format]), [['18:00', '2D'], ['19:00', '3D']]);
});
test('malformed or failed responses give nothing', () => {
 for (const bad of [null, {}, {IsOK: false}, {PlaySeqs: {Items: 'x'}, PlaySeqsHeader: {Items: []}}]) assert.deepEqual(parseLotteShowtimes(bad), []);
});
test('job: both cinemas are written; Lotte is read with a POST form and the Da Nang cinema id; one cinema failing does not drop the other', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'lt-')), calls = [];
 const metiz = '<h4 class="mb-10"> PHIM M (T16) </h4><a onclick="x?f=2D&amp;r=01" class="ticket-btn showtime-slot"><div class="t">23:00</div><div class="r">Rạp 01</div></a>';
 const fetchImpl = async (url, options = {}) => {
  calls.push([url, options.method ?? 'GET', String(options.body ?? '')]);
  if (url.includes('lottecinemavn')) return new Response(JSON.stringify(body([seq('23:30', 'Screen01')], [header('PHIM L')])), {status: 200});
  return new Response(metiz, {status: 200});
 };
 const now = Date.parse('2026-11-21T10:30:00Z'), file = join(dir, 'm.json');
 const out = await runMovieShowtimesJob({outputFile: file}, {fetchImpl, now: () => now});
 assert.deepEqual(out.cinemas.map(c => c.cinema_id), ['metiz-danang', 'lotte-danang']); assert.equal(out.cinemas[1].booking_url, LOTTE_BOOKING_URL);
 const lotte = calls.filter(c => c[0].includes('lottecinemavn')); assert.equal(lotte.length, 2); assert.equal(lotte[0][1], 'POST'); assert.match(decodeURIComponent(lotte[0][2]), /"cinemaID":"1\|6\|8007"/); assert.match(decodeURIComponent(lotte[0][2]), /"playDate":"2026-11-21"/);
 const half = await runMovieShowtimesJob({outputFile: file}, {fetchImpl: async (url, o) => url.includes('lottecinemavn') ? new Response('x', {status: 500}) : fetchImpl(url, o), now: () => now});
 assert.deepEqual(half.cinemas.map(c => c.cinema_id), ['metiz-danang']);
 await assert.rejects(() => runMovieShowtimesJob({outputFile: file}, {fetchImpl: async () => new Response('x', {status: 500}), now: () => now}), /SHOWTIMES_ALL_SOURCES_FAILED/);
 assert.equal(JSON.parse(await readFile(file, 'utf8')).cinemas.length, 1);
});
