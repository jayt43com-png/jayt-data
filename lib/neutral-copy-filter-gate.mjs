import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import rules from '../data/copy/copy-rules-ng-nd.json' with {type: 'json'};
import {copyGate, lengthGate} from './copy-gate.mjs';

const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/gu, ' ').trim();
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phrase = text => new RegExp('(?<![a-z0-9])' + escape(fold(text)).replace(/ /g, '\\s+') + '(?![a-z0-9])', 'u');
const banned = Object.fromEntries(['NG-01', 'NG-02'].map(id => [id, rules.rules[id].forbidden.map(phrase)]));
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const words = text => text.trim().split(/\s+/u);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const displayKeys = new Set(['title', 'headline', 'subtitle', 'description', 'lead', 'intro', 'opening', 'text', 'label', 'district_label', 'type_label', 'action_label']);
const leadKeys = new Set(['description', 'lead', 'intro', 'opening']);
const metadata = new Set(['source', 'sources', 'values', 'media', 'image', 'visual']);

export function filterActionGate(text) {
 if (!hasText(text) || !copyGate(text) || !lengthGate(text, 'button')) return false;
 const tokens = words(text);
 return tokens.length >= 2 && tokens.length <= rules.rules['ND-03'].max_action_words &&
  rules.rules['ND-03'].verbs.some(verb => fold(verb) === fold(tokens[0])) && /\p{L}/u.test(tokens.slice(1).join(' ')) &&
  !/[!?.:;<>\p{Cc}\p{Cf}]/u.test(text);
}

// A projection only: callers decide when to adopt it; input snapshots stay untouched.
export function normalizeT6Filters(block) {
 const result = structuredClone(block);
 if (!object(result?.filters)) return result;
 for (const [kind, labels, field, action] of [
  ['districts', rules.districts, 'district_label', rules.rules['ND-03'].district_action],
  ['types', rules.types, 'type_label', rules.rules['ND-03'].type_action]
 ]) {
  if (!Array.isArray(result.filters[kind])) continue;
  result.filters[kind] = result.filters[kind].map(row => {
   if (!object(row)) return row;
   const output = {...row};
   const raw = row[field] ?? row.label ?? row.value;
   const plain = hasText(raw) ? fold(raw).replace(/-/g, ' ') : '';
   const label = hasText(raw) && Object.entries(labels).find(([key, name]) =>
    (kind === 'districts' ? plain.replace(/^(?:quan|huyen)\s+/, '') : plain) === fold(name) || raw === key)?.[1];
   if (!label) return output;
   output[field] = label;
   // Explicit actions are validated, never silently replaced.
   if (row.action_label === undefined) output.action_label = action;
   if (hasText(row.label) && fold(row.label) === fold(raw)) delete output.label;
   return output;
  });
 }
 return result;
}

function liveItem(item, now) {
 const source = item?.source;
 const checked = object(source) ? source.checkedAt : item?.observed_at;
 const label = object(source) ? source.label : source;
 const expiry = item?.expiresAt ?? item?.expires_at;
 return hasText(label) && hasText(checked) && Number.isFinite(Date.parse(checked)) && Date.parse(checked) <= now &&
  hasText(expiry) && Date.parse(expiry) > now && !['HELD', 'STALE', 'EXPIRED', 'NEEDS_AFFILIATE'].includes(String(item.status).toUpperCase());
}

function leadHasFact(text, owner, shelf, snapshot, now) {
 let items;
 if (Array.isArray(owner?.sources)) {
  items = owner.sources.map(ref => {
   const item = snapshot.shelves?.find(row => row.id === ref?.shelfId)?.items?.find(row => row.id === ref?.itemId);
   return item && ref.label === item.source?.label && ref.checkedAt === item.source?.checkedAt &&
    ref.goPath === item.source?.goPath ? item : null;
  });
 } else items = owner?.source ? [owner] : shelf?.items ?? [owner];
 if (!items.length || items.some(item => !liveItem(item, now))) return false;
 const unique = [...new Map(items.map(item => [item.id, item])).values()];
 // A decimal price does not end the first sentence.
 const opening = fold(text.replace(/(?<=\d)\.(?=\d)/gu, '').split(/[.!?…]/u)[0]);
 if (rules.rules['ND-01'].indirect_openings.some(start => phrase(start).test(opening.slice(0, fold(start).length)))) return false;
 const prices = unique.map(item => item.priceVnd ?? item.price_vnd).filter(price => Number.isSafeInteger(price) && price > 0);
 if ([...opening.matchAll(/(?<![0-9])(\d+)\s*(?:d|₫|vnd)(?![a-z0-9])/gu)].some(match => !prices.includes(Number(match[1]))) ||
     [...opening.matchAll(/(?<![0-9])(\d+)\s+(?:mon|quan|dia diem)(?![a-z0-9])/gu)].some(match => Number(match[1]) !== unique.length)) return false;
 return unique.some(item => {
  const price = item.priceVnd ?? item.price_vnd;
  const priceFact = Number.isSafeInteger(price) && price > 0 &&
   new RegExp('(?<![0-9])' + price + '\\s*(?:d|₫|vnd)(?![a-z0-9])', 'u').test(opening);
  const titleFact = hasText(item.title) && fold(item.title).length >= 4 && phrase(item.title).test(opening);
  return priceFact || titleFact;
 }) || new RegExp('(?<![0-9])' + unique.length + '\\s+(?:mon|quan|dia diem)(?![a-z0-9])', 'u').test(opening);
}

