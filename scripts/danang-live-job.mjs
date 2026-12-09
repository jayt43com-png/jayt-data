import {readFile, readdir, mkdir, writeFile, rename} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {collectVenueSources} from './venue-source-job.mjs';
import {collectEditorialLedger} from '../lib/editorial-ledger.mjs';
import {parseLedgerCsv} from '../lib/editorial-ledger-csv.mjs';
import {parseShowtimesCsv, collectShowtimes} from '../lib/showtimes.mjs';
import {buildEntertainmentInventory} from '../lib/entertainment-inventory.mjs';
import {runVenueGeoIndex} from './venue-geo-index.mjs';
import {runCinemaShowtimes, cinemaShowtimeRows, CINEMA_SOURCES} from './cinema-showtimes-job.mjs';

const HOUR = 3600000;
export function refreshDanangFeed(feed, {now = Date.now()} = {}) {
 const showtimes = (feed.entertainment?.films ?? []).map(row => ({...row,
  showtimes: row.showtimes.map(time => new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(time))).join('|')}));
 return buildDanangFeed({fixtureOnly: feed.fixtureOnly, sources: {sources: []},
  preview: {venues: feed.ledger.venues.map(row => ({...row, name: feed.places.find(place => place.id === row.id)?.name}))}, units: {units: feed.ledger.conversionUnits.map(row => ({id: row.id}))},
  rows: feed.ledger.records.map(row => ({...row, value: typeof row.value === 'object' ? JSON.stringify(row.value) : String(row.value)})),
  showtimes, entertainment: {fallback: [...feed.entertainment.cinemaBlock.cheapDays, ...feed.entertainment.cinemaBlock.hotMovies,
   ...feed.entertainment.cinemaBlock.shortcuts], recurring: feed.recurring ?? {rules: [], exceptions: []}, links: feed.links ?? []}}, {now});
}
export function buildDanangFeed(input, {now = Date.now()} = {}) {
 if (!input || !Number.isFinite(now)) throw Error('DANANG_INPUT_INVALID');
 const fixtureOnly = input.fixtureOnly === true;
 const sources = collectVenueSources({...input.sources, fixtureOnly: fixtureOnly || input.sources?.fixtureOnly === true}, {now});
 const ledger = collectEditorialLedger(input.rows ?? [], {preview: input.preview, units: input.units, now, fixtureOnly});
 const entertainment = buildEntertainmentInventory({...input.entertainment, showtimes: input.showtimes ?? [], ledger, fixtureOnly}, {now});
 const places = ledger.venues.filter(venue => ['restaurant', 'cafe'].includes(venue.kind)).map(venue => {
  const facts = ledger.records.filter(row => row.venue_id === venue.id);
  const hours = facts.find(row => row.type === 'venue_hours');
  return {...venue, name: input.preview.venues.find(row => row.id === venue.id).name ?? venue.id, facts,
   isOpenNow: hours ? venue.openNow : null,
   usable_now: hours ? venue.openNow : null,
   usable_now_reason: !hours ? 'chưa có giờ mở cửa đã xác minh' : venue.openNow ? null : 'đang ngoài giờ mở cửa',
   closesAtLabel: venue.closeAt ? new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(venue.closeAt)) : null};
 }).filter(venue => venue.facts.length);
 const films = entertainment.films.map(row => {
  const nextShowtimes = row.showtimes.filter(time => Date.parse(time) > now && Date.parse(time) <= now + 24 * HOUR);
  return {...row, nextShowtimes, usable_now: nextShowtimes.length > 0,
   usable_now_reason: nextShowtimes.length ? null : 'không còn suất trong 24 giờ tới'};
 });
 const cinemas = ['cgv', 'metiz', 'galaxy'];
 const coverage = {restaurants: places.filter(row => row.kind === 'restaurant' && !row.missing.length).length,
  cafes: places.filter(row => row.kind === 'cafe' && !row.missing.length).length,
  cinemas: cinemas.filter(id => films.some(row => row.cinema_id === id && row.nextShowtimes.length)).length};
 const facts = [...ledger.records, ...films, ...entertainment.events, ...entertainment.cinemaBlock.cheapDays,
  ...entertainment.cinemaBlock.hotMovies, ...entertainment.cinemaBlock.shortcuts, ...sources.records];
 // A cinema row still needs renewal after its last show has started. Keep it
 // out of customer output, but validate its evidence for expiry alerts.
 const alertFilms = collectShowtimes(input.showtimes ?? [], {now, fixtureOnly: entertainment.fixtureOnly, evidenceOnly: true}).records;
 const alertFacts = [...ledger.records.map(row => ({row, item: 'V2-259'})),
  ...[...alertFilms, ...entertainment.events, ...entertainment.cinemaBlock.cheapDays,
   ...entertainment.cinemaBlock.hotMovies, ...entertainment.cinemaBlock.shortcuts].map(row => ({row, item: 'V2-260'})),
  ...sources.records.map(row => ({row, item: 'V2-249'}))];
 const outbox = alertFacts.filter(({row}) => Date.parse(row.expires_at) > now && Date.parse(row.expires_at) - now < 12 * HOUR).map(({row, item}) => ({
  code: 'EXPIRING_SOON', id: row.venue_id ? `${row.venue_id}:${row.type}:${row.field}` : row.id ?? `${row.cinema_id}:${row.movie}:${row.show_date}`,
  expires_at: row.expires_at, at: new Date(now).toISOString(), item}));
 const ready = coverage.restaurants >= 60 && coverage.cafes >= 40 && coverage.cinemas === 3;
 if (!ready) outbox.push({code: 'MISSING_VERIFIED_DATA', item: 'V2-276', at: new Date(now).toISOString(), coverage});
 if (entertainment.actionsHeld.length) outbox.push({code: 'MISSING_AFFILIATE', item: 'V2-260', at: new Date(now).toISOString(), count: entertainment.actionsHeld.length});
 return {schema: 'jayt-danang-live-feed-v1', generated_at: new Date(now).toISOString(), timeZone: 'Asia/Ho_Chi_Minh',
  fixtureOnly: sources.fixtureOnly || ledger.fixtureOnly || entertainment.fixtureOnly,
  status: ready ? 'READY' : 'NEEDS_DATA', coverage, places, sources, ledger, links: input.entertainment?.links ?? [], recurring: input.entertainment?.recurring ?? {rules: [], exceptions: []},
  entertainment: {...entertainment, films}, outbox,
  honestyGate: facts.every(row => Date.parse(row.expires_at) > now && Date.parse(row.observed_at ?? row.verified_at) <= now) ? 'PASS' : 'FAIL'};
}

