import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export function normalizeBlockTitle(value) {
 return typeof value === 'string' ? value.normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/đ/gi, 'd').toLowerCase().replace(/\s+/gu, ' ').trim() : '';
}

function identity(value) {
 return typeof value === 'string' ? value.trim() :
  typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

export function buildSnapshotBlockTitleDup(snapshot) {
 const shelves = snapshot?.shelves ?? [];
 if (!Array.isArray(shelves)) throw Error('SNAPSHOT_SHELVES_INVALID');
 const titles = new Map(), keys = new Map(), nodes = [];
 const root = node => {
  let parent = node;
  while (parent.parent !== parent) parent = parent.parent;
  while (node.parent !== node) {
   const next = node.parent;
   node.parent = parent;
   node = next;
  }
  return parent;
 };
 const blocks = shelves.map((shelf, index) => {
  const normalized = normalizeBlockTitle(shelf?.title);
  const block = {index, id: shelf?.id ?? null, title: typeof shelf?.title === 'string' ? shelf.title : null,
   normalized_title: normalized, duplicate_title_with: [], repeated_item_indexes: []};
  if (normalized) {
   if (!titles.has(normalized)) titles.set(normalized, []);
   titles.get(normalized).push(index);
  }
  const items = shelf?.items ?? [];
  if (!Array.isArray(items)) throw Error('SNAPSHOT_ITEMS_INVALID');
  for (const item of items) {
   // Snapshot v1 projects item_id into id (DATA_CONTRACT section 1).
   const aliases = [...new Set([identity(item?.sku), identity(item?.SKU)].filter(Boolean))]
    .map(value => ['sku', value]);
   const itemId = identity(item?.item_id) || identity(item?.id);
   if (itemId) aliases.push(['item_id', itemId]);
   if (!aliases.length) continue;
   const node = {parent: null, block: index, aliases};
   node.parent = node;
   nodes.push(node);
   for (const [kind, value] of aliases) {
    const key = JSON.stringify([kind, value]);
    if (keys.has(key)) {
     const left = root(node), right = root(keys.get(key));
     if (left !== right) right.parent = left;
    } else keys.set(key, node);
   }
  }
  return block;
 });
 const titleDuplicates = [];
 let titlePairCount = 0;
 for (const [normalized_title, indexes] of titles) {
  if (indexes.length < 2) continue;
  const pairs = indexes.length * (indexes.length - 1) / 2;
  titlePairCount += pairs;
  titleDuplicates.push({normalized_title, block_indexes: indexes, pairs});
  for (const index of indexes) blocks[index].duplicate_title_with = indexes.filter(other => other !== index);
 }
 // Merge both identity keys before counting, so one item with SKU + id is counted once.
 const groups = new Map();
 for (const node of nodes) {
  const key = root(node);
  if (!groups.has(key)) groups.set(key, {skus: new Set(), item_ids: new Set(), blocks: new Set()});
  const group = groups.get(key);
  group.blocks.add(node.block);
  for (const [kind, value] of node.aliases) group[kind === 'sku' ? 'skus' : 'item_ids'].add(value);
 }
 const repeatedItems = [];
 for (const group of groups.values()) {
  if (group.blocks.size < 2) continue;
  const index = repeatedItems.length, blockIndexes = [...group.blocks].sort((a, b) => a - b);
  repeatedItems.push({skus: [...group.skus].sort(), item_ids: [...group.item_ids].sort(), block_indexes: blockIndexes});
  for (const block of blockIndexes) blocks[block].repeated_item_indexes.push(index);
 }
 return {block_count: blocks.length, duplicate_title_pair_count: titlePairCount,
  duplicate_title_block_count: blocks.filter(block => block.duplicate_title_with.length).length,
  repeated_item_count: repeatedItems.length, title_duplicates: titleDuplicates, repeated_items: repeatedItems, blocks};
}

export async function runSnapshotBlockTitleDup({snapshotFile = 'state/site-snapshot.json',
 outputFile = 'state/out/snapshot-block-title-dup.json'} = {}) {
 if (resolve(snapshotFile) === resolve(outputFile)) throw Error('SNAPSHOT_OUTPUT_OVERWRITES_SOURCE');
 const snapshot = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, ''));
 const report = buildSnapshotBlockTitleDup(snapshot);
 const content = JSON.stringify(report, null, 1) + '\n';
 let previous;
 try { previous = await readFile(outputFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (previous !== content) {
  await mkdir(dirname(outputFile), {recursive: true});
  await writeFile(outputFile, content);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  const flags = {'--snapshot': 'snapshotFile', '--output': 'outputFile'};
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!Object.hasOwn(flags, flag) || seen.has(flag) || !value || value.startsWith('--')) throw Error('SNAPSHOT_ARGUMENT_INVALID');
   seen.add(flag);
   options[flags[flag]] = value;
  }
  const {block_count, duplicate_title_pair_count, duplicate_title_block_count, repeated_item_count} = await runSnapshotBlockTitleDup(options);
  console.log(JSON.stringify({block_count, duplicate_title_pair_count, duplicate_title_block_count, repeated_item_count}));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
