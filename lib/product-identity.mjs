import {canonicalIdentity} from './canonical-matcher.mjs';

const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/(\d)\s+(gb|tb|mb|ml|l|kg|g|cm|mm|inch)\b/g, '$1$2').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = value => new Set(normalize(value).split(' ').filter(Boolean));
const variants = row => {
 const name = normalize([row.name, row.variant, row.capacity, row.storage, row.color].filter(v => typeof v === 'string').join(' '));
 return [...new Set(name.match(/\b\d+(?:gb|tb|mb|ml|kg|g|l|cm|mm|inch)\b|\b(?:den|trang|xanh|do|vang|hong|tim|bac|black|white|blue|red|silver|gold)\b/g) || [])].sort();
};
const colors = {black:'den', white:'trang', blue:'xanh', red:'do', silver:'bac', gold:'vang'};
function identity(row) {
 const name = String(row.name ?? '');
 const isbn = name.match(/\bisbn(?:-1[03])?\s*[:#]?\s*([\d-]{10,17}[\dX])\b/i)?.[1];
 const gtin = name.match(/\b(?:gtin|ean|barcode)\s*[:#]?\s*([\d-]{8,17})\b/i)?.[1];
 const model = name.match(/\bmodel\s*[:#]?\s*([a-z0-9][a-z0-9-]*\d[a-z0-9-]*)\b/i)?.[1];
 return canonicalIdentity({...row, isbn: row.isbn ?? isbn, gtin: row.gtin ?? gtin, model: row.model ?? model});
}
function compare(a, b) {
 if (!normalize(a.brand) || !normalize(a.category) || normalize(a.brand) !== normalize(b.brand) || normalize(a.category) !== normalize(b.category)) return {reason: 'brand_or_category'};
 const va = variants(a).map(v => colors[v] || v).sort(), vb = variants(b).map(v => colors[v] || v).sort();
 if (JSON.stringify(va) !== JSON.stringify(vb)) return {reason: 'variant'};
 const ia = identity(a), ib = identity(b);
 if (['plug', 'power'].some(key => JSON.stringify(ia.variants[key]) !== JSON.stringify(ib.variants[key]))) return {reason: 'variant'};
 const modelA = normalize(a.model ?? a.modelCode), modelB = normalize(b.model ?? b.modelCode);
 if (modelA && modelB && modelA !== modelB) return {reason: 'identifier_conflict'};
 if (ia.base && ib.base) {
  if (ia.base[0] === ib.base[0] && JSON.stringify(ia.base) !== JSON.stringify(ib.base)) return {reason: 'identifier_conflict'};
  if (JSON.stringify(ia.base) === JSON.stringify(ib.base)) return {confidence: ia.confidence ?? (ia.base[0] === 'gtin' ? 1 : 0.9)};
 }
 // Title similarity alone is not proof of identity.
 const ta = tokens(a.name), tb = tokens(b.name);
 const overlap = [...ta].filter(t => tb.has(t)).length;
 return {reason: overlap / Math.max(ta.size, tb.size, 1) >= 0.8 ? 'ambiguous_title' : 'different_title'};
}
export function resolveProductIdentity(items = []) {
 const groups = [], rejected = [];
 for (const item of items) {
  const candidates = [];
  for (const group of groups) {
   const comparisons = group.items.map(other => compare(item, other));
   if (comparisons.every(result => result.confidence)) candidates.push({group, confidence: Math.min(...comparisons.map(result => result.confidence))});
   else for (let i = 0; i < comparisons.length; i++) rejected.push({items: [group.items[i], item], reason: comparisons[i].reason});
  }
  if (candidates.length === 1) {
   candidates[0].group.items.push(item);
   candidates[0].group.confidence = Math.min(candidates[0].group.confidence, candidates[0].confidence);
  } else {
   if (candidates.length > 1) rejected.push({items: [item], reason: 'ambiguous_group'});
   groups.push({items: [item], confidence: 1});
  }
 }
 return {groups, rejected};
}
