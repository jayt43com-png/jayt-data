// Diagnostic only: preserve source spelling, including names that need review.
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const text = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const accented = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;

export function classifyName(row, kind = 'venue') {
 const name = kind === 'event' ? row?.title ?? row?.name : row?.name;
 const value = text(name), nameVi = text(row?.tags?.['name:vi']), nameEn = text(row?.tags?.['name:en']);
 const group = accented.test(value) ? 'CO_DAU' : value && /\p{L}/u.test(value) && nameVi ? 'KHONG_DAU_CO_NAME_VI' : null;
 if (group) return {name: name ?? null, group, reason: null};
 if (!value) return {name: name ?? null, group: null, reason: 'EMPTY_NAME'};
 if (!/\p{L}/u.test(value)) return {name, group: null, reason: 'NO_LETTERS'};
 if (nameEn && nameEn === value) return {name, group: null, reason: 'ENGLISH_ORIGINAL'};
 return {name, group: 'KHONG_DAU_THIEU_NGUON', reason: null};
}

export function buildDiacriticsAudit(venues, events) {
 if (!Array.isArray(venues) || !Array.isArray(events)) throw Error('NAMES_INPUT_INVALID');
 const counts = {CO_DAU: 0, KHONG_DAU_CO_NAME_VI: 0, KHONG_DAU_THIEU_NGUON: 0};
 const skipped = {EMPTY_NAME: 0, NO_LETTERS: 0, ENGLISH_ORIGINAL: 0}, names = [], first20 = [];
 for (const [kind, rows] of [['venue', venues], ['event', events]]) for (const [index, row] of rows.entries()) {
  const result = classifyName(row, kind);
  const entry = {kind, index, id: row?.id ?? row?.venue_id ?? null, ...result,
   name_vi: typeof row?.tags?.['name:vi'] === 'string' ? row.tags['name:vi'] : null,
   name_en: typeof row?.tags?.['name:en'] === 'string' ? row.tags['name:en'] : null};
  names.push(entry);
  if (result.group) counts[result.group]++;
  else skipped[result.reason]++;
  if (result.group === 'KHONG_DAU_THIEU_NGUON' && first20.length < 20) first20.push(entry);
 }
 return {status: 'READY', total: names.length, classified: Object.values(counts).reduce((a, b) => a + b, 0),
  counts, skipped, first20, names};
}

const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));

export async function runDiacriticsAudit({input = 'state/out/danang-osm-venues.json', events = 'state/site-snapshot.json',
 output = 'state/out/danang-diacritics-audit.json', dryRun = false} = {}) {
 if ([input, events].some(file => resolve(file) === resolve(output))) throw Error('OUTPUT_OVERWRITES_SOURCE');
 const inputs = [], loaded = [];
 for (const [kind, file] of [['venues', input], ['events', events]]) {
  try {
   const data = await readJson(file);
   const rows = kind === 'venues' ? (Array.isArray(data?.venues) && (data.cinemas === undefined || Array.isArray(data.cinemas)) ?
    [...data.venues, ...(data.cinemas ?? [])] : null) :
    Array.isArray(data) ? data : data?.events ?? data?.shelves?.find(shelf => shelf.id === 'danang-events')?.items;
   if (!Array.isArray(rows)) throw Error('NAMES_INPUT_INVALID');
   inputs.push({kind, file, status: 'READY'});
   loaded.push(rows);
  } catch (error) {
   if (!(error instanceof SyntaxError) && !['ENOENT', 'NAMES_INPUT_INVALID'].includes(error.code ?? error.message)) throw error;
   inputs.push({kind, file, status: 'HELD', reason: error instanceof SyntaxError ? 'INVALID_JSON' : error.code ?? error.message});
   loaded.push(null);
  }
 }
 const report = loaded.every(Array.isArray) ? {...buildDiacriticsAudit(...loaded), inputs} :
  {status: 'HELD', total: null, classified: null, counts: null, skipped: null, first20: [], names: [], inputs};
 // Never overwrite an earlier audit with unknown counts when either source is unavailable.
 if (!dryRun && report.status === 'READY') {
  await mkdir(dirname(output), {recursive: true});
  await writeFile(output + '.tmp', JSON.stringify(report, null, 1) + '\n');
  await rename(output + '.tmp', output);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') { options.dryRun = true; continue; }
   if (!['--input', '--events', '--output'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--'))
    throw Error('Usage: --input <venues.json> --events <snapshot-or-events.json> --output <audit.json> [--dry-run]');
   options[args[i].slice(2)] = args[++i];
  }
  const {names, ...summary} = await runDiacriticsAudit(options);
  console.log(JSON.stringify(summary, null, 1));
  if (summary.status !== 'READY') process.exitCode = 2;
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
