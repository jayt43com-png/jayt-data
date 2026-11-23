import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const blockOf = id => id === 'deals' ? 'deals' :
 typeof id === 'string' && id.startsWith('vouchers-') ? 'vouchers' :
 typeof id === 'string' && id.startsWith('danang-') ? 'danang' : null;
const typeOf = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
const resolve = rule => rule.$ref ? rule.$ref.slice(2).split('/').reduce((node, key) => node[key], schema) : rule;

function isoDate(value, dateOnly = false) {
 const match = typeof value === 'string' && value.match(dateOnly ? /^(\d{4})-(\d{2})-(\d{2})$/ :
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/);
 if (!match || !Number.isFinite(Date.parse(value))) return false;
 const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
 const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
 return month >= 1 && month <= 12 && day >= 1 && day <=
  [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

// Inspect the built v1 shelves, preserving nullable unknown prices and held links.
// No values are coerced, repaired, removed or written back to the snapshot.
export function checkSnapshotContract(snapshot) {
 const violations = [], counts = {deals: 0, vouchers: 0, danang: 0};
 for (const shelf of Array.isArray(snapshot?.shelves) ? snapshot.shelves : []) {
  const block = blockOf(shelf?.id);
  if (!block) continue;
  const add = (id, field, reason) => { violations.push({block, id, field, reason}); counts[block]++; };
  if (!Array.isArray(shelf.items)) { add(shelf.id, 'items', 'TYPE'); continue; }
  for (const item of shelf.items) {
   const id = typeof item?.id === 'string' && item.id.trim() ? item.id : null;
   function inspect(value, definition, field) {
    let rule = resolve(definition);
    if (value === undefined) { add(id, field, 'REQUIRED'); return; }
    if (rule.anyOf) {
     const branch = rule.anyOf.map(resolve).find(candidate => candidate.type === typeOf(value) ||
      candidate.type === 'integer' && typeof value === 'number');
     if (!branch) { add(id, field, 'TYPE'); return; }
     rule = branch;
    }
    const types = Array.isArray(rule.type) ? rule.type : rule.type ? [rule.type] : rule.enum?.map(typeOf) ?? [];
    if (types.length && !types.includes(typeOf(value)) && !(types.includes('integer') && typeof value === 'number')) {
     add(id, field, 'TYPE'); return;
    }
    if (field.split('.').at(-1) === 'goPath') {
     if (value === null && item?.status === 'NEEDS_AFFILIATE') return;
     if (typeof value !== 'string' || !/^\/go\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(value)) add(id, field, 'GO_PATH');
     return;
    }
    if (typeof value === 'number' && (!Number.isFinite(value) ||
     rule.type === 'integer' && !Number.isInteger(value) ||
     rule.minimum !== undefined && value < rule.minimum || rule.maximum !== undefined && value > rule.maximum))
     add(id, field, 'RANGE');
    if (typeof value === 'string' && (rule.minLength > 0 || rule.enum || rule.pattern) && !value.trim()) add(id, field, 'REQUIRED');
    if (rule.format === 'date-time' && !isoDate(value) ||
     /(?:^|\.)(?:start_date|end_date)$/.test(field) && !isoDate(value, true)) add(id, field, 'ISO_DATE');
    if (value && typeof value === 'object' && !Array.isArray(value)) {
     for (const key of rule.required ?? []) if (!Object.hasOwn(value, key)) add(id, field ? field + '.' + key : key, 'REQUIRED');
     for (const [key, child] of Object.entries(rule.properties ?? {})) if (Object.hasOwn(value, key))
      inspect(value[key], child, field ? field + '.' + key : key);
    }
    if (Array.isArray(value) && rule.items) value.forEach((entry, index) => inspect(entry, rule.items, field + '.' + index));
   }
   inspect(item, schema.$defs.item, '');
   if (Number.isFinite(item?.saving_vnd) && Number.isFinite(item?.price_original) && item.saving_vnd > item.price_original)
    add(id, 'saving_vnd', 'SAVING_EXCEEDS_ORIGINAL');
  }
 }
 return {violations, counts, total: violations.length};
}

// Offline inspection: node lib/snapshot-contract-check.mjs state/site-snapshot.json
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 3) throw Error('Usage: node lib/snapshot-contract-check.mjs <snapshot.json>');
  const result = checkSnapshotContract(JSON.parse(await readFile(process.argv[2], 'utf8')));
  console.log(JSON.stringify(result));
  if (result.total) process.exitCode = 1;
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
