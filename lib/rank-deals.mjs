import {catalogSubType} from './catalog-hygiene-and-diversity.mjs';

const trust = {original: 1, min30: .8, cross_platform: .6, drop_week: .4};
const price = row => row.priceVnd ?? row.price_vnd ?? row.observedPrice;

export function rankDeals(records, {now = Date.now(), source = row => row} = {}) {
 const ranked = records.map((row, index) => {
  const raw = source(row) ?? {}, observed = Date.parse(raw.observed_at ?? raw.observedAt ?? row.observed_at);
  const saving = row.priceKind !== 'LISTING' && raw.priceKind !== 'LISTING' &&
   Number.isSafeInteger(row.saving_vnd) && row.saving_vnd > 0 ? row.saving_vnd : 0;
  const fresh = Number.isFinite(now) && observed <= now && now - observed <= 72 * 3600000 ? 1 : 0;
  return {row, raw, index, saving, score: saving * fresh * (trust[row.evidence_level] ?? 0)};
 }).sort((a, b) => b.score - a.score || a.index - b.index);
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