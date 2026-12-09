import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mediaRequester} from './danang-media-job.mjs';
import {parseVenueOfferConditions} from '../lib/venue-offer-conditions.mjs';

const DAY = 86400000;
const OUTPUT = 'state/out/cinema-showtimes.json';
const HOSTS = {cgv: 'cgv.vn', galaxy: 'galaxycine.vn'};
// Public entry pages only. No booking session, login, private API or guessed price.
export const CINEMA_SOURCES = [
 {cinema_id: 'cgv', source_url: 'https://www.cgv.vn/default/cinox/site/'},
 {cinema_id: 'galaxy', source_url: 'https://www.galaxycine.vn/rap-gia-ve/'}
];
const text = value => typeof value === 'string' && value.trim().length > 0;
const typeIs = (value, type) => [value?.['@type']].flat().includes(type);
const localDate = time => new Date(time + 7 * 3600000).toISOString().slice(0, 10);

function sourceUrl(value, cinema) {
 const url = new URL(value), host = HOSTS[cinema];
 if (!host || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
     ![host, 'www.' + host].includes(url.hostname)) throw Error('OFFICIAL_SOURCE_REQUIRED');
 return url.href;
}
function posterUrl(value, source) {
 const raw = typeof value === 'object' ? value?.url ?? value?.contentUrl : value;
 if (!text(raw)) throw Error('POSTER_SOURCE_INVALID');
 const url = new URL(raw, source);
 const hosts = ['cgv.vn', 'galaxycine.vn', 'galaxycine.com.vn'];
 if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
     !hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host)) ||
     /ai[ _-]*generated|midjourney|dall[ _-]?e|stable[ _-]?diffusion/i.test(url.href)) throw Error('POSTER_SOURCE_INVALID');
 return url.href;
}
function nodes(body) {
 if (typeof body !== 'string') body = JSON.stringify(body);
 const raw = body.trim(), documents = [];
 if (raw.startsWith('{') || raw.startsWith('[')) documents.push(JSON.parse(raw));
 else {
  for (const script of raw.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
   if (/\btype\s*=\s*['"]application\/ld\+json['"]/i.test(script[1])) documents.push(JSON.parse(script[2]));
  }
 }
 const all = [];
 function visit(node) {
  if (Array.isArray(node)) { node.forEach(visit); return; }
  if (!node || typeof node !== 'object') return;
  all.push(node);
  for (const value of Object.values(node)) if (value && typeof value === 'object') visit(value);
 }
 documents.forEach(visit);
 return all;
}

// Only explicit ScreeningEvent facts are automatic. A movie catalogue alone
// cannot prove a cinema, a session date or a ticket price.
export function parseCinemaSource(body, source, {now = Date.now(), observed_at = new Date(now).toISOString()} = {}) {
 const url = sourceUrl(source.source_url, source.cinema_id), observed = Date.parse(observed_at);
 if (!Number.isFinite(now) || !Number.isFinite(observed) || observed > now || now - observed >= DAY) throw Error('OBSERVATION_INVALID');
 const events = nodes(body).filter(node => typeIs(node, 'ScreeningEvent'));
 if (!events.length) throw Error('SOURCE_STRUCTURE_CHANGED_NO_SCREENING_EVENT');
 const records = [], seen = new Map();
 for (const event of events) {
  const location = event.location, address = location?.address;
  const locality = typeof address === 'string' ? address : address?.addressLocality;
  if (!text(locality)) throw Error('CINEMA_LOCALITY_MISSING');
  if (!/đà\s*nẵng|da\s*nang/iu.test(locality)) continue;
  const movie = event.workPresented, start = event.startDate;
  if (!typeIs(movie, 'Movie') || !text(movie.name) || !text(location?.name)) throw Error('MOVIE_OR_CINEMA_MISSING');
  if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(start) ||
      !Number.isFinite(Date.parse(start)) || new Date(start.slice(0, 10) + 'T00:00:00Z').toISOString().slice(0, 10) !== start.slice(0, 10)) throw Error('SHOWTIME_INVALID');
  const at = Date.parse(start);
  if (at < now || localDate(at) !== localDate(now)) continue;
  const record = {title: movie.name, cinema_id: source.cinema_id, cinema_name: location.name,
   showtimes: [new Date(at).toISOString()], source: url, source_url: url, observed_at,
   refresh_by: new Date(Math.min(observed + DAY, Date.parse(localDate(now) + 'T00:00:00+07:00') + DAY)).toISOString()};
  if (movie.image !== undefined) record.poster_url = posterUrl(movie.image, url);
  if (['P', 'K', 'T13', 'T16', 'T18', 'C'].includes(movie.contentRating)) record.age_rating = movie.contentRating;
  if (event.url !== undefined) record.booking_url = sourceUrl(event.url, source.cinema_id);
  if (event.offers !== undefined) {
   const offers = [event.offers].flat();
   if (!offers.length || offers.some(offer => !typeIs(offer, 'Offer') || offer.priceCurrency !== 'VND' ||
       !/^[1-9]\d*$/.test(String(offer.price)) || !Number.isSafeInteger(Number(offer.price)))) throw Error('TICKET_PRICE_INVALID');
   // Distinct seat/format prices stay distinct; never turn a range into one price.
   record.ticket_prices = offers.map(offer => ({
    price_vnd: Number(offer.price),
    seat_type: text(offer.name) ? offer.name : text(offer.category) ? offer.category : null,
    seat_type_reason: text(offer.name) || text(offer.category) ? null : 'nguồn không nêu loại ghế',
    show_date: localDate(at),
    offer_type: typeIs(offer, 'Offer') ? 'ticket' : null,
    source_url: url,
    observed_at,
   }));
   record.promotions = offers.filter(offer => /giảm|ưu đãi|khuyến mãi|thành viên|thứ ba|thứ 3|ngân hàng/iu.test(String(offer.description || offer.name || '')))
    .map(offer => {
     const conditions = [offer.description, offer.eligibleCustomerType, offer.eligiblePaymentMethod].filter(text).join(' · ') || offer.name || null;
     return {description: offer.description || offer.name, source_url: url, observed_at, conditions,
      conditions_reason: conditions ? null : 'nguồn không công bố điều kiện ưu đãi',
      offer_conditions: parseVenueOfferConditions({title: offer.name, conditions,
       starts_at: offer.validFrom, expires_at: offer.validThrough}, {now})};
    });
   record.promotions_reason = record.promotions.length ? null : 'nguồn không công bố ưu đãi rạp theo ngày/thành viên/ngân hàng';
   if (offers.length === 1) record.ticket_price_vnd = Number(offers[0].price);
  } else {
   record.ticket_prices = null;
   record.ticket_prices_reason = 'nguồn không công bố giá vé theo suất/loại ghế';
   record.promotions = null;
   record.promotions_reason = 'nguồn không công bố ưu đãi rạp theo ngày/thành viên/ngân hàng';
  }
  const key = JSON.stringify([record.cinema_name, record.title, record.showtimes[0]]);
  if (seen.has(key)) {
   if (JSON.stringify(seen.get(key)) !== JSON.stringify(record)) throw Error('CONFLICTING_SCREENING');
   continue;
  }
  seen.set(key, record); records.push(record);
 }
 if (!records.length) throw Error('NO_CURRENT_DANANG_SHOWTIMES');
 return records;
}

function current(records, now) {
 return (Array.isArray(records) ? records : []).filter(row => {
  try {
   sourceUrl(row.source_url, row.cinema_id);
   if (row.poster_url) posterUrl(row.poster_url, row.source_url);
   return text(row.title) && text(row.cinema_name) && row.source === row.source_url &&
    Date.parse(row.observed_at) <= now && now - Date.parse(row.observed_at) < DAY && Date.parse(row.refresh_by) > now &&
    Date.parse(row.refresh_by) <= Date.parse(row.observed_at) + DAY && Array.isArray(row.showtimes) && row.showtimes.length > 0 &&
    row.showtimes.every(time => Date.parse(time) >= now && localDate(Date.parse(time)) === localDate(now)) &&
    (row.ticket_price_vnd === undefined || Number.isSafeInteger(row.ticket_price_vnd) && row.ticket_price_vnd > 0);
  } catch { return false; }
 });
}

// Adapt to the existing editorial gate; never infer a missing age rating.
// Poster and price remain separate source data, outside the site snapshot.
export function cinemaShowtimeRows(result, {now = Date.now()} = {}) {
 const groups = new Map();
 for (const row of current(result?.records, now)) {
  if (!row.age_rating) continue;
  const key = JSON.stringify([row.cinema_id, row.title]), times = row.showtimes.map(time =>
   new Date(Date.parse(time) + 7 * 3600000).toISOString().slice(11, 16)).filter(time => /^(?:(?:18|19|20|21):[0-5]\d|22:00)$/.test(time));
  if (!times.length) continue;
  const old = groups.get(key);
  // The old contract has a chain key, so ambiguous branches cannot be merged.
  if (old && (old.cinema_name !== row.cinema_name || old.age_rating !== row.age_rating)) { old.conflict = true; continue; }
  if (old) old.times.push(...times);
  else groups.set(key, {...row, times});
 }
 return [...groups.values()].filter(row => !row.conflict).map(row => ({cinema_id: row.cinema_id, cinema_name: row.cinema_name,
  movie: row.title, age_rating: row.age_rating, show_date: localDate(now), showtimes: [...new Set(row.times)].sort().join('|'),
  booking_url: row.booking_url ?? row.source_url, source_url: row.source_url, source_type: 'official_site',
  verified_by: 'JayTMediaBot/public-ScreeningEvent', verified_at: row.observed_at, status: 'verified'}));
}

export async function runCinemaShowtimes({root = '.', execute = false, sources = CINEMA_SOURCES, now = Date.now(), fetchImpl = globalThis.fetch, wait} = {}) {
 if (!Number.isFinite(now)) throw Error('CLOCK_INVALID');
 if (!execute) return {status: 'DRY_RUN', network: false, records: []};
 if (!Array.isArray(sources) || !sources.length || sources.length > 20) throw Error('SOURCE_LIMIT_1_TO_20');
 const file = join(root, OUTPUT);
 let previous;
 try { previous = JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') return {status: 'HELD', reason: 'PREVIOUS_OUTPUT_INVALID', records: []}; }
 const retained = previous?.fixtureOnly === true ? [] : current(previous?.records, now);
 const request = mediaRequester({wait, fetchImpl: (url, options) => {
  const host = new URL(url).hostname.replace(/^www\./, '');
  if (!Object.values(HOSTS).includes(host)) throw Error('OFFICIAL_SOURCE_REQUIRED');
  return fetchImpl(url, options);
 }});
 const records = [], held = [];
 for (const source of sources) {
  try {
   const url = sourceUrl(source.source_url, source.cinema_id), response = await request(url);
   sourceUrl(response.url, source.cinema_id);
   records.push(...parseCinemaSource(response.data.toString('utf8'), {...source, source_url: response.url}, {now}));
  } catch (error) { held.push({cinema_id: source?.cinema_id ?? null, source_url: source?.source_url ?? null, reason: error.message}); }
 }
 if (held.length) return {status: 'HELD', held, records: retained};
 const unique = new Map();
 for (const row of records) {
  const key = JSON.stringify([row.cinema_id, row.cinema_name, row.title, row.showtimes]), old = unique.get(key);
  const priceFacts = value => JSON.stringify(value?.map(({price_vnd, seat_type, show_date}) => ({price_vnd, seat_type, show_date})) ?? null);
  const promoFacts = value => JSON.stringify(value?.map(({description, conditions}) => ({description, conditions})) ?? null);
  if (old && (['poster_url', 'age_rating', 'booking_url', 'ticket_price_vnd'].some(field => old[field] !== row[field]) ||
      priceFacts(old.ticket_prices) !== priceFacts(row.ticket_prices) || promoFacts(old.promotions) !== promoFacts(row.promotions))) {
   return {status: 'HELD', reason: 'CONFLICTING_SCREENING', records: retained};
  }
  unique.set(key, row);
 }
 // Repeated pages cannot hide a loss of distinct screenings.
 for (const source of sources) {
  const old = retained.filter(row => row.cinema_id === source.cinema_id), fresh = [...unique.values()].filter(row => row.cinema_id === source.cinema_id);
  if (fresh.length < old.length / 2) return {status: 'HELD', reason: 'ROW_COUNT_DROPPED_OVER_HALF', records: retained};
 }
 const result = {schema: 'jayt-cinema-showtimes-v1', status: 'READY', fixtureOnly: false, observed_at: new Date(now).toISOString(), records: [...unique.values()]};
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(result, null, 1) + '\n');
 await rename(file + '.tmp', file);
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--execute', '--dry-run'].includes(arg)) || args.includes('--execute') && args.includes('--dry-run')) throw Error('ARGUMENT_INVALID');
  const result = await runCinemaShowtimes({execute: args.includes('--execute'),
   sources: process.env.JAYT_CINEMA_SOURCES ? JSON.parse(process.env.JAYT_CINEMA_SOURCES) : CINEMA_SOURCES});
  console.log(JSON.stringify({status: result.status, reason: result.reason, held: result.held, records: result.records.length}));
 } catch (error) { console.error('CINEMA_SHOWTIMES_FAILED:', error.message); process.exitCode = 1; }
}
