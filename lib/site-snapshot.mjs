import {currentBasketOffer} from './basket-filler-and-groupbuy.mjs';
import {liveScheduleErrors} from './shopee-live-schedule.mjs';
import {sourceTime} from './data-window.mjs';
import {honestNudge} from './honest-nudge.mjs';
import {refreshBasketTable, BASKETS, PLATFORMS} from './coupon-basket-optimizer.mjs';
import {evaluateHours, validateHours} from './editorial-ledger-hours.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {cinemaFields, orderCinemaFilms} from './cinema-films.mjs';
import {vietnamDate, showtimeStartMs, CINEMA_DAY_CUTOFF_HOUR} from './metiz-showtimes.mjs';
import {validateCopy, honestyGate, currentLead, copyGate, copyDeadline, checkedLabel, newestCheck, currentHero} from './copy-gate.mjs';
import {templateBank, renderCopy, SHELF_STATES} from './copy-bank.mjs';
import {rollingJourney} from './sale-calendar.mjs';
import {currentAssistant, assistantErrors} from './assistant-and-combo-generator.mjs';
import assistantSchema from '../config/assistant-combos.schema.json' with {type: 'json'};
import {validDanangContext, currentDanangContext, contextPriority, recommendationOrder} from './danang-context-trigger.mjs';
import {packageSwipeDecks, swipeDeckErrors, refreshSwipeCoupons} from './swipe-deck-packager.mjs';
import {productDetailErrors, currentProductDetails} from './product-details.mjs';
import communityThreshold from '../config/community-threshold.json' with {type: 'json'};
import {trafficDay} from './traffic.mjs';
import {titleShortGate} from './title-shortener.mjs';
import {currentPlatformLeads} from './platform-lead-by-category.mjs';
import {themeComboErrors, eventDateErrors, voucherItemErrors} from './theme-combos.mjs';
import {listingOfferErrors, LISTING_TTL} from './listing-offers.mjs';
import {catalogSubType} from './catalog-hygiene-and-diversity.mjs';
import {DECISION_LABELS} from './decide.mjs';

export function shelfDiversityErrors(shelves, sources = new Map()) {
 const errors = [], seen = new Map(), types = new Map();
 for (const item of (shelves.find(shelf => shelf.id === 'deals')?.items ?? []).slice(0, 8)) {
  const type = catalogSubType(sources.get(item.id) ?? item);
  if (!type) continue;
  const ids = types.get(type) ?? [];
  ids.push(item.id); types.set(type, ids);
 }
 for (const [type, ids] of types) if (ids.length > 2) errors.push('DEAL_SUBTYPE_CAP:' + type + ':' + ids.join('|'));
 for (const shelf of shelves) {
  if (shelf.id === 'hero') continue;
  for (const item of shelf.items) {
   if (seen.has(item.id) && seen.get(item.id) !== shelf.id) errors.push('CROSS_SHELF_DUPLICATE:' + item.id + ':' + seen.get(item.id) + ':' + shelf.id);
   else seen.set(item.id, shelf.id);
  }
 }
 return errors;
}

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

// Source URLs are provenance metadata; customer actions still use the /go registry.
export function saleSlotValid(slot, now) {
 const hosts = {shopee: ['shopee.vn'], tiktokshop: ['tiktok.com', 'tiktokshop.com'], lazada: ['lazada.vn'], tiki: ['tiki.vn']};
 try {
  const url = new URL(slot.source_url), start = sourceTime(slot.start), end = sourceTime(slot.end), checked = sourceTime(slot.verified_at);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
   (hosts[slot.platform] ?? []).some(host => url.hostname === host || url.hostname.endsWith('.' + host)) &&
   copyGate(slot.label) && [slot.start, slot.end, slot.verified_at].every(value => typeof value === 'string' && value.includes('T')) &&
   Number.isFinite(start) && end > start && end > now && checked <= now && checked < end;
 } catch { return false; }
}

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
    else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errors.push(...schemaErrors(value[key], schema.additionalProperties, root, path + '.' + key));
  }
 }
 return errors;
}

export function expiringIds(shelves, {now = Date.now()} = {}) {
 const items = shelves.flatMap(shelf => shelf.items).filter(item =>
  sourceTime(item.expiresAt) > now && sourceTime(item.expires_at) > now && sourceTime(item.expires_at) <= now + 24 * 3600000);
 return [...new Set(items.sort((a, b) => sourceTime(a.expires_at) - sourceTime(b.expires_at)).map(item => item.id))].slice(0, 12);
}

