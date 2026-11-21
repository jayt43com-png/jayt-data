import {mkdir, writeFile, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseMetizShowtimes, METIZ_BOOKING_URL} from '../lib/metiz-showtimes.mjs';

// Metiz official showtimes for today and tomorrow (Vietnam date). One light GET per day, a clear User-Agent, no login, no private API. A failed request keeps the last file.
const OUTPUT = 'state/out/movie-showtimes.json', BASE = 'https://metiz.vn/Film/PartialMovieShowTime?sId=1';
const localDate = time => new Date(time + 7 * 3600000).toISOString().slice(0, 10);
export async function runMovieShowtimesJob({outputFile = OUTPUT} = {}, {fetchImpl = globalThis.fetch, now = Date.now} = {}) {
 const at = now(), days = [];
 for (const delta of [0, 1]) {
  const date = localDate(at + delta * 86400000), response = await fetchImpl(`${BASE}&date=${date}`, {headers: {'user-agent': 'JayT-data-job (+https://jayt43.com)', accept: 'text/html'}, signal: AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('METIZ_HTTP_' + response.status);
  days.push({date, movies: parseMetizShowtimes(await response.text(), date)});
 }
 const result = {schema: 'jayt-movie-showtimes-v1', observed_at: new Date(at).toISOString(),
  cinemas: [{cinema_id: 'metiz-danang', name: 'Metiz Đà Nẵng', source_url: BASE, booking_url: METIZ_BOOKING_URL, days}]};
 const file = resolve(outputFile), temporary = file + '.' + randomUUID() + '.tmp';
 await mkdir(dirname(file), {recursive: true});
 await writeFile(temporary, JSON.stringify(result, null, 1) + '\n', {flag: 'wx'}); await rename(temporary, file);
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { const out = await runMovieShowtimesJob(); console.log('MOVIE_SHOWTIMES ' + out.cinemas[0].days.map(day => day.date + ':' + day.movies.reduce((sum, movie) => sum + movie.slots.length, 0)).join(' ')); }
 catch (error) { console.error(error.message); process.exitCode = 1; }
}
