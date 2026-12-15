import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {normalizeOsmElements} from '../lib/osm-danang-places.mjs';
import {fromTags, enrichAddresses} from './danang-osm-address.mjs';
import {parseOsmHours} from '../lib/osm-hours.mjs';
import {categoryLabel} from '../lib/danang-category-label.mjs';
import {cleanVenueName, coffeeShelfOk} from '../lib/venue-name-clean.mjs';
import {restoreDanangNames, filterBlockedUnaccentedVenues} from '../lib/danang-name-vi-restore.mjs';

// Da Nang places from OpenStreetMap (ODbL, free): name + opening_hours -> a jayt-dn-venues-v1 hours fact.
// Only hours that parse cleanly are kept; nothing is invented (no price, no rating). Output is a local
// file read by build-snapshot as input.danangOsm; the cards say the hours are OSM community data.
// Opening-hours grammar lives in lib/osm-hours.mjs (V2-10417); kept under the old name for callers and tests.
export const parseOpeningHours = parseOsmHours;

// 17/11: the source tags the display fields are read from (name:vi, opening_hours, website, image) travel with each venue; nothing else is copied.
const KEEP_TAGS = ['name:vi', 'opening_hours', 'website', 'contact:website', 'image', 'wikimedia_commons', 'contact:facebook', 'internet_access', 'air_conditioning', 'outdoor_seating'];
const pickTags = tags => Object.fromEntries(KEEP_TAGS.filter(key => typeof tags?.[key] === 'string' && tags[key].trim()).map(key => [key, tags[key].trim()]));
export function osmVenues(overpassJson, {now = Date.now(), ttlHours = 72} = {}) {
 const observed_at = new Date(now).toISOString(), expires_at = new Date(now + ttlHours * 3600000).toISOString();
 const rawVenues = [], rawCinemas = [], held = {no_hours: 0, bad_hours: 0, unaccented_no_source: 0};
 const tagsById = new Map((overpassJson?.elements ?? []).map(element => [element.type + '/' + element.id, element.tags]));
 for (const place of normalizeOsmElements(overpassJson)) {
  // Cinemas are listed by name and place whether or not OSM has hours for them (showtimes live on the cinema's own site).
  if (place.category === 'cinema') { rawCinemas.push({id: 'osm-' + place.osm_id.replace('/', '-'), name: cleanVenueName(tagsById.get(place.osm_id), place.name) ?? place.name, address: fromTags(tagsById.get(place.osm_id)), type_label: categoryLabel(place.category, tagsById.get(place.osm_id)), lat: place.lat, lon: place.lon, tags: pickTags(tagsById.get(place.osm_id)), source_url: 'https://www.openstreetmap.org/' + place.osm_id, observed_at, expires_at, attribution: place.attribution}); continue; }
  if (!place.opening_hours) { held.no_hours++; continue; }
  const intervals = parseOpeningHours(place.opening_hours);
  if (!intervals) { held.bad_hours++; continue; }
  const shownName = cleanVenueName(tagsById.get(place.osm_id), place.name); if (!shownName) continue;
  rawVenues.push({id: 'osm-' + place.osm_id.replace('/', '-'), name: shownName, category: place.category === 'cafe' && !coffeeShelfOk(shownName, tagsById.get(place.osm_id)) ? 'food' : place.category, address: fromTags(tagsById.get(place.osm_id)), type_label: categoryLabel(place.category, tagsById.get(place.osm_id)), lat: place.lat, lon: place.lon,
   tags: pickTags(tagsById.get(place.osm_id)), dishes: [], hours: {intervals, source_url: 'https://www.openstreetmap.org/' + place.osm_id, observed_at, expires_at}, attribution: place.attribution});
 }
 const restored = restoreDanangNames([...rawVenues, ...rawCinemas]);
 const filteredVenues = filterBlockedUnaccentedVenues(restored.venues.slice(0, rawVenues.length));
 const filteredCinemas = filterBlockedUnaccentedVenues(restored.venues.slice(rawVenues.length));
 held.unaccented_no_source = filteredVenues.blocked.length + filteredCinemas.blocked.length;
 return {schema: 'jayt-dn-venues-v1', fixtureOnly: false, source: 'openstreetmap-overpass', venues: filteredVenues.venues, cinemas: filteredCinemas.venues, held, name_restore: restored.stats};
}

