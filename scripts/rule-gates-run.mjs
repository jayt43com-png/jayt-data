import {readFile, writeFile, mkdir, access} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';

export const GATES = Object.freeze([
 'copy-rule-lint', 'image-ratio-gate', 'image-source-gate', 'customer-copy-gate',
 'nudge-rule-gate', 'content-rule-gate', 'shelf-rule-gate', 'data-rule-gate',
]);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const empty = () => ({fail: 0, pass: 0, manual: 0});
const exists = async file => {
 try { await access(file); return true; }
 catch (error) { if (error.code === 'ENOENT') return false; throw error; }
};
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

function buckets(value) {
 if (!object(value)) throw Error('Expected by_rule_id object');
 const entries = Object.entries(value);
 for (const [id, row] of entries) {
  if (!id || !object(row) || !['fail', 'pass', 'manual'].every(key => count(row[key])))
   throw Error(`Invalid rule counts: ${id}`);
 }
 return Object.fromEntries(entries.map(([id, row]) => [id, {fail: row.fail, pass: row.pass, manual: row.manual}]));
}

// Snapshot copy is projected to the existing ND gate's blocks contract.
function copyBlocks(input) {
 if (Array.isArray(input.texts) || Array.isArray(input.tips)) return input;
 const texts = [], tips = [];
 const add = (text, path) => { if (typeof text === 'string') texts.push({text, path}); };
 const walk = (value, path) => {
  if (typeof value === 'string') add(value, path);
  else if (Array.isArray(value)) value.forEach((row, i) => walk(row, `${path}[${i}]`));
  else if (object(value)) {
   if ('text' in value) { add(value.text, `${path}.text`); return; }
   for (const [key, row] of Object.entries(value))
    if (!['generatedAt', 'sources', 'source', 'id', 'bankId', 'field', 'when'].includes(key)) walk(row, `${path}.${key}`);
  }
 };
 for (const shelf of input.shelves ?? []) {
  add(shelf.title, `shelves.${shelf.id}.title`);
  add(shelf.emptyReason, `shelves.${shelf.id}.emptyReason`);
  for (const item of shelf.items ?? []) add(item.title, `shelves.${shelf.id}.${item.id}.title`);
 }
 for (const [key, value] of Object.entries(input.copy ?? {})) {
  if (key === 'tips') {
   for (const [i, tip] of (value ?? []).entries()) tips.push({...tip, path: `copy.tips[${i}]`});
  } else if (key !== 'generatedAt') walk(value, `copy.${key}`);
 }
 return {texts, tips};
}

async function executeGate(name, file, input, inputFile, root) {
 // These two existing libraries have different output/CLI contracts.
 if (name === 'data-rule-gate') {
  const {checkSnapshotDataRules, DATA_RULE_IDS} = await import(pathToFileURL(file).href);
  const now = Date.parse(input.generatedAt);
  if (!Number.isFinite(now) || !Array.isArray(input.shelves)) throw Error('Snapshot requires generatedAt and shelves');
  const result = checkSnapshotDataRules(input, {now});
  return Object.fromEntries(Object.values(DATA_RULE_IDS).map(id =>
   [id, {fail: result.byRule[id] ?? 0, pass: result.total - (result.byRule[id] ?? 0), manual: 0}]));
 }
 if (name === 'content-rule-gate') {
  const {contentRuleGate} = await import(pathToFileURL(file).href);
  const blocks = copyBlocks(input), result = contentRuleGate(blocks);
  return Object.fromEntries(Object.entries(result.counts).map(([id, fail]) => {
   const checked = id === 'ND-04' ? blocks.tips ?? [] : [...blocks.texts ?? [], ...blocks.tips ?? []];
   const badPaths = new Set(result.violations.filter(row => row.rule_id === id).map(row => row.path));
   return [id, {fail, pass: checked.length - badPaths.size, manual: 0}];
  }));
 }
 // Other gates use their independent offline CLI: <input.json>, JSON stdout.
 // A gate may return by_rule_id directly or violations [{rule_id, status?}].
 const run = spawnSync(process.execPath, [file, inputFile], {cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024});
 if (run.error) throw run.error;
 if (![0, 1].includes(run.status)) throw Error(`Gate exited ${run.status}: ${run.stderr.trim()}`);
 const result = JSON.parse(run.stdout);
 if (result.by_rule_id) return buckets(result.by_rule_id);
 if (!Array.isArray(result.violations)) throw Error('Gate requires by_rule_id or violations');
 const rows = Object.create(null);
 for (const row of result.violations) {
  if (typeof row.rule_id !== 'string' || !row.rule_id) throw Error('Missing rule_id');
  const status = (row.status ?? 'FAIL').toLowerCase();
  if (!['fail', 'pass', 'manual'].includes(status)) throw Error('Invalid rule status');
  rows[row.rule_id] ??= empty();
  rows[row.rule_id][status]++;
 }
 return rows;
}

