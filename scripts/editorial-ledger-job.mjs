import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {parseLedgerCsv} from '../lib/editorial-ledger-csv.mjs';
import {collectEditorialLedger, ledgerSql} from '../lib/editorial-ledger.mjs';
import {sourceTime} from '../lib/data-window.mjs';

const root = new URL('../', import.meta.url);
async function optionalJson(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
export async function runEditorialLedgerJob({ledgerDir = new URL('state/editorial/dn-ledger/', root),
 previewFile = new URL('state/preview-local-discovery.json', root), unitsFile = new URL('state/editorial/conversion-units.json', root),
 outputDir, now = Date.now(), fixtureOnly = false} = {}) {
 const files = (await readdir(ledgerDir)).filter(file => file.endsWith('.csv')).sort();
 const rows = [], locations = [];
 for (const file of files) {
  const parsed = parseLedgerCsv(await readFile(path.join(ledgerDir instanceof URL ? fileURLToPath(ledgerDir) : ledgerDir, file)));
  rows.push(...parsed);
  locations.push(...parsed.map((row, index) => ({file, row: index + 2})));
 }
 const preview = await optionalJson(previewFile), units = await optionalJson(unitsFile);
 // Fixture inputs cannot be made production by removing the top-level marker.
 fixtureOnly ||= [ledgerDir, previewFile, unitsFile].some(file => /(?:^|[\\/])fixtures(?:[\\/]|$)/i.test(String(file)));
 const result = collectEditorialLedger(rows, {preview, units: units ?? {units: []}, now, fixtureOnly});
 result.held = result.held.map(row => ({...row, ...locations[row.row - 2]}));
 result.opc.missing_inputs = [...(!preview ? ['preview-local-discovery.json'] : []), ...(!units ? ['conversion-units.json'] : [])];
 if (!units) result.opc.units_status = 'MISSING_UNIT_REGISTRY';
 if (outputDir) {
  await mkdir(outputDir, {recursive: true});
  const json = value => JSON.stringify(value, null, 1) + '\n';
  await writeFile(path.join(outputDir, 'records.json'), json({schema: result.schema, fixtureOnly: result.fixtureOnly, publication: result.publication,
   prepared_at: result.prepared_at, link_policy: result.link_policy, publicLinks: {}, records: result.records, venues: result.venues}));
  await writeFile(path.join(outputDir, 'conversion-units.json'), json({schema: 'jayt-priced-units-v1', fixtureOnly: result.fixtureOnly,
   publication: result.publication, prepared_at: result.prepared_at, units: result.conversionUnits}));
  await writeFile(path.join(outputDir, 'missing.json'), json({missing_inputs: result.opc.missing_inputs, missing: result.missing, held: result.held}));
  await writeFile(path.join(outputDir, 'opc-status.json'), json({schema: result.schema, item: result.item, prepared_at: result.prepared_at,
   mode: result.mode, writes: 0, fixtureOnly: result.fixtureOnly, publication: result.publication, ...result.opc}));
  await writeFile(path.join(outputDir, 'd1-dry-run.sql'), ledgerSql(result));
 }
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, keys = {'--ledger-dir': 'ledgerDir', '--preview': 'previewFile', '--units': 'unitsFile', '--output-dir': 'outputDir', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   if (args[i] === '--fixture') { options.fixtureOnly = true; continue; }
   const key = keys[args[i]], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('LEDGER_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  const result = await runEditorialLedgerJob(options);
  process.stdout.write(JSON.stringify({publication: result.publication, writes: 0, ...result.opc}) + '\n');
 } catch (error) { process.stderr.write(`EDITORIAL_LEDGER_JOB_FAILED: ${error.message}\n`); process.exitCode = 1; }
}
