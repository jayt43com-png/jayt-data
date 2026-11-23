import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseMetizShowtimes, METIZ_BOOKING_URL, showtimeOrderMinutes, showtimeStartMs, isUpcomingShowtime, vietnamDate} from '../lib/metiz-showtimes.mjs';
import {runMovieShowtimesJob} from '../scripts/movie-showtimes-job.mjs';
import {movieShowtimesBlock, cinemaShowtimeCards} from '../lib/movie-showtimes-block.mjs';
import * as fixture from './fixtures/V2-11082/metiz-showtimes.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {LOTTE_API_URL} from '../lib/lotte-showtimes.mjs';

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

test('Metiz giờ chiếu: trước, đúng và sau giờ bắt đầu -> chỉ giữ suất chưa qua', () => {
 const page = block('PHIM (T16)', [slot('18:01', 'Rạp 03'), slot('17:59', 'Rạp 01'), slot('18:00', 'Rạp 02')]);
 for (const now of [Date.parse('2026-11-21T18:00:00+07:00'), '2026-11-21T11:00:00Z']) {
  assert.deepEqual(parseMetizShowtimes(page, fixture.playDate, {now})[0].slots.map(s => s.time), ['18:00', '18:01']);
 }
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate, {now: '2026-11-21T18:01:00.001+07:00'}), []);
});

test('Metiz giờ chiếu: đồng hồ được truyền nhưng sai -> loại toàn bộ thay vì bỏ lọc', () => {
 for (const now of ['không phải giờ', '', NaN, Infinity, -Infinity, {}, false]) {
  assert.deepEqual(parseMetizShowtimes(html, fixture.playDate, {now}), [], String(now));
 }
});

test('Metiz giờ chiếu: không truyền đồng hồ -> giữ chế độ phân tích HTML cũ', () => {
 for (const now of [undefined, null]) {
  assert.deepEqual(parseMetizShowtimes(html, fixture.playDate, {now}), parseMetizShowtimes(html, fixture.playDate));
 }
});

test('Metiz giờ chiếu: ngày thiếu hoặc không tồn tại khi lọc -> không suy ngày mặc định', () => {
 for (const date of [undefined, null, '', '2026-02-29', '2026-04-31', '2026-13-01', '2026-11-21T00:00:00Z']) {
  assert.deepEqual(parseMetizShowtimes(html, date, {now: fixture.observed_at}), [], String(date));
 }
});

test('Metiz qua nửa đêm: fixture đảo thứ tự -> 23:55 trước 00:15 của ngày kế', () => {
 const movies = parseMetizShowtimes(fixture.html, fixture.playDate, {now: fixture.observed_at});
 assert.deepEqual(movies, [{title: 'PHIM KIỂM THỬ ĐÀ NẴNG & BẠN', rating: 'T16',
  slots: [{time: '23:55', room: 'Rạp 01', format: '2D'}, {time: '00:15', room: 'Rạp 02', format: '3D'}],
  poster_url: 'https://admin.metiz.vn/Fileuploads/fixture-first.jpg'}]);
 assert.deepEqual(parseMetizShowtimes(fixture.html, fixture.playDate, {now: '2026-11-22T00:05:00+07:00'})[0].slots.map(s => s.time), ['00:15']);
});

test('Metiz qua nửa đêm: mốc 05:00 -> đầu ngày chiếu, 04:59 -> ngày kế', () => {
 assert.equal(showtimeOrderMinutes('05:00'), 300);
 assert.equal(showtimeOrderMinutes('23:59'), 1439);
 assert.equal(showtimeOrderMinutes('00:00'), 1440);
 assert.equal(showtimeOrderMinutes('04:59'), 1739);
 assert.equal(showtimeStartMs(fixture.playDate, '04:59'), Date.parse('2026-11-22T04:59:00+07:00'));
 assert.equal(showtimeStartMs(fixture.playDate, '05:00'), Date.parse('2026-11-21T05:00:00+07:00'));
});

