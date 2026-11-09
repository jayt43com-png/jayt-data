import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {buildSnapshot, snapshotInputs} from './build-snapshot.mjs';

async function atomic(file, value) {
 await mkdir(dirname(file), {recursive: true});
 const temporary = file + '.' + randomUUID() + '.tmp';
 try {
  await writeFile(temporary, JSON.stringify(value, null, 1) + '\n', {flag: 'wx'});
  await rename(temporary, file);
 } finally { await rm(temporary, {force: true}); }
}
// Only local machine feeds. No network, credential reads, UI changes or synthetic fallback.
export async function runAssistantJob({root = '.', input, now = Date.now()} = {}) {
 const cache = join(root, 'state/cloud/assistant/input.json');
 let accepted, bundle;
 try {
  accepted = input ?? await snapshotInputs({root});
  bundle = buildSnapshot(accepted, {now}).assistantCombos;
 } catch (error) {
  // Explicit caller/fixture errors must never silently become a live result.
  if (input !== undefined || /FIXTURE/.test(error.message)) throw error;
  try { accepted = JSON.parse(await readFile(cache, 'utf8')); }
  catch { throw error; }
  bundle = buildSnapshot(accepted, {now}).assistantCombos;
 }
 await atomic(join(root, 'state/out/assistant-combos.json'), bundle);
 await atomic(cache, accepted);
 return bundle;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 2) throw Error('ASSISTANT_ARGUMENT_INVALID');
  const result = await runAssistantJob();
  console.log(JSON.stringify({schema: result.schema, mealSlot: result.currentMealSlot,
   budgets: Object.values(result.budgets).filter(row => row.status === 'READY').length, combos: result.tonight.length}));
 } catch (error) { console.error('ASSISTANT_GATE_HELD:', error.message); process.exitCode = 1; }
}
