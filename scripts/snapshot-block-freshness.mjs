import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const HOUR = 3600000;
const BLOCKS = ['deals', 'vouchers-shopee', 'vouchers-tiktokshop', 'vouchers-lazada',
 'vouchers-tiki', 'vouchers-cellphones', 'danang-places', 'danang-coffee', 'danang-cinemas', 'danang-events'];

function timestamp(value) {
 // Require a real calendar date and explicit timezone; Date.parse alone rolls invalid days forward.
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return NaN;
 const [year, month, day] = value.slice(0, 10).split('-').map(Number);
 const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
 const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
 return day >= 1 && day <= (days[month - 1] ?? 0) ? Date.parse(value) : NaN;
}

export function buildSnapshotBlockFreshness(snapshot, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw Error('SNAPSHOT_BLOCK_CLOCK_INVALID');
 if (!Array.isArray(snapshot?.shelves)) throw Error('SNAPSHOT_BLOCK_INPUT_INVALID');
 // Keep each platform/local shelf separate so a fresh sibling cannot hide a stalled block.
 const names = [...new Set([...BLOCKS, ...snapshot.shelves.map(shelf => shelf?.id)
  .filter(id => typeof id === 'string' && id.startsWith('vouchers-'))])];
 return names.map(khoi => {
  const row = {khoi, tong_item: 0, item_cu_72h: 0, item_thieu_moc: 0,
   moc_moi_nhat: null, tuoi_gio_moc_moi_nhat: null};
  let newest = null;
  for (const shelf of snapshot.shelves) {
   if (shelf?.id !== khoi) continue;
   if (!Array.isArray(shelf.items)) throw Error('SNAPSHOT_BLOCK_ITEMS_INVALID');
   for (const item of shelf.items) {
    row.tong_item++;
    // Explicit observations outrank refresh timestamps, even when invalid.
    // Snapshot v1 projects the observation into source.checkedAt (DATA_CONTRACT section 4).
    const time = timestamp(item?.observed_at ?? item?.fetched_at ?? item?.updated_at ?? item?.source?.checkedAt);
    if (!Number.isFinite(time) || time > now) { row.item_thieu_moc++; continue; }
    if (now - time > 72 * HOUR) row.item_cu_72h++;
    if (newest === null || time > newest) newest = time;
   }
  }
  if (newest !== null) {
   row.moc_moi_nhat = new Date(newest).toISOString();
   row.tuoi_gio_moc_moi_nhat = (now - newest) / HOUR;
  }
  return row;
 });
}

export async function runSnapshotBlockFreshness({snapshotFile = 'state/site-snapshot.json',
 outputFile = 'state/out/snapshot-block-freshness.json', now = Date.now()} = {}) {
 if (resolve(snapshotFile) === resolve(outputFile)) throw Error('SNAPSHOT_BLOCK_OUTPUT_OVERWRITES_SOURCE');
 const snapshot = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, ''));
 const report = buildSnapshotBlockFreshness(snapshot, {now});
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile, JSON.stringify(report, null, 1) + '\n');
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  const keys = {'--snapshot': 'snapshotFile', '--output': 'outputFile', '--now': 'now'};
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!Object.hasOwn(keys, flag) || seen.has(flag) || !value || value.startsWith('--')) throw Error('SNAPSHOT_BLOCK_ARGUMENT_INVALID');
   seen.add(flag);
   options[keys[flag]] = flag === '--now' ? timestamp(value) : value;
  }
  const report = await runSnapshotBlockFreshness(options);
  console.log(JSON.stringify(report, null, 1));
  if (report.some(row => row.tuoi_gio_moc_moi_nhat > 72)) process.exitCode = 1;
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