test('Metiz lịch thật: ngày nhuận, giờ sai và biên một mili giây -> đổi đúng thời điểm', () => {
 assert.equal(showtimeStartMs('2024-02-29', '18:00'), Date.parse('2024-02-29T18:00:00+07:00'));
 assert.ok(Number.isNaN(showtimeStartMs('2026-02-29', '18:00')));
 for (const time of ['', '24:00', '18:60', '9:05', '18:00:00', null]) {
  assert.ok(Number.isNaN(showtimeOrderMinutes(time)));
  assert.ok(Number.isNaN(showtimeStartMs(fixture.playDate, time)));
 }
 const start = Date.parse('2026-11-22T00:15:00+07:00');
 assert.equal(isUpcomingShowtime(fixture.playDate, '00:15', start - 1), true);
 assert.equal(isUpcomingShowtime(fixture.playDate, '00:15', start), true);
 assert.equal(isUpcomingShowtime(fixture.playDate, '00:15', start + 1), false);
});

test('Metiz ngày Việt Nam: ranh giới UTC+7 và đồng hồ sai -> đúng ngày hoặc null', () => {
 assert.equal(vietnamDate(Date.parse('2026-11-21T16:59:59.999Z')), '2026-11-21');
 assert.equal(vietnamDate(Date.parse('2026-11-21T17:00:00Z')), '2026-11-22');
 for (const value of [NaN, Infinity, undefined, null, '2026-11-21']) assert.equal(vietnamDate(value), null);
});

test('Metiz thông tin thiếu: phòng, định dạng và phân loại vắng -> giữ null, không đoán', () => {
 const page = block('PHIM KHÔNG NHÃN', [slot('19:00', '').replace('?d=2026-11-21&amp;f=2D', '?d=2026-11-21')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate), [{title: 'PHIM KHÔNG NHÃN', rating: null, slots: [{time: '19:00', room: null, format: null}]}]);
 for (const title of ['', '   ', '(T16)']) assert.deepEqual(parseMetizShowtimes(block(title, [slot('19:00', 'Rạp 01')]), fixture.playDate), []);
});

test('Metiz tên phim: dấu tiếng Việt, thực thể HTML và nhãn tuổi -> không mất tên', () => {
 for (const rating of ['P', 'K', 'C', 'T13', 'T16', 'T18']) {
  const [movie] = parseMetizShowtimes(block(` <b>ĐÀ NẴNG</b> &quot;BẠN&quot; (${rating})`, [slot('20:00', 'Rạp 01')]), fixture.playDate);
  assert.equal(movie.title, 'ĐÀ NẴNG "BẠN"');
  assert.equal(movie.rating, rating);
 }
 assert.equal(parseMetizShowtimes(block('PHIM (EUFF)', [slot('20:00', 'Rạp 01')]), fixture.playDate)[0].title, 'PHIM (EUFF)');
});

test('Metiz biên tải: 200 phim không có suất hợp lệ trước phim đúng -> vẫn đọc phim cuối', () => {
 const invalid = Array.from({length: 200}, (_, i) => block(`PHIM LỖI ${i}`, [slot('25:00', 'Rạp 01')])).join('');
 assert.deepEqual(parseMetizShowtimes(invalid, fixture.playDate), []);
 assert.deepEqual(parseMetizShowtimes(invalid + fixture.html, fixture.playDate, {now: fixture.observed_at}),
  parseMetizShowtimes(fixture.html, fixture.playDate, {now: fixture.observed_at}));
});

