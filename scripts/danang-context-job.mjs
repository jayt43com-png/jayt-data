import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {captureDanangWeather, danangContext} from '../lib/danang-context-trigger.mjs';

// Transport only runs in the scheduled live job. Offline callers inject stubs.
export async function runDanangContextJob({now = Date.now(), fetchImpl, cached = false,
 file = 'state/cloud/danang-weather.json'} = {}) {
 let weather = null;
 if (cached) {
  try { weather = JSON.parse(await readFile(file, 'utf8')); } catch { /* deterministic offline fallback */ }
 } else {
  weather = await captureDanangWeather({now, fetchImpl});
  await mkdir(dirname(file), {recursive: true});
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
   await writeFile(temporary, JSON.stringify(weather) + '\n', {flag: 'wx'});
   await rename(temporary, file);
  } finally { await rm(temporary, {force: true}); }
 }
 return danangContext({now, weather});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const args = process.argv.slice(2);
 if (args.length > 1 || args.some(arg => !['--offline', '--cached'].includes(arg))) throw Error('DANANG_CONTEXT_ARGUMENT_INVALID');
 const context = await runDanangContextJob({cached: args.includes('--cached'), fetchImpl: args.length ? undefined : globalThis.fetch});
 console.log(JSON.stringify({weatherMode: context.weather.mode, contextTag: context.contextTag, updatedAt: context.updatedAt}));
}
