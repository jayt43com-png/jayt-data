// Offline catalog policy: unknown stock/ratings remain unknown; never invent evidence.
const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
export const titleTokens = title => new Set(normalize(title).match(/[\p{L}\p{N}]+/gu) ?? []);
export function tokenJaccard(a, b) {
 const left = titleTokens(a), right = titleTokens(b);
 if (!left.size || !right.size) return 0;
 const intersection = [...left].filter(token => right.has(token)).length;
 return intersection / (left.size + right.size - intersection);
}
const price = row => row.observedPrice ?? row.salePrice ?? row.price_vnd ?? row.priceVnd;
const title = row => row.title ?? row.name;
const travelOffer = row => /\b(vexere|ve xe re|agoda)\b/.test(normalize([row.partner, row.brand, title(row)].join(' ')));
const offerText = value => typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
function sameTravelOffer(a, b) {
 const destination = row => row.product_url ?? row.source_url ?? row.destination_url;
 const conditions = ['terms', 'description'];
 // Similar titles/prices do not identify a ticket or hotel offer. Require the
 // same source listing and conditions; missing evidence must preserve actions.
 return Boolean(offerText(destination(a))) && destination(a) === destination(b) &&
  offerText(title(a)) === offerText(title(b)) && conditions.some(key => offerText(a[key])) &&
  conditions.every(key => offerText(a[key]) === offerText(b[key])) &&
  ['route', 'route_name', 'routeName', 'origin', 'destination', 'departure', 'arrival', 'conditions']
   .every(key => JSON.stringify(a[key] ?? null) === JSON.stringify(b[key] ?? null));
}
export function semanticDuplicate(a, b) {
 if ((travelOffer(a) || travelOffer(b)) && !sameTravelOffer(a, b)) return false;
 const x = price(a), y = price(b);
 return Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0 &&
  Math.max(x, y) / Math.min(x, y) <= 1.15 && tokenJaccard(title(a), title(b)) >= .70;
}
export function catalogRejection(row) {
 if (row.has_inventory === false || row.stock === 0 || row.in_stock === false) return 'SOURCE_OUT_OF_STOCK';
 const rating = row.rating_avg;
 if (rating !== undefined && rating !== null && rating !== '' && Number.isFinite(Number(rating)) && Number(rating) < 4.5) return 'SOURCE_LOW_RATING';
 return null;
}
const types = [
 ['sac du phong', /\bsac du phong\b/], ['cap sac', /\b(cap sac|cap usb|cap type c|cap lightning)\b/],
 ['cu sac', /\b(cu sac|bo sac|adapter sac)\b/], ['tai nghe', /\b(tai nghe|headphone|earbuds)\b/],
 ['binh giu nhiet', /\bbinh giu nhiet\b/], ['chuot', /\b(chuot|mouse)\b/],
 ['ban phim', /\b(ban phim|keyboard)\b/], ['sach', /\bsach\b/]
];
export function catalogSubType(row) {
 const explicit = normalize(row.subType ?? row.sub_type).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
 const inferred = normalize(title(row));
 return types.find(([, pattern]) => pattern.test(explicit))?.[0] ??
  types.find(([, pattern]) => pattern.test(inferred))?.[0] ?? (explicit || null);
}
// Input order is the validated ranking: the first representative wins. A source
// accessor keeps private stock/category evidence out of public snapshot items.
export function catalogHygiene(records, {source = row => row, compare, diversity = true, window = 12, cap = 2} = {}) {
 const ordered = compare ? [...records].sort(compare) : records;
 const kept = [], sources = [], exclusions = [];
 const counts = {input: records.length, duplicates: 0, outOfStock: 0, lowRating: 0, capped: 0};
 for (const row of ordered) {
  const raw = source(row), reason = catalogRejection(raw);
  if (reason) {
   counts[reason === 'SOURCE_OUT_OF_STOCK' ? 'outOfStock' : 'lowRating']++;
   exclusions.push({record: row, reason}); continue;
  }
  if (sources.some(other => semanticDuplicate(raw, other))) {
   counts.duplicates++; exclusions.push({record: row, reason: 'SEMANTIC_DUPLICATE'}); continue;
  }
  kept.push(row); sources.push(raw);
 }
 if (!diversity) return {records: kept, exclusions, counts};
 const head = [], deferred = [], byType = new Map();
 for (const row of kept) {
  const type = catalogSubType(source(row));
  if (head.length < window && type && (byType.get(type) ?? 0) >= cap) { deferred.push(row); counts.capped++; continue; }
  head.push(row);
  if (head.length <= window && type) byType.set(type, (byType.get(type) ?? 0) + 1);
 }
 // If supply cannot fill 12 diverse slots, keep a shorter honest shelf. Do not
 // put deferred items back into those first slots just to hit a count.
 if (head.length < window) exclusions.push(...deferred.map(record => ({record, reason: 'SUB_CATEGORY_CAP'})));
 return {records: head.length >= window ? [...head, ...deferred] : head, exclusions, counts};
}
