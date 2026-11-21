// Lotte Cinema Da Nang (cinemaID 1|6|8007): the JSON the lottecinemavn.com ticketing page itself reads (no login). PlaySeqs.Items are the slots still to be played;
// PlaySeqsHeader.Items carry the movie name and 2D/3D, joined by the full code set. A slot without a header or with a bad time is dropped (never guessed).
export const LOTTE_BOOKING_URL = 'https://www.lottecinemavn.com/';
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const JOIN = ['MovieCode', 'FilmCode', 'TranslationDivisionCode', 'ScreenDivisionCode', 'SoundTypeCode', 'AccompanyTypeCode', 'FourDTypeCode'];
const keyOf = row => JOIN.map(name => String(row?.[name])).join('|');
export function parseLotteShowtimes(body) {
 const seqs = body?.PlaySeqs?.Items, headers = body?.PlaySeqsHeader?.Items;
 if (body?.IsOK === false || !Array.isArray(seqs) || !Array.isArray(headers)) return [];
 const byKey = new Map(headers.filter(row => typeof row?.MovieName === 'string' && row.MovieName.trim()).map(row => [keyOf(row), row]));
 const movies = new Map();
 for (const slot of seqs) {
  const header = byKey.get(keyOf(slot));
  if (!header || !CLOCK.test(slot?.StartTime ?? '')) continue;
  const title = header.MovieName.trim(), key = title + '|' + header.MovieCode, grade = Number(header.ViewGradeCode);
  if (!movies.has(key)) movies.set(key, {title, rating: [13, 16, 18].includes(grade) ? 'T' + grade : null, slots: []});
  movies.get(key).slots.push({time: slot.StartTime, room: typeof slot.ScreenName === 'string' && slot.ScreenName ? slot.ScreenName : null, format: typeof header.FilmName === 'string' && header.FilmName ? header.FilmName : null});
 }
 return [...movies.values()].map(movie => ({...movie, slots: movie.slots.sort((a, b) => a.time.localeCompare(b.time))}));
}
