import {parseLedgerCsv} from './editorial-ledger-csv.mjs';
import {sourceTime} from './data-window.mjs';
import {DAY, plain, localDate, dateTime, validDate, httpsSource} from './recurring-events.mjs';

// Identity/domain only, copied from the existing cinema_review_queue; not verified schedules.
export const CINEMAS = {cgv: 'cgv.vn', galaxy: 'galaxycine.vn', metiz: 'metiz.vn', lotte: 'lottecinemavn.com', starlight: 'starlight.vn'};
export const SHOWTIME_COLUMNS = ['cinema_id', 'movie', 'age_rating', 'showtimes', 'booking_url', 'source_url', 'source_type', 'verified_by', 'verified_at', 'status'];
export const parseShowtimesCsv = bytes => parseLedgerCsv(bytes, {columns: SHOWTIME_COLUMNS});
export function officialBooking(url, cinema, fixtureOnly = false) {
 if (!Object.hasOwn(CINEMAS, cinema) || !httpsSource(url, fixtureOnly)) return false;
 const host = new URL(url).hostname;
 return [CINEMAS[cinema], `www.${CINEMAS[cinema]}`].includes(host) || fixtureOnly && host === `${cinema}.example.invalid`;
}

export function collectShowtimes(rows, {now = Date.now(), fixtureOnly = false, evidenceOnly = false, retainElapsed = false} = {}) {
 if (!Array.isArray(rows) || !Number.isFinite(now)) throw Error('SHOWTIMES_INPUT_INVALID');
 const records = [], held = [], candidates = [];
 for (const [index, row] of rows.entries()) {
  const verified = sourceTime(row?.verified_at), expires = verified + DAY;
  let reason = null;
  if (!row || !Object.hasOwn(CINEMAS, row.cinema_id) || !plain(row.movie) || !['P', 'K', 'T13', 'T16', 'T18', 'C'].includes(row.age_rating)) reason = 'CINEMA_MOVIE_OR_RATING_INVALID';
  else if (row.status !== 'verified' || !plain(row.verified_by) || row.source_type !== 'official_site' ||
    !httpsSource(row.source_url, fixtureOnly) || !officialBooking(row.booking_url, row.cinema_id, fixtureOnly) || !fixtureOnly && row.fixtureOnly === true) reason = 'SHOWTIME_EVIDENCE_INVALID';
  else if (!validDate(row.show_date) || !Number.isFinite(verified) || verified > now) reason = 'SHOWTIME_TIME_INVALID';
  else if (now >= expires) reason = 'EXPIRED_24H';
  else if (!evidenceOnly && row.show_date !== localDate(now)) reason = 'NOT_TODAY';
  const times = typeof row?.showtimes === 'string' ? row.showtimes.split('|') : [];
  if (!reason && (!times.length || new Set(times).size !== times.length || times.some(time => !/^(?:(?:18|19|20|21):[0-5]\d|22:00)$/.test(time)))) reason = 'SHOWTIME_OUTSIDE_18_22';
  if (reason) { held.push({row: index + 2, cinema_id: row?.cinema_id ?? null, reason}); continue; }
  const upcoming = times.map(time => dateTime(row.show_date, time)).filter(time => evidenceOnly || (retainElapsed ? time >= now : time > now)).sort((a, b) => a - b);
  if (!upcoming.length && !retainElapsed) { held.push({row: index + 2, cinema_id: row.cinema_id, reason: 'NO_UPCOMING_SHOWTIMES'}); continue; }
  candidates.push({row: index + 2, record: {...row, verified_at: new Date(verified).toISOString(),
   expires_at: new Date(expires).toISOString(), showtimes: (retainElapsed ? times.map(time => dateTime(row.show_date, time)).sort((a, b) => a - b) : upcoming).map(time => new Date(time).toISOString())}});
 }
 for (const candidate of candidates) {
  if (candidates.filter(other => other.record.cinema_id === candidate.record.cinema_id && other.record.movie === candidate.record.movie).length > 1)
   held.push({row: candidate.row, cinema_id: candidate.record.cinema_id, reason: 'DUPLICATE_CINEMA_MOVIE'});
  else records.push(candidate.record);
 }
 return {records, held, fixtureOnly};
}
