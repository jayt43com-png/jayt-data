import {readFile, mkdir, writeFile, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {venueDetailRows} from './venue-source-job.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const observedTime = value => text(value) &&
 /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
 Number.isFinite(Date.parse(value)) &&
 new Date(`${value.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) === value.slice(0, 10);

// Internal evidence index only: never copy prices, hours or outbound URLs.
export function buildVenueGeoIndex(documents) {
 const venues = [], missing = [], seen = new Set();
 for (const {file, key = 'venues', rows, offset = 0} of documents) for (const [index, row] of rows.entries()) {
  const id = row?.id ?? row?.place_id ?? row?.cinema_id;
  const source = `${file}:${key}[${index + offset}]`;
  let reason;
  if (!text(id)) reason = 'IDENTITY_MISSING';
  else if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) reason = 'COORDINATES_MISSING';
  else if (row.lat < 15.8 || row.lat > 16.3 || row.lng < 107.8 || row.lng > 108.4) reason = 'OUTSIDE_DANANG';
  else if (!text(row.district)) reason = 'DISTRICT_MISSING';
  else if (!text(row.source ?? row.source_url) || !observedTime(row.observed_at)) reason = 'EVIDENCE_MISSING';
  else if (seen.has(id)) reason = 'DUPLICATE_ID';
  if (reason) { missing.push({id: text(id) ? id : null, source, reason}); continue; }
  seen.add(id);
  venues.push({id, ...(text(row.name) ? {name: row.name} : {}), district: row.district,
   lat: row.lat, lng: row.lng, source, observed_at: row.observed_at});
 }
 return {schema: 'jayt-venue-geo-index-v1', venues, missing};
}

export async function readVenueGeoIndex({root = '.', now = Date.now()} = {}) {
 const documents = [];
 // Explicit source adapters; fixtures and previously generated outputs are never inputs.
 const sources = [
  ['state/editorial/dn-venues.json', 'venues'],
  ['state/preview-local-discovery.json', 'venues'],
  ['state/inbox/venue-source.json', 'sources'],
  ['state/inbox/danang-input.json', 'preview.venues'],
  ['state/inbox/danang-input.json', 'sources.sources']
 ];
 for (const [file, key] of sources) {
  let data;
  try { data = JSON.parse((await readFile(resolve(root, file), 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  const owner = key.includes('.') ? data[key.split('.')[0]] : data;
  if (data.fixtureOnly === true || owner?.fixtureOnly === true) continue;
  const rows = key.split('.').reduce((value, part) => value?.[part], data);
  if (!Array.isArray(rows)) throw Error(`GEO_SOURCE_INVALID: ${file}`);
  if (!key.endsWith('sources')) documents.push({file, key, rows});
  if (key.endsWith('sources')) for (const [index, source] of rows.entries()) {
   const accepted = venueDetailRows(source, {now});
   if (!accepted.length || typeof source?.snapshot?.body !== 'object') documents.push({file, key, rows: [source], offset: index});
   // A JSON string is handled by the venue job but cannot provide a JSON-path reference here.
   if (typeof source?.snapshot?.body !== 'object') continue;
   const original = source.snapshot.body?.venues;
   if (!Array.isArray(original)) continue;
   for (const [rowIndex, row] of original.entries()) if (accepted.includes(row)) {
    documents.push({file, key: `${key}[${index}].snapshot.body.venues`, rows: [row], offset: rowIndex});
   }
  }
 }
 return buildVenueGeoIndex(documents);
}

export async function runVenueGeoIndex({root = '.'} = {}) {
 const result = await readVenueGeoIndex({root});
 const file = resolve(root, 'data/venues/geo-index.json');
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(result, null, 1) + '\n');
 await rename(file + '.tmp', file);
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 3 || process.argv[2] !== '--check') throw Error('GEO_CHECK_ARGUMENT_REQUIRED');
  const result = await readVenueGeoIndex();
  console.log(JSON.stringify({located: result.venues.length, missing: result.missing}));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
