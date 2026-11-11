import {evaluateHours} from './editorial-ledger-hours.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {matchCoupons, itemPrice} from './coupon-matcher.mjs';
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {sourceTime} from './data-window.mjs';
import {danangContext, contextPriority, recommendationOrder} from './danang-context-trigger.mjs';

const HOUR = 3600000, MINUTE = 60000;
export const BUDGETS = [100000, 200000, 300000, 500000];
const iso = time => new Date(time).toISOString();
const date = time => iso(time + 7 * HOUR).slice(0, 10);
const clean = text => typeof text === 'string' && text.trim() && !/[<>]|https?:|\/go\//i.test(text) ? text.trim() : null;
const valid = (row, now) => row && row.status !== 'draft' && sourceTime(row.observed_at ?? row.verified_at) <= now &&
 sourceTime(row.expires_at) > now && sourceTime(row.expires_at) - sourceTime(row.observed_at ?? row.verified_at) <= 90 * 24 * HOUR &&
 /^https:\/\//.test(row.source_url ?? row.product_url);
const minimum = (...values) => Math.min(...values.map(value => typeof value === 'number' ? value : Date.parse(value)));
export function mealSlot(now) {
 const hour = new Date(now + 7 * HOUR).getUTCHours();
 return hour >= 5 && hour < 10 ? 'sang' : hour >= 10 && hour < 14 ? 'trua' : hour >= 14 && hour < 18 ? 'chieu' : 'khuya';
}
export function distanceKm(a, b) {
 const rad = value => value * Math.PI / 180;
 const d = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
 return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(d)));
}
const district = value => ['hai-chau', 'thanh-khe', 'son-tra', 'ngu-hanh-son', 'lien-chieu', 'cam-le', 'hoa-vang'].includes(value);
function locationFor(id, input, now) {
 const matches = (input.assistantLocations?.records ?? []).filter(row => row.id === id);
 const row = matches.length === 1 ? matches[0] : null;
 if (!valid(row, now) || row.status !== 'verified' || row.city !== 'da-nang' || !district(row.district) ||
  !Number.isFinite(row.lat) || !Number.isFinite(row.lng) || row.lat < 15.8 || row.lat > 16.3 || row.lng < 107.8 || row.lng > 108.4) return null;
 return row;
}
const open = (schedule, at) => { try { return evaluateHours(schedule, at); } catch { return null; } };
const staysOpen = (schedule, start, end) => {
 const state = open(schedule, start);
 return state?.openNow && (!state.closeAt || Date.parse(state.closeAt) > end);
};
function places(input, now, fixtureOnly) {
 if (input.danang?.honestyGate !== 'PASS' || input.danang.fixtureOnly && !fixtureOnly) return [];
 return (input.danang.places ?? []).flatMap(place => {
  const location = locationFor(place.id, input, now), name = clean(place.name);
  const facts = (place.facts ?? []).filter(row => valid(row, now));
  const hours = facts.find(row => row.type === 'venue_hours');
  const price = facts.find(row => row.type === 'venue_price' && row.field === 'price_per_person');
  const state = hours && open(hours.value, now);
  if (!location || !name || !price || !Number.isSafeInteger(price.value) || price.value <= 0 || !state?.openNow) return [];
  const needed = [location, hours, price];
  if (place.kind === 'restaurant') {
   const dish = facts.find(row => row.type === 'venue_price' && row.field.startsWith('dish:'));
   if (!dish) return [];
   needed.push(dish);
  }
  needed.push(...facts.filter(row => ['indoor', 'air_conditioning'].includes(row.field) && row.value === true));
  const expiresAt = minimum(...needed.map(row => row.expires_at), state.closeAt ?? Infinity);
  const indoor = facts.some(row => row.field === 'indoor' && row.value === true);
  const airConditioned = facts.some(row => row.field === 'air_conditioning' && row.value === true);
  return [{id: place.id, kind: place.kind, name, district: location.district, lat: location.lat, lng: location.lng,
   indoor, airConditioned,
   priceVnd: price.value, directions: 'https://www.google.com/maps/dir/?api=1&destination=' + location.lat + ',' + location.lng,
   hours: hours.value, checkedAt: iso(Math.max(...needed.map(row => Date.parse(row.observed_at ?? row.verified_at)))), expiresAt: iso(expiresAt)}];
 });
}
const near = (a, b) => a.district === b.district && distanceKm(a, b) <= 3;
const empty = reason => ({status: 'EMPTY', reason, answer: null});
const ready = answer => ({status: 'READY', reason: null, answer});
const productDestination = row => row.product_url ?? row.destination_url;
export function generateAssistant(input = {}, {now = Date.now(), fixtureOnly = false, config} = {}) {
 if (!Number.isFinite(now)) throw Error('ASSISTANT_CLOCK_INVALID');
 const context = danangContext({now, weather: input.danangWeather, allowFixtures: fixtureOnly});
 const links = input.links ?? [], action = destination => entertainmentAction(destination, {links, now, fixtureOnly, config}).href;
 const budgets = {}, candidates = [];
 for (const item of input.products ?? []) {
  if (!clean(item.name) || !itemPrice(item) || item.stock === 0 || item.in_stock === false ||
   guardRecord(item, {now, config}).status !== 'AVAILABLE' || !valid(item, now) || item.fixtureOnly && !fixtureOnly) continue;
  const goPath = action(productDestination(item)), binding = links.find(row => row.goPath === goPath);
  if (!goPath || item.aff_link && binding.aff_link !== item.aff_link) continue;
  for (const match of matchCoupons(item, input.coupons ?? [], {now, config}).applicable) {
   const coupon = match.coupon, couponGoPath = action(coupon.product_url ?? coupon.source_url);
   if (!couponGoPath || !clean(coupon.code) || !clean(coupon.terms)) continue;
   const expiresAt = minimum(now + 2 * HOUR, item.expires_at, coupon.expires_at, coupon.stop_display_at,
    Date.parse(item.observed_at) + 72 * HOUR, Date.parse(coupon.observed_at) + 72 * HOUR);
   if (!(expiresAt > now)) continue;
   candidates.push({product: {id: String(item.id), name: clean(item.name), platform: item.platform ?? item.merchant,
    ...contextPriority({...item, finalPrice: itemPrice(item) - match.discount_vnd}, context, input),
    priceVnd: itemPrice(item), goPath}, coupon: {id: String(coupon.id), code: coupon.code, terms: coupon.terms, goPath: couponGoPath},
    discountVnd: match.discount_vnd, finalPriceVnd: itemPrice(item) - match.discount_vnd, expiresAt: iso(expiresAt)});
  }
 }
 candidates.sort((a, b) => b.product.contextScore - a.product.contextScore || b.discountVnd - a.discountVnd || a.finalPriceVnd - b.finalPriceVnd || a.product.id.localeCompare(b.product.id));
 for (const amount of BUDGETS) budgets[amount] = candidates.find(row => row.finalPriceVnd <= amount) ?
  ready(candidates.find(row => row.finalPriceVnd <= amount)) : empty('NO_VERIFIED_PRODUCT_COUPON_WITHIN_BUDGET');
 const available = places(input, now, fixtureOnly).map(row => ({...row, ...contextPriority(row, context)}))
  .sort((a, b) => b.contextScore - a.contextScore || a.priceVnd - b.priceVnd || a.id.localeCompare(b.id));
 const restaurants = available.filter(row => row.kind === 'restaurant'), cafes = available.filter(row => row.kind === 'cafe');
 const meals = Object.fromEntries(['sang', 'trua', 'chieu', 'khuya'].map(slot => [slot, empty('OUTSIDE_CURRENT_MEAL_SLOT')]));
 const slot = mealSlot(now);
 meals[slot] = empty('NO_OPEN_SAME_DISTRICT_BACKUP');
 for (const primary of restaurants) {
  const backup = restaurants.find(row => row.id !== primary.id && near(primary, row));
  if (backup) { meals[slot] = ready({primary, backup, distanceKm: distanceKm(primary, backup),
   expiresAt: iso(minimum(now + 2 * HOUR, primary.expiresAt, backup.expiresAt))}); break; }
 }
 const tonight = [], foodAt = Math.max(now, Date.parse(date(now) + 'T18:00:00+07:00'));
 const films = input.danang?.honestyGate === 'PASS' ? input.danang.entertainment?.films ?? [] : [];
 for (const film of films) {
  const cinema = locationFor(film.cinema_id, input, now), goPath = action(film.booking_url);
  if (!cinema || !goPath || !clean(film.movie) || !valid(film, now)) continue;
  for (const showtime of film.showtimes ?? []) {
   const starts = Date.parse(showtime), localHour = new Date(starts + 7 * HOUR).getUTCHours();
   if (!Number.isFinite(starts) || date(starts) !== date(now) || localHour < 18 || starts <= foodAt + 100 * MINUTE || Date.parse(film.expires_at) <= starts) continue;
   for (const food of restaurants) {
    const coffee = cafes.find(row => near(food, row) && near(row, cinema) && near(food, cinema));
    if (!coffee || !near(food, cinema) || tonight.some(row => row.food.id === food.id)) continue;
    // An explicit itinerary: 40 min meal, 10 min transfer, 30 min coffee,
    // then at least 20 min to reach the sourced screening. No travel-time claim.
    const coffeeAt = foodAt + 50 * MINUTE, leaveCoffee = foodAt + 80 * MINUTE;
    if (!staysOpen(food.hours, foodAt, foodAt + 40 * MINUTE) || !staysOpen(coffee.hours, coffeeAt, leaveCoffee) ||
     Date.parse(food.expiresAt) <= foodAt + 40 * MINUTE || Date.parse(coffee.expiresAt) <= leaveCoffee) continue;
    const expiresAt = iso(minimum(now + 2 * HOUR, food.expiresAt, coffee.expiresAt, cinema.expires_at, film.expires_at, starts - 100 * MINUTE));
    if (Date.parse(expiresAt) <= now) continue;
    const clock = new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(starts);
    const cinemaDirections = 'https://www.google.com/maps/dir/?api=1&destination=' + cinema.lat + ',' + cinema.lng;
    const shareText = `Kèo tối nay · ${food.district}\nĂn: ${food.name} → Cà phê: ${coffee.name} → Phim: ${film.movie} ${clock}\nChỉ đường đến rạp: ${cinemaDirections}\nĐặt vé: https://jayt43.com${goPath}\nChỉ đường: ${food.directions}`;
    tonight.push({...contextPriority({kind: 'combo'}, context), food, coffee, cinema: {id: film.cinema_id, district: cinema.district, lat: cinema.lat, lng: cinema.lng, directions: cinemaDirections},
     movie: film.movie, showtime, goPath, foodAt: iso(foodAt), coffeeAt: iso(coffeeAt), expiresAt, shareText,
     shareUrl: 'https://zalo.me/share?url=' + encodeURIComponent('https://jayt43.com' + goPath) + '&text=' + encodeURIComponent(shareText)});
    if (tonight.length === 3) break;
   }
   if (tonight.length === 3) break;
  }
  if (tonight.length === 3) break;
 }
 return {schema: 'jayt-assistant-combos-v1', generatedAt: iso(now), expiresAt: iso(now + 2 * HOUR), fixtureOnly,
  contextExpiresAt: context.expiresAt,
  recommendationOrder: recommendationOrder(context),
  timeZone: 'Asia/Ho_Chi_Minh', currentMealSlot: slot, budgets, meals, tonight,
  tonightReason: tonight.length === 3 ? null : 'INSUFFICIENT_VERIFIED_SAME_DISTRICT_ITINERARIES'};
}

