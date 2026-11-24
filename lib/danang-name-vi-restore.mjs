// Read-only recovery from OSM spelling; never infer Vietnamese diacritics.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const text = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const accented = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;
const key = value => text(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ');
const coordinate = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
const located = row => coordinate(row?.lat, 90) && coordinate(row?.lon, 180);
const radians = degrees => degrees * Math.PI / 180;
const id = row => row?.venue_id ?? row?.id;

// V2-11371 (I9): unaccented ASCII Vietnamese venue names with no verified accented source in OSM.
// Never guess diacritics; hold these out until OSM or a verified source provides the accented spelling.
export const UNACCENTED_VI_BLOCKLIST = Object.freeze([
 'bua no nhau',
 'hanh phuc bookcoffee',
 'banh canh ca loc be hue',
 'tue tam quan chay',
 'banh canh ca loc hue be',
 'com tam mien tay'
]);
const BLOCKED_UNACCENTED_KEYS = new Set(UNACCENTED_VI_BLOCKLIST.map(key));

export function isBlockedUnaccentedVenueName(value) {
 const name = text(value);
 return Boolean(name) && !accented.test(name) && BLOCKED_UNACCENTED_KEYS.has(key(name));
}

export function filterBlockedUnaccentedVenues(rows) {
 if (!Array.isArray(rows)) throw Error('VENUES_INPUT_INVALID');
 const venues = [], blocked = [];
 for (const row of rows) {
  if (isBlockedUnaccentedVenueName(row?.name)) blocked.push(row);
  else venues.push(row);
 }
 return {venues, blocked};
}

function distanceMeters(a, b) {
 const h = Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
  Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
 return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

export function restoreDanangNames(rows) {
 if (!Array.isArray(rows)) throw Error('VENUES_INPUT_INVALID');
 const donors = new Map();
 // Index only original accented names, so recovered rows cannot become evidence.
 for (const [index, row] of rows.entries()) {
  if (row?.name_source === 'osm:name:vi' || !accented.test(text(row?.name)) || !located(row)) continue;
  const normalized = key(row.name);
  if (!donors.has(normalized)) donors.set(normalized, []);
  donors.get(normalized).push({row, index});
 }
 const stats = {total: rows.length, unaccented: 0, restored: 0, from_tag: 0, from_nearby: 0,
  missing_source: 0, already_accented: 0, skipped: 0};
 const venues = rows.map((row, index) => {
  const name = text(row?.name);
  if (!name || !/\p{L}/u.test(name)) { stats.skipped++; return row; }
  if (accented.test(name)) { stats.already_accented++; return row; }
  stats.unaccented++;
  const normalized = key(name), tagged = text(row?.tags?.['name:vi']);
  let restored = accented.test(tagged) && key(tagged) === normalized ? tagged : null;
  let method = 'from_tag';
  if (!restored && located(row)) {
   const candidates = (donors.get(normalized) ?? []).filter(({row: donor, index: donorIndex}) =>
    donorIndex !== index && (id(row) == null || id(donor) == null || id(row) !== id(donor)) && distanceMeters(row, donor) < 30);
   const spellings = new Set(candidates.map(({row: donor}) => text(donor.name)));
   // Conflicting source accents are not sufficient evidence to choose a spelling.
   if (spellings.size === 1) restored = spellings.values().next().value;
   method = 'from_nearby';
  }
  if (!restored) { stats.missing_source++; return row; }
  stats.restored++;
  stats[method]++;
  return {...row, name: restored, name_source: 'osm:name:vi'};
 });
 return {venues, stats};
}

export async function restoreDanangNameFile(input = 'state/out/danang-osm-venues.json') {
 const data = JSON.parse((await readFile(input, 'utf8')).replace(/^\uFEFF/, ''));
 if (!Array.isArray(data?.venues) || (data.cinemas !== undefined && !Array.isArray(data.cinemas)))
  throw Error('VENUES_INPUT_INVALID');
 const {venues, stats} = restoreDanangNames([...data.venues, ...(data.cinemas ?? [])]);
 return {data: {...data, venues: venues.slice(0, data.venues.length),
  ...(data.cinemas === undefined ? {} : {cinemas: venues.slice(data.venues.length)})}, stats};
}

// Standalone invocation prints counts only; the source file is never written.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--input' || args[1].startsWith('--')))
   throw Error('Usage: node lib/danang-name-vi-restore.mjs [--input <venues.json>]');
  const {stats} = await restoreDanangNameFile(args[1]);
  console.log(JSON.stringify(stats));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
