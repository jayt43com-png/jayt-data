import {catalogSubType} from './catalog-hygiene-and-diversity.mjs';

const trust = {original: 1, min30: .8, cross_platform: .6, drop_week: .4};
const price = row => row.priceVnd ?? row.price_vnd ?? row.observedPrice;

// Collapse colour/size SKUs within a seller, preserving capacity and model.
function dedupeDealVariants(entries) {
 const groups = new Map(), kept = [];
 const id = value => typeof value === 'string' && value.trim() ? value.trim() :
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
 const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/đ/gi, 'd').toLowerCase();
 const strength = value => trust[value.row.evidence_level] ?? 0;
 for (const entry of entries) {
  const {row, raw, fresh} = entry;
  const platform = id(raw.platform ?? raw.merchant ?? row.platform);
  const item = id(raw.item_id ?? raw.id ?? raw.product_id ?? row.item_id ?? row.id);
  const parent = id(raw.parent_id ?? raw.parent_item_id ?? raw.parentId ?? raw.parent_product_id ??
   row.parent_id ?? row.parent_item_id ?? row.parentId ?? row.parent_product_id);
  let title = normalize(raw.title ?? raw.name ?? row.title ?? row.name);
  const capacities = title.match(/\b\d+\s*(?:gb|tb|mb)\b/g)?.map(value => value.replace(/\s/g, '')) ?? [];
  for (const field of ['color', 'size']) {
   const value = normalize(raw[field] ?? row[field]).replace(/[^a-z0-9]+/g, ' ').trim();
   if (value) title = title.replace(new RegExp(`\\b${value.replace(/ /g, '\\s+')}\\b`, 'g'), ' ');
  }
  title = title.replace(/\b(?:size|kich co)\s*:?\s*(?:\d+|s|m|l|xl|xxl|xxxl)\b/g, ' ')
   .replace(/\b(?:mau|color|size|kich co)\s*:?\s*/g, ' ')
   .replace(/\b(?:xanh(?:\s+(?:duong|la|dam|nhat))?|den|trang|do|hong|vang|tim|cam|nau|bac|xam|ghi|be|black|white|red|blue|green|pink|grey|gray|silver|gold|s|m|l|xl|xxl|xxxl)\b/g, ' ')
   .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  // Shared listing/parent IDs do not make different model generations equal.
  const modelTitle = title.replace(/\b\d+\s*(?:gb|tb|mb)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const models = /\b(?:[a-z]*\d+[a-z0-9]*|pro|max|ultra|plus|mini|lite|fe)\b/.test(modelTitle) ? modelTitle : null;
  const provenance = raw.source ?? row.source;
  const label = typeof provenance === 'string' ? provenance : provenance?.label;
  const sourced = typeof label === 'string' && label.trim();
  // Incomplete/stale captures stay with the existing gates and cannot suppress
  // a proven action. No source, price, evidence or URL is borrowed from a twin.
  if (!platform || !(item || parent || title) || !sourced || !fresh || !Number.isSafeInteger(price(row)) || price(row) <= 0 ||
      !/^\/go\/[A-Za-z0-9_-]+$/.test(row.goPath ?? row.go_path ?? '') ||
      row.status != null && row.status !== 'AVAILABLE' ||
      [row, raw].some(value => ['LISTING', 'VARIANT_RANGE'].includes(value.priceKind)) ||
      [raw.expires_at, raw.expiresAt, row.expires_at, row.expiresAt].some(at => at != null && !(Date.parse(at) > entry.now))) {
   kept.push(entry); continue;
  }
  const keys = [['item', item], ['parent', parent], ['title', title]].filter(([, value]) => value)
   .map(identity => JSON.stringify([platform, identity, ...['seller_key', 'shop_id', 'model', 'model_id',
    'capacity', 'storage', 'ram', 'plug', 'power', 'edition', 'language']
    .map(field => raw[field] ?? row[field] ?? null), capacities, models]));
  const matches = [...new Set(keys.map(key => groups.get(key)).filter(Boolean))];
  const group = matches.shift() ?? {entry, count: 0, keys: new Set()};
  if (!group.count) kept.push(group);
  for (const other of matches) {
   group.count += other.count;
   other.count = 0;
   for (const key of other.keys) { group.keys.add(key); groups.set(key, group); }
  }
  for (const candidate of [entry, ...matches.map(other => other.entry)]) {
   const previous = group.entry;
   if (strength(candidate) > strength(previous) || strength(candidate) === strength(previous) &&
       (price(candidate.row) < price(previous.row) || price(candidate.row) === price(previous.row) &&
        (candidate.observed > previous.observed || candidate.observed === previous.observed && candidate.index < previous.index))) {
    group.entry = candidate;
   }
  }
  group.count++;
  for (const key of keys) { group.keys.add(key); groups.set(key, group); }
 }
 return kept.filter(value => value.count !== 0).map(value => value.count == null ? value :
  value.count > 1 ? {...value.entry, row: {...value.entry.row, variants_count: value.count}} : value.entry);
}

