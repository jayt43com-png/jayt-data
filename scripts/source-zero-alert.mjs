import {mkdir, readFile, realpath, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const platforms = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
const aliases = {'tiktok': 'tiktokshop', 'tiktok shop': 'tiktokshop', 'tiktok-shop': 'tiktokshop',
 'tikivn': 'tiki', 'cellphones_cps': 'cellphones', 'lazaffiliate': 'lazada'};
const platformKey = value => aliases[value.trim().toLowerCase()] ?? value.trim().toLowerCase();
const invalid = () => { throw Error('SOURCE_ZERO_SNAPSHOT_INVALID'); };

function countSnapshot(snapshot) {
 if (snapshot?.schema !== 'site-snapshot-v1' || !Array.isArray(snapshot.shelves)) invalid();
 const counts = Object.fromEntries(platforms.map(san => [san, 0]));
 // Count only the deal shelf and five voucher shelves, never recommendation copies.
 for (const id of ['deals', ...platforms.map(san => 'vouchers-' + san)]) {
  const shelves = snapshot.shelves.filter(shelf => shelf?.id === id);
  if (shelves.length !== 1 || !Array.isArray(shelves[0].items)) invalid();
  const seen = new Set();
  for (const item of shelves[0].items) {
   if (!item || typeof item.id !== 'string' || !item.id.trim() ||
    typeof item.platform !== 'string' || !item.platform.trim()) invalid();
   const san = platformKey(item.platform);
   if (id !== 'deals' && id !== 'vouchers-' + san) invalid();
   if (!platforms.includes(san)) continue;
   const key = JSON.stringify([san, item.id]);
   if (seen.has(key)) continue;
   seen.add(key);
   counts[san]++;
  }
 }
 return counts;
}

// truoc/nay are combined deal + voucher counts; identities stay separate by shelf.
export function buildSourceZeroAlert(current, previous) {
 const now = countSnapshot(current), before = previous === undefined ? null : countSnapshot(previous);
 return platforms.map(san => {
  const truoc = before?.[san] ?? null, nay = now[san];
  const kieu = truoc === null ? 'NO_BASELINE' : truoc >= 5 && nay === 0 ? 'ZERO' :
   truoc > 0 && nay * 2 < truoc ? 'DROP' : 'OK';
  return {san, truoc, nay, kieu};
 });
}

async function loadSnapshot(file, optional = false) {
 let text;
 try { text = await readFile(file, 'utf8'); }
 catch (error) { if (optional && error.code === 'ENOENT') return undefined; throw error; }
 let snapshot;
 try { snapshot = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { invalid(); }
 countSnapshot(snapshot);
 return snapshot;
}

export async function runSourceZeroAlert({current = 'state/out/site-snapshot.json',
 previous = 'state/out/site-snapshot.previous.json', output = 'state/out/source-zero-alert.json'} = {}) {
 const files = [current, previous, output].map(file => resolve(file));
 // Reject lexical paths and existing symlinks that could replace an input snapshot.
 const actual = await Promise.all(files.map(async file => {
  try { return await realpath(file); } catch (error) { if (error.code === 'ENOENT') return file; throw error; }
 }));
 if (files.slice(0, 2).includes(files[2]) || actual.slice(0, 2).includes(actual[2])) {
  throw Error('SOURCE_ZERO_OUTPUT_OVERWRITES_INPUT');
 }
 const currentSnapshot = await loadSnapshot(files[0]);
 const previousSnapshot = await loadSnapshot(files[1], true);
 const rows = buildSourceZeroAlert(currentSnapshot, previousSnapshot);
 await mkdir(dirname(files[2]), {recursive: true});
 const temporary = files[2] + '.' + randomUUID() + '.tmp';
 try {
  await writeFile(temporary, JSON.stringify(rows, null, 1) + '\n', {flag: 'wx'});
  await rename(temporary, files[2]);
 } finally { await rm(temporary, {force: true}); }
 return {total: rows.length, ...Object.fromEntries(['ZERO', 'DROP', 'OK', 'NO_BASELINE'].map(kieu =>
  [kieu, rows.filter(row => row.kieu === kieu).length]))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  // Inputs must be full site-snapshot-v1 captures, not snapshot-live aggregate counts.
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
   const key = {'--current': 'current', '--previous': 'previous', '--output': 'output'}[args[i]];
   if (!key || Object.hasOwn(options, key) || !args[i + 1] || args[i + 1].startsWith('--')) {
    throw Error('SOURCE_ZERO_ARGUMENT_INVALID');
   }
   options[key] = args[i + 1];
  }
  console.log(JSON.stringify(await runSourceZeroAlert(options)));
 } catch (error) {
  console.error(error.code ?? error.message);
  process.exitCode = 1;
 }
}
