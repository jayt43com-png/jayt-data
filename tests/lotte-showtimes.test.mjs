import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseLotteShowtimes, LOTTE_BOOKING_URL} from '../lib/lotte-showtimes.mjs';
import {runMovieShowtimesJob} from '../scripts/movie-showtimes-job.mjs';
import {METIZ_BOOKING_URL, isUpcomingShowtime, vietnamDate} from '../lib/metiz-showtimes.mjs';
import {cinemaShowtimeCards} from '../lib/movie-showtimes-block.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot, currentSnapshot, schemaErrors} from '../lib/site-snapshot.mjs';
import {checkSnapshotContract} from '../lib/snapshot-contract-check.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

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

const lotteFixture = JSON.parse(await readFile(new URL('./fixtures/V2-11061/lotte-danang-getplaysequence.json', import.meta.url), 'utf8'));
// Pin captured inputs and a clock with upcoming slots; nightly output may have no slots left today.
const {movieShowtimes: realShowtimes, danangOsm: realOsm, now: snapshotNow} = JSON.parse(await readFile(new URL('./fixtures/V2-11596/cinema-snapshot.json', import.meta.url), 'utf8'));

test('lotte fixture dương: đọc fixture JSON thật -> đủ phim, đúng số suất và lọc chỉ suất chưa chiếu', () => {
 assert.ok(lotteFixture.source && lotteFixture.observed_at);
 const morning = Date.parse('2026-11-22T01:00:00+07:00');
 const all = parseLotteShowtimes(lotteFixture, {now: morning, playDate: '2026-11-22'});
 assert.equal(all.length, lotteFixture.PlaySeqsHeader.ItemCount);
 const totalSlots = all.reduce((sum, movie) => sum + movie.slots.length, 0);
 assert.equal(totalSlots, lotteFixture.PlaySeqs.ItemCount);
 assert.equal(all[0].title, 'TRẠI GIAM HẠNH PHÚC');
 assert.equal(all[0].rating, 'T16');
 assert.equal(all[0].slots[0].time, '08:30');
 assert.equal(all[0].slots[0].room, 'Screen02');
 assert.equal(all[0].slots[0].format, '2D');
 const evening = Date.parse('2026-11-22T18:00:00+07:00');
 const upcoming = parseLotteShowtimes(lotteFixture, {now: evening, playDate: '2026-11-22'});
 const expectedUpcoming = lotteFixture.PlaySeqs.Items.filter(item => item.StartTime >= '18:00').length;
 assert.equal(upcoming.reduce((sum, movie) => sum + movie.slots.length, 0), expectedUpcoming);
 assert.ok(upcoming.every(movie => movie.slots.every(slot => slot.time >= '18:00')));
});

test('lotte âm và biên tải: đồng hồ sai trả rỗng; 50 suất lỗi trộn suất thật chỉ giữ suất hợp lệ', () => {
 assert.deepEqual(parseLotteShowtimes(lotteFixture, {now: 'not-a-date', playDate: '2026-11-22'}), []);
 const badSlots = Array.from({length: 50}, (_, i) => i % 2 === 0
  ? seq('25:00', 'Screen01')
  : seq('20:00', 'Screen01', {MovieCode: 'MISSING-' + i}));
 const mixed = parseLotteShowtimes(body([...badSlots, seq('21:00', 'Screen02'), seq('21:30', 'Screen01')], [header('PHIM HỢP LỆ')]));
 assert.equal(mixed.length, 1);
 assert.deepEqual(mixed[0].slots.map(s => s.time), ['21:00', '21:30']);
});

