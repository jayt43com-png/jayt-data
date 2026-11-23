import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import fixture from './fixtures/V2-11088/lotte-showtimes.json' with {type: 'json'};
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {parseLotteShowtimes, LOTTE_API_URL, LOTTE_CINEMA_ID} from '../lib/lotte-showtimes.mjs';
import {runMovieShowtimesJob} from '../scripts/movie-showtimes-job.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const keys = ['MovieCode', 'FilmCode', 'TranslationDivisionCode', 'ScreenDivisionCode', 'SoundTypeCode', 'AccompanyTypeCode', 'FourDTypeCode'];
const options = {now: fixture.observed_at, playDate: '2026-11-23'};
const expected = [{title: 'PHIM KIỂM THỬ ĐÀ NẴNG', rating: 'T16', slots: [{time: '18:00', room: 'Screen01', format: '2D'}]}];

test('ghép Lotte dương: đủ mã, mã 0 và mã số dạng chuỗi -> đúng tên, giờ, phòng và định dạng', () => {
 const body = structuredClone(fixture);
 for (const key of keys) body.PlaySeqs.Items[0][key] = String(body.PlaySeqs.Items[0][key]);
 assert.deepEqual(parseLotteShowtimes(body, options), expected);
});

test('ghép Lotte âm: thiếu từng mã ở cả suất và header -> không đoán tên phim', () => {
 for (const key of keys) {
  const body = structuredClone(fixture);
  delete body.PlaySeqs.Items[0][key];
  delete body.PlaySeqsHeader.Items[0][key];
  assert.deepEqual(parseLotteShowtimes(body, options), [], key);
 }
});

test('ghép Lotte âm: mã rỗng, null hoặc sai kiểu -> loại suất thiếu bằng chứng', () => {
 for (const value of ['', '  ', null, false, {}, [], ['fixture-11088'], NaN, Infinity]) {
  const body = structuredClone(fixture);
  body.PlaySeqs.Items[0].MovieCode = value;
  body.PlaySeqsHeader.Items[0].MovieCode = value;
  assert.deepEqual(parseLotteShowtimes(body, options), [], String(value));
 }
});

test('ghép Lotte biên khóa: dấu phân cách trong hai mã khác nhau -> không ghép nhầm header', () => {
 const body = structuredClone(fixture);
 Object.assign(body.PlaySeqs.Items[0], {MovieCode: 'film|200', FilmCode: '300'});
 Object.assign(body.PlaySeqsHeader.Items[0], {MovieCode: 'film', FilmCode: '200|300'});
 assert.deepEqual(parseLotteShowtimes(body, options), []);
});

test('ghép Lotte biên tải: 200 suất thiếu mã và header thiếu mã -> giữ suất hợp lệ; tất cả lỗi -> rỗng', () => {
 const body = structuredClone(fixture), invalidSlot = {...body.PlaySeqs.Items[0]}, invalidHeader = {...body.PlaySeqsHeader.Items[0]};
 delete invalidSlot.FourDTypeCode;
 delete invalidHeader.FourDTypeCode;
 body.PlaySeqs.Items.unshift(...Array.from({length: 200}, () => ({...invalidSlot})));
 body.PlaySeqsHeader.Items.unshift(null, invalidHeader);
 assert.deepEqual(parseLotteShowtimes(body, options), expected);
 body.PlaySeqs.Items.pop();
 assert.deepEqual(parseLotteShowtimes(body, options), []);
});

test('ghép Lotte nối dây: POST GetPlaySequence qua job -> Metiz và Lotte có giờ thật trong snapshot', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'lotte-contract-')), outputFile = join(dir, 'showtimes.json'), requests = [];
 try {
  const now = Date.parse(fixture.observed_at);
  const out = await runMovieShowtimesJob({outputFile}, {now: () => now, fetchImpl: async (url, init) => {
   if (url === LOTTE_API_URL) {
    assert.equal(init.method, 'POST');
    const params = JSON.parse(new URLSearchParams(init.body).get('paramList'));
    requests.push(params);
    assert.equal(params.MethodName, 'GetPlaySequence');
    assert.equal(params.cinemaID, LOTTE_CINEMA_ID);
    const body = structuredClone(fixture);
    body.PlaySeqs.Items[0].PlayDt = params.playDate;
    return new Response(JSON.stringify(body));
   }
   assert.match(url, /^https:\/\/metiz\.vn\/Film\/PartialMovieShowTime\?/);
   return new Response('<h4 class="mb-10">PHIM METIZ (T16)</h4><a onclick="x?f=2D" class="ticket-btn showtime-slot"><div class="t">19:00</div><div class="r">Rạp 01</div></a>');
  }});
  assert.deepEqual(requests.map(row => row.playDate), ['2026-11-23', '2026-11-24']);
  assert.deepEqual(JSON.parse(await readFile(outputFile, 'utf8')), out);
  const snapshot = buildSnapshot({movieShowtimes: out}, {now});
  const cards = snapshot.shelves.find(shelf => shelf.id === 'danang-cinemas').items;
  assert.deepEqual(cards.find(card => card.id === 'danang-cinemas:lotte-danang').showtimes,
   [{time24h: '18:00', room: 'Screen01', format: '2D', movie: expected[0].title}]);
  assert.equal(cards.find(card => card.id === 'danang-cinemas:metiz-danang').showtimes[0].time24h, '19:00');
  assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'PASS');
 } finally { await rm(dir, {recursive: true, force: true}); }
});