test('Metiz nối đầu ra: parser -> khối phim và thẻ rạp giữ giờ, phim, nguồn và lúc quan sát', () => {
 assert.equal(fixture.source, 'fixture');
 const input = {observed_at: fixture.observed_at, cinemas: [{cinema_id: 'metiz-danang', name: 'Metiz Đà Nẵng',
  source_url: METIZ_BOOKING_URL, booking_url: METIZ_BOOKING_URL,
  days: [{date: fixture.playDate, movies: parseMetizShowtimes(fixture.html, fixture.playDate, {now: fixture.observed_at})}]}]};
 const before = structuredClone(input), now = Date.parse(fixture.observed_at);
 const [card] = cinemaShowtimeCards(input, now), [cinema] = movieShowtimesBlock(input, now);
 assert.equal(card.observed_at, fixture.observed_at);
 assert.equal(card.source_url, METIZ_BOOKING_URL);
 assert.equal(card.booking_url, METIZ_BOOKING_URL);
 assert.deepEqual(card.showtimes, [
  {time24h: '23:55', format: '2D', room: 'Rạp 01', movie: 'PHIM KIỂM THỬ ĐÀ NẴNG & BẠN'},
  {time24h: '00:15', format: '3D', room: 'Rạp 02', movie: 'PHIM KIỂM THỬ ĐÀ NẴNG & BẠN'}]);
 assert.deepEqual(cinema.days[0].movies[0].slots.map(s => s.time), ['23:55', '00:15']);
 assert.deepEqual(input, before);
});

test('Metiz tách phim: hai phim cùng giờ khác phòng -> giữ suất của đúng phim', () => {
 const page = block('PHIM A (P)', [slot('20:00', 'Rạp 01', '2D')]) + block('PHIM B (T18)', [slot('20:00', 'Rạp 02', '3D')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate), [
  {title: 'PHIM A', rating: 'P', slots: [{time: '20:00', room: 'Rạp 01', format: '2D'}]},
  {title: 'PHIM B', rating: 'T18', slots: [{time: '20:00', room: 'Rạp 02', format: '3D'}]}]);
});

test('Metiz tách phim: phim thiếu tên giữa hai phim đúng -> loại riêng suất không có tên', () => {
 const page = block('PHIM A', [slot('19:00', 'Rạp 01')]) + block('', [slot('20:00', 'Rạp 02')]) + block('PHIM B', [slot('21:00', 'Rạp 03')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate).map(movie => [movie.title, movie.slots]), [
  ['PHIM A', [{time: '19:00', room: 'Rạp 01', format: '2D'}]],
  ['PHIM B', [{time: '21:00', room: 'Rạp 03', format: '2D'}]]]);
});

test('Metiz tách phim: hai tên giống nhau khác nhãn tuổi -> không ghép suất bằng tên', () => {
 const page = block('CÙNG TÊN (P)', [slot('19:00', 'Rạp 01')]) + block('CÙNG TÊN (T16)', [slot('21:00', 'Rạp 02')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate).map(movie => [movie.title, movie.rating, movie.slots[0].time]),
  [['CÙNG TÊN', 'P', '19:00'], ['CÙNG TÊN', 'T16', '21:00']]);
});

test('Metiz tách phim: 200 phim hết giờ trước phim sắp chiếu -> không dừng ở phim hết giờ', () => {
 const expired = Array.from({length: 200}, (_, i) => block(`PHIM HẾT GIỜ ${i}`, [slot('18:00', 'Rạp 01')])).join('');
 const now = '2026-11-21T18:00:00.001+07:00';
 assert.deepEqual(parseMetizShowtimes(expired, fixture.playDate, {now}), []);
 assert.deepEqual(parseMetizShowtimes(expired + block('PHIM SẮP CHIẾU', [slot('18:01', 'Rạp 02')]), fixture.playDate, {now}),
  [{title: 'PHIM SẮP CHIẾU', rating: null, slots: [{time: '18:01', room: 'Rạp 02', format: '2D'}]}]);
});

test('Metiz poster: mỗi phim có ảnh riêng -> gắn đúng ảnh đứng trước tên phim', () => {
 const first = 'https://admin.metiz.vn/Fileuploads/fixture-first.jpg', second = 'https://admin.metiz.vn/Fileuploads/fixture-second.webp';
 const page = `<img src="${first}">` + block('PHIM A', [slot('20:00', 'Rạp 01')]) + `<img src="${second}">` + block('PHIM B', [slot('21:00', 'Rạp 02')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate).map(movie => [movie.title, movie.poster_url]), [['PHIM A', first], ['PHIM B', second]]);
});

