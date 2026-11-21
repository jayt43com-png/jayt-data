// Metiz Da Nang official public showtime page (GET metiz.vn/Film/PartialMovieShowTime?sId=1&date=YYYY-MM-DD, HTML). Only what the page prints: title, rating label, room,
// format (the f= parameter of the slot's own booking call) and the 24h start time. A slot whose time is not a real HH:MM is ignored, never repaired.
export const METIZ_BOOKING_URL = 'https://metiz.vn/lich-chieu-phim.html'; // booking itself needs a login on metiz.vn: the card points to the official schedule page
const decode = value => String(value ?? '').replace(/&#(\d+);/g, (_all, code) => String.fromCodePoint(Number(code))).replace(/&#x([0-9a-f]+);/gi, (_all, code) => String.fromCodePoint(parseInt(code, 16)))
 .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function parseMetizShowtimes(html, date) {
 if (typeof html !== 'string' || !html) return [];
 const movies = [];
 for (const chunk of html.split(/<h4 class="mb-10"[^>]*>/).slice(1)) {
  const end = chunk.indexOf('</h4>'); if (end < 0) continue;
  let title = decode(chunk.slice(0, end).replace(/<[^>]+>/g, ' ')), rating = null;
  const tail = /\s*\((P|K|C|T13|T16|T18)\)\s*$/.exec(title);
  if (tail) { rating = tail[1]; title = title.slice(0, tail.index).trim(); }
  const slots = [];
  for (const match of chunk.slice(end).matchAll(/onclick="([^"]*)"[^>]*class="ticket-btn showtime-slot"[\s\S]*?<div class="t">([^<]*)<\/div>\s*<div class="r">([^<]*)<\/div>/g)) {
   const time = decode(match[2]); if (!CLOCK.test(time)) continue;
   const format = /[?&;]f=([0-9A-Za-z]+)/.exec(decode(match[1]))?.[1] ?? null;
   slots.push({time, room: decode(match[3]) || null, format});
  }
  if (title && slots.length) movies.push({title, rating, date, slots});
 }
 return movies.map(({date: _date, ...movie}) => movie);
}