test('biên giờ qua nửa đêm: suất 23:55 xếp trước 00:15, lọc đúng trước và sau 00:00 trong parser và snapshot', () => {
 const lateBody = structuredClone(lotteFixture);
 lateBody.PlaySeqs.Items = [
  {...lotteFixture.PlaySeqs.Items[0], PlayDt: '2026-11-21', StartTime: '23:30', ScreenName: 'Screen01'},
  {...lotteFixture.PlaySeqs.Items[0], PlayDt: '2026-11-21', StartTime: '23:55', ScreenName: 'Screen02'},
  {...lotteFixture.PlaySeqs.Items[0], PlayDt: '2026-11-21', StartTime: '00:15', ScreenName: 'Screen03'}
 ];
 const beforeMidnight = Date.parse('2026-11-21T23:50:00+07:00');
 const parsedBefore = parseLotteShowtimes(lateBody, {now: beforeMidnight, playDate: '2026-11-21'});
 assert.deepEqual(parsedBefore[0].slots.map(s => s.time), ['23:55', '00:15']);
 const afterMidnight = Date.parse('2026-11-22T00:05:00+07:00');
 const parsedAfter = parseLotteShowtimes(lateBody, {now: afterMidnight, playDate: '2026-11-21'});
 assert.deepEqual(parsedAfter[0].slots.map(s => s.time), ['00:15']);
 const showtimeInput = {
  schema: 'jayt-movie-showtimes-v1',
  observed_at: '2026-11-21T20:00:00+07:00',
  cinemas: [{
   cinema_id: 'lotte-danang',
   name: 'Lotte Cinema Đà Nẵng',
   source_url: 'https://www.lottecinemavn.com/LCWS/Ticketing/TicketingData.aspx',
   booking_url: LOTTE_BOOKING_URL,
   days: [{date: '2026-11-21', movies: parsedBefore}]
  }]
 };
 const snap = buildSnapshot({movieShowtimes: showtimeInput}, {now: beforeMidnight});
 const lotteCard = snap.shelves.find(s => s.id === 'danang-cinemas').items.find(item => item.id === 'danang-cinemas:lotte-danang');
 assert.deepEqual(lotteCard.showtimes.map(s => s.time24h), ['23:55', '00:15']);
 assert.equal(validateSnapshot(snap, schema, {now: beforeMidnight}).status, 'PASS');
 const readAfter = currentSnapshot(snap, {now: afterMidnight});
 const lotteAfter = readAfter.shelves.find(s => s.id === 'danang-cinemas').items.find(item => item.id === 'danang-cinemas:lotte-danang');
 assert.deepEqual(lotteAfter.showtimes.map(s => s.time24h), ['00:15']);
 const readLate = currentSnapshot(snap, {now: Date.parse('2026-11-22T00:20:00+07:00')});
 const lotteLate = readLate.shelves.find(s => s.id === 'danang-cinemas').items.find(item => item.id === 'danang-cinemas:lotte-danang');
 assert.equal(lotteLate.showtimes, null);
});

