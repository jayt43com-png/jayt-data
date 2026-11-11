import {sourceTime} from './data-window.mjs';
import {refreshBasketTable, BASKETS, PLATFORMS} from './coupon-basket-optimizer.mjs';
import {evaluateHours, validateHours} from './editorial-ledger-hours.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {validateCopy, honestyGate, currentLead, copyGate, copyDeadline} from './copy-gate.mjs';
import {templateBank, renderCopy} from './copy-bank.mjs';
import {rollingJourney} from './sale-calendar.mjs';
import {currentAssistant, assistantErrors} from './assistant-and-combo-generator.mjs';
import assistantSchema from '../config/assistant-combos.schema.json' with {type: 'json'};
import {validDanangContext, currentDanangContext, contextPriority, recommendationOrder} from './danang-context-trigger.mjs';
import {packageSwipeDecks, swipeDeckErrors, refreshSwipeCoupons} from './swipe-deck-packager.mjs';

export const SHELVES = Object.freeze({
 deals: 'Deal đáng tiền', 'vouchers-shopee': 'Voucher Shopee', 'vouchers-tiktokshop': 'Voucher TikTok Shop',
 'vouchers-lazada': 'Voucher Lazada', 'vouchers-tiki': 'Voucher Tiki', 'vouchers-cellphones': 'Voucher CellphoneS',
 'danang-places': 'Địa điểm Đà Nẵng', 'danang-cinemas': 'Phim và rạp', 'danang-events': 'Sự kiện',
 'danang-coffee': 'Cà phê', books: 'Sách', countdown11: 'Lịch 11.11', 'quick-picks': 'Chọn nhanh', 'my-cabinet': 'Tủ của tôi'
});
export const safeGo = value => typeof value === 'string' && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(value);
// Consume assistant group priority in the existing shelf stream, including empty
// shelves and their own reasons. The renderer needs no new component or data join.
export function contextShelfOrder(order = []) {
 const groups = {tonight: ['danang-places', 'danang-coffee', 'danang-cinemas'],
  meals: ['danang-places', 'danang-coffee'], budgets: ['deals', 'quick-picks']};
 return order[0] === 'budgets' || !order.length ? Object.keys(SHELVES) :
  [...new Set([...order.flatMap(group => groups[group] ?? []), ...Object.keys(SHELVES)])];
}
// Migrate registry paths together with their snapshot references. Never claim
// legacy /go routes: those still belong to their existing handlers.
export const snapshotGoPath = value => typeof value === 'string' && /^\/go\/[A-Za-z0-9_-]+$/.test(value) && !safeGo(value) ?
 '/go/snapshot-' + value.slice('/go/'.length) : value;
