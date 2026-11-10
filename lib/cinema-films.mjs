import {sourceTime} from './data-window.mjs';
import {localDate, evidenceValid} from './recurring-events.mjs';
import {pickCinemaPoster} from './image-picker.mjs';

export const AGE_ORDER = ['P', 'K', 'T13', 'T16', 'T18', 'C'];
export function cinemaFields(row, {now = Date.now(), imageRegistry, ledger, fixtureOnly = false} = {}) {
 const rating = row.age_rating ?? row.rating_age;
 const times = (Array.isArray(row.showtimes) ? row.showtimes : row.nextShowtimes ?? []).filter(time =>
  sourceTime(time) >= now && localDate(sourceTime(time)) === localDate(now)).sort((a, b) => sourceTime(a) - sourceTime(b));
 const poster = pickCinemaPoster(row.movie_id ?? row.movie ?? row.title, imageRegistry, {now, fixtureOnly});
 // Only an exact ticket category can bind a ledger price to a film/showing.
 const prices = (ledger?.records ?? []).filter(price => price.type === 'cinema_price' && price.venue_id === row.cinema_id &&
  (!row.ticket_field || price.field === row.ticket_field) && /^ticket:[a-z0-9_-]+$/.test(price.field) && price.unit === 'VND/ticket' &&
  Number.isSafeInteger(price.value) && price.value >= 10000 && price.value <= 1000000 && evidenceValid(price, now, 7 * 86400000, fixtureOnly));
 const price = prices.length === 1 ? prices[0] : null;
 return {...(AGE_ORDER.includes(rating) ? {rating_age: rating} : {}), nextShowtimes: times,
  ...(times.length ? {next_showtime: times[0]} : {}), spotlight: times.length > 0 && AGE_ORDER.indexOf(rating) >= 0 && AGE_ORDER.indexOf(rating) < 4,
  ...(poster ? {poster: poster.url, posterSource: {registryId: poster.id, checkedAt: poster.observedAt,
   expiresAt: new Date(Math.min(Date.parse(poster.rights.expiresAt), Date.parse(poster.observedAt) + 30 * 86400000)).toISOString()}} : {}),
  ...(price ? {ticket_price: price.value, ticketPriceSource: {label: new URL(price.source_url).hostname, ticketField: price.field,
   checkedAt: price.verified_at, expiresAt: price.expires_at}} : {})};
}

export function orderCinemaFilms(items) {
 const age = item => AGE_ORDER.includes(item.rating_age) ? AGE_ORDER.indexOf(item.rating_age) : AGE_ORDER.length;
 return [...items].sort((a, b) => age(a) - age(b) ||
  (sourceTime(a.next_showtime) || Infinity) - (sourceTime(b.next_showtime) || Infinity));
}
