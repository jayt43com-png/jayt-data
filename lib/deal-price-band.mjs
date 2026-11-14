import {recordCategoryId, recordPrice} from './category-price-band.mjs';
import {platformKey} from './fair-ranking.mjs';

// Input order is the existing customer-benefit ranking; never manufacture missing quotas.
export function selectAffordableDeals(deals = [], {maxPrice = 500000, perCategoryMax = 2, perPlatformMin = {}, source = row => row} = {}) {
 const eligible = [], rejected = [], counts = new Map(), chosen = new Set();
 for (const [index, deal] of deals.entries()) {
  const raw = source(deal) ?? {}, category = recordCategoryId(raw), platform = platformKey(deal);
  const price = recordPrice(deal), checked = deal.source?.checkedAt ?? deal.observed_at;
  const reason = !price || price > maxPrice ? 'price' :
   !deal.media?.src || deal.media?.fallback?.active ? 'image' :
   !deal.source || !(typeof deal.source === 'string' ? deal.source.trim() : deal.source.label?.trim()) ||
    !Number.isFinite(Date.parse(checked)) || !['original', 'min30', 'cross_platform', 'drop_week'].includes(deal.evidence_level) ? 'evidence' :
   !category ? 'category' : !platform ? 'platform' : null;
  if (reason) rejected.push({deal, reason});
  else eligible.push({deal, index, category, platform});
 }
 const selected = [];
 const add = entry => {
  if (chosen.has(entry.index) || (counts.get(entry.category) ?? 0) >= perCategoryMax) return false;
  chosen.add(entry.index); counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1); selected.push(entry.deal); return true;
 };
 for (const [platform, minimum] of Object.entries(perPlatformMin)) {
  let count = 0;
  for (const entry of eligible) if (entry.platform === platform && count < minimum && add(entry)) count++;
 }
 for (const entry of eligible) if (!chosen.has(entry.index) && !add(entry)) rejected.push({deal: entry.deal, reason: 'category_limit'});
 return {selected, rejected};
}
