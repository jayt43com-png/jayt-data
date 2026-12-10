import {mkdir, writeFile, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseMetizShowtimes, METIZ_BOOKING_URL} from '../lib/metiz-showtimes.mjs';
import {parseLotteShowtimes, LOTTE_BOOKING_URL, LOTTE_API_URL, LOTTE_CINEMA_ID} from '../lib/lotte-showtimes.mjs';
import {readStarlightDay, STARLIGHT_BASE, STARLIGHT_BOOKING_URL} from '../lib/starlight-showtimes.mjs';

// Metiz official showtimes for today and tomorrow (Vietnam date). One light GET per day, a clear User-Agent, no login, no private API. A failed request keeps the last file.
const OUTPUT = 'state/out/movie-showtimes.json', BASE = 'https://metiz.vn/Film/PartialMovieShowTime?sId=1';
const localDate = time => new Date(time + 7 * 3600000).toISOString().slice(0, 10);
const LOTTE_URL = LOTTE_API_URL, LOTTE_CINEMA = LOTTE_CINEMA_ID, UA = 'JayT-data-job (+https://jayt43.com)';
async function readMetiz(date, fetchImpl, at) {
 const response = await fetchImpl(`${BASE}&date=${date}`, {headers: {'user-agent': UA, accept: 'text/html'}, signal: AbortSignal.timeout(20000)});
 if (!response.ok) throw Error('METIZ_HTTP_' + response.status);
 return parseMetizShowtimes(await response.text(), date, {now: at});
}
async function readLotte(date, fetchImpl, at) {
 const param = JSON.stringify({MethodName: 'GetPlaySequence', channelType: 'HO', osType: 'Chrome', osVersion: 'Chrome', playDate: date, cinemaID: LOTTE_CINEMA, representationMovieCode: ''});
 const response = await fetchImpl(LOTTE_URL, {method: 'POST', headers: {'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded'}, body: 'paramList=' + encodeURIComponent(param), signal: AbortSignal.timeout(20000)});
 if (!response.ok) throw Error('LOTTE_HTTP_' + response.status);
 return parseLotteShowtimes(JSON.parse(await response.text()), {now: at, playDate: date});
}
// 10/12 M5: Starlight Đà Nẵng = rạp thứ 3 (Lotte trả 403 cho máy GitHub); 3 mảnh HTML của hộp đặt vé, mỗi lượt <= 1 + 2 x số phim GET.
async function readStarlight(date, fetchImpl, at) {
 const get = async path => { const r = await fetchImpl(STARLIGHT_BASE + path, {headers: {'user-agent': UA, accept: 'text/html'}, signal: AbortSignal.timeout(20000)}); if (!r.ok) throw Error('STARLIGHT_HTTP_' + r.status); return r.text(); };
 return readStarlightDay(get, date, {now: at});
}
// Each cinema is read on its own: one failing does not drop the other. Nothing readable at all keeps the last file and throws.
export async function runMovieShowtimesJob({outputFile = OUTPUT} = {}, {fetchImpl = globalThis.fetch, now = Date.now} = {}) {
 const at = now(), dates = [0, 1].map(delta => localDate(at + delta * 86400000)), cinemas = [];
 for (const source of [
  {cinema_id: 'metiz-danang', name: 'Metiz Đà Nẵng', source_url: BASE, booking_url: METIZ_BOOKING_URL, read: readMetiz},
  {cinema_id: 'lotte-danang', name: 'Lotte Cinema Đà Nẵng', source_url: LOTTE_URL, booking_url: LOTTE_BOOKING_URL, read: readLotte},
  {cinema_id: 'starlight-danang', name: 'Starlight Đà Nẵng', source_url: STARLIGHT_BASE + '/lich-chieu.html', booking_url: STARLIGHT_BOOKING_URL, read: readStarlight}]) {
  try {
   const days = [];
   for (const date of dates) days.push({date, movies: await source.read(date, fetchImpl, at)});
   const {read, ...cinema} = source; cinemas.push({...cinema, days});
  } catch (error) { console.error('SHOWTIMES_SOURCE_FAILED ' + source.cinema_id + ' ' + error.message); }
 }
 if (!cinemas.length) throw Error('SHOWTIMES_ALL_SOURCES_FAILED');
 const result = {schema: 'jayt-movie-showtimes-v1', observed_at: new Date(at).toISOString(), cinemas};
 const file = resolve(outputFile), temporary = file + '.' + randomUUID() + '.tmp';
 await mkdir(dirname(file), {recursive: true});
 await writeFile(temporary, JSON.stringify(result, null, 1) + '\n', {flag: 'wx'}); await rename(temporary, file);
 return result;
}if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { const out = await runMovieShowtimesJob(); console.log('MOVIE_SHOWTIMES ' + out.cinemas.map(c => c.cinema_id + ' ' + c.days.map(day => day.date + ':' + day.movies.reduce((sum, movie) => sum + movie.slots.length, 0)).join(' ')).join(' | ')); }
 catch (error) { console.error(error.message); process.exitCode = 1; }
}
