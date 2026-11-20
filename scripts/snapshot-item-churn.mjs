import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const text = value => typeof value === 'string' && value.trim().length > 0;

function indexSnapshot(snapshot) {
 if (!Array.isArray(snapshot?.shelves) || !text(snapshot.generatedAt) ||
  !Number.isFinite(Date.parse(snapshot.generatedAt))) throw Error('SNAPSHOT_CHURN_INPUT_INVALID');
 const groups = new Map(), shelves = new Set();
 for (const shelf of snapshot.shelves) {
  if (!text(shelf?.id) || !Array.isArray(shelf.items)) throw Error('SNAPSHOT_CHURN_SHELF_INVALID');
  if (shelves.has(shelf.id)) throw Error('SNAPSHOT_CHURN_DUPLICATE_SHELF');
  shelves.add(shelf.id);
  for (const item of shelf.items) {
   if (!text(item?.id) || !text(item.platform)) throw Error('SNAPSHOT_CHURN_IDENTITY_MISSING');
   const key = JSON.stringify([shelf.id, item.platform]);
   if (!groups.has(key)) groups.set(key, new Map());
   const items = groups.get(key);
   if (items.has(item.id)) throw Error('SNAPSHOT_CHURN_DUPLICATE_ITEM');
   items.set(item.id, item);
  }
 }
 return groups;
}

function evidencedPrice(item, generatedAt) {
 const source = item.source;
 const observed = typeof source === 'object' && source !== null ? source.checkedAt : item.observed_at;
 const label = typeof source === 'object' && source !== null ? source.label : source;
 const time = typeof observed === 'string' ? Date.parse(observed) : NaN;
 return typeof item.priceVnd === 'number' && Number.isFinite(item.priceVnd) && item.priceVnd > 0 &&
  text(label) && Number.isFinite(time) && time <= Date.parse(generatedAt) ? item.priceVnd : null;
}

// Snapshot v1 projects the item_id + platform identity into id + platform.
export function buildSnapshotItemChurn(previous, current) {
 const before = indexSnapshot(previous), after = indexSnapshot(current);
 if (Date.parse(previous.generatedAt) >= Date.parse(current.generatedAt)) throw Error('SNAPSHOT_CHURN_ORDER_INVALID');
 const rows = [];
 for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
  const [khoi, san] = JSON.parse(key), oldItems = before.get(key) ?? new Map(), newItems = after.get(key) ?? new Map();
  const row = {khoi, san, item_truoc: oldItems.size, item_sau: newItems.size,
   item_vao: 0, item_ra: 0, doi_gia_tren_30_pct: 0, gia_khong_so_sanh_duoc: 0};
  for (const id of oldItems.keys()) if (!newItems.has(id)) row.item_ra++;
  for (const [id, item] of newItems) {
   if (!oldItems.has(id)) { row.item_vao++; continue; }
   const oldPrice = evidencedPrice(oldItems.get(id), previous.generatedAt), newPrice = evidencedPrice(item, current.generatedAt);
   if (oldPrice === null || newPrice === null) { row.gia_khong_so_sanh_duoc++; continue; }
   if (Math.abs(newPrice - oldPrice) / oldPrice > 0.30) row.doi_gia_tren_30_pct++;
  }
  rows.push(row);
 }
 return {snapshot_truoc: previous.generatedAt, snapshot_sau: current.generatedAt, theo_khoi_san: rows};
}

export async function runSnapshotItemChurn({previousFile, snapshotFile,
 outputFile = 'state/out/snapshot-item-churn.json'} = {}) {
 if (!text(previousFile) || !text(snapshotFile) || !text(outputFile)) throw Error('SNAPSHOT_CHURN_PATH_REQUIRED');
 if ([previousFile, snapshotFile].some(file => resolve(file) === resolve(outputFile))) throw Error('SNAPSHOT_CHURN_OUTPUT_OVERWRITES_SOURCE');
 const read = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
 const report = buildSnapshotItemChurn(await read(previousFile), await read(snapshotFile));
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile, JSON.stringify(report, null, 1) + '\n');
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, keys = {'--previous': 'previousFile', '--snapshot': 'snapshotFile', '--output': 'outputFile'};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
   const key = keys[args[i]], value = args[i + 1];
   if (!Object.hasOwn(keys, args[i]) || !value || value.startsWith('--') || Object.hasOwn(options, key)) throw Error('SNAPSHOT_CHURN_ARGUMENT_INVALID');
   options[key] = value;
  }
  console.log(JSON.stringify(await runSnapshotItemChurn(options), null, 1));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
