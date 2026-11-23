import {SHOWTIME_CLOCK, CINEMA_DAY_CUTOFF_HOUR, showtimeOrderMinutes, isUpcomingShowtime, vietnamDate} from './metiz-showtimes.mjs';
// Lotte Cinema Da Nang (cinemaID 1|6|8007): the JSON the lottecinemavn.com ticketing page itself reads (no login). PlaySeqs.Items are the slots still to be played;
// PlaySeqsHeader.Items carry the movie name and 2D/3D, joined by the full code set. A slot without a header or with a bad time is dropped (never guessed).
export const LOTTE_BOOKING_URL = 'https://www.lottecinemavn.com/';
export const LOTTE_API_URL = 'https://www.lottecinemavn.com/LCWS/Ticketing/TicketingData.aspx';
export const LOTTE_CINEMA_ID = '1|6|8007';
const JOIN = ['MovieCode', 'FilmCode', 'TranslationDivisionCode', 'ScreenDivisionCode', 'SoundTypeCode', 'AccompanyTypeCode', 'FourDTypeCode'];
const keyOf = row => {
 const values = JOIN.map(name => row?.[name]);
 // Every join component is evidence; missing codes must never match each other.
 if (values.some(value => typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value)) || typeof value === 'string' && !value.trim())) return null;
 return JSON.stringify(values.map(String));
};
const normalizeDate = value => {
 if (typeof value !== 'string') return null;
 const trimmed = value.trim();
 if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
 if (/^\d{8}$/.test(trimmed)) return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
 return null;
};
const businessDate = ms => {
 const local = new Date(ms + 7 * 3600000);
 return vietnamDate(ms - (local.getUTCHours() < CINEMA_DAY_CUTOFF_HOUR ? 86400000 : 0));
};
export function parseLotteShowtimes(body, {now, playDate} = {}) {
 const seqs = body?.PlaySeqs?.Items, headers = body?.PlaySeqsHeader?.Items;
 if (body?.IsOK === false || !Array.isArray(seqs) || !Array.isArray(headers)) return [];
 const effectiveNow = now === undefined || now === null ? NaN : typeof now === 'string' ? Date.parse(now) : now;
 if (now !== undefined && now !== null && !Number.isFinite(effectiveNow)) return [];
 const defaultDate = normalizeDate(playDate) ?? (Number.isFinite(effectiveNow) ? businessDate(effectiveNow) : null);
 const byKey = new Map(headers.filter(row => keyOf(row) !== null && typeof row?.MovieName === 'string' && row.MovieName.trim()).map(row => [keyOf(row), row]));
 const movies = new Map();
 for (const slot of seqs) {
  const header = byKey.get(keyOf(slot));
  if (!header || !SHOWTIME_CLOCK.test(slot?.StartTime ?? '')) continue;
  const date = normalizeDate(slot?.PlayDt ?? slot?.PlayDate) ?? defaultDate;
  if (Number.isFinite(effectiveNow) && !isUpcomingShowtime(date, slot.StartTime, effectiveNow)) continue;
  const title = header.MovieName.trim(), key = title + '|' + header.MovieCode, grade = Number(header.ViewGradeCode);
  if (!movies.has(key)) movies.set(key, {title, rating: [13, 16, 18].includes(grade) ? 'T' + grade : null, slots: []});
  movies.get(key).slots.push({time: slot.StartTime, room: typeof slot.ScreenName === 'string' && slot.ScreenName ? slot.ScreenName : null, format: typeof header.FilmName === 'string' && header.FilmName ? header.FilmName : null});
 }
 return [...movies.values()].map(movie => ({...movie, slots: movie.slots.sort((a, b) => showtimeOrderMinutes(a.time) - showtimeOrderMinutes(b.time) || String(a.room ?? '').localeCompare(String(b.room ?? '')))}));
}