test('Metiz poster: phim kế không có ảnh -> không mượn poster phim trước', () => {
 const page = '<img src="https://admin.metiz.vn/Fileuploads/fixture-first.jpg">' + block('PHIM A', [slot('20:00', 'Rạp 01')]) + block('PHIM B', [slot('21:00', 'Rạp 02')]);
 const movies = parseMetizShowtimes(page, fixture.playDate);
 assert.equal(movies[0].poster_url, 'https://admin.metiz.vn/Fileuploads/fixture-first.jpg');
 assert.equal(Object.hasOwn(movies[1], 'poster_url'), false);
 assert.equal(movies[1].slots[0].time, '21:00');
});

test('Metiz poster: HTTP, host giả hoặc định dạng ngoài hợp đồng -> không xuất URL ảnh', () => {
 for (const url of ['http://admin.metiz.vn/Fileuploads/fixture.jpg', 'https://admin.metiz.vn.invalid/Fileuploads/fixture.jpg',
  'https://other.invalid/Fileuploads/fixture.jpg', 'https://admin.metiz.vn/Fileuploads/fixture.svg']) {
  const [movie] = parseMetizShowtimes(`<img src="${url}">` + block('PHIM', [slot('20:00', 'Rạp 01')]), fixture.playDate);
  assert.equal(Object.hasOwn(movie, 'poster_url'), false, url);
  assert.equal(movie.slots[0].time, '20:00');
 }
});

test('Metiz poster: nhiều ảnh trước phim -> chọn ảnh cuối, phim rỗng không làm lệch ảnh', () => {
 const discarded = '<img src="https://admin.metiz.vn/Fileuploads/fixture-discarded.png">' + block('PHIM RỖNG', []);
 const first = '<img src="https://admin.metiz.vn/Fileuploads/fixture-first.jpeg">';
 const last = 'https://admin.metiz.vn/Fileuploads/fixture-last.webp';
 assert.deepEqual(parseMetizShowtimes(discarded + first + `<img src="${last}">` + block('PHIM', [slot('20:00', 'Rạp 01')]), fixture.playDate),
  [{title: 'PHIM', rating: null, slots: [{time: '20:00', room: 'Rạp 01', format: '2D'}], poster_url: last}]);
});

for (const [date, nextDate] of [['2026-11-30', '2026-12-01'], ['2026-12-31', '2027-01-01'], ['2024-02-29', '2024-03-01'], ['2026-02-28', '2026-03-01']]) {
 test(`Metiz lịch qua nửa đêm: ${date} -> suất 00:15 thuộc ${nextDate}`, () => {
  const page = block('PHIM', [slot('00:15', 'Rạp 02'), slot('23:55', 'Rạp 01')]);
  const atMidnightSlot = Date.parse(`${nextDate}T00:15:00+07:00`);
  assert.equal(showtimeStartMs(date, '00:15'), atMidnightSlot);
  assert.deepEqual(parseMetizShowtimes(page, date, {now: `${date}T23:50:00+07:00`})[0].slots.map(s => s.time), ['23:55', '00:15']);
  assert.deepEqual(parseMetizShowtimes(page, date, {now: atMidnightSlot}),
   [{title: 'PHIM', rating: null, slots: [{time: '00:15', room: 'Rạp 02', format: '2D'}]}]);
  assert.deepEqual(parseMetizShowtimes(page, date, {now: atMidnightSlot + 1}), []);
 });
}

test('Metiz ngày chiếu: HTML đảo giờ ở hai phía mốc 05:00 -> sắp theo ngày chiếu, giữ đúng phòng', () => {
 const page = block('PHIM (P)', [slot('04:59', 'Rạp 04'), slot('00:00', 'Rạp 03'), slot('23:59', 'Rạp 02'), slot('05:00', 'Rạp 01')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate, {now: `${fixture.playDate}T05:00:00+07:00`}),
  [{title: 'PHIM', rating: 'P', slots: [
   {time: '05:00', room: 'Rạp 01', format: '2D'}, {time: '23:59', room: 'Rạp 02', format: '2D'},
   {time: '00:00', room: 'Rạp 03', format: '2D'}, {time: '04:59', room: 'Rạp 04', format: '2D'}]}]);
});

