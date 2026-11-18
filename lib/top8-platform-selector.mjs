import {top8PlatformEvidence} from '../scripts/top8-platform-evidence.mjs';

// Candidates already carry same-product price_by_platform bindings (or productDetails).
// Return the entire list: only promote enough proven cards to fill the first eight.
// No evidence, prices, actions or candidate objects are added or changed here.
export function selectTop8PlatformDeals(candidates, {now = Date.now(), productDetails = []} = {}) {
 if (!Array.isArray(candidates) || !Array.isArray(productDetails) || !Number.isFinite(now))
  throw new TypeError('TOP8_CANDIDATES_INVALID');
 // With at most eight candidates, every proven card is already in the first eight.
 if (candidates.length <= 8) return [...candidates];
 const promoted = new Set();
 for (let offset = 0; offset < candidates.length && promoted.size < 8; offset += 8) {
  const {rows} = top8PlatformEvidence({shelves: [{id: 'deals', items: candidates.slice(offset, offset + 8)}],
   productDetails}, {now});
  for (const row of rows) {
   if (row.platforms_with_evidence >= 3 && promoted.size < 8) promoted.add(offset + row.rank - 1);
  }
 }
 return [...promoted].map(index => candidates[index])
  .concat(candidates.filter((_, index) => !promoted.has(index)));
}