export function rankDeals(records, {now = Date.now(), source = row => row} = {}) {
 const ranked = dedupeDealVariants(records.map((row, index) => {
  const raw = source(row) ?? {}, observed = Date.parse(raw.observed_at ?? raw.observedAt ?? row.observed_at);
  const saving = row.priceKind !== 'LISTING' && raw.priceKind !== 'LISTING' &&
   Number.isSafeInteger(row.saving_vnd) && row.saving_vnd > 0 ? row.saving_vnd : 0;
  const fresh = Number.isFinite(now) && observed <= now && now - observed <= 72 * 3600000 ? 1 : 0;
  return {row, raw, index, saving, fresh, observed, now, score: saving * fresh * (trust[row.evidence_level] ?? 0)};
 })).sort((a, b) => b.score - a.score || a.index - b.index);
 // Commission can only resolve equal scores and equal customer prices.
 for (let i = 0; i < ranked.length; i++) {
  for (let j = i + 1; j < ranked.length && ranked[j].score === ranked[i].score; j++) {
   const a = ranked[i], b = ranked[j], max = Math.max(a.saving, b.saving);
   if (price(a.row) !== price(b.row)) break;
   if (max > 0 && Math.abs(a.saving - b.saving) / max < .02 && Number.isFinite(price(a.row)) && price(a.row) === price(b.row) &&
       Number.isFinite(b.raw.commission) && b.raw.commission > (Number.isFinite(a.raw.commission) ? a.raw.commission : 0)) {
    ranked[i] = b; ranked[j] = a;
   }
  }
 }
 const head = [], deferred = [], counts = new Map();
 for (const entry of ranked) {
  const type = catalogSubType(entry.raw) ?? '';
  if (head.length < 8 && (counts.get(type) ?? 0) >= 2) deferred.push(entry.row);
  else {
   head.push(entry.row);
   if (head.length <= 8) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
 }
 return [...head, ...deferred];
}

// Chairman 21/11: the shopper is a 20-35 year old in Da Nang; 30-60 million washing machines and fridges are not "đáng tiền" for them.
// Price-fit order: up to 2M first, then up to 5M, up to 15M, the rest; inside a tier the existing order is kept. A deal above hardMax is dropped
// while at least keepMin deals remain (the regression gate needs a full shelf), otherwise kept behind the cheaper ones.
export const PRICE_FIT = Object.freeze({tiers: [2000000, 5000000, 15000000], hardMax: 30000000, keepMin: 40});
export const priceFitTier = priceVnd => {
 if (!Number.isSafeInteger(priceVnd) || priceVnd <= 0) return PRICE_FIT.tiers.length;
 const index = PRICE_FIT.tiers.findIndex(limit => priceVnd <= limit);
 return index === -1 ? PRICE_FIT.tiers.length : index;
};
export function applyPriceFit(items, {hardMax = PRICE_FIT.hardMax, keepMin = PRICE_FIT.keepMin} = {}) {
 const ordered = (items ?? []).map((item, index) => ({item, index, tier: priceFitTier(item?.priceVnd)}))
  .sort((a, b) => a.tier - b.tier || a.index - b.index).map(entry => entry.item);
 const within = ordered.filter(item => !(item?.priceVnd > hardMax));
 return within.length >= keepMin ? within : ordered;
}
