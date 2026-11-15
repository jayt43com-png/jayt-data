import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';

// Address line for a Da Nang place: "46 Trần Phú, Phường Hải Châu 1, Hải Châu". Street comes from the OSM addr:* tags; when a place has no
// street tag it is looked up once by its coordinates (Nominatim, <= 1 request per second, identified, cached per OSM id). Nothing is guessed:
// no street (from tags or lookup) means no address.
const clean = value => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
const join = parts => parts.filter(Boolean).join(', ');

export function formatAddress({housenumber, street, suburb, district} = {}) {
 const road = clean(street);
 if (!road) return null;
 const number = clean(housenumber), first = number ? `${number} ${road}` : road;
 const area = clean(suburb), part = clean(district);
 const address = join([first, area && area !== part ? area : '', part]);
 return address.length <= 140 ? address : address.slice(0, 140).replace(/[\s,]+\S*$/u, '');
}
export const fromTags = tags => formatAddress({housenumber: tags?.['addr:housenumber'], street: tags?.['addr:street'],
 suburb: tags?.['addr:suburb'] ?? tags?.['addr:quarter'], district: tags?.['addr:district'] ?? tags?.['addr:subdistrict']});
export const fromNominatim = result => formatAddress({housenumber: result?.address?.house_number, street: result?.address?.road,
 suburb: result?.address?.suburb ?? result?.address?.quarter ?? result?.address?.neighbourhood, district: result?.address?.city_district ?? result?.address?.district});

export async function reverseLookup(lat, lon, {fetchImpl = globalThis.fetch} = {}) {
 const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=vi&lat=${lat}&lon=${lon}`;
 const response = await fetchImpl(url, {headers: {'user-agent': 'jayt-data-address/1.0 (jayt43.com data job)'}, signal: AbortSignal.timeout(15000)});
 if (response.status !== 200) throw Error('NOMINATIM_HTTP_' + response.status);
 return fromNominatim(await response.json());
}

async function readCache(file) { try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); } catch (error) { if (error.code === 'ENOENT') return {}; throw error; } }

// places: [{id, lat, lon, address}], mutated. At most `limit` new lookups per run; misses are cached as null for 7 days (no hammering).
export async function enrichAddresses(places, {cacheFile, fetchImpl = globalThis.fetch, limit = 120, pauseMs = 1100, now = Date.now(), wait = ms => new Promise(resolve => setTimeout(resolve, ms))} = {}) {
 const cache = cacheFile ? await readCache(cacheFile) : {};
 let lookups = 0, hits = 0, failed = 0;
 for (const place of places) {
  if (place.address) continue;
  const cached = cache[place.id];
  if (cached && (cached.address || now - Date.parse(cached.at) < 7 * 86400000)) { if (cached.address) { place.address = cached.address; hits++; } continue; }
  if (lookups >= limit || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) continue;
  lookups++;
  try { const address = await reverseLookup(place.lat, place.lon, {fetchImpl}); cache[place.id] = {address, at: new Date(now).toISOString()}; if (address) place.address = address; }
  catch {
   failed++; cache[place.id] = {address: null, at: new Date(now - 6 * 86400000).toISOString()}; // retry in a day, not on every run
   if (failed >= 5 && failed === lookups) break; // the service is unreachable from here: stop instead of waiting 1 s per place
  }
  await wait(pauseMs);
 }
 if (cacheFile) { await mkdir(dirname(cacheFile), {recursive: true}); await writeFile(cacheFile + '.tmp', JSON.stringify(cache) + '\n'); await rename(cacheFile + '.tmp', cacheFile); }
 return {lookups, hits, failed, withAddress: places.filter(place => place.address).length, total: places.length};
}