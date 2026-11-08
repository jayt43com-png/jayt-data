import {readFile, writeFile, mkdir, realpath} from 'node:fs/promises';
import {dirname, resolve, relative, isAbsolute} from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {sourceTime} from '../lib/data-window.mjs';
import {parseSaleCsv, importAccessTrade, importAccessTradeCsv, buildSaleCalendar, saleReminderOutbox} from '../lib/sale-calendar.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function localPath(file) {
 if (typeof file !== 'string' || !file) throw Error('LOCAL_FILE_REQUIRED');
 const path = resolve(file), rel = relative(root, path);
 if (rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) throw Error('LOCAL_FILE_REQUIRED');
 return path;
}
async function readLocal(file, optional = false) {
 try { return await readFile(localPath(await realpath(localPath(file)))); }
 catch (error) { if (optional && error.code === 'ENOENT') return null; throw error; }
}
const json = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));

// A local export only. No scheduler registration, delivery, database or network.
// Reuse the full V2-241 outbox snapshot for the shared daily quota.
export async function runSaleCalendar(inputFile, prefix, {now = Date.now(), since = now - 60000, channel} = {}) {
 const input = json(await readLocal(inputFile));
 const paths = {verification: localPath(prefix + '.verification.json'), studio: localPath(prefix + '.studio.json'), outbox: localPath(prefix + '.outbox.json')};
 const editorialBytes = await readLocal(input.editorialFile ?? 'state/editorial/sale-verify.csv', true);
 const editorial = editorialBytes ? parseSaleCsv(editorialBytes).map(row => ({...row, fixtureOnly: input.fixtureOnly === true || row.fixtureOnly === true})) : [];
 const notices = input.accessTrade ? importAccessTrade(input.accessTrade) : [];
 if (input.accessTradeCsv) {
  const csv = input.accessTradeCsv;
  notices.push(...importAccessTradeCsv(await readLocal(csv.file), csv));
 }
 const calendar = input.calendarFile ? json(await readLocal(input.calendarFile)) : input;
 const result = buildSaleCalendar({events: calendar.events ?? [], notices, editorial,
  fixtureOnly: input.fixtureOnly === true || calendar.fixtureOnly === true}, {now});
 const previous = await readLocal(paths.outbox, true);
 const shared = input.existingOutboxFile ? json(await readLocal(input.existingOutboxFile)) : [];
 const existing = [...(previous ? json(previous) : []), ...shared];
 if (!existing.every(row => row && typeof row.id === 'string')) throw Error('OUTBOX_SNAPSHOT_INVALID');
 // Explicit shared state takes precedence over an earlier local pending copy.
 const stored = new Map(existing.map(row => [row.id, row]));
 const rows = channel ? saleReminderOutbox(result, input.subscriptions ?? [], {channel, now, since, existing: [...stored.values()]}) : [];
 rows.forEach(row => stored.set(row.id, row));
 for (const path of Object.values(paths)) {
  await mkdir(dirname(path), {recursive: true});
  localPath(await realpath(dirname(path)));
 }
 await writeFile(paths.verification, JSON.stringify(result, null, 2) + '\n', 'utf8');
 await writeFile(paths.studio, JSON.stringify(result.studio, null, 2) + '\n', 'utf8');
 await writeFile(paths.outbox, JSON.stringify([...stored.values()], null, 2) + '\n', 'utf8');
 return {verified: result.records.filter(row => row.status === 'verified').length, held: result.held.length,
  missing: [...(!editorialBytes ? ['EDITORIAL_SOURCE_MISSING'] : []), ...(!input.accessTrade && !input.accessTradeCsv ? ['AT_NOTICES_MISSING'] : []),
   ...(!calendar.events?.length ? ['SALE_CALENDAR_MISSING'] : [])],
  honestyGate: 'PASS', publication: result.studio.publication, added: rows.length, sent: 0, databaseWrites: 0};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const [input, prefix, time, channel, previous, ...extra] = process.argv.slice(2);
  if (!input || !prefix || !time || extra.length) throw Error('ARGUMENTS_INVALID');
  const now = sourceTime(time), since = previous ? sourceTime(previous) : now - 60000;
  console.log(JSON.stringify(await runSaleCalendar(input, prefix, {now, since, channel})));
 } catch {
  console.error('Cách dùng: node scripts/sale-calendar-job.mjs <input.json> <tiền-tố-đầu-ra> <giờ-ISO> [telegram|zalo|webpush] [lần-chạy-trước-ISO]');
  process.exitCode = 1;
 }
}
