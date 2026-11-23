// Metiz Da Nang official public showtime page (GET metiz.vn/Film/PartialMovieShowTime?sId=1&date=YYYY-MM-DD, HTML). Only what the page prints: title, rating label, room,
// format (the f= parameter of the slot's own booking call) and the 24h start time. A slot whose time is not a real HH:MM is ignored, never repaired.
export const METIZ_BOOKING_URL = 'https://metiz.vn/lich-chieu-phim.html'; // booking itself needs a login on metiz.vn: the card points to the official schedule page
const decode = value => String(value ?? '').replace(/&#(\d+);/g, (_all, code) => String.fromCodePoint(Number(code))).replace(/&#x([0-9a-f]+);/gi, (_all, code) => String.fromCodePoint(parseInt(code, 16)))
 .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export const SHOWTIME_CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const CINEMA_DAY_CUTOFF_HOUR = 5;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const VN_OFFSET_MS = 7 * 3600000;
export const vietnamDate = ms => Number.isFinite(ms) ? new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10) : null;
export function showtimeOrderMinutes(time) {
 if (!SHOWTIME_CLOCK.test(time ?? '')) return NaN;
 const hour = Number(time.slice(0, 2)), minute = Number(time.slice(3, 5));
 return (hour < CINEMA_DAY_CUTOFF_HOUR ? hour + 24 : hour) * 60 + minute;
}
export function showtimeStartMs(playDate, time) {
 if (!ISO_DATE.test(playDate ?? '') || !SHOWTIME_CLOCK.test(time ?? '')) return NaN;
 const base = Date.parse(`${playDate}T00:00:00+07:00`);
 if (!Number.isFinite(base) || new Date(base + VN_OFFSET_MS).toISOString().slice(0, 10) !== playDate) return NaN;
 return base + showtimeOrderMinutes(time) * 60000;
}
export function isUpcomingShowtime(playDate, time, now) {
 if (!Number.isFinite(now)) return SHOWTIME_CLOCK.test(time ?? '');
 const start = showtimeStartMs(playDate, time);
 return Number.isFinite(start) && start >= now;
}
export function parseMetizShowtimes(html, date, {now} = {}) {
 if (typeof html !== 'string' || !html) return [];
 const effectiveNow = now === undefined || now === null ? NaN : typeof now === 'string' ? Date.parse(now) : now;
 if (now !== undefined && now !== null && !Number.isFinite(effectiveNow)) return [];
 const movies = [];
 const parts = html.split(/<h4 class="mb-10"[^>]*>/);
 for (const [index, chunk] of parts.entries()) {
  if (index === 0) continue;
  // The poster <img> sits just before the title block of its own film, i.e. at the end of the previous chunk.
  const poster_url = [...parts[index - 1].matchAll(/<img[^>]+src="(https:\/\/admin\.metiz\.vn\/Fileuploads\/[^"]+\.(?:jpe?g|png|webp))"/gi)].map(m => m[1]).at(-1) ?? null;
  const end = chunk.indexOf('</h4>'); if (end < 0) continue;
  let title = decode(chunk.slice(0, end).replace(/<[^>]+>/g, ' ')), rating = null;
  const tail = /\s*\((P|K|C|T13|T16|T18)\)\s*$/.exec(title);
  if (tail) { rating = tail[1]; title = title.slice(0, tail.index).trim(); }
  const slots = [];
  for (const match of chunk.slice(end).matchAll(/onclick="([^"]*)"[^>]*class="ticket-btn showtime-slot"[\s\S]*?<div class="t">([^<]*)<\/div>\s*<div class="r">([^<]*)<\/div>/g)) {
   const time = decode(match[2]); if (!SHOWTIME_CLOCK.test(time)) continue;
   if (Number.isFinite(effectiveNow) && !isUpcomingShowtime(date, time, effectiveNow)) continue;
   const format = /[?&;]f=([0-9A-Za-z]+)/.exec(decode(match[1]))?.[1] ?? null;
   slots.push({time, room: decode(match[3]) || null, format});
  }
  slots.sort((a, b) => showtimeOrderMinutes(a.time) - showtimeOrderMinutes(b.time));
  if (title && slots.length) movies.push({title, rating, date, slots, ...(poster_url ? {poster_url} : {})});
 }
 return movies.map(({date: _date, ...movie}) => movie);
}
