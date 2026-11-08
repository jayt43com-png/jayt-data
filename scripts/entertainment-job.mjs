import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseShowtimesCsv} from '../lib/showtimes.mjs';
import {runEditorialLedgerJob} from './editorial-ledger-job.mjs';
import {buildEntertainmentInventory} from '../lib/entertainment-inventory.mjs';
import {sourceTime} from '../lib/data-window.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
async function optionalJson(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
export async function runEntertainmentJob({showtimesDir = path.join(root, 'state/editorial/showtimes'),
 inputFile = path.join(root, 'state/editorial/entertainment.json'), ledgerDir = path.join(root, 'state/editorial/dn-ledger'),
 previewFile = path.join(root, 'state/preview-local-discovery.json'), outputDir, now = Date.now(), fixtureOnly = false} = {}) {
 if (!Number.isFinite(now)) throw Error('ENTERTAINMENT_CLOCK_INVALID');
 const input = await optionalJson(inputFile), missingInputs = input ? [] : ['entertainment.json'];
 if (input && (input.schema !== 'jayt-dn-entertainment-input-v1' || !Array.isArray(input.fallback) ||
     !Array.isArray(input.links) || !Array.isArray(input.recurring?.rules) || !Array.isArray(input.recurring?.exceptions))) throw Error('ENTERTAINMENT_SCHEMA_INVALID');
 let files;
 try { files = await readdir(showtimesDir); }
 catch (error) { if (error.code !== 'ENOENT') throw error; files = []; missingInputs.push('showtimes/'); }
 fixtureOnly ||= input?.fixtureOnly === true || [showtimesDir, inputFile, ledgerDir, previewFile].some(file => /(?:^|[\\/])fixtures(?:[\\/]|$)/i.test(String(file)));
 const showtimes = [], csvHeld = [];
 for (const file of files.filter(file => /^\d{4}-\d{2}-\d{2}\.csv$/.test(file)).sort()) {
  try { showtimes.push(...parseShowtimesCsv(await readFile(path.join(showtimesDir, file))).map(row => ({...row, show_date: file.slice(0, 10)}))); }
  catch (error) { csvHeld.push({file, reason: error.message}); }
 }
 const ledger = await runEditorialLedgerJob({ledgerDir, previewFile, now, fixtureOnly});
 const result = buildEntertainmentInventory({...input, showtimes, ledger, fixtureOnly}, {now});
 result.held.push(...csvHeld);
 result.status.missing_inputs = [...missingInputs, ...ledger.opc.missing_inputs.filter(name => name === 'preview-local-discovery.json')];
 result.status.ledger_held = ledger.held;
 result.link_policy = 'RAW_URLS_INTERNAL_EVIDENCE_ONLY; PUBLIC_HREFS_FROM_PUBLICLINKS_AND_GOROUTES';
 if (outputDir) {
  await mkdir(outputDir, {recursive: true});
  const json = value => JSON.stringify(value, null, 1) + '\n';
  await writeFile(path.join(outputDir, 'inventory.json'), json(result));
  await writeFile(path.join(outputDir, 'films.status.json'), json({item: result.item, prepared_at: result.prepared_at, publication: result.publication,
   fixtureOnly: result.fixtureOnly, ...result.status.films, cinema_block: result.cinemaBlock.status, missing: result.cinemaBlock.missing,
   honestyGate: result.status.honestyGate, affiliateGate: result.status.affiliateGate, actionsHeld: result.actionsHeld}));
  await writeFile(path.join(outputDir, 'events.status.json'), json({item: result.item, prepared_at: result.prepared_at, publication: result.publication,
   fixtureOnly: result.fixtureOnly, ...result.status.events, window: result.window, missing_inputs: result.status.missing_inputs,
   honestyGate: result.status.honestyGate, affiliateGate: result.status.affiliateGate, held: result.held, ledger_held: ledger.held}));
 }
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, keys = {'--showtimes-dir': 'showtimesDir', '--input': 'inputFile',
   '--ledger-dir': 'ledgerDir', '--preview': 'previewFile', '--output-dir': 'outputDir', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   if (args[i] === '--fixture') { options.fixtureOnly = true; continue; }
   const key = keys[args[i]], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('ENTERTAINMENT_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  const result = await runEntertainmentJob(options);
  process.stdout.write(JSON.stringify({publication: result.publication, writes: 0, ...result.status}) + '\n');
 } catch (error) { process.stderr.write(`ENTERTAINMENT_JOB_FAILED: ${error.message}\n`); process.exitCode = 1; }
}
