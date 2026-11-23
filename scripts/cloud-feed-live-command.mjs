import {runMovieShowtimesJob} from './movie-showtimes-job.mjs';

// Shared live command boundary; the CLI retains its failure recording and exit code.
// Inject the runner so this boundary never imports the CLI that is awaiting it.
export async function runLiveCommand(options, runLive, {refreshShowtimes = (jobOptions, deps) => runMovieShowtimesJob(jobOptions, deps)} = {}) {
 const env = options.env ?? process.env;
 // Refresh both cinemas before runLive reads movie-showtimes.json for the snapshot.
 // Peak-light keeps its short commerce budget; failed sources retain the last file.
 if (!options.peakLight && ['ACCESSTRADE_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].every(key => env[key]?.trim())) {
  try { await refreshShowtimes({}, {fetchImpl: options.fetchImpl ?? globalThis.fetch}); }
  catch { console.error('MOVIE_SHOWTIMES_REFRESH_HELD'); }
 }
 const result = await runLive(options);
 console.log('Cloud feed status:', result.status, 'snapshot:', result.publication, result.reason ?? '');
 return result;
}
