import {catalogSubType} from './catalog-hygiene-and-diversity.mjs';

const trust = {original: 1, min30: .8, cross_platform: .6, drop_week: .4};
const price = row => row.priceVnd ?? row.price_vnd ?? row.observedPrice;

// Only explicit listing/variant identities can collapse. Keep each marketplace,
// seller and variant's action; a similar title is never an identity.
function dedupeDealVariants(entries) {
 const groups = new Map(), kept = [];
 const id = value => typeof value === 'string' && value.trim() ? value.trim() :
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
 for (const entry of entries) {
  const {row, raw, fresh} = entry;
  const platform = id(raw.platform ?? raw.merchant ?? row.platform);
  const item = id(raw.item_id ?? raw.id ?? raw.product_id ?? row.item_id ?? row.id);
  const provenance = raw.source ?? row.source;
  const label = typeof provenance === 'string' ? provenance : provenance?.label;
  const sourced = typeof label === 'string' && label.trim();
  // Incomplete/stale captures stay with the existing gates and cannot suppress
  // a proven action. No source, price, evidence or URL is borrowed from a twin.
  if (!platform || !item || !sourced || !fresh || !Number.isSafeInteger(price(row)) || price(row) <= 0 ||
      !/^\/go\/[A-Za-z0-9_-]+$/.test(row.goPath ?? row.go_path ?? '') ||
      row.status != null && row.status !== 'AVAILABLE' ||
      [row, raw].some(value => ['LISTING', 'VARIANT_RANGE'].includes(value.priceKind)) ||
      [raw.expires_at, raw.expiresAt, row.expires_at, row.expiresAt].some(at => at != null && !(Date.parse(at) > entry.now))) {
   kept.push(entry); continue;
  }
  const key = JSON.stringify([platform, item, ...['seller_key', 'shop_id', 'variant_key', 'variant_id', 'variantId',
   'sku', 'spid', 'variant', 'color', 'size', 'capacity', 'storage', 'ram', 'plug', 'power', 'edition', 'language']
   .map(field => raw[field] ?? row[field] ?? null)]);
  const previous = groups.get(key);
  if (!previous) { groups.set(key, entry); kept.push(key); continue; }
  const strength = value => trust[value.row.evidence_level] ?? 0;
  if (strength(entry) > strength(previous) || strength(entry) === strength(previous) &&
      (price(row) < price(previous.row) || price(row) === price(previous.row) && entry.observed > previous.observed)) {
   groups.set(key, entry);
  }
 }
 return kept.map(entry => typeof entry === 'string' ? groups.get(entry) : entry);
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