const rowKey = row => `${row.venue_id}:${row.type}:${row.field}`;
// Retain only independently accepted old facts. Revalidate at the current time,
// never move verified_at or expires_at forward when a source fails.
export function recoverDanangInput(incoming, previous, {now = Date.now()} = {}) {
 if (!previous || previous.fixtureOnly === true && incoming.fixtureOnly !== true) return incoming;
 const old = buildDanangFeed(previous, {now});
 const fresh = buildDanangFeed(incoming, {now});
 const accepted = new Set(fresh.ledger.records.map(rowKey));
 const validOld = new Set(old.ledger.records.map(rowKey));
 const rows = [...(incoming.rows ?? []), ...(previous.rows ?? []).filter(row => validOld.has(rowKey(row)) && !accepted.has(rowKey(row)) &&
  !(incoming.rows ?? []).some(newRow => rowKey(newRow) === rowKey(row)))];
 const filmKey = row => `${row.cinema_id}:${row.movie}:${row.show_date}`;
 const oldFilmKeys = new Set(old.entertainment.films.map(filmKey));
 const showtimes = [...(incoming.showtimes ?? []), ...(previous.showtimes ?? []).filter(row => oldFilmKeys.has(filmKey(row)) &&
  !(incoming.showtimes ?? []).some(newRow => filmKey(newRow) === filmKey(row)))];
 const preview = {venues: [...(incoming.preview?.venues ?? []), ...(previous.preview?.venues ?? []).filter(row =>
  !(incoming.preview?.venues ?? []).some(newRow => newRow.id === row.id))], fixtureOnly: incoming.fixtureOnly === true};
 const merge = (fresh = [], oldRows = [], key = row => row.id) => [...fresh, ...oldRows.filter(row => !fresh.some(other => key(other) === key(row)))];
 return {...incoming, rows, showtimes, preview, units: incoming.units ?? previous.units,
  sources: incoming.sources ?? previous.sources,
  entertainment: {...previous.entertainment, ...incoming.entertainment,
   fallback: merge(incoming.entertainment?.fallback, previous.entertainment?.fallback),
   links: merge(incoming.entertainment?.links, previous.entertainment?.links, row => row.destination_url),
   recurring: {rules: merge(incoming.entertainment?.recurring?.rules, previous.entertainment?.recurring?.rules),
    exceptions: merge(incoming.entertainment?.recurring?.exceptions, previous.entertainment?.recurring?.exceptions, row => `${row.event_id}:${row.date}`)}}};
}
async function json(file, fallback) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
async function csvRows(dir, parse, pattern, decorate = rows => rows) {
 let files;
 try { files = await readdir(dir); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
 const rows = [];
 for (const file of files.filter(name => pattern.test(name)).sort()) rows.push(...decorate(parse(await readFile(join(dir, file))), file));
 return rows;
}
async function atomic(file, value) {
 await mkdir(resolve(file, '..'), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(value, null, 1) + '\n');
 await rename(file + '.tmp', file);
}
// Machine handoff only: evidence timestamps belong to the source producer.
// The existing V2-249/259/260 collectors still gate every submitted fact.
export function validateDanangInput(input) {
 if (input?.schema !== 'jayt-danang-input-v1' || input.fixtureOnly !== false ||
  !Array.isArray(input.sources?.sources) || !Array.isArray(input.preview?.venues) ||
  !Array.isArray(input.rows) || !Array.isArray(input.showtimes)) throw Error('DANANG_HANDOFF_INVALID');
 return input;
}
export function danangDataStatus(result, {rollback = false} = {}) {
 // Static coverage cannot prove that tomorrow's showtimes will be refreshed.
 // Keep this requirement until a real refresh source is connected and verified.
 const needs = ['V2-260: nguồn tự làm mới lịch chiếu CGV, Metiz, Galaxy phải được nối và xác minh'];
 if (result.coverage.restaurants < 60) needs.push('V2-259: nguồn thật còn hạn cho ít nhất 60 quán ăn');
 if (result.coverage.cafes < 40) needs.push('V2-259: nguồn thật còn hạn cho ít nhất 40 cà phê, mỗi quán có ít nhất 3 thuộc tính');
 if (result.coverage.cinemas < 3) needs.push('V2-260: lịch chiếu hôm nay từ CGV, Metiz và Galaxy, kiểm lại trong 24 giờ');
 if (!result.sources.records.length) needs.push('V2-249: bản chụp nguồn chính thức rạp/quán còn hạn');
 if (result.entertainment.actionsHeld.length) needs.push('V2-260: link affiliate và bằng chứng theo tới sàn có tracking');
 return {item: 'V2-276', implementation: 'DONE', status: needs.length ? 'NEEDS_DATA' : 'READY',
  checked_at: result.generated_at, coverage: result.coverage, rollback, fixtureOnly: result.fixtureOnly,
  scope: 'Pipeline tự động, hợp đồng đầu vào và cổng kiểm; chưa chứng minh nguồn thật tự làm mới.',
  assumption: 'GIẢ ĐỊNH: bên cung cấp nguồn ghi state/inbox/danang-input.json theo config/danang-input.schema.json trước lượt chạy; job không gọi mạng và không gia hạn bằng chứng.',
  needs_data: needs};
}
export async function runDanangJob({root = '.', now = Date.now(), fixtureFile, cached = false, executeCinema = false, cinemaOptions = {}} = {}) {
 if (cached && fixtureFile) throw Error('DANANG_MODE_INVALID');
 const cache = join(root, 'state/cloud/danang/input.json');
 const previous = await json(cache, null);
 let input, rollback = false, cinemaRefresh;
 try {
  const handoff = !cached && !fixtureFile ? await json(join(root, 'state/inbox/danang-input.json'), null) : null;
  input = cached ? previous ?? {} : fixtureFile ? {...await json(fixtureFile, null), fixtureOnly: true} : handoff !== null ? validateDanangInput(handoff) : {
   sources: await json(join(root, 'state/inbox/venue-source.json'), undefined),
   preview: await json(join(root, 'state/preview-local-discovery.json'), undefined),
   units: await json(join(root, 'state/editorial/conversion-units.json'), undefined),
   entertainment: await json(join(root, 'state/editorial/entertainment.json'), undefined),
   rows: await csvRows(join(root, 'state/editorial/dn-ledger'), parseLedgerCsv, /\.csv$/),
   showtimes: await csvRows(join(root, 'state/editorial/showtimes'), parseShowtimesCsv, /^\d{4}-\d{2}-\d{2}\.csv$/, (rows, file) => rows.map(row => ({...row, show_date: file.slice(0, 10)})))};
  input = recoverDanangInput(input, previous, {now});
  if (executeCinema && !cached && !fixtureFile) {
   cinemaRefresh = await runCinemaShowtimes({...cinemaOptions, root, now, execute: true});
   const rows = cinemaShowtimeRows(cinemaRefresh, {now});
   input.showtimes = [...rows, ...(input.showtimes ?? []).filter(row => !rows.some(fresh =>
    fresh.cinema_id === row.cinema_id && fresh.movie === row.movie && fresh.show_date === row.show_date))];
  }
  buildDanangFeed(input, {now});
 } catch (error) {
  if (!previous || fixtureFile || previous.fixtureOnly) throw error;
  input = previous; rollback = true;
 }
 const result = buildDanangFeed(input, {now});
 if (result.honestyGate !== 'PASS' || result.fixtureOnly && !fixtureFile) throw Error('DANANG_PUBLICATION_GATE_HELD');
 if (!fixtureFile) await runVenueGeoIndex({root});
 if (rollback) result.outbox.push({code: 'SOURCE_ROLLBACK', item: 'V2-276', at: new Date(now).toISOString()});
 if (cinemaRefresh?.status === 'HELD') result.outbox.push({code: 'CINEMA_SOURCE_HELD', item: 'V2-10621',
  at: new Date(now).toISOString(), reason: cinemaRefresh.reason ?? 'PUBLIC_SOURCE_HELD', sources: cinemaRefresh.held ?? []});
 const output = fixtureFile ? 'state/cloud-fixtures/danang' : 'state/out';
 await atomic(join(root, output, 'danang-live-feed.json'), result);
 await atomic(join(root, fixtureFile ? 'state/cloud-fixtures/danang/outbox.json' : 'state/cloud/outbox/danang.json'), result.outbox);
 if (!fixtureFile) {
  await atomic(cache, input);
  await atomic(join(root, 'state/cloud/danang/feed.json'), result);
  await atomic(join(root, 'state/V2-276.status.json'), danangDataStatus(result, {rollback}));
 }
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--fixture', '--cached'].includes(arg)) || args.includes('--fixture') && args.includes('--cached')) throw Error('DANANG_ARGUMENT_INVALID');
  const result = await runDanangJob(args.includes('--fixture') ? {fixtureFile: 'tests/fixtures/danang-places-and-movies.json', now: Date.parse('2026-11-09T12:00:00+07:00')} : {cached: args.includes('--cached'), executeCinema: !args.includes('--cached'),
   cinemaOptions: {sources: process.env.JAYT_CINEMA_SOURCES ? JSON.parse(process.env.JAYT_CINEMA_SOURCES) : CINEMA_SOURCES}});
  console.log(JSON.stringify({status: result.status, coverage: result.coverage, honestyGate: result.honestyGate, fixtureOnly: result.fixtureOnly}));
 } catch (error) { console.error('DANANG_JOB_FAILED:', error.message); process.exitCode = 1; }
}
