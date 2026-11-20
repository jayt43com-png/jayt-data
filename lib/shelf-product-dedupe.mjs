import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {EVIDENCE_TIERS} from './data-rule-gate.mjs';

const identity = value => typeof value === 'string' ? value.trim() :
 typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
const normalize = value => typeof value === 'string' ? value.normalize('NFKD').replace(/\p{M}/gu, '')
 .replace(/đ/gi, 'd').toLowerCase().replace(/[^\p{L}\p{N}.,]+/gu, ' ').replace(/\s+/gu, ' ').trim() : '';

// Group ids are authoritative. The fallback removes literal capacity/color variants,
// retaining model numbers, wattage, edition names and other product distinctions.
export function shelfProductKey(item) {
 const group = identity(item.canonical_group_id);
 if (group) return 'group:' + group;
 const title = normalize(item.title) || normalize(item.name);
 const name = title.replace(/\b\d+(?:[.,]\d+)?\s*(?:gb|tb|mb|mah|ml)\b/g, ' ')
  .replace(/\s+(?:mau\s+)?(?:den|trang|do|hong|tim|vang|bac|xam|xanh(?:\s+(?:duong|la|dam|nhat))?|black|white|red|blue|green|pink|purple|silver|gold|gray|grey)\s*$/u, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
 return name ? 'name:' + name : null;
}

function quality(item) {
 const tier = EVIDENCE_TIERS.indexOf(item.evidence_tier);
 const saving = typeof item.saving_vnd === 'number' && Number.isFinite(item.saving_vnd) && item.saving_vnd >= 0 ? item.saving_vnd : -Infinity;
 const observed = item.observed_at ?? item.observedAt ?? item.source?.checkedAt;
 const time = typeof observed === 'string' ? Date.parse(observed) : NaN;
 return [tier < 0 ? 0 : EVIDENCE_TIERS.length - tier, saving, Number.isFinite(time) ? time : -Infinity];
}

function better(candidate, current) {
 const a = quality(candidate), b = quality(current);
 for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
 return false;
}

/**
 * items is the ordered shelf pool; reserveItems follows it in source order.
 * Keep the best SKU at each group's first position, then take up to limit groups.
 * Counts include reserves; dropped_duplicate_skus excludes unique overflow items.
 * This selector preserves records/affiliate paths and never fabricates missing data.
 */
export function dedupeShelfProducts(items, {limit = 8, reserveItems = []} = {}) {
 if (!Array.isArray(items) || !Array.isArray(reserveItems)) throw new TypeError('SHELF_ITEMS_INVALID');
 if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('SHELF_LIMIT_INVALID');
 const groups = new Map();
 let dropped = 0;
 for (const item of [...items, ...reserveItems]) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw new TypeError('SHELF_ITEM_INVALID');
  // Unknown identities stay separate, preserving their actions and empty-state reasons.
  const key = shelfProductKey(item) ?? Symbol();
  if (!groups.has(key)) groups.set(key, item);
  else {
   dropped++;
   if (better(item, groups.get(key))) groups.set(key, item);
  }
 }
 const selected = [...groups.values()].slice(0, limit);
 return {items: selected, report: {input_count: items.length + reserveItems.length,
  output_count: selected.length, dropped_duplicate_skus: dropped}};
}

// Read-only offline check; integration into snapshot generation is a separate task.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const snapshot = JSON.parse((await readFile(process.argv[2] ?? 'state/site-snapshot.json', 'utf8')).replace(/^\uFEFF/, ''));
  const shelf = snapshot.shelves.find(row => row.id === 'deals');
  if (!shelf) throw new Error('DEALS_SHELF_MISSING');
  const result = dedupeShelfProducts(shelf.items);
  const keys = result.items.slice(0, 8).map(item => identity(item.canonical_group_id)).filter(Boolean);
  const counts = new Map();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  console.log(JSON.stringify({...result.report, duplicate_canonical_pairs_first8:
   [...counts.values()].reduce((sum, count) => sum + count * (count - 1) / 2, 0), item_ids: result.items.map(item => item.id)}));
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