export const snapshotRegistry = links => links.map(link => ({...link, goPath: snapshotGoPath(link.goPath)}));
export const safeImage = value => typeof value === 'string' && (/^\/(?!\/)[A-Za-z0-9_./-]+$/.test(value) ||
 /^https:\/\/[^\s<>"'\\]+$/.test(value) && (() => { try { const u = new URL(value); return !u.username && !u.password && !u.port; } catch { return false; } })());

// This small validator implements only the keywords used by our checked-in schema.
// Unknown keywords must be added here before extending the schema.
export function schemaErrors(value, schema, root = schema, path = '$') {
 if (schema.$ref) return schemaErrors(value, schema.$ref.split('/').slice(1).reduce((s, key) => s[key], root), root, path);
 if (schema.anyOf) return schema.anyOf.some(s => !schemaErrors(value, s, root, path).length) ? [] : [path + ':anyOf'];
 const errors = [], fail = key => errors.push(path + ':' + key);
 const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
 if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some(expected => expected === type || expected === 'integer' && Number.isSafeInteger(value))) return [path + ':type'];
 if (schema.const !== undefined && value !== schema.const) fail('const');
 if (schema.enum && !schema.enum.includes(value)) fail('enum');
 if (type === 'string') {
  if (schema.minLength && value.length < schema.minLength) fail('minLength');
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail('pattern');
  if (schema.format === 'date-time' && !Number.isFinite(sourceTime(value))) fail('date-time');
 }
 if (type === 'number' && (!Number.isFinite(value) || schema.minimum !== undefined && value < schema.minimum)) fail('minimum');
 if (type === 'number' && schema.maximum !== undefined && value > schema.maximum) fail('maximum');
 if (type === 'array') {
  if (schema.minItems && value.length < schema.minItems) fail('minItems');
  if (schema.maxItems !== undefined && value.length > schema.maxItems) fail('maxItems');
  value.forEach((v, i) => errors.push(...schemaErrors(v, schema.items, root, `${path}[${i}]`)));
 }
 if (type === 'object') {
  for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail('required:' + key);
  for (const key of Object.keys(value)) {
   if (schema.properties?.[key]) errors.push(...schemaErrors(value[key], schema.properties[key], root, path + '.' + key));
   else if (schema.additionalProperties === false) fail('additional:' + key);
  }
 }
 return errors;
}

export function validateSnapshot(snapshot, schema, {now = Date.now(), links = [], allowFixtures = false} = {}) {
 const errors = schemaErrors(snapshot, schema);
 if (errors.length) return {status: 'FAIL', errors};
 if (snapshot.danangLiveContext && (!validDanangContext(snapshot.danangLiveContext, {now, allowFixtures}) ||
  sourceTime(snapshot.danangLiveContext.updatedAt) < sourceTime(snapshot.generatedAt) || !copyGate(snapshot.danangLiveContext.lead))) errors.push('DANANG_CONTEXT_INVALID');
 if (snapshot.assistantCombos) {
  const shape = schemaErrors(snapshot.assistantCombos, assistantSchema);
  errors.push(...shape);
  if (!shape.length) errors.push(...assistantErrors(snapshot.assistantCombos, {now, links, allowFixtures}));
 }
 if (sourceTime(snapshot.generatedAt) > now || snapshot.fixtureOnly && !allowFixtures) errors.push('SNAPSHOT_CLOCK_OR_FIXTURE');
 if (snapshot.rolling14DayJourney) {
  const journey = snapshot.rolling14DayJourney, today = new Date(now + 7 * 3600000).toISOString().slice(0, 10);
  if ((!snapshot.fixtureOnly && journey.length !== 14) || journey.length > 14 || journey.some((day, index) => !copyGate(day.theme) || !copyGate(day.actionText) ||
   day.date < today || index > 0 && Date.parse(day.date) - Date.parse(journey[index - 1].date) !== 86400000 ||
   day.verified !== true && (day.verifiedExpiresAt != null || day.countdownSeconds != null) ||
   day.countdownSeconds != null && (!day.verified || !(sourceTime(day.verifiedExpiresAt) > now) ||
    !new Set([now, sourceTime(snapshot.generatedAt)].map(clock => Math.floor((sourceTime(day.verifiedExpiresAt) - clock) / 1000))).has(day.countdownSeconds) ||
    !journey.some(entry => entry.timeSlots?.some(slot => slot.eventId === day.targetEventId &&
     [slot.startsAt, slot.endsAt].includes(day.verifiedExpiresAt)))))) errors.push('SALE_JOURNEY_INVALID');
 }
 if (snapshot.copy && !validateCopy(snapshot.copy, {snapshot, links, now})) errors.push('COPY_OR_HONESTY_GATE');
 if (snapshot.swipeDecks) errors.push(...swipeDeckErrors(snapshot, {links, now}));
 const shelfIds = JSON.stringify(snapshot.shelves.map(s => s.id));
 if (![Object.keys(SHELVES), contextShelfOrder(snapshot.assistantCombos?.recommendationOrder)]
  .some(order => JSON.stringify(order) === shelfIds)) errors.push('SHELF_ORDER_OR_MISSING');
 const ids = new Set();
 for (const shelf of snapshot.shelves) {
  if (shelf.status !== (shelf.items.length ? 'READY' : 'EMPTY')) errors.push('SHELF_STATUS');
  for (const [index, item] of shelf.items.entries()) {
   const key = shelf.id + ':' + item.id;
   if (ids.has(key) || item.rank !== index + 1) errors.push('RANK_OR_DUPLICATE');
   ids.add(key);
   const observed = sourceTime(item.source.checkedAt), expiry = sourceTime(item.expiresAt);
   if (!(observed <= now && expiry > now && expiry > observed && expiry - observed <= 72 * 3600000)) errors.push('HONESTY_WINDOW');
   if (item.rating_avg !== undefined || item.review_count !== undefined) {
    const checked = sourceTime(item.ratingSource?.checkedAt);
    if (!(checked <= now && now - checked < 72 * 3600000) || item.ratingSource?.goPath !== item.goPath || !item.goPath) errors.push('RATING_SOURCE_INVALID');
   }
   if (item.image !== null && !safeImage(item.image)) errors.push('IMAGE_INVALID');
   if (item.priceIntegrityBadge !== undefined) {
    const audit = item.decision?.priceIntegrity;
    if (!audit?.eligible || !Number.isInteger(audit.observationDays) || audit.observationDays < 3 || audit.priceIntegrityBadge !== item.priceIntegrityBadge ||
     audit.code !== 'PRICE_INTEGRITY_CHECKED' || !(audit.minSalePrice30d > 0 && audit.medianSalePrice30d >= audit.minSalePrice30d) ||
     item.priceIntegrityBadge !== (item.priceVnd <= audit.minSalePrice30d ? 'Đúng giá đáy 30 ngày' :
      item.priceVnd < audit.medianSalePrice30d ? `Rẻ hơn trung bình tháng ${new Intl.NumberFormat('vi-VN').format(Math.floor(audit.medianSalePrice30d - item.priceVnd))}đ` : null))
     errors.push('PRICE_INTEGRITY_BADGE_INVALID');
   }
   if (item.openingHours && (!validateHours(item.openingHours.schedule) ||
    !(sourceTime(item.openingHours.checkedAt) <= now && sourceTime(item.openingHours.expiresAt) > now))) errors.push('OPENING_HOURS_INVALID');
   if (item.nextShowtimes?.some(time => !(sourceTime(time) > now && sourceTime(time) <= now + 86400000))) errors.push('SHOWTIME_INVALID');
   if (item.source.goPath !== item.goPath || (item.status === 'AVAILABLE') !== Boolean(item.goPath)) errors.push('ACTION_STATUS');
   if (item.goPath) {
    const matches = links.filter(link => link.goPath === item.goPath);
    if (!safeGo(item.goPath) || matches.length !== 1 ||
     !entertainmentAction(matches[0].destination_url, {links, now, fixtureOnly: allowFixtures && snapshot.fixtureOnly}).href) errors.push('AFFILIATE_UNVERIFIED');
   }
  }
 }
 if (snapshot.bestCouponByBasket) for (const amount of BASKETS) for (const platform of PLATFORMS) {
  const cell = snapshot.bestCouponByBasket[amount][platform];
  const entries = [{couponId: cell.couponId, discount_vnd: cell.discount_vnd}, ...cell.backupCoupons].filter(entry => entry.couponId);
  if (cell.couponId === null && cell.discount_vnd !== 0 || entries.some((entry, i) =>
   !Number.isSafeInteger(entry.discount_vnd) || entry.discount_vnd <= 0 || entry.discount_vnd > amount || i > 0 && entries[i - 1].discount_vnd < entry.discount_vnd) ||
   new Set(entries.map(entry => entry.couponId)).size !== entries.length ||
   cell.paymentPromo && (!Number.isSafeInteger(cell.paymentPromo.discount_vnd) || cell.paymentPromo.discount_vnd > amount - cell.discount_vnd)) errors.push('BASKET_AMOUNT_INVALID');
 }
 if (snapshot.bestCouponByBasket && JSON.stringify(snapshot.bestCouponByBasket) !== JSON.stringify(refreshBasketTable(snapshot.bestCouponByBasket, snapshot.shelves))) errors.push('BASKET_COUPON_UNAVAILABLE');
 return {status: errors.length ? 'FAIL' : 'PASS', errors};
}

// Strip expired facts and actions at read time; a stale bundle cannot revive them.
export function currentSnapshot(snapshot, {now = Date.now(), links = [], savedItemIds = []} = {}) {
 const events = new Map();
 // Slots belong to the accepted snapshot, not a newly inferred campaign.
 for (const day of snapshot.rolling14DayJourney ?? []) for (const slot of day.timeSlots ?? [])
  if (!events.has(slot.eventId)) events.set(slot.eventId, {id: slot.eventId, platform: slot.platform,
   title: day.theme, theme: day.theme, status: 'verified', verifiedAt: snapshot.generatedAt,
   start: slot.startsAt, end: slot.endsAt});
 for (const day of snapshot.rolling14DayJourney ?? []) for (const range of day.dateRanges ?? [])
  if (!events.has(range.eventId)) events.set(range.eventId, {id: range.eventId, platform: range.platform,
   title: range.title, status: 'verified', verifiedAt: snapshot.generatedAt, datePrecision: 'day',
   start: range.startsOn + 'T00:00:00+07:00', end: new Date(sourceTime(range.endsOn + 'T00:00:00+07:00') + 86400000).toISOString()});
 const current = {...snapshot, ...(snapshot.rolling14DayJourney ? {rolling14DayJourney: snapshot.fixtureOnly ? [] :
  rollingJourney([...events.values()], {now})} : {}), shelves: snapshot.shelves.map(shelf => {
  const items = snapshot.fixtureOnly ? [] : shelf.items.filter(item => sourceTime(item.source.checkedAt) <= now && sourceTime(item.expiresAt) > now)
   .map(item => {
    const entry = links.find(link => link.goPath === item.goPath);
    const goPath = entry && entertainmentAction(entry.destination_url, {links, now}).href || null;
    let dynamic = {};
    if (item.openingHours) {
     const valid = sourceTime(item.openingHours.checkedAt) <= now && sourceTime(item.openingHours.expiresAt) > now && validateHours(item.openingHours.schedule);
     const hours = valid ? evaluateHours(item.openingHours.schedule, now) : null;
     dynamic = {isOpenNow: hours?.openNow ?? null, closesAtLabel: hours?.closeAt ? new Intl.DateTimeFormat('vi-VN',
      {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(hours.closeAt)) : null};
    }
    if (item.nextShowtimes) dynamic.nextShowtimes = item.nextShowtimes.filter(time => sourceTime(time) > now && sourceTime(time) <= now + 86400000 &&
     new Date(sourceTime(time) + 7 * 3600000).toISOString().slice(0, 10) === new Date(now + 7 * 3600000).toISOString().slice(0, 10));
    if (item.decision?.code === 'WAIT_FOR_SALE' && !(sourceTime(item.decision.waitForSale?.verifiedExpiresAt) > now))
     dynamic.decision = null;
    const visible = {...item};
     if (!goPath || !(sourceTime(item.ratingSource?.checkedAt) <= now && now - sourceTime(item.ratingSource?.checkedAt) < 72 * 3600000)) {
      delete visible.rating_avg; delete visible.review_count; delete visible.ratingSource;
     }
     return {...visible, ...dynamic, goPath, source: {...item.source, goPath}, status: goPath ? 'AVAILABLE' : 'NEEDS_AFFILIATE',
     statusReason: goPath ? 'AFFILIATE_CAPTURE_VERIFIED' : 'Chưa có link affiliate được xác minh'};
   }).filter(item => !item.nextShowtimes || item.nextShowtimes.length).map((item, index) => ({...item, rank: index + 1}));
  return {...shelf, items, status: items.length ? 'READY' : 'EMPTY',
   emptyReason: items.length ? null : shelf.emptyReason ?? 'Dữ liệu đã hết hạn; đang chờ nguồn mới'};
 })};
 if (snapshot.bestCouponByBasket) current.bestCouponByBasket = refreshBasketTable(snapshot.bestCouponByBasket, current.shelves);
 if (snapshot.danangLiveContext) {
  current.danangLiveContext = currentDanangContext(snapshot.danangLiveContext, {now});
  for (const shelf of current.shelves) {
   for (const item of shelf.items) Object.assign(item, contextPriority({...item,
    indoor: item.contextTag === 'rain', airConditioned: item.contextTag === 'hot',
    kind: {'danang-places': 'restaurant', 'danang-coffee': 'cafe'}[shelf.id],
    showtime: item.nextShowtimes?.[0]}, current.danangLiveContext, {savedItemIds}));
   shelf.items.sort((a, b) => b.contextScore - a.contextScore);
   shelf.items.forEach((item, index) => { item.rank = index + 1; });
  }
 }
 if (snapshot.assistantCombos) current.assistantCombos = currentAssistant(snapshot.assistantCombos,
  {now, links, context: current.danangLiveContext, savedItemIds});
 const order = contextShelfOrder(current.assistantCombos?.recommendationOrder ??
  (current.danangLiveContext ? recommendationOrder(current.danangLiveContext) : []));
 current.shelves.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
 if (snapshot.swipeDecks) {
  refreshSwipeCoupons(current, {now, links});
  current.swipeDecks = packageSwipeDecks(current, {now, links});
 }
 if (snapshot.copy) {
  const blockLeads = {};
  if (!snapshot.fixtureOnly && snapshot.copy.blockLeads) {
   const live = current.danangLiveContext;
   const calendarTags = live && validDanangContext(live, {now, allowFixtures: current.fixtureOnly})
    ? ['friday', 'payday'].filter(tag => live.tags.includes(tag)) : [];
   for (const shelf of current.shelves) {
    const old = snapshot.copy.blockLeads[shelf.id];
    let lead = old ? currentLead(old, {snapshot: current, links, now}) : null;
    if (calendarTags.length && (!lead || lead.template === 'lead:neutral' || !calendarTags.includes(lead.template.slice(5)))) {
     let relevant = null;
     for (const tag of calendarTags) {
      relevant = shelf.items.find(item => item.contextTag === tag &&
       item.status === 'AVAILABLE' && item.goPath &&
       sourceTime(item.source?.checkedAt) <= sourceTime(snapshot.generatedAt) &&
       sourceTime(item.expiresAt) > now);
      if (relevant) break;
     }
     if (relevant) {
      const template = 'lead:' + relevant.contextTag;
      const bank = templateBank(template);
      const choice = old?.variant;
      const variant = Number.isInteger(choice) && choice >= 0 && choice < bank?.length ? choice : 0;
      const values = {block: shelf.title};
      const text = renderCopy(template, variant, values);
      const deadline = copyDeadline(template, sourceTime(snapshot.generatedAt));
      const end = Math.min(deadline, sourceTime(live.expiresAt), sourceTime(relevant.expiresAt));
      if (text && end > now) {
       const candidate = {id: 'lead:' + shelf.id, template, variant, values, text,
        sources: [{shelfId: shelf.id, itemId: relevant.id, ...relevant.source}],
        checkedAt: new Date(sourceTime(relevant.source.checkedAt)).toISOString(),
        expiresAt: new Date(end).toISOString()};
       if (honestyGate(candidate, {snapshot: current, links, now})) lead = candidate;
      }
     }
    }
    if (lead) blockLeads[shelf.id] = lead;
   }
  }
  current.copy = {...snapshot.copy,
   tips: snapshot.fixtureOnly ? [] : snapshot.copy.tips.filter(entry => honestyGate(entry, {snapshot: current, links, now})),
   blockLeads};
 }
 return current;
}