// No scheduler changes here: V2-10720 explicitly delivers a standalone runner.
export async function runRuleGates({root = process.cwd(), inputFile = 'src/site-snapshot.json',
 baselineFile = 'state/out/rule-gates.baseline.json', outputFile = 'state/out/rule-gates.json',
 now = new Date()} = {}) {
 root = resolve(root);
 inputFile = resolve(root, inputFile);
 baselineFile = resolve(root, baselineFile);
 outputFile = resolve(root, outputFile);
 if (outputFile === baselineFile || outputFile === inputFile) throw Error('Output must not overwrite baseline or input');
 const report = {generated_at: new Date(now).toISOString(), by_rule_id: {}, gates: {}, new_failures: {}, errors: []};
 let baseline = {}, input;
 report.baseline_status = 'ABSENT';
 try {
  baseline = buckets((await readJson(baselineFile)).by_rule_id);
  report.baseline_status = 'PRESENT';
 } catch (error) {
  if (error.code !== 'ENOENT') { report.baseline_status = 'ERROR'; report.errors.push(`baseline: ${error.message}`); }
 }
 for (const name of GATES) {
  let file;
  for (const directory of ['scripts', 'lib']) {
   const candidate = resolve(root, directory, `${name}.mjs`);
   if (await exists(candidate)) { file = candidate; break; }
  }
  if (!file) { report.gates[name] = {status: 'ABSENT'}; continue; }
  try {
   input ??= await readJson(inputFile);
   const rows = buckets(await executeGate(name, file, input, inputFile, root));
   const totals = Object.values(rows).reduce((sum, row) => {
    for (const key of ['fail', 'pass', 'manual']) sum[key] += row[key];
    return sum;
   }, empty());
   report.gates[name] = {status: totals.fail ? 'FAIL' : totals.manual ? 'MANUAL' : 'PASS', ...totals};
   for (const [id, row] of Object.entries(rows)) {
    // Define own keys, including unusual IDs, without mutating Object.prototype.
    if (!Object.hasOwn(report.by_rule_id, id)) Object.defineProperty(report.by_rule_id, id, {value: empty(), enumerable: true});
    for (const key of ['fail', 'pass', 'manual']) report.by_rule_id[id][key] += row[key];
   }
  } catch (error) {
   report.gates[name] = {status: 'ERROR', error: error.message};
   report.errors.push(`${name}: ${error.message}`);
  }
 }
 for (const [id, row] of Object.entries(report.by_rule_id)) {
  const previous = Object.hasOwn(baseline, id) ? baseline[id].fail : 0;
  if (row.fail > previous) Object.defineProperty(report.new_failures, id, {value: row.fail - previous, enumerable: true});
 }
 report.totals = Object.values(report.by_rule_id).reduce((sum, row) => {
  for (const key of ['fail', 'pass', 'manual']) sum[key] += row[key];
  return sum;
 }, {...empty(), absent: Object.values(report.gates).filter(row => row.status === 'ABSENT').length});
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
 const exitCode = report.errors.length ? 2 : Object.keys(report.new_failures).length ? 1 : 0;
 return {report, exitCode};
}

// node scripts/rule-gates-run.mjs [--root dir] [--input file] [--baseline file] [--output file]
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const options = {}, keys = {'--root': 'root', '--input': 'inputFile', '--baseline': 'baselineFile', '--output': 'outputFile'};
  for (let i = 2; i < process.argv.length; i += 2) {
   const key = keys[process.argv[i]], value = process.argv[i + 1];
   if (!key || !value || value.startsWith('--')) throw Error('Expected --root/--input/--baseline/--output and a value');
   options[key] = value;
  }
  const {report, exitCode} = await runRuleGates(options);
  const t = report.totals;
  console.log(`FAIL=${t.fail} PASS=${t.pass} MANUAL=${t.manual} ABSENT=${t.absent} NEW_FAIL=${Object.values(report.new_failures).reduce((a, b) => a + b, 0)}`);
  for (const error of report.errors) console.error(error);
  process.exitCode = exitCode;
 } catch (error) { console.error(error.message); process.exitCode = 2; }
}
