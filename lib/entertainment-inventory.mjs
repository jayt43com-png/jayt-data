import {sourceTime} from './data-window.mjs';
import {DAY, plain, validId, evidenceValid, expandRecurringEvents, validEventPayload} from './recurring-events.mjs';
import {CINEMAS, officialBooking, collectShowtimes} from './showtimes.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {cinemaFields, orderCinemaFilms} from './cinema-films.mjs';

export function collectThinCinemaFacts(facts = [], {now = Date.now(), fixtureOnly = false} = {}) {
 if (!Array.isArray(facts) || !Number.isFinite(now)) throw Error('THIN_CINEMA_INPUT_INVALID');
 const records = [], held = [];
 for (const fact of facts) {
  const ttl = fact?.kind === 'cinema_shortcut' ? 30 * DAY : 7 * DAY;
  let reason = null;
  if (!validId(fact?.id) || facts.filter(other => other?.id === fact.id).length !== 1 || !plain(fact.title) ||
      !Object.hasOwn(CINEMAS, fact.cinema_id) || !['cheap_day', 'hot_movie', 'cinema_shortcut'].includes(fact.kind)) reason = 'FALLBACK_IDENTITY_INVALID';
  else if (!evidenceValid(fact, now, ttl, fixtureOnly) || !officialBooking(fact.destination_url, fact.cinema_id, fixtureOnly)) reason = 'FALLBACK_EVIDENCE_INVALID';
  else if (fact.kind === 'cheap_day' && (!Number.isSafeInteger(fact.price_vnd) || fact.price_vnd < 10000 || fact.price_vnd > 1000000 ||
      !plain(fact.conditions) || !Array.isArray(fact.days) || !fact.days.length || fact.days.some(day => !Number.isInteger(day) || day < 0 || day > 6))) reason = 'CHEAP_DAY_CONDITIONS_REQUIRED';
  else if (fact.kind === 'hot_movie' && (!plain(fact.movie) || !plain(fact.selection_reason) || !['P', 'K', 'T13', 'T16', 'T18', 'C'].includes(fact.age_rating))) reason = 'HOT_MOVIE_SOURCE_REASON_REQUIRED';
  if (reason) { held.push({id: fact?.id ?? null, reason}); continue; }
  records.push({...fact, expires_at: new Date(Math.min(sourceTime(fact.expires_at), sourceTime(fact.verified_at) + ttl)).toISOString()});
 }
 // One verified shortcut per cinema; conflicting entries require an editor.
 const conflicts = new Set(records.filter(row => row.kind === 'cinema_shortcut' &&
  records.filter(other => other.kind === 'cinema_shortcut' && other.cinema_id === row.cinema_id).length > 1).map(row => row.id));
 for (const id of conflicts) held.push({id, reason: 'DUPLICATE_CINEMA_SHORTCUT'});
 return {records: records.filter(row => !conflicts.has(row.id)), held};
}