// Runtime filtering: an hourly cache must never keep a restaurant open after close.
export function currentAssistant(bundle, {now = Date.now(), links = [], allowFixtures = false, config, context, savedItemIds = []} = {}) {
 const result = structuredClone(bundle);
 if (context || Date.parse(bundle.contextExpiresAt) <= now) {
  context ??= danangContext({now});
  result.recommendationOrder = recommendationOrder(context);
  result.contextExpiresAt = context.expiresAt;
  for (const cell of Object.values(result.budgets)) if (cell.answer) Object.assign(cell.answer.product,
   contextPriority({...cell.answer.product, finalPrice: cell.answer.finalPriceVnd}, context, {savedItemIds}));
  for (const cell of Object.values(result.meals)) if (cell.answer) for (const place of [cell.answer.primary, cell.answer.backup])
   Object.assign(place, contextPriority(place, context));
  for (const combo of result.tonight) {
   Object.assign(combo, contextPriority({kind: 'combo'}, context));
   for (const place of [combo.food, combo.coffee]) Object.assign(place, contextPriority(place, context));
  }
 }
 const expired = Date.parse(bundle.generatedAt) > now || Date.parse(bundle.expiresAt) <= now || bundle.fixtureOnly && !allowFixtures;
 const actionValid = goPath => {
  const row = links.find(row => row.goPath === goPath);
  return row && entertainmentAction(row.destination_url, {links, now, fixtureOnly: bundle.fixtureOnly && allowFixtures, config}).href === goPath;
 };
 for (const [amount, cell] of Object.entries(result.budgets)) if (cell.answer && (expired || Date.parse(cell.answer.expiresAt) <= now ||
  !actionValid(cell.answer.product.goPath) || !actionValid(cell.answer.coupon.goPath))) result.budgets[amount] = empty('EXPIRED_OR_ACTION_HELD');
 for (const [slot, cell] of Object.entries(result.meals)) if (cell.answer && (expired || slot !== mealSlot(now) ||
  Date.parse(cell.answer.expiresAt) <= now || ![cell.answer.primary, cell.answer.backup].every(row => open(row.hours, now)?.openNow))) result.meals[slot] = empty('EXPIRED_OR_CLOSED');
 result.tonight = result.tonight.filter(row => !expired && Date.parse(row.expiresAt) > now && actionValid(row.goPath) &&
  [row.food, row.coffee].every(place => open(place.hours, now)?.openNow));
 if (result.tonight.length < 3) result.tonightReason = 'INSUFFICIENT_VERIFIED_SAME_DISTRICT_ITINERARIES';
 return result;
}

