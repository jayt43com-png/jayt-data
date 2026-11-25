import {recordCategoryId, recordPrice} from './category-price-band.mjs';
import {platformKey} from './fair-ranking.mjs';

// Input order is the existing customer-benefit ranking; never manufacture missing quotas.
export function selectAffordableDeals(deals = [], {maxPrice = 500000, perCategoryMax = 2, perPlatformMin = {}, source = row => row} = {}) {
 const eligible = [], rejected = [], counts = new Map(), chosen = new Set();
 for (const [index, deal] of deals.entries()) {
  const raw = source(deal) ?? {}, platform = platformKey(deal);
  const price = recordPrice(deal), checked = deal.source?.checkedAt ?? deal.observed_at;
  const hasEvidence = ['original', 'min30', 'cross_platform', 'drop_week'].includes(deal.evidence_level);
  const isTierB = deal.deal_tier === 'B' && typeof deal.sale_pct_declared === 'number' &&
   Number.isFinite(deal.sale_pct_declared) && deal.sale_pct_declared >= 10 && deal.sale_pct_declared <= 50;
  const category = recordCategoryId(raw) ?? recordCategoryId(deal) ?? (isTierB && platform ? `uncategorized:${platform}` : null);
  const reason = !price || price > maxPrice ? 'price' :
   !deal.media?.src || deal.media?.fallback?.active ? 'image' :
   !deal.source || !(typeof deal.source === 'string' ? deal.source.trim() : deal.source.label?.trim()) ||
    !Number.isFinite(Date.parse(checked)) || (!hasEvidence && !isTierB) ? 'evidence' :
   !category ? 'category' : !platform ? 'platform' : null;
  if (reason) rejected.push({deal, reason});
  else eligible.push({deal, index, category, platform});
 }
 const selected = [];
 const add = entry => {
  if (chosen.has(entry.index) || (counts.get(entry.category) ?? 0) >= perCategoryMax) return false;
  chosen.add(entry.index); counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1); selected.push(entry.deal); return true;
 };
 const slots = [];
 const assign = (slot, seenSlots, seenEntries) => {
  if (seenSlots.has(slot)) return false;
  seenSlots.add(slot);
  for (const entry of eligible) {
   if (entry.platform !== slot.platform || seenEntries.has(entry.index) || slots.some(s => s.entry?.index === entry.index)) continue;
   seenEntries.add(entry.index);
   const occupants = slots.filter(s => s.entry?.category === entry.category);
   if (occupants.length < perCategoryMax) { slot.entry = entry; return true; }
   for (const occupant of occupants) {
    const previous = occupant.entry;
    occupant.entry = null; slot.entry = entry;
    if (assign(occupant, seenSlots, seenEntries)) return true;
    slot.entry = null; occupant.entry = previous;
   }
  }
  return false;
 };
 for (const [platform, minimum] of Object.entries(perPlatformMin)) for (let i = 0; i < minimum; i++) {
  const slot = {platform, entry: null}; slots.push(slot); assign(slot, new Set(), new Set());
 }
 for (const slot of slots) if (slot.entry) add(slot.entry);
 for (const entry of eligible) if (!chosen.has(entry.index) && !add(entry)) rejected.push({deal: entry.deal, reason: 'category_limit'});
 return {selected, rejected};
}
