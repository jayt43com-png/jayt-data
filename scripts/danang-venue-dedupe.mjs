// Read-only diagnostic: recommendations never remove or rewrite source venues.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const text = value => typeof value === 'string' && value.trim().length > 0;
const radians = degrees => degrees * Math.PI / 180;
const coordinate = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
const venueId = row => row?.venue_id ?? row?.id;

export function normalizeVenueName(value) {
 return typeof value === 'string' ? value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().trim().replace(/\s+/g, ' ') : '';
}

export function haversineMeters(a, b) {
 const lat = radians(b.lat - a.lat), lon = radians(b.lon - a.lon);
 const h = Math.sin(lat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(lon / 2) ** 2;
 return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

function hasWebsite(row) {
 return [row.website, row.tags?.website, row.tags?.['contact:website']].some(value => {
  if (!text(value)) return false;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
 });
}

export function findDuplicateVenues(venues, ledger = {records: []}) {
 if (!Array.isArray(venues)) throw Error('VENUES_INPUT_INVALID');
 if (!Array.isArray(ledger?.records)) throw Error('PHOTO_LEDGER_INVALID');
 const active = new Set(ledger.records.filter(row => row?.status === 'ACTIVE' && text(row.venue_id)).map(row => row.venue_id));
 const candidates = [], skipped = [], pairs = [];
 for (const [index, row] of venues.entries()) {
  const id = venueId(row), name = normalizeVenueName(row?.name);
  const reason = !text(id) ? 'MISSING_ID' : !name ? 'MISSING_NAME' :
   !coordinate(row?.lat, 90) || !coordinate(row?.lon, 180) ? 'INVALID_COORDINATES' : null;
  if (reason) { skipped.push({index, venue_id: id ?? null, reason}); continue; }
  candidates.push({row, id, name, photo: active.has(id), website: hasWebsite(row)});
 }
 for (let i = 0; i < candidates.length; i++) {
  const a = candidates[i];
  for (let j = i + 1; j < candidates.length; j++) {
   const b = candidates[j];
   if (a.id === b.id || !(a.name.includes(b.name) || b.name.includes(a.name))) continue;
   const distance = haversineMeters(a.row, b.row);
   if (distance >= 60) continue;
   const keep = a.photo !== b.photo ? (a.photo ? a : b) : a.website !== b.website ? (a.website ? a : b) : a.id < b.id ? a : b;
   pairs.push({venues: [a, b].map(item => ({venue_id: item.id, name: item.row.name})),
    distance_m: Number(distance.toFixed(3)), keep_venue_id: keep.id,
    keep_reason: a.photo !== b.photo ? 'ACTIVE_PHOTO' : a.website !== b.website ? 'WEBSITE' : 'STABLE_ID'});
  }
 }
 return {total_venues: venues.length, checked_venues: candidates.length, duplicate_pairs: pairs.length, pairs, skipped};
}

const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));

export async function auditVenueDuplicates({input = 'state/out/danang-osm-venues.json', ledger = 'state/cloud/images/danang-photo-ledger.json'} = {}) {
 const data = await readJson(input);
 if (!Array.isArray(data?.venues) || (data.cinemas !== undefined && !Array.isArray(data.cinemas))) throw Error('VENUES_INPUT_INVALID');
 let photos = {records: []}, photoLedgerStatus = 'READY';
 try { photos = await readJson(ledger); }
 catch (error) {
  if (error.code !== 'ENOENT') throw error;
  photoLedgerStatus = 'MISSING';
 }
 return {...findDuplicateVenues([...data.venues, ...(data.cinemas ?? [])], photos), photo_ledger_status: photoLedgerStatus};
}

// Source-health keeps unavailable data distinct from a verified zero duplicates.
export async function auditVenueDuplicateHealth(options) {
 try { return {status: 'READY', ...await auditVenueDuplicates(options)}; }
 catch (error) {
  if (!(error instanceof SyntaxError) && !['ENOENT', 'VENUES_INPUT_INVALID', 'PHOTO_LEDGER_INVALID'].includes(error.code ?? error.message)) throw error;
  return {status: 'HELD', reason: error instanceof SyntaxError ? 'INVALID_JSON' : error.code ?? error.message,
   total_venues: null, duplicate_pairs: null};
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
   if (!['--input', '--ledger'].includes(args[i]) || !args[i + 1]) throw Error('Usage: --input <danang-osm-venues.json> --ledger <danang-photo-ledger.json>');
   options[args[i].slice(2)] = args[i + 1];
  }
  console.log(JSON.stringify(await auditVenueDuplicates(options), null, 1));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
