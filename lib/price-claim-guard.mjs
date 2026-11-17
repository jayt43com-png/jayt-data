import {sourceTime} from './data-window.mjs';

const DAY = 86400000, OFFSET = 7 * 3600000, MIN_DAYS = 7;
const dayOf = time => Math.floor((time + OFFSET) / DAY);

// Mutates deals. The index maps deal.id to already source/identity/window-checked
// observations (Map or own object keys). Count calendar days in Vietnam, not runs.
// Counters describe the resulting state, so retrying a guarded batch is stable.
export function guardPriceClaims(deals, historyIndex = new Map()) {
 let kept = 0, stripped = 0;
 for (const deal of deals) {
  const hasClaim = Object.hasOwn(deal, 'price_min_30d') || Object.hasOwn(deal, 'baseline');
  if (!hasClaim) {
   if (deal.price_claim_status === 'INSUFFICIENT_HISTORY') stripped++;
   else kept++;
   continue;
  }
  const observations = historyIndex instanceof Map ? historyIndex.get(deal.id) :
   historyIndex && Object.hasOwn(historyIndex, deal.id) ? historyIndex[deal.id] : undefined;
  const days = new Set();
  for (const point of Array.isArray(observations) ? observations : []) {
   const at = sourceTime(point?.observed_at);
   if (Number.isFinite(at)) days.add(dayOf(at));
  }
  if (days.size >= MIN_DAYS) { kept++; continue; }
  delete deal.price_min_30d;
  delete deal.baseline;
  deal.price_claim_status = 'INSUFFICIENT_HISTORY';
  deal.days_observed = days.size;
  // Earliest seventh day if a new observation arrives on each following day;
  // never promise eligibility merely because elapsed time has passed.
  deal.eligible_from = days.size ? new Date((Math.max(...days) + MIN_DAYS - days.size) * DAY - OFFSET).toISOString() : null;
  stripped++;
 }
 return {kept, stripped};
}