/** Standalone NG/ND audit. ND-03's new fields live in the returned projection,
 * not in snapshot v1's closed schema; workflow integration is a separate item. */
export function neutralCopyFilterGate(snapshot, {now = Date.parse(snapshot?.generatedAt)} = {}) {
 if (!object(snapshot) || !Number.isFinite(now)) throw new TypeError('SNAPSHOT_INVALID: generatedAt/now');
 const output = structuredClone(snapshot), violations = [];
 const counts = Object.fromEntries(Object.keys(rules.rules).map(id => [id, 0]));
 const add = (rule_id, path, reason) => { counts[rule_id]++; violations.push({rule_id, path, reason}); };
 const checkText = (text, path, kind, owner, shelf) => {
  if (!hasText(text)) { add(kind === 'lead' ? 'ND-01' : 'NG-02', path, 'TEXT_REQUIRED'); return; }
  const plain = fold(text);
  for (const id of ['NG-01', 'NG-02']) {
   const legal = id === 'NG-01' && /^\$\.(?:footer|terms|privacy|about)(?:\.|$)/u.test(path);
   if (!legal && (banned[id].some(pattern => pattern.test(plain)) || id === 'NG-02' && /!|\p{Extended_Pictographic}/u.test(text)))
    add(id, path, 'FORBIDDEN_COPY');
  }
  if (kind === 'lead' && (words(text).length > rules.rules['ND-01'].max_lead_words || !leadHasFact(text, owner, shelf, snapshot, now)))
   add('ND-01', path, 'SOURCED_OPENING_REQUIRED');
 };
 function checkFilters(block, path) {
  if (!['ready', 'stale'].includes(String(block.status).toLowerCase()) || !object(block.filters)) {
   add('ND-03', path, 'T6_FILTER_STRUCTURE'); return;
  }
  for (const [kind, labels, field] of [['districts', rules.districts, 'district_label'], ['types', rules.types, 'type_label']]) {
   const rows = block.filters[kind];
   if (!Array.isArray(rows)) { add('ND-03', path + '.filters.' + kind, 'FILTER_ARRAY_REQUIRED'); continue; }
   const seen = new Set();
   rows.forEach((row, index) => {
    const at = `${path}.filters.${kind}[${index}]`;
    if (!object(row) || !hasText(row.value) || seen.has(row.value) || !Object.hasOwn(labels, row.value) ||
        row[field] !== labels[row.value] || row.label !== undefined || !filterActionGate(row.action_label))
     add('ND-03', at, 'LABEL_ACTION_REQUIRED');
    if (object(row)) seen.add(row.value);
   });
  }
 }
 function walk(value, path = '$', shelf = null, inCopy = false) {
  if (Array.isArray(value)) { value.forEach((entry, i) => walk(entry, `${path}[${i}]`, shelf, inCopy)); return; }
  if (!object(value)) return;
  if (value.id === 'T6' || path.endsWith('.T6')) {
   Object.assign(value, normalizeT6Filters(value));
   checkFilters(value, path);
  }
  if (Array.isArray(value.items) && hasText(value.id)) shelf = value;
  for (const [key, entry] of Object.entries(value)) {
   if (metadata.has(key)) continue;
   const at = path + '.' + key, copy = inCopy || key === 'copy';
   if (key === 'T6' && !object(entry)) add('ND-03', at, 'T6_FILTER_STRUCTURE');
   const lead = leadKeys.has(key) || /\.(?:leads|blockLeads)\.[^.]+(?:\.text)?$/u.test(at);
   const linkedShelf = /\.(?:leads|blockLeads)\./u.test(at) ? snapshot.shelves?.find(row => row.id === key || at.includes('.' + row.id + '.')) : shelf;
   if (displayKeys.has(key) || key === 'emptyReason' && hasText(entry) || lead || copy && typeof entry === 'string' && !['generatedAt', 'checkedAt', 'expiresAt', 'id', 'template'].includes(key)) {
    if (!object(entry) && !Array.isArray(entry)) checkText(entry, at, lead ? 'lead' : 'text', value, linkedShelf);
   }
   if (object(entry) || Array.isArray(entry)) walk(entry, at, linkedShelf, copy);
  }
 }
 walk(output);
 return {status: violations.length ? 'FAIL' : 'PASS', passed: violations.length === 0, counts, violations, snapshot: output};
}

// node lib/neutral-copy-filter-gate.mjs snapshot.json (or '-' for JSON stdin).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 3) throw new Error('USAGE: node lib/neutral-copy-filter-gate.mjs <snapshot.json|->');
  const result = neutralCopyFilterGate(JSON.parse(readFileSync(process.argv[2] === '-' ? 0 : process.argv[2], 'utf8')));
  console.log(JSON.stringify(result));
  process.exitCode = result.passed ? 0 : 1;
 } catch (error) { console.error(error.message); process.exitCode = 2; }
}