export function assistantErrors(bundle, options = {}) {
 const now = options.now ?? Date.now(), errors = [];
 if (Date.parse(bundle.generatedAt) > now || Date.parse(bundle.expiresAt) > Date.parse(bundle.generatedAt) + 2 * HOUR) errors.push('ASSISTANT_WINDOW');
 if (bundle.tonight.length > 3) errors.push('COMBO_LIMIT');
 for (const [amount, cell] of Object.entries(bundle.budgets)) if (cell.answer) {
  const row = cell.answer;
  if (![row.product.priceVnd, row.discountVnd, row.finalPriceVnd].every(Number.isSafeInteger) || row.discountVnd <= 0 ||
   row.finalPriceVnd !== row.product.priceVnd - row.discountVnd || row.finalPriceVnd > Number(amount)) errors.push('BUDGET_ARITHMETIC');
 }
 const checkPlace = row => {
  if (!district(row.district) || !Number.isFinite(row.lat) || !Number.isFinite(row.lng) ||
   !open(row.hours, now)?.openNow || Date.parse(row.checkedAt) > now || Date.parse(row.expiresAt) <= now) errors.push('PLACE_CLOSED_OR_UNVERIFIED');
 };
 for (const cell of Object.values(bundle.meals)) if (cell.answer) {
  const {primary, backup} = cell.answer;
  [primary, backup].forEach(checkPlace);
  if (primary.id === backup.id || !near(primary, backup) || Math.abs(cell.answer.distanceKm - distanceKm(primary, backup)) > 0.00001) errors.push('BACKUP_DISTANCE');
 }
 for (const row of bundle.tonight) {
  [row.food, row.coffee].forEach(checkPlace);
  if (!near(row.food, row.coffee) || !near(row.food, row.cinema) || !near(row.coffee, row.cinema) ||
   date(Date.parse(row.showtime)) !== date(now) || Date.parse(row.showtime) <= now ||
   Date.parse(row.coffeeAt) !== Date.parse(row.foodAt) + 50 * MINUTE ||
   Date.parse(row.showtime) <= Date.parse(row.foodAt) + 100 * MINUTE ||
   !staysOpen(row.food.hours, Date.parse(row.foodAt), Date.parse(row.foodAt) + 40 * MINUTE) ||
   !staysOpen(row.coffee.hours, Date.parse(row.coffeeAt), Date.parse(row.coffeeAt) + 30 * MINUTE) ||
   !row.shareText.includes('https://jayt43.com' + row.goPath)) errors.push('COMBO_ROUTE');
 }
 if (JSON.stringify(currentAssistant(bundle, options)) !== JSON.stringify(bundle)) errors.push('ASSISTANT_EXPIRED_OR_ACTION_HELD');
 return errors;
}