export const SNAPSHOT_MAX_AGE_MS = 6 * 3600000;
// 07/12 TĐH: món có lần kiểm còn dưới 90 phút là đủ 72 giờ thì không vào snapshot. Cổng snapshot-gate chạy lại validateSnapshot
// lúc lên web (sau dựng 25-60 phút); món kiểm 71,6 giờ trước làm HONESTY_WINDOW trượt dù lúc dựng còn hạn (07/12 21:30).
export const SNAPSHOT_MIN_REMAINING_MS = 90 * 60000;

export function snapshotFreshness(snapshot, {now = Date.now(), maxAgeMs = SNAPSHOT_MAX_AGE_MS} = {}) {
 const generatedAt = sourceTime(snapshot?.generatedAt);
 if (!Number.isFinite(generatedAt)) return {fresh: false, code: 'SNAPSHOT_GENERATED_AT_INVALID', ageMs: null, maxAgeMs};
 if (generatedAt > now) return {fresh: false, code: 'SNAPSHOT_FROM_FUTURE', ageMs: generatedAt - now, maxAgeMs};
 const ageMs = now - generatedAt;
 if (Number.isFinite(maxAgeMs) && ageMs > maxAgeMs) return {fresh: false, code: 'SNAPSHOT_STALE', ageMs, maxAgeMs};
 return {fresh: true, code: 'FRESH', ageMs, maxAgeMs};
}

