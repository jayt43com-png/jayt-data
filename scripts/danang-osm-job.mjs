import {writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {normalizeOsmElements} from '../lib/osm-danang-places.mjs';
import {fromTags, enrichAddresses} from './danang-osm-address.mjs';

// Da Nang places from OpenStreetMap (ODbL, free): name + opening_hours -> a jayt-dn-venues-v1 hours fact.
// Only hours that parse cleanly are kept; nothing is invented (no price, no rating). Output is a local
// file read by build-snapshot as input.danangOsm; the cards say the hours are OSM community data.
const DAYS = {Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6};
const ORDER = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const pad = value => value.replace(/^(\d):/, '0$1:');

function dayList(spec) {
 const days = new Set();
 for (const part of spec.split(',')) {
  const range = part.match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/);
  if (!range) return null;
  const from = ORDER.indexOf(range[1]), to = range[2] ? ORDER.indexOf(range[2]) : from;
  for (let i = from; ; i = (i + 1) % 7) { days.add(DAYS[ORDER[i]]); if (i === to) break; if (days.size > 7) return null; }
 }
 return [...days].sort((a, b) => a - b);
}

// Returns [{open, close, days, closes_next_day}] or null when any rule is outside the simple grammar.
export function parseOpeningHours(value) {
 if (typeof value !== 'string' || !value.trim() || value.length > 200) return null;
 const text = value.trim();
 if (text === '24/7') return [{open: '00:00', close: '23:59', days: [0, 1, 2, 3, 4, 5, 6], closes_next_day: false}];
 const intervals = [];
 for (const rule of text.split(';').map(part => part.trim()).filter(Boolean)) {
  const match = rule.match(/^(?:((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:,(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)\s+)?(\d{1,2}:\d{2}-\d{1,2}:\d{2}(?:,\s*\d{1,2}:\d{2}-\d{1,2}:\d{2})*)$/);
  if (!match) return null;
  const days = match[1] ? dayList(match[1]) : [0, 1, 2, 3, 4, 5, 6];
  if (!days) return null;
  for (const span of match[2].split(',')) {
   const [open, close] = span.trim().split('-');
   if (!HHMM.test(open) || !HHMM.test(close) || open === close) return null;
   const o = pad(open), c = pad(close);
   intervals.push({open: o, close: c, days, closes_next_day: c < o});
  }
 }
 return intervals.length ? intervals : null;
}

export function osmVenues(overpassJson, {now = Date.now(), ttlHours = 72} = {}) {
 const observed_at = new Date(now).toISOString(), expires_at = new Date(now + ttlHours * 3600000).toISOString();
 const venues = [], cinemas = [], held = {no_hours: 0, bad_hours: 0};
 const tagsById = new Map((overpassJson?.elements ?? []).map(element => [element.type + '/' + element.id, element.tags]));
 for (const place of normalizeOsmElements(overpassJson)) {
  // Cinemas are listed by name and place whether or not OSM has hours for them (showtimes live on the cinema's own site).
  if (place.category === 'cinema') { cinemas.push({id: 'osm-' + place.osm_id.replace('/', '-'), name: place.name, address: fromTags(tagsById.get(place.osm_id)), lat: place.lat, lon: place.lon, source_url: 'https://www.openstreetmap.org/' + place.osm_id, observed_at, expires_at, attribution: place.attribution}); continue; }
  if (!place.opening_hours) { held.no_hours++; continue; }
  const intervals = parseOpeningHours(place.opening_hours);
  if (!intervals) { held.bad_hours++; continue; }
  venues.push({id: 'osm-' + place.osm_id.replace('/', '-'), name: place.name, category: place.category, address: fromTags(tagsById.get(place.osm_id)), lat: place.lat, lon: place.lon,
   dishes: [], hours: {intervals, source_url: 'https://www.openstreetmap.org/' + place.osm_id, observed_at, expires_at}, attribution: place.attribution});
 }
 return {schema: 'jayt-dn-venues-v1', fixtureOnly: false, source: 'openstreetmap-overpass', venues, cinemas, held};
}

export const OVERPASS_QUERY = '[out:json][timeout:50];(nwr["amenity"~"^(cafe|restaurant|cinema)$"]["name"]["opening_hours"](15.95,108.10,16.15,108.30);' +
 'nwr["amenity"="cinema"]["name"](15.95,108.10,16.15,108.30);' +
 'nwr["shop"="books"]["name"]["opening_hours"](15.95,108.10,16.15,108.30););out center 600;';

// The public Overpass servers answer 504/429 when busy (HELD OVERPASS_HTTP_504 at 07:45 on 15/11): try each public mirror twice, with a pause, before giving up.
export const OVERPASS_ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
export async function fetchOverpass(fetchImpl, {endpoints = OVERPASS_ENDPOINTS, attempts = 2, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), pauseMs = 4000} = {}) {
 let last = {status: 0};
 for (let round = 0; round < attempts; round++) for (const endpoint of endpoints) {
  try {
   const response = await fetchImpl(endpoint, {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'jayt-data-osm/1.0'},
    body: 'data=' + encodeURIComponent(OVERPASS_QUERY), signal: AbortSignal.timeout(60000)});
   if (response.status === 200) return response;
   last = response;
  } catch { last = {status: 0}; }
  await wait(pauseMs);
 }
 return last;
}
export async function runDanangOsm({root = '.', now = Date.now(), fetchImpl = globalThis.fetch, endpoints, wait} = {}) {
 const response = await fetchOverpass(fetchImpl, {endpoints, wait});
 if (response.status !== 200) return {status: 'HELD', reason: 'OVERPASS_HTTP_' + response.status};
 const out = osmVenues(await response.json(), {now});
 out.addresses = await enrichAddresses([...out.venues, ...out.cinemas], {cacheFile: root + '/state/cloud/osm-address-cache.json'});
 if (!out.venues.length && !out.cinemas.length) return {status: 'HELD', reason: 'NO_VENUE_WITH_PARSEABLE_HOURS', held: out.held};
 const byCategory = {};
 for (const venue of out.venues) byCategory[venue.category] = (byCategory[venue.category] ?? 0) + 1;
 const file = root + '/state/out/danang-osm-venues.json';
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(out, null, 1) + '\n');
 await rename(file + '.tmp', file);
 return {status: 'READY', addresses: out.addresses, venues: out.venues.length, cinemas: out.cinemas.length, byCategory, held: out.held};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { const result = await runDanangOsm(); console.log(JSON.stringify(result)); if (result.status !== 'READY') process.exitCode = 2; }
 catch (error) { console.error('DANANG_OSM_FAILED', error.message); process.exitCode = 1; }
}
