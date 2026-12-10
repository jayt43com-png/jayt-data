import {SHOWTIME_CLOCK, showtimeOrderMinutes, isUpcomingShowtime} from './metiz-showtimes.mjs';
// Starlight Đà Nẵng (server_id=2): the same three HTML fragments the starlight.vn booking box reads (film list -> dates of a film -> times of a date). No login.
// A film without a title, a date that is not dd/mm/yyyy or a time that is not HH:MM is dropped (never guessed).
export const STARLIGHT_BASE = 'https://starlight.vn';
export const STARLIGHT_SERVER_ID = 2;
export const STARLIGHT_BOOKING_URL = 'https://starlight.vn/lich-chieu.html';
const decode = s => String(s ?? '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const inputs = (html, name) => [...String(html ?? '').matchAll(new RegExp(`<input[^>]*\\bid="([^"]*)"[^>]*\\bvalue="([^"]*)"[^>]*\\bname="${name}"`, 'g'))].map(m => ({id: m[1], value: decode(m[2])})).filter(x => x.id && x.value && x.value !== '0');
// "TRẠI GIAM HẠNH PHÚC (T16)" -> title + rating; "(LT)" lồng tiếng stays in the title.
export function parseStarlightFilms(html) {
 return inputs(html, 'inputFilm').map(({id, value}) => {
  const m = value.match(/^(.*?)\s*\((P|K|T13|T16|T18|C13|C16|C18)\)\s*$/);
  return {id, title: (m ? m[1] : value).trim(), rating: m ? m[2].replace(/^C/, 'T') : null};
 }).filter(f => f.title);
}
// "10/12/2026" -> "2026-12-10"
export function parseStarlightDates(html) {
 return inputs(html, 'inputDate').map(({value}) => { const m = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? {param: value, date: `${m[3]}-${m[2]}-${m[1]}`} : null; }).filter(Boolean);
}
export function parseStarlightTimes(html) {
 return inputs(html, 'inputTime').map(({value}) => value).filter(t => SHOWTIME_CLOCK.test(t));
}
// get(path) -> html text. Returns movies [{title, rating, slots:[{time, room, format}]}] for one Vietnam date, only slots still to come.
export async function readStarlightDay(get, date, {now, serverId = STARLIGHT_SERVER_ID} = {}) {
 const films = parseStarlightFilms(await get(`/Home/GetFilm?id=${serverId}`)), movies = [];
 if (!films.length) throw Error('STARLIGHT_NO_FILMS'); // trang đổi dạng hay bị chặn: không ghi rạp rỗng
 for (const film of films) {
  const day = parseStarlightDates(await get(`/Home/GetDate/?server_id=${serverId}&id=${encodeURIComponent(film.id)}`)).find(d => d.date === date);
  if (!day) continue;
  const times = parseStarlightTimes(await get(`/Home/GetTime/?server_id=${serverId}&id=${encodeURIComponent(film.id)}&date=${encodeURIComponent(day.param)}`))
   .filter(t => !Number.isFinite(now) || isUpcomingShowtime(date, t, now));
  if (times.length) movies.push({title: film.title, rating: film.rating, slots: [...new Set(times)].sort((a, b) => showtimeOrderMinutes(a) - showtimeOrderMinutes(b)).map(time => ({time, room: null, format: null}))});
 }
 return movies;
}