test('Metiz ngày chiếu: đúng 04:59 ngày kế và qua một mili giây -> giữ rồi loại suất cuối', () => {
 const page = block('PHIM', [slot('05:00', 'Rạp 01'), slot('04:59', 'Rạp 02')]);
 const lastStart = Date.parse('2026-11-22T04:59:00+07:00');
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate, {now: lastStart}),
  [{title: 'PHIM', rating: null, slots: [{time: '04:59', room: 'Rạp 02', format: '2D'}]}]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate, {now: lastStart + 1}), []);
});

test('Metiz đồng hồ: giá trị 0 hợp lệ -> vẫn lọc suất quá giờ thay vì bỏ lọc', () => {
 const page = block('PHIM', [slot('06:59', 'Rạp 01'), slot('07:00', 'Rạp 02'), slot('07:01', 'Rạp 03')]);
 assert.deepEqual(parseMetizShowtimes(page, '1970-01-01', {now: 0}),
  [{title: 'PHIM', rating: null, slots: [{time: '07:00', room: 'Rạp 02', format: '2D'}, {time: '07:01', room: 'Rạp 03', format: '2D'}]}]);
 assert.deepEqual(parseMetizShowtimes(page, undefined, {now: 0}), []);
});

test('Metiz đầu vào: HTML rỗng hoặc sai kiểu -> mảng rỗng, không suy suất', () => {
 for (const value of [undefined, null, '', false, 0, {}, [], Buffer.from(html)]) {
  assert.deepEqual(parseMetizShowtimes(value, fixture.playDate, {now: fixture.observed_at}), []);
 }
});

test('Metiz định dạng: mỗi suất có f riêng -> lấy đúng 2D và 3D dù cùng giờ', () => {
 assert.deepEqual(parseMetizShowtimes(block('PHIM', [slot('20:00', 'Rạp 01', '3D'), slot('20:00', 'Rạp 02', '2D')]), fixture.playDate),
  [{title: 'PHIM', rating: null, slots: [{time: '20:00', room: 'Rạp 01', format: '3D'}, {time: '20:00', room: 'Rạp 02', format: '2D'}]}]);
});

test('Metiz định dạng: suất giữa thiếu f -> null, không mượn định dạng suất kề', () => {
 const missing = slot('20:00', 'Rạp 02').replace('&amp;f=2D', '');
 const page = block('PHIM', [slot('19:00', 'Rạp 01', '3D'), missing, slot('21:00', 'Rạp 03', '2D')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate)[0].slots,
  [{time: '19:00', room: 'Rạp 01', format: '3D'}, {time: '20:00', room: 'Rạp 02', format: null}, {time: '21:00', room: 'Rạp 03', format: '2D'}]);
});

test('Metiz giải mã: dấu tiếng Việt, emoji, khoảng trắng và ký tự HTML -> giữ tên và phòng từ nguồn', () => {
 const page = block('  &#x110;&#192;\n N&#7860;NG &#x1F3AC; &quot;BẠN&quot; &amp; &lt;3 (K)  ', [slot(' 20:00 ', ' R&#7841;p\n 01 ')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate),
  [{title: 'ĐÀ NẴNG 🎬 "BẠN" & <3', rating: 'K', slots: [{time: '20:00', room: 'Rạp 01', format: '2D'}]}]);
});

