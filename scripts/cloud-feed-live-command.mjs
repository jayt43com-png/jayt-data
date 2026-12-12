import {readFile, writeFile, rename} from 'node:fs/promises';
import {runMovieShowtimesJob} from './movie-showtimes-job.mjs';

// 12/12 M5: doc lai lich rap ghi de tep nen mat truong poster -> gan lai anh ngay sau do, chi giu anh trang that tra duoc.
export async function refreshPosters({fetchImpl = globalThis.fetch, file = 'state/out/movie-showtimes.json'} = {}) {
 const {runMoviePosterJob, dropUnservedPosters} = await import('./movie-poster-job.mjs');
 const stats = await runMoviePosterJob({fetchImpl}), data = JSON.parse(await readFile(file, 'utf8')), served = await dropUnservedPosters(data, {fetchImpl});
 await writeFile(file + '.tmp', JSON.stringify(data, null, 1) + '\n'); await rename(file + '.tmp', file);
 console.log('MOVIE_POSTERS ' + JSON.stringify({...stats, ...served}));
}

// Shared live command boundary; the CLI retains its failure recording and exit code.
// Inject the runner so this boundary never imports the CLI that is awaiting it.
export async function runLiveCommand(options, runLive, {refreshShowtimes = (jobOptions, deps) => runMovieShowtimesJob(jobOptions, deps), attachPosters} = {}) {
 const env = options.env ?? process.env;
 // Refresh both cinemas before runLive reads movie-showtimes.json for the snapshot.
 // Peak-light keeps its short commerce budget; failed sources retain the last file.
 if (!options.peakLight && ['ACCESSTRADE_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].every(key => env[key]?.trim())) {
  try { await refreshShowtimes({}, {fetchImpl: options.fetchImpl ?? globalThis.fetch}); }
  catch { console.error('MOVIE_SHOWTIMES_REFRESH_HELD'); }
  // refreshShowtimes duoc thay (test) ma khong kem attachPosters thi khong goi mang lay anh
  try { const attach = attachPosters ?? (arguments[2]?.refreshShowtimes ? null : refreshPosters); if (attach) await attach({fetchImpl: options.fetchImpl ?? globalThis.fetch}); }
  catch { console.error('MOVIE_POSTERS_HELD'); }
 }
 const result = await runLive(options);
 console.log('Cloud feed status:', result.status, 'snapshot:', result.publication, result.reason ?? '');
 return result;
}
