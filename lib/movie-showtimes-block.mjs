import {SHOWTIME_CLOCK, CINEMA_DAY_CUTOFF_HOUR, showtimeOrderMinutes, showtimeStartMs, isUpcomingShowtime, vietnamDate} from './metiz-showtimes.mjs';
// Showtimes block of the snapshot (DN-03). A showtime is a fact about today: it is shown only when it was read within the last 24 hours, and only the slots that have not
// started yet. Anything missing or malformed shows nothing (never a guessed time). Pure; the input is not mutated.
export const SHOWTIME_WINDOW_MS = 24 * 3600000;
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } };
const safeText = value => typeof value === 'string' && value.trim() && !/[<>]|https?:\/\/|javascript:|data:/i.test(value) ? value.trim() : null;
// V2-11080: a film poster is only the ledgered, self-hosted file (/img/danang/poster-*.webp) with its credit; anything else shows no picture.
const posterOf = poster => poster && /^\/img\/danang\/poster-[a-f0-9]{12}\.webp$/.test(poster.src ?? '') && Number.isSafeInteger(poster.width) && Number.isSafeInteger(poster.height) && safeText(poster.credit)
 ? {src: poster.src, width: poster.width, height: poster.height, credit: safeText(poster.credit)} : null;
export function movieShowtimesBlock(file, now = Date.now()) {
 const observed = Date.parse(file?.observed_at);
 if (!Array.isArray(file?.cinemas) || !Number.isFinite(now) || !Number.isFinite(observed) || observed > now || now - observed > SHOWTIME_WINDOW_MS) return undefined;
 const yesterday = vietnamDate(now - 86400000);
 const expires = new Date(observed + SHOWTIME_WINDOW_MS).toISOString(), cinemas = [];
 for (const cinema of file.cinemas) {
  if (!cinema?.cinema_id || !cinema?.name || !https(cinema.source_url) || !https(cinema.booking_url) || !Array.isArray(cinema.days)) continue;
  const days = [];
  for (const day of cinema.days) {
   if (!/^\d{4}-\d{2}-\d{2}$/.test(day?.date ?? '') || day.date < yesterday || !Array.isArray(day.movies)) continue;
   const movies = day.movies.map(movie => ({title: movie?.title, rating: movie?.rating ?? null, ...(posterOf(movie?.poster) ? {poster: posterOf(movie.poster)} : {}), slots: (Array.isArray(movie?.slots) ? movie.slots : [])
     .filter(slot => SHOWTIME_CLOCK.test(slot?.time ?? '') && isUpcomingShowtime(day.date, slot.time, now))
     .sort((a, b) => showtimeOrderMinutes(a.time) - showtimeOrderMinutes(b.time))
     .map(slot => ({time: slot.time, room: slot.room ?? null, format: slot.format ?? null}))})).filter(movie => typeof movie.title === 'string' && movie.title && movie.slots.length);
   if (movies.length) days.push({date: day.date, movies});
  }
  if (days.length) cinemas.push({cinema_id: cinema.cinema_id, name: cinema.name, source_url: cinema.source_url, booking_url: cinema.booking_url, observed_at: file.observed_at, expires_at: expires, days});
 }
 return cinemas.length ? cinemas : undefined;
}
// Today's cinema cards for the danang-cinemas shelf (V2-11061): flat upcoming slots [{time24h, format, room, movie}], observed_at (<= 24h) and official booking_url.
export function cinemaShowtimeCards(file, now = Date.now()) {
 const observed = Date.parse(file?.observed_at);
 if (!Array.isArray(file?.cinemas) || !Number.isFinite(now) || !Number.isFinite(observed) || observed > now || now - observed > SHOWTIME_WINDOW_MS) return [];
 const today = vietnamDate(now), yesterday = vietnamDate(now - 86400000);
 const expires_at = new Date(observed + SHOWTIME_WINDOW_MS).toISOString(), cards = [];
 for (const cinema of file.cinemas) {
  const cinema_id = safeText(cinema?.cinema_id), name = safeText(cinema?.name);
  if (!cinema_id || !name || !https(cinema?.source_url) || !https(cinema?.booking_url) || !Array.isArray(cinema?.days)) continue;
  const collected = [];
  for (const day of cinema.days) {
   if ((day?.date !== today && day?.date !== yesterday) || !Array.isArray(day.movies)) continue;
   for (const movie of day.movies) {
    const title = safeText(movie?.title);
    if (!title) continue;
    for (const slot of Array.isArray(movie?.slots) ? movie.slots : []) {
     if (!SHOWTIME_CLOCK.test(slot?.time ?? '')) continue;
     if (day.date === yesterday && Number(slot.time.slice(0, 2)) >= CINEMA_DAY_CUTOFF_HOUR) continue;
     const startMs = showtimeStartMs(day.date, slot.time);
     if (!Number.isFinite(startMs) || startMs < now) continue;
     collected.push({startMs, time24h: slot.time, format: safeText(slot.format), room: safeText(slot.room), movie: title});
    }
   }
  }
  collected.sort((a, b) => a.startMs - b.startMs || a.movie.localeCompare(b.movie, 'vi') || String(a.room ?? '').localeCompare(String(b.room ?? '')));
  const seen = new Set(), showtimes = [];
  for (const {startMs: _startMs, ...entry} of collected) {
   const key = JSON.stringify([entry.time24h, entry.format, entry.room, entry.movie]);
   if (seen.has(key)) continue;
   seen.add(key);
   showtimes.push(entry);
  }
  cards.push({cinema_id, name, source_url: cinema.source_url, booking_url: cinema.booking_url, observed_at: file.observed_at, expires_at, showtimes: showtimes.length ? showtimes : null});
 }
 return cards;
}