export const OVERPASS_QUERY = '[out:json][timeout:50];(nwr["amenity"~"^(cafe|restaurant|cinema)$"]["name"]["opening_hours"](15.95,108.10,16.15,108.30);' +
 'nwr["amenity"="cinema"]["name"](15.95,108.10,16.15,108.30);' +
 'nwr["shop"="books"]["name"]["opening_hours"](15.95,108.10,16.15,108.30););out center 600;';

// The public Overpass servers answer 504/429 when busy (HELD OVERPASS_HTTP_504 at 07:45 on 15/11): try each public mirror twice, with a pause, before giving up.
export const OVERPASS_ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
// 15/12 M5 (S67): máy chủ có thể trả 200 + JSON hợp lệ mà thiếu: kèm 'remark' lỗi chạy dở, hoặc dữ liệu gốc cũ. Vòng 49467942677 nhận 215/249 quán, 4/5 rạp
// nên cổng giữ cả gói. Câu trả lời như vậy thì hỏi máy khác; không máy nào tốt hơn mới dùng bản nhiều phần tử nhất.
export const OSM_GOC_TOI_DA_MS = 24 * 3600000;
export function osmThieu(json, now = Date.now()) {
 if (/error|timed? ?out|out of memory/i.test(json?.remark ?? '')) return 'REMARK';
 const goc = Date.parse(json?.osm3s?.timestamp_osm_base ?? '');
 return Number.isFinite(goc) && now - goc > OSM_GOC_TOI_DA_MS ? 'GOC_CU' : '';
}
export async function fetchOverpass(fetchImpl, {endpoints = OVERPASS_ENDPOINTS, attempts = 2, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), pauseMs = 4000, now = Date.now()} = {}) {
 let last = {status: 0}, tam = null;
 for (let round = 0; round < attempts; round++) for (const endpoint of endpoints) {
  try {
   const response = await fetchImpl(endpoint, {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'jayt-data-osm/1.0'},
    body: 'data=' + encodeURIComponent(OVERPASS_QUERY), signal: AbortSignal.timeout(60000)});
   // 08/12 TĐH: Overpass can answer 200 with an XML runtime-error body (quota/timeout); treat a non-JSON body as a failure and try the next mirror.
   if (response.status === 200) {
    if (typeof response.text !== 'function') return response;
    const text = await response.text();
    let json = null; try { json = JSON.parse(text); } catch { last = {status: 'BAD_BODY'}; }
    if (json) {
     const thieu = osmThieu(json, now), n = json.elements?.length ?? 0, kq = {status: 200, n, endpoint, thieu, json: async () => json};
     if (!thieu) return kq;
     if (!tam || n > tam.n) tam = kq;
    }
   } else last = response;
  } catch { last = {status: 0}; }
  await wait(pauseMs);
 }
 return tam ?? last;
}
// 21/11 DN3THUOCTINH: price_range only from a public price page recorded in state/editorial/dn-price-ranges.json
// ({venue: osm id or exact name, min, max, unit: person|cup, source_url (https), observed_at, expires_at}). No row -> no price (UI shows "chua co gia").
export function applyPriceRanges(venues, entries, {now = Date.now()} = {}) {
 const rows = (Array.isArray(entries) ? entries : []).filter(e => Number.isSafeInteger(e?.min) && Number.isSafeInteger(e?.max) && e.min > 0 && e.max >= e.min &&
  /^https:\/\/[^\s<>"']+$/.test(e.source_url ?? '') && Date.parse(e.observed_at) <= now && Date.parse(e.expires_at) > now);
 let applied = 0;
 for (const venue of venues) {
  const row = rows.find(e => e.venue === venue.id || e.venue === venue.name);
  if (row) { venue.price_per_person = {min: row.min, max: row.max, unit: row.unit === 'cup' ? 'cup' : 'person', source_url: row.source_url, observed_at: row.observed_at, expires_at: row.expires_at}; applied++; }
 }
 return applied;
}
// 15/12 M5 (S67): chỗ có ở lượt trước mà lần này máy chủ không trả về thì giữ tới hết hạn 72 giờ của chính nó (không gia hạn).
// Máy chủ có trả về nhưng không còn đạt (đổi giờ, đổi loại) thì theo bản mới. Chỗ đóng cửa thật tự rời sau 72 giờ.
export function giuChoVang(out, truoc, elements, now = Date.now()) {
 const co = new Set((elements ?? []).map(e => 'osm-' + e.type + '-' + e.id)), giu = [];
 for (const k of ['venues', 'cinemas']) for (const x of Array.isArray(truoc?.[k]) ? truoc[k] : []) {
  const han = Date.parse((k === 'venues' ? x?.hours?.expires_at : x?.expires_at) ?? '');
  if (!x?.id || co.has(x.id) || !(han > now) || out[k].some(y => y.id === x.id)) continue;
  out[k].push(x); giu.push(x.name);
 }
 return giu;
}
export async function runDanangOsm({root = '.', now = Date.now(), fetchImpl = globalThis.fetch, endpoints, wait} = {}) {
 const response = await fetchOverpass(fetchImpl, {endpoints, wait, now});
 if (response.status !== 200) return {status: 'HELD', reason: 'OVERPASS_HTTP_' + response.status};
 const raw = await response.json(), out = osmVenues(raw, {now});
 let truoc = null; try { truoc = JSON.parse(await readFile(root + '/state/out/danang-osm-venues.json', 'utf8')); } catch {}
 const giu = giuChoVang(out, truoc, raw?.elements, now);
 const nguon = {may: response.endpoint ?? null, goc: raw?.osm3s?.timestamp_osm_base ?? null, thieu: response.thieu ?? '', phan_tu: raw?.elements?.length ?? 0, giu_lai: giu.length, ten_giu: giu.slice(0, 5)};
 try { out.price_ranges_applied = applyPriceRanges(out.venues, JSON.parse(await readFile(root + '/state/editorial/dn-price-ranges.json', 'utf8')).ranges, {now}); } catch { out.price_ranges_applied = 0; }
 out.addresses = await enrichAddresses([...out.venues, ...out.cinemas], {cacheFile: root + '/state/cloud/osm-address-cache.json'});
 if (!out.venues.length && !out.cinemas.length) return {status: 'HELD', reason: 'NO_VENUE_WITH_PARSEABLE_HOURS', held: out.held};
 const byCategory = {};
 for (const venue of out.venues) byCategory[venue.category] = (byCategory[venue.category] ?? 0) + 1;
 const file = root + '/state/out/danang-osm-venues.json';
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(out, null, 1) + '\n');
 await rename(file + '.tmp', file);
 return {status: 'READY', nguon, addresses: out.addresses, venues: out.venues.length, cinemas: out.cinemas.length, byCategory, held: out.held};
}
export async function runDanangOsmCli(options = {}, {run = runDanangOsm, log = console.log, error = console.error} = {}) {
 try {
  const result = await run(options);
  log(JSON.stringify(result));
  if (result?.status !== 'READY') {
   error('LEO_THANG ' + (result?.reason || 'DANANG_OSM_HELD'));
   return {exitCode: 2, result};
  }
  return {exitCode: 0, result};
 } catch (err) {
  error('LEO_THANG DANANG_OSM_FAILED', err?.message ?? String(err));
  return {exitCode: 1, error: err};
 }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const {exitCode} = await runDanangOsmCli();
 if (exitCode) process.exitCode = exitCode;
}