test('Metiz HTML thiếu: tiêu đề không đóng trước phim đúng -> bỏ riêng khối hỏng, vẫn đọc phim kế', () => {
 const malformed = '<h4 class="mb-10">PHIM HỎNG' + slot('19:00', 'Rạp 01');
 assert.deepEqual(parseMetizShowtimes(malformed, fixture.playDate), []);
 assert.deepEqual(parseMetizShowtimes(malformed + block('PHIM ĐÚNG (P)', [slot('20:00', 'Rạp 02')]), fixture.playDate),
  [{title: 'PHIM ĐÚNG', rating: 'P', slots: [{time: '20:00', room: 'Rạp 02', format: '2D'}]}]);
});

test('Metiz phép thử đột biến: đổi mốc ngày hoặc loại suất đúng giờ -> kiểm tra đầu ra bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/metiz-showtimes.mjs', import.meta.url), 'utf8');
 const page = block('PHIM', [slot('04:59', 'Rạp 02'), slot('05:00', 'Rạp 01')]);
 const oracle = parse => assert.deepEqual(parse(page, fixture.playDate, {now: `${fixture.playDate}T05:00:00+07:00`}),
  [{title: 'PHIM', rating: null, slots: [{time: '05:00', room: 'Rạp 01', format: '2D'}, {time: '04:59', room: 'Rạp 02', format: '2D'}]}]);
 oracle(parseMetizShowtimes);
 for (const [condition, broken] of [['hour < CINEMA_DAY_CUTOFF_HOUR', 'hour <= CINEMA_DAY_CUTOFF_HOUR'], ['start >= now', 'start > now']]) {
  const mutant = source.replace(condition, broken);
  assert.notEqual(mutant, source, condition);
  const {parseMetizShowtimes: parse} = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
  assert.throws(() => oracle(parse), {code: 'ERR_ASSERTION'}, condition);
 }
});

test('Metiz định dạng dương: f sau dấu hỏi, dấu và hoặc chấm phẩy -> đúng định dạng từng suất', () => {
 const page = block('PHIM', ['?f=3D', '&amp;f=2D', ';f=IMAX'].map((query, i) =>
  `<a onclick="goBooking('x${query}')" class="ticket-btn showtime-slot"><div class="t">20:0${i}</div><div class="r">Rạp 0${i + 1}</div></a>`));
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate), [{title: 'PHIM', rating: null, slots: [
  {time: '20:00', room: 'Rạp 01', format: '3D'}, {time: '20:01', room: 'Rạp 02', format: '2D'},
  {time: '20:02', room: 'Rạp 03', format: 'IMAX'}]}]);
});

test('Metiz định dạng âm: khóa khác hoặc f rỗng -> null, không đoán 2D', () => {
 for (const query of ['?format=3D', '?af=3D', '?F=3D', '?f=', '?f=&amp;r=01', '?f=-3D']) {
  const page = block('PHIM', [slot('20:00', 'Rạp 01').replace('x?d=2026-11-21&amp;f=2D', `x${query}`)]);
  assert.deepEqual(parseMetizShowtimes(page, fixture.playDate),
   [{title: 'PHIM', rating: null, slots: [{time: '20:00', room: 'Rạp 01', format: null}]}], query);
 }
});

test('Metiz phòng biên: hai suất cùng giờ xen phòng rỗng -> giữ phòng riêng và null đúng suất', () => {
 const page = block('PHIM', [slot('20:00', 'Rạp 01', '3D'), slot('20:00', ' \n '), slot('20:00', 'Rạp 03')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate)[0].slots, [
  {time: '20:00', room: 'Rạp 01', format: '3D'}, {time: '20:00', room: null, format: '2D'},
  {time: '20:00', room: 'Rạp 03', format: '2D'}]);
});

test('Metiz giờ âm: giờ có tiền tố, hậu tố hoặc sai miền -> loại, giữ 00:00 và 23:59', () => {
 const invalid = ['-1:00', '24:00', '23:60', '120:00', '20:00Z', '20:00:00', 'lúc 20:00', '20:00 còn vé', '２０:００'];
 const page = block('PHIM', [...invalid.map(time => slot(time, 'Rạp 03')), slot('00:00', 'Rạp 02'), slot('23:59', 'Rạp 01')]);
 assert.deepEqual(parseMetizShowtimes(page, fixture.playDate), [{title: 'PHIM', rating: null, slots: [
  {time: '23:59', room: 'Rạp 01', format: '2D'}, {time: '00:00', room: 'Rạp 02', format: '2D'}]}]);
});

