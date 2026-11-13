// FABLE_D #6 "Tối nay 150K cho 2 người": pure function over the published snapshot (runs in the browser too).
// Only items with a real numeric price and source reach a package; venue prices are per person and labelled estimates.
import {sourceTime} from './data-window.mjs';
import {distanceKm} from './assistant-and-combo-generator.mjs';
import {isPlaceOpenAt, localDate} from './visitor48h.mjs';

export const TONIGHT_BUDGETS = Object.freeze([100000, 150000, 250000]);
export const TONIGHT = Object.freeze({people: 2, maxKm: 3, mealMinutes: 90, dinnerFromHour: 17, maxPackages: 3});
const MIN = 60000, OFFSET = 7 * 3600000;
const SHELVES = {'danang-places': 'meal', 'danang-coffee': 'cafe', 'danang-cinemas': 'cinema'};
const int = value => Number.isSafeInteger(value) && value > 0;

function stop(item, kind, cost, estimated, at) {
 const lat = Number.isFinite(item.lat) ? item.lat : item.venue?.lat, lng = Number.isFinite(item.lng) ? item.lng : item.venue?.lng;
 const district = item.district ?? item.venue?.district ?? null;
 const title = typeof item.title === 'string' ? item.title.trim() : '';
 if (!title || !item.goPath || !(item.source?.goPath || item.source?.label)) return null;
 return {id: item.id, kind, title, cost_vnd: cost, estimated, at: new Date(at).toISOString(), district,
  lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null, goPath: item.goPath,
  directions: Number.isFinite(lat) && Number.isFinite(lng) ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
   : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(title + ', Da Nang')}`};
}
function together(a, b) {
 if (a.lat !== null && b.lat !== null) return distanceKm(a, b) <= TONIGHT.maxKm;
 return Boolean(a.district) && a.district === b.district;
}
function usable(item, now, allowFixtures) {
 if (!item || item.status !== 'AVAILABLE' || (item.fixtureOnly && !allowFixtures)) return false;
 return !(sourceTime(item.expires_at ?? item.expiresAt) <= now);
}

// snapshot -> up to 3 packages {total_vnd, stops[]} whose total for `people` stays within budgetVnd, or [] (never invented).
export function tonightBudget(snapshot, {budgetVnd = 150000, now = Date.now(), people = TONIGHT.people, allowFixtures = false} = {}) {
 if (!Number.isFinite(now) || !int(budgetVnd) || !int(people)) throw Error('TONIGHT_INPUT_INVALID');
 const day = localDate(now), dinner = Math.max(now, Date.parse(day + `T${TONIGHT.dinnerFromHour}:00:00+07:00`));
 const pool = {meal: [], cafe: [], cinema: []};
 for (const shelf of snapshot?.shelves ?? []) {
  const kind = SHELVES[shelf.id];
  if (!kind) continue;
  for (const item of shelf.items ?? []) if (usable(item, now, allowFixtures)) {
   if (kind === 'cinema') {
    if (!int(item.ticket_price) || !(sourceTime(item.ticketPriceSource?.expiresAt) > now)) continue;
    for (const show of item.nextShowtimes ?? []) {
     const at = sourceTime(show);
     if (at >= dinner + TONIGHT.mealMinutes * MIN && localDate(at) === day) {
      const s = stop(item, 'cinema', item.ticket_price * people, false, at);
      if (s) pool.cinema.push(s);
     }
    }
   } else if (int(item.priceVnd) && isPlaceOpenAt(item, dinner)) {
    const s = stop(item, kind, item.priceVnd * people, true, dinner);
    if (s) pool[kind].push(s);
   }
  }
 }
 const packages = [];
 for (const meal of pool.meal) {
  const later = [...pool.cafe.filter(cafe => isPlaceOpenAt(snapshot.shelves.find(s => s.id === 'danang-coffee').items.find(i => i.id === cafe.id), dinner + TONIGHT.mealMinutes * MIN))
   .map(cafe => ({...cafe, at: new Date(dinner + TONIGHT.mealMinutes * MIN).toISOString()})), ...pool.cinema];
  for (const next of later) {
   const total = meal.cost_vnd + next.cost_vnd;
   if (total <= budgetVnd && together(meal, next)) packages.push({budget_vnd: budgetVnd, people, total_vnd: total,
    total_estimated: true, stops: [meal, next]});
  }
 }
 // Fullest use of the budget first, then stable by ids; one package per meal venue so the list stays varied.
 packages.sort((a, b) => b.total_vnd - a.total_vnd || a.stops.map(s => s.id).join().localeCompare(b.stops.map(s => s.id).join()));
 const seen = new Set(), out = [];
 for (const pack of packages) {
  if (seen.has(pack.stops[0].id)) continue;
  seen.add(pack.stops[0].id); out.push(pack);
  if (out.length === TONIGHT.maxPackages) break;
 }
 return out;
}