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
const TRAVEL_CONDITIONS = ['terms', 'description'];
const TRAVEL_DETAILS = ['route', 'route_name', 'routeName', 'origin', 'destination', 'departure', 'arrival', 'conditions'];
const travelDestination = row => row.product_url ?? row.source_url ?? row.destination_url;
export function travelOfferKey(row, {unmatched = null} = {}) {
 if (!row || !travelOffer(row)) return null;
 const dest = travelDestination(row);
 // Similar titles/prices do not identify a ticket or hotel offer. Require the
 // same source listing and conditions; missing evidence must preserve actions.
 if (!offerText(dest) || !TRAVEL_CONDITIONS.some(key => offerText(row[key]))) {
  return unmatched == null ? null : JSON.stringify(['travel-unmatched', unmatched]);
 }
 return JSON.stringify([dest, offerText(title(row)), ...TRAVEL_CONDITIONS.map(key => offerText(row[key])),
  ...TRAVEL_DETAILS.map(key => row[key] ?? null)]);
}
function sameTravelOffer(a, b) {
 const key = travelOfferKey(a);
 return key !== null && key === travelOfferKey(b);
}
const platformOf = row => String(row.platform ?? row.merchant ?? row.partner ?? '').toLowerCase();
const samePlatform = (a, b) => platformOf(a) === platformOf(b);
export function semanticDuplicate(a, b) {
 if ((travelOffer(a) || travelOffer(b)) && !sameTravelOffer(a, b)) return false;
 const x = price(a), y = price(b);
 return Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0 &&
  Math.max(x, y) / Math.min(x, y) <= 1.15 && tokenJaccard(title(a), title(b)) >= .70;
}
export function catalogRejection(row) {
 // 14/11: a LISTING price (shop list price, no sale) is never a deal: refuse it everywhere a catalog row can rank or save money.
 if (row.priceKind === 'LISTING' || row.dealEligible === false) return 'LISTING_NOT_DEAL';
 if (row.has_inventory === false || row.stock === 0 || row.in_stock === false) return 'SOURCE_OUT_OF_STOCK';
 const rating = row.rating_avg;
 if (rating !== undefined && rating !== null && rating !== '' && Number.isFinite(Number(rating)) && Number(rating) < 4.5) return 'SOURCE_LOW_RATING';
 return null;
}
const types = [
 ['sac du phong', /\bsac du phong\b/], ['cap sac', /\b(cap sac|cap usb|cap type c|cap lightning)\b/],
 ['cu sac', /\b(cu sac|bo sac|adapter sac)\b/], ['tai nghe', /\b(tai nghe|headphone|earbuds)\b/],
 ['binh giu nhiet', /\bbinh giu nhiet\b/], ['chuot', /\b(chuot|mouse)\b/],
 ['ban phim', /\b(ban phim|keyboard)\b/], ['sach', /\bsach\b/],
 // 13/11: household and appliance types, so the head-of-shelf cap of 2 per sub-type also covers them (4 washing machines in the first 8 cards).
 ['may giat', /\b(may giat|thap giat|giat say)\b/], ['tu lanh', /\btu lanh\b/], ['noi', /\b(bo noi|noi com|noi chien|noi ap suat|noi)\b/],
 ['lau nha', /\b(cay lau nha|lau nha|mop)\b/], ['dong ho', /\b(apple watch|dong ho|smartwatch)\b/],
 ['dieu hoa', /\b(dieu hoa|may lanh)\b/], ['tivi', /\b(tivi|smart tv|tv)\b/], ['laptop', /\b(laptop|macbook)\b/],
 ['dien thoai', /\b(dien thoai|iphone|samsung galaxy)\b/], ['gioi nhi', /\b(goi|chan|ga giuong|nem)\b/],
 // 21/11: types seen on the live deal shelf with no sub-type (so no product detail and no diversity cap).
 ['decal', /\b(decal|dan tuong|sao dan)\b/], ['van phong pham', /\b(hop but|but bi|but chi|so tay|tap vo)\b/],
 ['phu kien the thao', /\b(bang co tay|bang tran|the thao)\b/], ['thuc pham', /\b(nhuy hoa nghe tay|nghe tay)\b/]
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
  // Same offer on another platform is a different way to buy (own tracking link per platform, Chairman: all platforms): only same-platform twins are duplicates.
  if (sources.some(other => samePlatform(raw, other) && semanticDuplicate(raw, other))) {
   counts.duplicates++; exclusions.push({record: row, reason: 'SEMANTIC_DUPLICATE'}); continue;
  }
  kept.push(row); sources.push(raw);
 }
 if (!diversity) return {records: kept, exclusions, counts};
 const head = [], deferred = [], byType = new Map();
 // The cap counts DISTINCT offers per sub-type: the same item listed on several platforms (own tracking link each) is one offer for diversity.
 for (const row of kept) {
  const raw = source(row), type = catalogSubType(raw), key = normalize(title(raw));
  const seen = byType.get(type) ?? new Set();
  if (head.length < window && type && !seen.has(key) && seen.size >= cap) { deferred.push(row); counts.capped++; continue; }
  head.push(row);
  if (head.length <= window && type) { seen.add(key); byType.set(type, seen); }
 }
 // If supply cannot fill 12 diverse slots, keep a shorter honest shelf. Do not
 // put deferred items back into those first slots just to hit a count.
 if (head.length < window) exclusions.push(...deferred.map(record => ({record, reason: 'SUB_CATEGORY_CAP'})));
 return {records: head.length >= window ? [...head, ...deferred] : head, exclusions, counts};
}