test('Metiz suất biên tải: 500 suất sai trong một phim -> vẫn đọc suất cuối; tất cả sai -> loại phim', () => {
 const invalid = Array.from({length: 500}, (_, i) => slot(i % 2 ? '24:00' : '20:60', 'Rạp 01'));
 assert.deepEqual(parseMetizShowtimes(block('PHIM', invalid), fixture.playDate), []);
 assert.deepEqual(parseMetizShowtimes(block('PHIM', [...invalid, slot('20:00', 'Rạp 02', '3D')]), fixture.playDate),
  [{title: 'PHIM', rating: null, slots: [{time: '20:00', room: 'Rạp 02', format: '3D'}]}]);
});

test('Metiz nối snapshot: job đọc fixture -> kệ rạp giữ đúng suất chưa chiếu, nguồn, giờ kiểm và schema', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'metiz-snapshot-')), outputFile = join(dir, 'showtimes.json'), calls = [];
 try {
  const now = Date.parse(fixture.observed_at);
  const out = await runMovieShowtimesJob({outputFile}, {now: () => now, fetchImpl: async url => {
   if (url === LOTTE_API_URL) return new Response(JSON.stringify({PlaySeqs: {Items: []}, PlaySeqsHeader: {Items: []}}));
   assert.match(url, /^https:\/\/metiz\.vn\/Film\/PartialMovieShowTime\?sId=1&date=2026-11-(?:21|22)$/);
   calls.push(url);
   return new Response(fixture.html);
  }});
  assert.deepEqual(calls.map(url => new URL(url).searchParams.get('date')), [fixture.playDate, '2026-11-22']);
  const saved = JSON.parse(await readFile(outputFile, 'utf8'));
  assert.deepEqual(saved, out);
  const snapshot = buildSnapshot({movieShowtimes: saved}, {now});
  const card = snapshot.shelves.find(shelf => shelf.id === 'danang-cinemas').items.find(item => item.id === 'danang-cinemas:metiz-danang');
  assert.deepEqual(card.showtimes, [
   {time24h: '23:55', format: '2D', room: 'Rạp 01', movie: 'PHIM KIỂM THỬ ĐÀ NẴNG & BẠN'},
   {time24h: '00:15', format: '3D', room: 'Rạp 02', movie: 'PHIM KIỂM THỬ ĐÀ NẴNG & BẠN'}]);
  assert.equal(card.observed_at, fixture.observed_at);
  assert.equal(card.source.checkedAt, fixture.observed_at);
  assert.equal(card.booking_url, METIZ_BOOKING_URL);
  assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('Metiz phép thử đột biến bổ sung: bỏ kiểm giờ hoặc bỏ f -> hợp đồng đầu ra bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/metiz-showtimes.mjs', import.meta.url), 'utf8');
 const page = block('PHIM', [slot('25:00', 'Rạp 01'), slot('20:00', 'Rạp 02', '3D')]);
 const oracle = parse => assert.deepEqual(parse(page, fixture.playDate),
  [{title: 'PHIM', rating: null, slots: [{time: '20:00', room: 'Rạp 02', format: '3D'}]}]);
 oracle(parseMetizShowtimes);
 for (const [condition, broken] of [['if (!SHOWTIME_CLOCK.test(time)) continue;', 'if (false) continue;'],
  ['slots.push({time, room: decode(match[3]) || null, format});', 'slots.push({time, room: decode(match[3]) || null, format: null});']]) {
  const mutant = source.replace(condition, broken);
  assert.notEqual(mutant, source, condition);
  const {parseMetizShowtimes: parse} = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
  assert.throws(() => oracle(parse), {code: 'ERR_ASSERTION'}, condition);
 }
});
