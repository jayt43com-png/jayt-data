// Showtimes block of the snapshot (DN-03). A showtime is a fact about today: it is shown only when it was read within the last 24 hours, and only the slots that have not
// started yet. Anything missing or malformed shows nothing (never a guessed time). Pure; the input is not mutated.
export const SHOWTIME_WINDOW_MS = 24 * 3600000;
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } };
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function movieShowtimesBlock(file, now = Date.now()) {
 const observed = Date.parse(file?.observed_at);
 if (!Array.isArray(file?.cinemas) || !Number.isFinite(observed) || observed > now || now - observed > SHOWTIME_WINDOW_MS) return undefined;
 const local = new Date(now + 7 * 3600000).toISOString(), today = local.slice(0, 10), minutes = Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
 const expires = new Date(observed + SHOWTIME_WINDOW_MS).toISOString(), cinemas = [];
 for (const cinema of file.cinemas) {
  if (!cinema?.cinema_id || !cinema?.name || !https(cinema.source_url) || !https(cinema.booking_url) || !Array.isArray(cinema.days)) continue;
  const days = [];
  for (const day of cinema.days) {
   if (!/^\d{4}-\d{2}-\d{2}$/.test(day?.date ?? '') || day.date < today || !Array.isArray(day.movies)) continue;
   const movies = day.movies.map(movie => ({title: movie?.title, rating: movie?.rating ?? null, slots: (Array.isArray(movie?.slots) ? movie.slots : [])
     .filter(slot => CLOCK.test(slot?.time ?? '') && (day.date > today || Number(slot.time.slice(0, 2)) * 60 + Number(slot.time.slice(3)) >= minutes))
     .map(slot => ({time: slot.time, room: slot.room ?? null, format: slot.format ?? null}))})).filter(movie => typeof movie.title === 'string' && movie.title && movie.slots.length);
   if (movies.length) days.push({date: day.date, movies});
  }
  if (days.length) cinemas.push({cinema_id: cinema.cinema_id, name: cinema.name, source_url: cinema.source_url, booking_url: cinema.booking_url, observed_at: file.observed_at, expires_at: expires, days});
 }
 return cinemas.length ? cinemas : undefined;
}