// Re-evaluate every source at read/export time, including existing ledger snapshots.
export function buildEntertainmentInventory({showtimes = [], fallback = [], recurring = {}, ledger = null, links = [], fixtureOnly = false} = {},
 {now = Date.now(), config} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(links)) throw Error('ENTERTAINMENT_INPUT_INVALID');
 fixtureOnly ||= ledger?.fixtureOnly === true || recurring?.fixtureOnly === true || showtimes.some(row => row.fixtureOnly === true) ||
  fallback.some(row => row.fixtureOnly === true) || links.some(row => row.fixtureOnly === true || row.redirect_report?.fixtureOnly === true);
 const options = {now, fixtureOnly}, movies = collectShowtimes(showtimes, {...options, retainElapsed: true}), thin = collectThinCinemaFacts(fallback, options);
 const schedule = expandRecurringEvents({...recurring, fixtureOnly}, {now});
 const oneOff = [], held = [];
 for (const row of ledger?.records ?? []) {
  if (row?.type !== 'event_once') continue;
  if (!evidenceValid(row, now, Infinity, fixtureOnly) || !validEventPayload(row.value, {fixtureOnly}) ||
      sourceTime(row.expires_at) !== sourceTime(row.value.ends_at)) { held.push({id: row.venue_id, reason: 'ONE_OFF_EXPIRED_OR_INVALID'}); continue; }
  oneOff.push({id: row.venue_id, ...row.value, status: row.status, source_type: row.source_type, source_url: row.source_url,
   verified_by: row.verified_by, verified_at: row.verified_at, expires_at: row.expires_at});
 }
 const goRoutes = {}, actionsHeld = [];
 function project(row, destination) {
  const action = entertainmentAction(destination, {links, now, fixtureOnly, config});
  if (action.href) goRoutes[action.href] = links.find(link => link.goPath === action.href).aff_link;
  else if (destination) actionsHeld.push({id: row.id ?? row.cinema_id, destination_url: destination, reason: action.affiliate_status});
  return {...row, publicLinks: action.href ? {booking: action.href} : {}, needs_affiliate: Boolean(destination) && action.needs_affiliate,
   affiliate_status: destination ? action.affiliate_status : 'NO_EXTERNAL_ACTION'};
 }
 const films = orderCinemaFilms(movies.records.map(row => ({...project(row, row.booking_url), ...cinemaFields(row, {...options, ledger})})));
 const facts = thin.records.map(row => project(row, row.destination_url));
 const events = [...schedule.records, ...oneOff].map(row => project(row, row.booking_url)).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
 const missing = Object.keys(CINEMAS).filter(cinema => !facts.some(row => row.kind === 'cinema_shortcut' && row.cinema_id === cinema));
 const cheapDays = facts.filter(row => row.kind === 'cheap_day'), hotMovies = facts.filter(row => row.kind === 'hot_movie'), shortcuts = facts.filter(row => row.kind === 'cinema_shortcut');
 const complete = cheapDays.length > 0 && hotMovies.length > 0 && missing.length === 0;
 const count = films.length + facts.length + events.length;
 const honestyGate = {status: count ? 'PASS' : 'NO_DATA', checked: count, scope: 'VERIFIED_SOURCE_AND_CURRENT_WINDOW'};
 const affiliateGate = {status: 'PASS', checked: Object.keys(goRoutes).length, held: actionsHeld.length,
  scope: 'EMITTED_GO_LINKS_ONLY', redirectVerification: Object.keys(goRoutes).length ? fixtureOnly ? 'FIXTURE_CAPTURE_ONLY' : 'LOCAL_HOST_CAPTURE' : 'NO_PUBLIC_LINKS'};
 return {schema: 'jayt-dn-entertainment-v1', item: 'V2-260', mode: 'DRY_RUN', writes: 0, fixtureOnly, prepared_at: new Date(now).toISOString(),
  publication: fixtureOnly ? 'HELD_FIXTURE' : !count ? 'HELD_MISSING_DATA' : actionsHeld.length ? 'HELD_MISSING_AFFILIATE' : 'READY_OFFLINE',
  films, events, ledger: {records: (ledger?.records ?? []).filter(row => row.type === 'cinema_price')}, cinemaBlock: {title: 'Ngày vé rẻ + phim đáng xem tuần + lối tắt 5 rạp', visible: true,
   mode: films.length ? 'SHOWTIMES' : 'THIN_DATA', status: complete ? 'COMPLETE' : 'MISSING_VERIFIED_DATA', cheapDays, hotMovies, shortcuts,
   missing: [...(!cheapDays.length ? ['cheap_day'] : []), ...(!hotMovies.length ? ['hot_movie'] : []), ...missing.map(id => `cinema_shortcut:${id}`)]},
  window: schedule.window, goRoutes, held: [...movies.held, ...thin.held, ...schedule.held, ...held], actionsHeld,
  status: {films: {fresh: films.length, fallback: facts.length, cinemas: Object.keys(CINEMAS).map(id => ({id,
   showtimes: films.filter(row => row.cinema_id === id).length, shortcut: shortcuts.some(row => row.cinema_id === id),
   needs_affiliate: ![...films, ...facts].some(row => row.cinema_id === id && row.publicLinks.booking)}))},
   events: {fresh: events.length, recurring: schedule.records.length, one_off: oneOff.length}, honestyGate, affiliateGate}};
}