export function validateSnapshot(snapshot, schema, {now = Date.now(), links = [], allowFixtures = false, communityMinimum = communityThreshold.copies_24h, maxAgeMs = null} = {}) {
 const errors = schemaErrors(snapshot, schema);
 if (snapshot.community) for (const [code, value] of Object.entries(snapshot.community)) {
  if (!Number.isSafeInteger(communityMinimum) || communityMinimum < 1 ||
   value?.copies_24h < communityMinimum || value?.as_of !== snapshot.generatedAt ||
   !snapshot.shelves.some(s => s.id.startsWith('vouchers-') && s.items.some(item => item.code === code && item.status === 'AVAILABLE')))
   errors.push('COMMUNITY_GATE');
 }
 if (errors.length) return {status: 'FAIL', errors};
 if (snapshot.danangLiveContext && (!validDanangContext(snapshot.danangLiveContext, {now, allowFixtures}) ||
  sourceTime(snapshot.danangLiveContext.updatedAt) < sourceTime(snapshot.generatedAt) || !copyGate(snapshot.danangLiveContext.lead))) errors.push('DANANG_CONTEXT_INVALID');
 if (snapshot.assistantCombos) {
  const shape = schemaErrors(snapshot.assistantCombos, assistantSchema);
  errors.push(...shape);
  if (!shape.length) errors.push(...assistantErrors(snapshot.assistantCombos, {now, links, allowFixtures}));
 }
 errors.push(...eventDateErrors(snapshot.shelves), ...voucherItemErrors(snapshot.shelves));
 if (snapshot.themeCombos) errors.push(...themeComboErrors(snapshot.themeCombos, snapshot.shelves));
 if (snapshot.listingOffers) errors.push(...listingOfferErrors(snapshot.listingOffers));
 const freshness = snapshotFreshness(snapshot, {now, maxAgeMs});
 if (freshness.code === 'SNAPSHOT_GENERATED_AT_INVALID' || freshness.code === 'SNAPSHOT_FROM_FUTURE' || snapshot.fixtureOnly && !allowFixtures) errors.push('SNAPSHOT_CLOCK_OR_FIXTURE');
 else if (!freshness.fresh) errors.push('SNAPSHOT_STALE');
 if (snapshot.sourceWarnings !== undefined) {
  const seenWarnings = new Set();
  for (const warning of snapshot.sourceWarnings) {
   const observed = sourceTime(warning.observed_at);
   const key = `${warning.source_id}|${warning.status}|${warning.source}`;
   if (!Number.isFinite(observed) || observed > now || seenWarnings.has(key)) errors.push('SOURCE_WARNINGS_INVALID');
   seenWarnings.add(key);
  }
 }
 if ((snapshot.danangMenu ?? []).some(row => !(sourceTime(row.observed_at) <= now && sourceTime(row.expires_at) > now && sourceTime(row.expires_at) - sourceTime(row.observed_at) <= 35 * 86400000))) errors.push('DANANG_MENU_WINDOW');
 // 09/12 lịch Shopee Live: link phải là deep_link JayT của đúng phòng, giờ đọc không ở tương lai; hạn không kiểm ở đây (cổng chạy lại sau 25-60 phút).
 if (snapshot.liveSchedule) errors.push(...liveScheduleErrors(snapshot.liveSchedule, now, {window: false}));
 if ((snapshot.movieShowtimes ?? []).some(row => !(sourceTime(row.observed_at) <= now && now - sourceTime(row.observed_at) <= 24 * 3600000 && sourceTime(row.expires_at) > now))) errors.push('MOVIE_SHOWTIMES_WINDOW');
 if (snapshot.studio?.slots.some(slot => !saleSlotValid(slot, now))) errors.push('SALE_SLOT_EVIDENCE_INVALID');
 if (snapshot.platform_lead_by_category && JSON.stringify(snapshot.platform_lead_by_category) !==
  JSON.stringify(currentPlatformLeads(snapshot.platform_lead_by_category, {now}))) errors.push('PLATFORM_LEAD_HONESTY_WINDOW');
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
 if (snapshot.week_timeline) {
  const timeline = snapshot.week_timeline;
  for (let i = 0; i < timeline.length; i++) {
   const item = timeline[i];
   const at = sourceTime(item.at);
   if (!Number.isFinite(at) || at <= now || at > now + 7 * 86400000) errors.push('WEEK_TIMELINE_EXPIRED_OR_OUT_OF_BOUNDS');
   if (!item.source_ref || typeof item.source_ref !== 'string' || !item.source_ref.trim()) errors.push('WEEK_TIMELINE_SOURCE_REF_REQUIRED');
   if (!['sale', 'event', 'movie', 'payday'].includes(item.kind)) errors.push('WEEK_TIMELINE_KIND_INVALID');
   if (i > 0 && at < sourceTime(timeline[i - 1].at)) errors.push('WEEK_TIMELINE_SORT_ORDER');
  }
 }
 for (const field of ['basketFiller', 'groupBuyOffer']) for (const offer of Object.values(snapshot[field] ?? {})) {
  if (offer && (!currentBasketOffer(offer, {now, links, fixtureOnly: allowFixtures && snapshot.fixtureOnly}) ||
   offer.fillerCandidates?.some(candidate => !currentBasketOffer(candidate, {now, links, fixtureOnly: allowFixtures && snapshot.fixtureOnly})))) errors.push('BASKET_OFFER_INVALID');
 }
 if (snapshot.copy && !validateCopy(snapshot.copy, {snapshot, links, now})) {
  errors.push('COPY_OR_HONESTY_GATE');
  // Diagnosis only (the gate is unchanged): say which copy entry (tip or block lead) failed the honesty gate, so the cloud log names the line to fix at its source.
  try {
   const bad = [...(snapshot.copy.tips ?? []), ...Object.values(snapshot.copy.blockLeads ?? {})].filter(entry => { try { return !honestyGate(entry, {snapshot, links, now}); } catch { return true; } });
   console.error('COPY_GATE_FAILED ' + JSON.stringify(bad.slice(0, 3).map(entry => ({id: entry?.id, template: entry?.template, text: String(entry?.text ?? '').slice(0, 160), sources: (entry?.sources ?? []).slice(0, 2)}))) + (bad.length ? '' : ' (shape check: generatedAt/meta/blockLeads)'));
  } catch { /* diagnosis must never change the gate result */ }
 }
 if (snapshot.productDetails) errors.push(...productDetailErrors(snapshot, {links, now}));
 if (snapshot.swipeDecks) errors.push(...swipeDeckErrors(snapshot, {links, now}));
 if (snapshot.under50k) {
  const items = snapshot.shelves.filter(s => ['deals', 'books'].includes(s.id)).flatMap(s => s.items);
  if (snapshot.under50k.length > 0 && snapshot.under50k.length < 8 || new Set(snapshot.under50k).size !== snapshot.under50k.length ||
    snapshot.under50k.some(id => !items.some(item => item.id === id && item.priceVnd > 0 && item.priceVnd < 50000 && item.goPath && item.status === 'AVAILABLE')))
   errors.push('UNDER50_INVALID');
 }
 const shelfIds = JSON.stringify(snapshot.shelves.map(s => s.id));
 if (![Object.keys(SHELVES), contextShelfOrder(snapshot.assistantCombos?.recommendationOrder)]
  .some(order => JSON.stringify(order) === shelfIds)) errors.push('SHELF_ORDER_OR_MISSING');
 const ids = new Set();
 for (const shelf of snapshot.shelves) {
  if (shelf.status !== (shelf.items.length ? 'READY' : 'EMPTY')) errors.push('SHELF_STATUS');
  for (const [index, item] of shelf.items.entries()) {
   if (item.title_short !== undefined && !titleShortGate(item.title, item.title_short)) errors.push('TITLE_SHORT_GATE');
   const key = shelf.id + ':' + item.id;
   if (ids.has(key) || item.rank !== index + 1) errors.push('RANK_OR_DUPLICATE');
   ids.add(key);
   const observed = sourceTime(item.source.checkedAt), expiry = sourceTime(item.expiresAt);
   if (!(observed <= now && expiry > now && expiry > observed && expiry - observed <= 72 * 3600000)) errors.push('HONESTY_WINDOW');
   if (item.rating_avg !== undefined || item.review_count !== undefined) {
    const checked = sourceTime(item.ratingSource?.checkedAt);
    if (!(checked <= now && now - checked < 72 * 3600000) || item.ratingSource?.goPath !== item.goPath || !item.goPath) errors.push('RATING_SOURCE_INVALID');
   }
   if (['rating', 'rating_count', 'sold', 'freeship', 'meta_fetched_at', 'marketplaceEvidence'].some(key => item[key] !== undefined)) {
    const checked = sourceTime(item.meta_fetched_at);
    if (!(checked <= now && now - checked < 72 * 3600000) || !item.goPath ||
        item.rating !== item.rating_avg || item.rating_count !== item.review_count) errors.push('META_SOURCE_INVALID');
   }
   if (item.marketplaceEvidence !== undefined) {
    const proof = item.marketplaceEvidence;
    if (proof.productId !== item.id || proof.observedAt !== item.meta_fetched_at ||
        !/^https:\/\//.test(proof.sourceUrl) ||
        (!proof.rating && proof.sold === undefined) ||
        (proof.rating && (proof.rating.value !== item.rating_avg || proof.rating.max !== 5 || proof.rating.count !== item.review_count)) ||
        proof.sold !== item.sold) errors.push('MARKETPLACE_EVIDENCE_INVALID');
   }
   if (item.image !== null && !safeImage(item.image)) errors.push('IMAGE_INVALID');
   if (item.decision_label !== undefined && (!DECISION_LABELS.includes(item.decision_label) || !copyGate(item.decision_label) || item.decision?.label !== item.decision_label)) {
    errors.push('DECISION_LABEL_INVALID');
   }
   if (item.free_ship_label !== undefined && (item.free_ship_label !== 'Miễn phí ship' || !copyGate(item.free_ship_label))) {
    errors.push('FREE_SHIP_LABEL_INVALID');
   }
   if (item.priceIntegrityBadge !== undefined) {
    const audit = item.decision?.priceIntegrity;
    if (!audit?.eligible || !Number.isInteger(audit.observationDays) || audit.observationDays < 3 || audit.priceIntegrityBadge !== item.priceIntegrityBadge ||
     audit.code !== 'PRICE_INTEGRITY_CHECKED' || !(audit.minSalePrice30d > 0 && audit.medianSalePrice30d >= audit.minSalePrice30d) ||
     item.priceIntegrityBadge !== (item.priceVnd <= audit.minSalePrice30d ? 'Đúng giá đáy 30 ngày' :
      item.priceVnd < audit.medianSalePrice30d ? `Rẻ hơn trung bình tháng ${new Intl.NumberFormat('vi-VN').format(Math.floor(audit.medianSalePrice30d - item.priceVnd))}đ` : null))
      errors.push('PRICE_INTEGRITY_BADGE_INVALID');
   }
   if (item.category_price_band !== undefined || item.price_position !== undefined) {
    const band = item.category_price_band;
    if (!band || typeof band !== 'object' || typeof band.min !== 'number' || typeof band.max !== 'number' ||
     band.min >= band.max || !Number.isInteger(band.n) || band.n < 8 ||
     !(sourceTime(band.as_of) <= now) ||
     !['rẻ', 'vừa', 'đắt'].includes(item.price_position) ||
     !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0 ||
     item.price_position !== (item.priceVnd < band.min ? 'rẻ' : item.priceVnd > band.max ? 'đắt' : 'vừa')) {
     errors.push('CATEGORY_PRICE_BAND_INVALID');
    }
   }
   if (item.saving_vnd !== undefined && !(item.saving_vnd === null && item.list_over_history === true) &&
    (item.saving_vnd !== item.price_original - item.priceVnd || !(item.saving_vnd > 0))) errors.push('SAVING_VND_INVALID');
   if (item.list_over_history === true && (item.saving_vnd !== null || !(item.history_peak_vnd > 0) ||
    !(item.price_original > item.history_peak_vnd * 1.15) || item.history_drop_vnd !==
     (item.history_peak_vnd - item.priceVnd >= 10000 && (item.history_peak_vnd - item.priceVnd) / item.history_peak_vnd >= 0.05 ? item.history_peak_vnd - item.priceVnd : null))) errors.push('HISTORY_SAVING_INVALID');
   if ((item.sale_pct_declared !== undefined || item.deal_tier === 'B') && !(Number.isInteger(item.sale_pct_declared) && item.sale_pct_declared >= 10 && item.sale_pct_declared <= 50 && typeof item.sale_source === 'string' && item.sale_source)) errors.push('DECLARED_SALE_INVALID');
   if (item.deal_tier !== undefined && !['A', 'B'].includes(item.deal_tier)) errors.push('DEAL_TIER_INVALID');
   if (item.best_coupon !== undefined || item.price_after_coupon !== undefined || item.coupon_scope !== undefined) {
    if (!item.best_coupon || item.price_after_coupon === undefined || !item.coupon_scope) {
     errors.push('BEST_COUPON_INCOMPLETE');
    } else {
     if (!Number.isSafeInteger(item.price_after_coupon) || item.price_after_coupon <= 0 || item.price_after_coupon !== item.priceVnd - item.best_coupon.discount_vnd) {
      errors.push('PRICE_AFTER_COUPON_INVALID');
     }
     if (!['toàn sàn', 'một shop', 'ngành'].includes(item.coupon_scope)) {
      errors.push('COUPON_SCOPE_INVALID');
     }
     const voucherShelf = snapshot.shelves.find(s => s.id === 'vouchers-' + item.platform);
     const voucher = voucherShelf?.items.find(v => v.id === item.best_coupon.voucher_id && v.code === item.best_coupon.code && v.status === 'AVAILABLE');
     if (!voucher) {
      errors.push('BEST_COUPON_NOT_FOUND_IN_SNAPSHOT');
     } else {
      const exp = sourceTime(item.best_coupon.expires_at), vExp = sourceTime(voucher.expiresAt);
      if (!(exp > now && exp <= vExp && vExp > now)) errors.push('BEST_COUPON_EXPIRED');
      const checkedAt = sourceTime(item.best_coupon.source?.checkedAt);
      if (!(checkedAt <= now && now - checkedAt <= 24 * 3600000)) errors.push('BEST_COUPON_STALE');
      if (item.best_coupon.source?.goPath !== voucher.source.goPath) errors.push('BEST_COUPON_GOPATH_MISMATCH');
     }
    }
   }
   if (item.openingHours && (!validateHours(item.openingHours.schedule) ||
    !(sourceTime(item.openingHours.checkedAt) <= now && sourceTime(item.openingHours.expiresAt) > now))) errors.push('OPENING_HOURS_INVALID');
   if (item.nextShowtimes?.some(time => !(sourceTime(time) >= now && sourceTime(time) <= now + 86400000))) errors.push('SHOWTIME_INVALID');
   if (item.showtimes !== undefined && item.showtimes !== null) {
    const showObserved = sourceTime(item.observed_at ?? item.source?.checkedAt);
    if (!Array.isArray(item.showtimes) || !item.showtimes.length ||
     !(showObserved <= now && now - showObserved <= 24 * 3600000) ||
     typeof item.booking_url !== 'string' || !/^https:\/\/[^\s<>"'\\]+$/.test(item.booking_url))
     errors.push('CINEMA_SHOWTIMES_INVALID');
   }
   if (item.rating_age !== undefined) {
    const expected = cinemaFields(item, {now});
    if (item.next_showtime !== expected.next_showtime || item.spotlight !== expected.spotlight ||
     JSON.stringify(item.nextShowtimes) !== JSON.stringify(expected.nextShowtimes)) errors.push('CINEMA_PROJECTION_INVALID');
   }
   if (item.poster !== undefined && (!safeImage(item.poster) || !item.posterSource || item.image !== item.poster ||
    !(sourceTime(item.posterSource.checkedAt) <= now && sourceTime(item.posterSource.expiresAt) > now))) errors.push('POSTER_SOURCE_INVALID');
   if (item.ticket_price !== undefined && (!item.ticketPriceSource || item.priceVnd !== item.ticket_price ||
    !(sourceTime(item.ticketPriceSource.checkedAt) <= now && sourceTime(item.ticketPriceSource.expiresAt) > now))) errors.push('TICKET_SOURCE_INVALID');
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
 // The approved gate is authoritative even for an older published bundle.
 if (snapshot.community && (!Number.isSafeInteger(communityThreshold.copies_24h) || communityThreshold.copies_24h < 1 ||
  snapshot.fixtureOnly || trafficDay(sourceTime(snapshot.generatedAt)) !== trafficDay(now) ||
  now - sourceTime(snapshot.generatedAt) >= 3600000 || sourceTime(snapshot.generatedAt) > now)) {
  snapshot = {...snapshot}; delete snapshot.community;
 }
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
  rollingJourney([...events.values()], {now})} : {}),
  ...(snapshot.studio ? {studio: {...snapshot.studio, slots: snapshot.fixtureOnly ? [] :
   snapshot.studio.slots.filter(slot => saleSlotValid(slot, now))}} : {}),
  ...(snapshot.week_timeline ? {week_timeline: snapshot.fixtureOnly ? [] :
   snapshot.week_timeline.filter(item => sourceTime(item.at) > now)} : {}),
  shelves: snapshot.shelves.map(shelf => {
  let items = snapshot.fixtureOnly ? [] : shelf.items.filter(item => sourceTime(item.source.checkedAt) <= now && sourceTime(item.expiresAt) > now)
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
    if (dynamic.decision === null) delete visible.decision_label;
    // Offer deadline moves with read time: recompute hours left, drop sparkline points older than 30 days.
    delete visible.expiresInHours;
    const remaining = sourceTime(item.expires_at) - now;
    if (remaining > 0 && remaining <= 24 * 3600000) visible.expiresInHours = Math.ceil(remaining / 3600000);
    if (visible.sparkline) {
     visible.sparkline = visible.sparkline.filter(point => sourceTime(point.observed_at) >= now - 30 * 86400000);
     if (visible.sparkline.length < 7) delete visible.sparkline;
    }
    if (shelf.id === 'danang-cinemas' && (item.rating_age !== undefined || item.nextShowtimes)) {
     delete visible.next_showtime;
     dynamic = {...dynamic, ...cinemaFields(item, {now})};
    }
    if (shelf.id === 'danang-cinemas' && Array.isArray(visible.showtimes)) {
     const showObserved = sourceTime(visible.observed_at ?? visible.source?.checkedAt);
     const genMs = sourceTime(snapshot.generatedAt), baseDay = vietnamDate(genMs);
     if (!(showObserved <= now && now - showObserved <= 24 * 3600000) || !baseDay) {
      visible.showtimes = null;
     } else {
      const genHour = new Date(genMs + 7 * 3600000).getUTCHours();
      const remaining = visible.showtimes.filter(slot => {
       const hour = Number(String(slot?.time24h ?? '').slice(0, 2));
       const start = genHour < CINEMA_DAY_CUTOFF_HOUR && hour < CINEMA_DAY_CUTOFF_HOUR
        ? Date.parse(`${baseDay}T${slot.time24h}:00+07:00`) : showtimeStartMs(baseDay, slot?.time24h);
       return Number.isFinite(start) && start >= now;
      });
      visible.showtimes = remaining.length ? remaining : null;
     }
    }
    if (item.poster && !(sourceTime(item.posterSource?.expiresAt) > now)) {
     if (visible.image === item.poster) visible.image = null;
     delete visible.poster; delete visible.posterSource;
    }
    if (item.ticket_price !== undefined && !(sourceTime(item.ticketPriceSource?.expiresAt) > now)) {
     visible.priceVnd = null; delete visible.ticket_price; delete visible.ticketPriceSource;
    }
     if (!goPath || !(sourceTime(item.ratingSource?.checkedAt) <= now && now - sourceTime(item.ratingSource?.checkedAt) < 72 * 3600000)) {
      delete visible.rating_avg; delete visible.review_count; delete visible.ratingSource;
     }
     if (!goPath || !(sourceTime(item.meta_fetched_at) <= now && now - sourceTime(item.meta_fetched_at) < 72 * 3600000)) {
      for (const key of ['rating', 'rating_count', 'sold', 'freeship', 'meta_fetched_at', 'marketplaceEvidence']) delete visible[key];
      if (!shelf.id?.startsWith('vouchers-') && visible.freeshipHighlight !== true) delete visible.free_ship_label;
     }
     if (visible.best_coupon) {
      const voucherShelf = snapshot.shelves.find(s => s.id === 'vouchers-' + item.platform);
      const voucher = voucherShelf?.items.find(v => v.id === visible.best_coupon.voucher_id && v.code === visible.best_coupon.code && v.status === 'AVAILABLE');
      const exp = sourceTime(visible.best_coupon.expires_at);
      const vExp = voucher ? sourceTime(voucher.expiresAt) : 0;
      const checked = sourceTime(visible.best_coupon.source?.checkedAt);
      const vEntry = links.find(link => link.goPath === visible.best_coupon.source?.goPath);
      const vGoPath = vEntry && entertainmentAction(vEntry.destination_url, {links, now}).href || null;
      if (!voucher || !(exp > now) || !(vExp > now) || !(checked <= now && now - checked <= 24 * 3600000) || !vGoPath) {
       delete visible.best_coupon; delete visible.price_after_coupon; delete visible.coupon_scope;
      } else {
       visible.best_coupon = {...visible.best_coupon, source: {...visible.best_coupon.source, goPath: vGoPath}};
      }
     }
     return {...visible, ...dynamic, goPath, source: {...item.source, goPath}, status: goPath ? 'AVAILABLE' : 'NEEDS_AFFILIATE',
     statusReason: goPath ? 'AFFILIATE_CAPTURE_VERIFIED' : 'Chưa có link affiliate được xác minh'};
   }).filter(item => shelf.id === 'danang-cinemas' || !item.nextShowtimes || item.nextShowtimes.length);
  if (shelf.id === 'danang-cinemas') items = orderCinemaFilms(items);
  items = items.map((item, index) => ({...item, rank: index + 1}));
  // Retire the legacy warning in stored bundles, preserving any separate reason or action.
  const retiredWarning = /(?<![\p{L}\p{N}_])(?:giá\s+ở\s+kệ\s+này\s+đã\s+cũ|gia\s+o\s+ke\s+nay\s+da\s+cu)(?![\p{L}\p{N}_])[.!…]?/giu;
  const reason = typeof shelf.emptyReason === 'string' && retiredWarning.test(shelf.emptyReason.normalize('NFC'))
   ? shelf.emptyReason.normalize('NFC').replace(retiredWarning, SHELF_STATES.browse) : shelf.emptyReason;
  return {...shelf, items, status: items.length ? 'READY' : 'EMPTY',
   emptyReason: items.length ? null : reason ?? 'Dữ liệu đã hết hạn; đang chờ nguồn mới'};
 })};
 if (snapshot.under50k) {
  const items = current.shelves.filter(s => ['deals', 'books'].includes(s.id)).flatMap(s => s.items);
  const ids = snapshot.under50k.filter(id => items.some(item => item.id === id && item.priceVnd > 0 && item.priceVnd < 50000 && item.goPath));
  current.under50k = ids.length >= 8 ? ids : [];
 }
 if (snapshot.expiring) current.expiring = expiringIds(current.shelves, {now});
 for (const field of ['basketFiller', 'groupBuyOffer']) if (snapshot[field]) current[field] = Object.fromEntries(
  Object.entries(snapshot[field]).map(([id, offer]) => [id, snapshot.fixtureOnly ? null : currentBasketOffer(offer, {now, links})]));
 if (snapshot.bestCouponByBasket) current.bestCouponByBasket = refreshBasketTable(snapshot.bestCouponByBasket, current.shelves);
 if (snapshot.productDetails) current.productDetails = currentProductDetails(current, {links, now});
 if (snapshot.platform_lead_by_category) current.platform_lead_by_category = snapshot.fixtureOnly ? {} : currentPlatformLeads(snapshot.platform_lead_by_category, {now});
 if (snapshot.assistantCombos) current.assistantCombos = currentAssistant(snapshot.assistantCombos, {now, links});
 // A combo survives only while all three items are still on the live shelves with the same price and link.
 // Voucher -> item links survive only for items still on the live shelves that still carry that voucher as best_coupon.
 for (const shelf of current.shelves) if (shelf.id?.startsWith('vouchers-')) for (const voucher of shelf.items) if (voucher.applies_to) {
  const live = new Map(current.shelves.flatMap(s => s.items.map(item => [item.id, item])));
  const kept = voucher.applies_to.filter(id => live.get(id)?.best_coupon?.voucher_id === voucher.id);
  if (kept.length) { voucher.applies_to = kept; voucher.applies_count = Math.max(kept.length, Math.min(voucher.applies_count ?? 0, kept.length)); } else { delete voucher.applies_to; delete voucher.applies_count; }
 }
 // LISTING offers expire with their check time; an expired estimated coupon price falls back to the plain labelled list price.
 if (snapshot.listingOffers) current.listingOffers = snapshot.listingOffers.filter(o => now - sourceTime(o.checked_at) <= LISTING_TTL).map(o => {
  const live = o.best_coupon && sourceTime(o.best_coupon.expires_at) > now;
  if (live || !o.best_coupon) return o;
  const {best_coupon, price_after_coupon, price_after_coupon_estimated, coupon_scope, ...plain} = o; return plain;
 });
 if (snapshot.themeCombos) current.themeCombos = snapshot.themeCombos.filter(combo => !themeComboErrors([combo], current.shelves).length);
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
   ...(['morning', 'neutral'].some(context => snapshot.copy.hero === renderCopy('hero:' + context, 0, {}))
    ? {hero: currentHero(current, {now})} : {}),
   tips: snapshot.fixtureOnly ? [] : snapshot.copy.tips.filter(entry => honestyGate(entry, {snapshot: current, links, now})),
   blockLeads};
  // TL-01: use only the product-bound, still-current platform counters here.
  // Read-time derivation prevents an expired metric surviving as cached copy.
  const cards = {...current.copy.cards};
  for (const item of current.shelves.find(shelf => shelf.id === 'deals')?.items ?? []) {
   const proof = item.marketplaceEvidence, checked = sourceTime(proof?.observedAt);
   if (!cards[item.id] || item.status !== 'AVAILABLE' || proof?.productId !== item.id ||
    !/^https:\/\//.test(proof?.sourceUrl ?? '') || !(checked <= now && now - checked < 72 * 3600000)) continue;
   const nudge = honestNudge({observed_at: proof.observedAt,
    ...(item.sold === proof.sold ? {sold: item.sold} : {}),
    ...(item.rating_count === proof.rating?.count ? {rating_count: item.rating_count} : {})}, {now});
   if (nudge && copyGate(nudge.text)) cards[item.id] = {...cards[item.id], reason: nudge.text};
  }
  current.copy.cards = cards;
 }
 // V2-343: the check time label leaves as soon as the newest remaining check is more than 3 hours older than the snapshot.
 if (current.copy?.meta && !checkedLabel(current.generatedAt, newestCheck(current))) { const {meta, ...withoutMeta} = current.copy; current.copy = withoutMeta; }
 if (current.community) {
  const entries = Object.entries(current.community).filter(([code]) => current.shelves.some(s =>
   s.id.startsWith('vouchers-') && s.items.some(item => item.code === code && item.status === 'AVAILABLE')));
  if (entries.length) current.community = Object.fromEntries(entries);
  else delete current.community;
 }
 if (current.sourceWarnings) {
  const keptWarnings = current.sourceWarnings.filter(warning => {
   const observed = sourceTime(warning?.observed_at);
   return Number.isFinite(observed) && observed <= now;
  });
  if (keptWarnings.length) current.sourceWarnings = keptWarnings;
  else delete current.sourceWarnings;
 }
 return current;
}
