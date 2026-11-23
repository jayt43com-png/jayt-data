// Offline diagnostic only; never filters or rewrites the cinema feed.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const text = value => typeof value === 'string' && value.trim().length > 0;
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
 Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
function timestamp(value) {
 if (!text(value) || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) || !day(value.slice(0, 10))) return NaN;
 return Date.parse(value);
}
function clock(value) {
 const time = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : timestamp(value);
 if (!Number.isFinite(time) || !Number.isFinite(new Date(time).getTime())) throw Error('CINEMA_CLOCK_INVALID');
 return time;
}
const nameKey = value => text(value) ? value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase() : '';
const counts = () => ({records: 0, showtimes: 0, elapsed_showtimes: 0, upcoming_showtimes: 0,
 missing_showtime: 0, missing_ticket_price: 0, missing_source: 0, missing_observed_at: 0, poster_without_active_ledger: 0});

// Session counters count supplied times; empty schedules have one missing-time
// finding per movie record. Price/evidence/poster findings count movie records.
export function buildCinemaShowtimeFreshness(records, {cinemas = [], ledger = {records: []}, now = Date.now()} = {}) {
 const at = clock(now);
 if (!Array.isArray(records) || !Array.isArray(cinemas)) throw Error('CINEMA_INPUT_INVALID');
 const images = Array.isArray(ledger) ? ledger : ledger?.records ?? ledger?.images;
 if (!Array.isArray(images)) throw Error('CINEMA_LEDGER_INVALID');
 const posters = new Map();
 for (const image of images) {
  for (const url of [image?.source_url, image?.url, image?.file].filter(text)) {
   const active = image.status === 'ACTIVE' && image.aiGenerated !== true;
   // An explicit removal must not be hidden by another ACTIVE copy.
   posters.set(url, active && posters.get(url) !== false);
  }
 }
 const groups = new Map(), byName = new Map();
 function add(id, name) {
  const key = JSON.stringify([id, name]);
  if (!groups.has(key)) groups.set(key, {cinema_id: id, cinema_name: name, ...counts()});
  return groups.get(key);
 }
 for (const cinema of cinemas) {
  const id = cinema?.venue_id ?? cinema?.id ?? cinema?.cinema_id, name = cinema?.cinema_name ?? cinema?.name;
  if (!text(id) || !text(name)) throw Error('CINEMA_IDENTITY_INVALID');
  const group = add(id, name), key = nameKey(name);
  if (!byName.has(key)) byName.set(key, group);
  else if (byName.get(key) !== group) byName.set(key, null);
 }
 for (const row of records) {
  const id = row?.venue_id ?? row?.cinema_id, name = row?.cinema_name;
  if (!text(id)) throw Error('CINEMA_IDENTITY_INVALID');
  const group = groups.get(JSON.stringify([id, name ?? null])) ??
   (text(name) ? byName.get(nameKey(name)) : null) ?? add(id, name ?? null);
  group.records++;
  const times = Array.isArray(row.showtimes) ? row.showtimes : text(row.showtimes) ? row.showtimes.split('|') : [];
  if (!times.length) group.missing_showtime++;
  for (const value of times) {
   group.showtimes++;
   const time = typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) && day(row.show_date) ?
    timestamp(`${row.show_date}T${value}:00+07:00`) : timestamp(value);
   if (!Number.isFinite(time)) group.missing_showtime++;
   else if (time < at) group.elapsed_showtimes++;
   else group.upcoming_showtimes++;
  }
  if (!(typeof row.ticket_price_vnd === 'number' && Number.isFinite(row.ticket_price_vnd) && row.ticket_price_vnd > 0)) group.missing_ticket_price++;
  if (!text(row.source) && !text(row.source_url)) group.missing_source++;
  const observed = timestamp(row.observed_at ?? row.verified_at);
  if (!Number.isFinite(observed) || observed > at) group.missing_observed_at++;
  if (!text(row.poster_url) || posters.get(row.poster_url) !== true) group.poster_without_active_ledger++;
 }
 const rows = [...groups.values()].sort((a, b) => JSON.stringify([a.cinema_id, a.cinema_name]).localeCompare(JSON.stringify([b.cinema_id, b.cinema_name]), 'en'));
 const totals = counts();
 for (const row of rows) for (const field of Object.keys(totals)) totals[field] += row[field];
 return {schema: 'jayt-cinema-showtime-freshness-v1', today_vn: new Date(at + 7 * 3600000).toISOString().slice(0, 10),
  totals: {cinemas: rows.length, cinemas_without_showtimes: rows.filter(row => row.showtimes === 0).length,
   cinemas_with_elapsed_showtimes: rows.filter(row => row.elapsed_showtimes > 0).length, ...totals}, cinemas: rows};
}

const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
export async function runCinemaShowtimeFreshness({input = 'state/out/cinema-showtimes.json',
 venues = 'state/out/danang-osm-venues.json', ledger = 'state/cloud/images/danang-photo-ledger.json',
 output = 'state/out/cinema-showtime-freshness.json', now = Date.now()} = {}) {
 if ([input, venues, ledger].some(file => resolve(file) === resolve(output))) throw Error('CINEMA_OUTPUT_OVERWRITES_INPUT');
 const missing_inputs = [];
 async function optional(file, fallback) {
  try { return await readJson(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; missing_inputs.push(file); return fallback; }
 }
 const sessions = await optional(input, {records: []}), inventory = await optional(venues, {cinemas: []});
 const photos = await optional(ledger, {records: []});
 const report = {...buildCinemaShowtimeFreshness(Array.isArray(sessions) ? sessions : sessions.records,
  {cinemas: inventory.cinemas, ledger: photos, now}), missing_inputs};
 // No wall-clock generated_at: unchanged classifications leave bytes AND mtime alone.
 const bytes = JSON.stringify(report, null, 1) + '\n';
 let previous;
 try { previous = await readFile(output, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 const changed = previous !== bytes;
 if (changed) { await mkdir(dirname(output), {recursive: true}); await writeFile(output, bytes); }
 return {report, changed};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!['--input', '--venues', '--ledger', '--output', '--now'].includes(flag) || seen.has(flag) || !value || value.startsWith('--')) throw Error('CINEMA_ARGUMENT_INVALID');
   seen.add(flag); options[flag.slice(2)] = value;
  }
  const {report, changed} = await runCinemaShowtimeFreshness(options);
  console.log(JSON.stringify({changed, ...report.totals, missing_inputs: report.missing_inputs}));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
