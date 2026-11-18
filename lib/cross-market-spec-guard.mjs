import {createHash} from 'node:crypto';

const normalize = value => typeof value === 'string' ? value.normalize('NFKD')
 .replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/(\d),(\d)/g, '$1.$2') : '';
const unique = values => [...new Set(values)].sort();
const colors = {black: 'den', white: 'trang', blue: 'xanh', green: 'xanh', red: 'do',
 silver: 'bac', gold: 'vang', pink: 'hong', purple: 'tim', gray: 'xam', grey: 'xam'};
const amount = (number, unit) => {
 const value = Number(number), normalized = unit === 'g' ? 'gb' : unit;
 return value > 0 && Number.isFinite(value) ?
  (normalized === 'tb' ? value * 1024 : normalized === 'mb' ? value / 1024 : value) +
  (['tb', 'mb'].includes(normalized) ? 'gb' : normalized) : null;
};

// Color is retained as evidence, but is deliberately absent from the comparison key.
export function specKey(title) {
 let text = normalize(title);
 text = text.replace(/\b(\d+(?:\.\d+)?)\s*[+/]\s*(\d+(?:\.\d+)?)\s*(gb|g|tb)\b/g,
  (all, first, second, unit) => Number(first) <= 32 && Number(first) < Number(second) ?
   ` ram ${first}gb ${second}${unit} ` : all);
 const ram = [], capacity = [];
 text = text.replace(/\bram\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(gb|g|tb)\b|\b(\d+(?:\.\d+)?)\s*(gb|g|tb)\s*ram\b/g,
  (all, prefix, unit, suffix, suffixUnit) => {
   ram.push(amount(prefix ?? suffix, unit ?? suffixUnit)); return ' ';
  });
 for (const match of text.matchAll(/\b(\d+(?:\.\d+)?)\s*(gb|tb|mb|mah|ml|kg|l|g)\b/g)) {
  // 4G/5G denotes a network, not a storage choice.
  if (match[2] === 'g' && Number(match[1]) <= 5) continue;
  capacity.push(amount(match[1], match[2]));
 }
 let storage = unique(capacity);
 if (!ram.length && storage.length === 2 && storage.every(value => value?.endsWith('gb'))) {
  const small = storage.filter(value => Number.parseFloat(value) <= 32);
  if (small.length === 1) { ram.push(small[0]); storage = storage.filter(value => value !== small[0]); }
 }
 const versions = unique([...text.matchAll(/\b(pro|max|plus|ultra|mini)\b/g)].map(match => match[1]));
 const model = text.match(/\b(?:iphone\s*\d{1,2}|galaxy\s*(?:[as]\s*\d{2}|z\s*(?:fold|flip)\s*\d)|(?:redmi\s*(?:note\s*)?|poco\s*)[a-z]?\d{1,2})\b/)?.[0]
  ?? text.match(/\b[a-z]+[-]?\d+[a-z\d-]*\b/)?.[0] ?? null;
 return {capacity: storage, ram: unique(ram), version: versions, model: model?.replace(/\s+/g, '') ?? null,
  color: unique([...text.matchAll(/\b(den|trang|xanh|do|vang|hong|tim|bac|xam|black|white|blue|green|red|silver|gold|pink|purple|gray|grey)\b/g)]
   .map(match => colors[match[1]] ?? match[1]))};
}

const signature = spec => JSON.stringify([spec.capacity, spec.ram, spec.version, spec.model]);
const complete = spec => spec.capacity.length === 1 && spec.capacity[0] !== null &&
 spec.ram.length <= 1 && !spec.ram.includes(null) &&
 (spec.version.length <= 1 || spec.version.join(' ') === 'max pro' || spec.version.join(' ') === 'plus pro');

export function sameSpec(a, b) {
 const left = specKey(a), right = specKey(b);
 return complete(left) && complete(right) && signature(left) === signature(right);
}

// Preserve existing ids for homogeneous groups; split only conflicting/unknown specs.
export function guardCrossMarketGroups(groups, sourceRow) {
 return groups.flatMap(group => {
  if (group.members.length < 2) return [group];
  const partitions = new Map();
  for (const member of group.members) {
   const row = sourceRow(member), title = [row?.name ?? row?.title, row?.capacity, row?.storage,
    row?.ram ? `RAM ${row.ram}` : '', row?.variant].filter(Boolean).join(' ');
   const spec = specKey(title), key = sameSpec(title, title) ? signature(spec) : JSON.stringify([member.marketplace, member.sku]);
   if (!partitions.has(key)) partitions.set(key, []);
   partitions.get(key).push(member);
  }
  if (partitions.size === 1) return [group];
  return [...partitions].map(([spec, members]) => {
   const key = JSON.stringify([group.key, spec]);
   return {...group, key, group_id: 'cross-market-' + createHash('sha256').update(key).digest('hex').slice(0, 24), members};
  });
 });
}