test('nối Metiz + Lotte vào khối danang-cinemas của snapshot: đủ showtimes/observed_at/booking_url, cửa sổ 24h, rạp không nguồn showtimes=null', () => {
 const now = Date.parse(snapshotNow);
 const snap = buildSnapshot({movieShowtimes: realShowtimes, danangOsm: realOsm}, {now});
 assert.equal(validateSnapshot(snap, schema, {now}).status, 'PASS');
 assert.equal(checkSnapshotContract(snap).total, 0);
 assert.ok(Array.isArray(snap.movieShowtimes) && snap.movieShowtimes.length === 2);
 const items = snap.shelves.find(s => s.id === 'danang-cinemas').items;
 const metiz = items.find(item => item.id === 'danang-cinemas:metiz-danang');
 const lotte = items.find(item => item.id === 'danang-cinemas:lotte-danang');
 assert.ok(metiz && lotte);
 assert.equal(metiz.booking_url, METIZ_BOOKING_URL);
 assert.equal(lotte.booking_url, LOTTE_BOOKING_URL);
 assert.equal(metiz.observed_at, realShowtimes.observed_at);
 assert.equal(lotte.observed_at, realShowtimes.observed_at);
 const expectedMetiz = realShowtimes.cinemas[0].days.find(d => d.date === vietnamDate(now)).movies.reduce((n, m) => n + m.slots.filter(s => isUpcomingShowtime(vietnamDate(now), s.time, now)).length, 0);
 const expectedLotte = realShowtimes.cinemas[1].days.find(d => d.date === vietnamDate(now)).movies.reduce((n, m) => n + m.slots.filter(s => isUpcomingShowtime(vietnamDate(now), s.time, now)).length, 0);
 assert.ok(expectedMetiz > 0 && expectedLotte > 0, 'fixture must exercise upcoming showtimes for both cinemas');
 assert.equal(metiz.showtimes.length, expectedMetiz);
 assert.equal(lotte.showtimes.length, expectedLotte);
 for (const slot of [...metiz.showtimes, ...lotte.showtimes]) {
  assert.match(slot.time24h, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
  assert.ok(typeof slot.movie === 'string' && slot.movie.length > 0);
  assert.ok(slot.format === null || typeof slot.format === 'string');
  assert.ok(slot.room === null || typeof slot.room === 'string');
 }
 const osmItems = items.filter(item => item.id.startsWith('danang-cinemas:osm-'));
 assert.equal(osmItems.length, realOsm.cinemas.length);
 for (const osm of osmItems) {
  assert.equal(osm.showtimes, null);
  assert.equal(Object.hasOwn(osm, 'booking_url'), false);
 }
 // Cửa sổ 24h: đúng 24h - 1ms giữ suất; quá 24h + 1ms bỏ nguồn showtimes cũ, rạp OSM vẫn showtimes=null
 const observedMs = Date.parse(realShowtimes.observed_at);
 assert.equal(cinemaShowtimeCards(realShowtimes, observedMs + 24 * 3600000 - 1).length, 2);
 assert.equal(cinemaShowtimeCards(realShowtimes, observedMs + 24 * 3600000).length, 2);
 assert.equal(cinemaShowtimeCards(realShowtimes, observedMs + 24 * 3600000 + 1).length, 0);
 const staleSnap = buildSnapshot({movieShowtimes: realShowtimes, danangOsm: realOsm}, {now: observedMs + 24 * 3600000 + 1});
 const staleItems = staleSnap.shelves.find(s => s.id === 'danang-cinemas').items;
 assert.equal(staleItems.some(item => Array.isArray(item.showtimes)), false);
 assert.ok(staleItems.every(item => item.showtimes === null));
 assert.equal(validateSnapshot(staleSnap, schema, {now: observedMs + 24 * 3600000 + 1}).status, 'PASS');
});

test('đột biến 1 (schema và giờ chiếu): sửa sai time24h hoặc booking_url không HTTPS -> cổng schema/snapshot bắt lỗi', () => {
 const now = Date.parse(snapshotNow);
 const snap = buildSnapshot({movieShowtimes: realShowtimes, danangOsm: realOsm}, {now});
 // Require a valid baseline with upcoming slots before corrupting either cinema.
 assert.equal(validateSnapshot(snap, schema, {now}).status, 'PASS');
 for (const cinemaId of ['metiz-danang', 'lotte-danang']) {
  const cardOf = snapshot => snapshot.shelves.find(s => s.id === 'danang-cinemas').items.find(i => i.id === 'danang-cinemas:' + cinemaId);
  assert.ok(cardOf(snap).showtimes?.length > 0, cinemaId + ' fixture must have an upcoming slot at snapshotNow');
  const badTime = structuredClone(snap);
  cardOf(badTime).showtimes[0].time24h = '25:99';
  assert.ok(schemaErrors(badTime, schema).length > 0);
  assert.equal(validateSnapshot(badTime, schema, {now}).status, 'FAIL');
  const badUrl = structuredClone(snap);
  cardOf(badUrl).booking_url = 'http://lottecinemavn.com/';
  assert.ok(schemaErrors(badUrl, schema).length > 0);
  assert.equal(validateSnapshot(badUrl, schema, {now}).status, 'FAIL');
 }
});

test('đột biến 2 (cửa sổ 24h và khóa ghép header): observed_at > 24h bị cổng chặn; đổi FilmCode làm rơi đúng 1 suất', () => {
 const now = Date.parse(snapshotNow);
 const snap = buildSnapshot({movieShowtimes: realShowtimes, danangOsm: realOsm}, {now});
 const staleObserved = structuredClone(snap);
 staleObserved.shelves.find(s => s.id === 'danang-cinemas').items.find(i => i.id === 'danang-cinemas:lotte-danang').observed_at = new Date(now - 25 * 3600000).toISOString();
 const gate = validateSnapshot(staleObserved, schema, {now});
 assert.equal(gate.status, 'FAIL');
 assert.ok(gate.errors.includes('CINEMA_SHOWTIMES_INVALID'));
 const brokenHeader = structuredClone(lotteFixture);
 brokenHeader.PlaySeqs.Items[0].FilmCode = 999;
 const beforeCount = parseLotteShowtimes(lotteFixture).reduce((n, m) => n + m.slots.length, 0);
 const afterCount = parseLotteShowtimes(brokenHeader).reduce((n, m) => n + m.slots.length, 0);
 assert.equal(afterCount, beforeCount - 1);
});

test('snapshot cuối ngày: hôm nay hết suất, ngày mai còn lịch -> thẻ showtimes=null và giữ lịch ngày mai', () => {
 const now = Date.parse(realShowtimes.observed_at);
 const snap = buildSnapshot({movieShowtimes: realShowtimes, danangOsm: realOsm}, {now});
 const items = snap.shelves.find(s => s.id === 'danang-cinemas').items;
 for (const cinema of realShowtimes.cinemas) {
  const card = items.find(item => item.id === 'danang-cinemas:' + cinema.cinema_id);
  assert.equal(card.showtimes, null);
  assert.equal(card.observed_at, realShowtimes.observed_at);
  assert.equal(card.booking_url, cinema.booking_url);
  const schedule = snap.movieShowtimes.find(row => row.cinema_id === cinema.cinema_id);
  assert.deepEqual(schedule.days, cinema.days.filter(day => day.movies.length).map(day => ({date: day.date, movies: day.movies.map(({title, rating, slots}) => ({title, rating, slots}))})));
 }
 assert.equal(validateSnapshot(snap, schema, {now}).status, 'PASS');
 assert.equal(checkSnapshotContract(snap).total, 0);
});

test('hồi quy nguồn lịch chiếu dương: fixture cố định -> giữ nguồn, giờ kiểm và đầu vào của cả hai rạp', () => {
 const input = structuredClone(realShowtimes), before = structuredClone(input);
 const cards = cinemaShowtimeCards(input, Date.parse(snapshotNow));
 assert.deepEqual(cards.map(card => card.cinema_id), input.cinemas.map(cinema => cinema.cinema_id));
 for (const card of cards) {
  const cinema = input.cinemas.find(row => row.cinema_id === card.cinema_id);
  assert.equal(card.source_url, cinema.source_url);
  assert.equal(card.booking_url, cinema.booking_url);
  assert.equal(card.observed_at, input.observed_at);
  assert.equal(card.expires_at, new Date(Date.parse(input.observed_at) + 24 * 3600000).toISOString());
  assert.ok(card.showtimes?.length > 0);
 }
 assert.deepEqual(input, before);
});

test('hồi quy nguồn lịch chiếu âm: thiếu giờ kiểm, giờ sai hoặc tương lai -> loại lịch, giữ rạp OSM không có suất', () => {
 const now = Date.parse(snapshotNow);
 const osmCards = buildSnapshot({danangOsm: realOsm}, {now}).shelves.find(shelf => shelf.id === 'danang-cinemas').items;
 for (const observed of [undefined, null, '', 'not-a-date', new Date(now + 1).toISOString()]) {
  const input = structuredClone(realShowtimes);
  if (observed === undefined) delete input.observed_at;
  else input.observed_at = observed;
  assert.deepEqual(cinemaShowtimeCards(input, now), []);
  const snap = buildSnapshot({movieShowtimes: input, danangOsm: realOsm}, {now});
  assert.equal(Object.hasOwn(snap, 'movieShowtimes'), false);
  const cards = snap.shelves.find(shelf => shelf.id === 'danang-cinemas').items;
  assert.deepEqual(cards, osmCards);
  assert.ok(cards.every(card => card.showtimes === null && !Object.hasOwn(card, 'booking_url')));
  assert.equal(validateSnapshot(snap, schema, {now}).status, 'PASS');
 }
});

test('hồi quy nguồn lịch chiếu biên: trước, đúng và sau 24 giờ một mili giây -> giữ rồi loại đúng nguồn', () => {
 const expires = Date.parse(realShowtimes.observed_at) + 24 * 3600000;
 for (const offset of [-1, 0, 1]) {
  const cards = cinemaShowtimeCards(realShowtimes, expires + offset);
  assert.deepEqual(cards.map(card => card.cinema_id), offset > 0 ? [] : realShowtimes.cinemas.map(cinema => cinema.cinema_id));
  for (const card of cards) {
   assert.equal(card.observed_at, realShowtimes.observed_at);
   assert.equal(Date.parse(card.expires_at), expires);
  }
 }
});

test('hồi quy nguồn lịch chiếu biên tải: 200 rạp thiếu nguồn trước hai rạp đúng -> giữ rạp đúng; tất cả lỗi -> rỗng', () => {
 const input = structuredClone(realShowtimes), now = Date.parse(snapshotNow);
 const invalid = Array.from({length: 200}, (_, i) => {
  const cinema = structuredClone(input.cinemas[i % input.cinemas.length]);
  delete cinema[i % 2 === 0 ? 'source_url' : 'booking_url'];
  return cinema;
 });
 input.cinemas.unshift(...invalid);
 assert.deepEqual(cinemaShowtimeCards(input, now), cinemaShowtimeCards(realShowtimes, now));
 input.cinemas = invalid;
 assert.deepEqual(cinemaShowtimeCards(input, now), []);
});
