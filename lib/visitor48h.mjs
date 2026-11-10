import {sourceTime} from './data-window.mjs';
import {evaluateHours} from './editorial-ledger-hours.mjs';
import {distanceKm} from './assistant-and-combo-generator.mjs';

const HOUR = 3600000;
const OFFSET = 7 * HOUR;

export const SLOTS = Object.freeze([
 {id: 'sang', label: 'Sáng', startHour: 6, endHour: 10, targetHour: 8, timeRange: '07:00 - 09:30', kinds: ['restaurant', 'cafe']},
 {id: 'trua', label: 'Trưa', startHour: 11, endHour: 14, targetHour: 12, timeRange: '11:30 - 13:30', kinds: ['restaurant', 'cafe']},
 {id: 'chieu', label: 'Chiều', startHour: 14, endHour: 18, targetHour: 15, timeRange: '14:30 - 17:00', kinds: ['cafe', 'event', 'cinema']},
 {id: 'toi', label: 'Tối', startHour: 18, endHour: 23, targetHour: 19, timeRange: '18:30 - 21:30', kinds: ['restaurant', 'cinema', 'event', 'cafe']}
]);

export function localDate(timestamp) {
 if (!Number.isFinite(timestamp)) return null;
 return new Date(timestamp + OFFSET).toISOString().slice(0, 10);
}

export function addDays(dateStr, n) {
 const ts = Date.parse(`${dateStr}T12:00:00+07:00`);
 if (!Number.isFinite(ts)) return null;
 return localDate(ts + n * 86400000);
}

export function isTicketOrTransport(item) {
 if (!item || typeof item !== 'object') return false;
 const text = `${item.id ?? ''} ${item.title ?? ''} ${item.name ?? ''} ${item.terms ?? ''} ${item.category ?? ''} ${item.bucket ?? ''} ${item.shelf ?? ''}`.toLowerCase();
 if (item.bucket === 'tickets' || item.category === 'tickets' || item.type === 'ticket') return true;
 if (/v2-282/i.test(item.id ?? '') || /v2-282/i.test(item.tag ?? '') || /v2-282/i.test(item.shelfId ?? '')) return true;
 if (/vé\s*(xe|tham quan|vào cổng|tàu|máy bay|tour)/i.test(text)) return true;
 if (/ticket/i.test(text) && /transport|sightseeing|xe|tour/i.test(text)) return true;
 return false;
}

function parseClock(text) {
 if (typeof text !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) return NaN;
 return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
}

export function isIntervalsOpen(intervals, timestamp) {
 if (!Array.isArray(intervals) || !intervals.length) return false;
 const local = new Date(timestamp + OFFSET);
 const day = local.getUTCDay();
 const minuteOfDay = local.getUTCHours() * 60 + local.getUTCMinutes();
 for (const interval of intervals) {
  if (!Array.isArray(interval?.days) || !interval.days.includes(day)) continue;
  const startMin = parseClock(interval.open);
  const endMin = parseClock(interval.close);
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin)) continue;
  if (interval.closes_next_day) {
   if (minuteOfDay >= startMin || minuteOfDay < endMin) return true;
  } else {
   if (minuteOfDay >= startMin && minuteOfDay < endMin) return true;
  }
 }
 return false;
}

export function isPlaceOpenAt(item, timestamp) {
 const schedule = item.openingHours?.schedule ?? item.schedule ?? item.hours;
 if (!schedule) return true;
 try {
  if (schedule.week && typeof schedule.week === 'object') {
   const evalResult = evaluateHours(schedule, timestamp);
   return Boolean(evalResult?.openNow);
  }
  if (Array.isArray(schedule.intervals)) {
   return isIntervalsOpen(schedule.intervals, timestamp);
  }
 } catch {
  return false;
 }
 return true;
}

function extractItemsFromShelf(shelf, defaultKind) {
 if (!shelf || !Array.isArray(shelf.items)) return [];
 return shelf.items.map(item => ({
  ...item,
  kind: item.kind ?? defaultKind,
  shelfId: shelf.id
 }));
}

function extractItemsFromSnapshot(snapshot) {
 const items = [];
 const shelves = snapshot?.shelves ?? [];
 for (const shelf of shelves) {
  if (shelf.id === 'danang-places') items.push(...extractItemsFromShelf(shelf, 'restaurant'));
  else if (shelf.id === 'danang-coffee') items.push(...extractItemsFromShelf(shelf, 'cafe'));
  else if (shelf.id === 'danang-cinemas') items.push(...extractItemsFromShelf(shelf, 'cinema'));
  else if (shelf.id === 'danang-events') items.push(...extractItemsFromShelf(shelf, 'event'));
 }
 if (Array.isArray(snapshot?.places)) {
  for (const place of snapshot.places) {
   items.push({
    ...place,
    kind: place.kind ?? 'restaurant',
    source_ref: place.source_ref ?? place.source_url ?? place.id
   });
  }
 }
 if (Array.isArray(snapshot?.danang?.places)) {
  for (const place of snapshot.danang.places) {
   items.push({
    ...place,
    kind: place.kind ?? 'restaurant',
    source_ref: place.source_ref ?? place.source_url ?? place.id
   });
  }
 }
 if (Array.isArray(snapshot?.entertainment?.films)) {
  for (const film of snapshot.entertainment.films) {
   items.push({
    ...film,
    kind: 'cinema',
    title: film.title ?? film.movie,
    source_ref: film.source_ref ?? film.booking_url ?? film.source_url ?? film.id
   });
  }
 }
 if (Array.isArray(snapshot?.entertainment?.events)) {
  for (const event of snapshot.entertainment.events) {
   items.push({
    ...event,
    kind: 'event',
    source_ref: event.source_ref ?? event.source_url ?? event.id
   });
  }
 }
 return items;
}

function normalizeCandidate(raw) {
 if (!raw || typeof raw !== 'object' || isTicketOrTransport(raw)) return null;

 const sourceRef = raw.source_ref ?? raw.source?.goPath ?? raw.goPath ?? raw.source?.label ?? raw.source_url ?? raw.sourceUrl ?? raw.booking_url;
 if (!sourceRef || typeof sourceRef !== 'string' || !sourceRef.trim()) return null;

 const price = raw.priceVnd ?? raw.price_vnd ?? raw.price;
 if (price === undefined || price === null || !Number.isSafeInteger(price) || price < 0) {
  return null;
 }

 const title = (raw.title ?? raw.name ?? raw.movie ?? '').trim();
 if (!title) return null;

 const id = String(raw.id ?? raw.venueId ?? raw.venue_id ?? title);
 const district = raw.district ?? (raw.venue?.district) ?? null;
 const lat = Number.isFinite(raw.lat) ? raw.lat : (Number.isFinite(raw.venue?.lat) ? raw.venue.lat : null);
 const lng = Number.isFinite(raw.lng) ? raw.lng : (Number.isFinite(raw.venue?.lng) ? raw.venue.lng : null);

 let directions = raw.directions ?? null;
 if (!directions && Number.isFinite(lat) && Number.isFinite(lng)) {
  directions = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
 } else if (!directions) {
  directions = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(title + ', Da Nang')}`;
 }

 const openingHours = raw.openingHours ?? raw.schedule ?? raw.hours ?? null;
 const showtimes = raw.showtimes ?? raw.nextShowtimes ?? (raw.showtime ? [raw.showtime] : null);
 const eventDate = raw.eventDate ?? raw.date ?? (raw.starts_at ? localDate(sourceTime(raw.starts_at)) : null);

 return {
  id,
  title,
  kind: raw.kind ?? 'restaurant',
  district,
  lat,
  lng,
  directions,
  priceVnd: price,
  costNote: 'ước tính',
  estimatedCostLabel: 'ước tính',
  source_ref: sourceRef.trim(),
  goPath: raw.goPath ?? (raw.source?.goPath ?? null),
  openingHours,
  showtimes: Array.isArray(showtimes) ? showtimes : null,
  eventDate,
  starts_at: raw.starts_at ?? null,
  ends_at: raw.ends_at ?? null,
  raw
 };
}

function matchesFilmSlot(candidate, date, slot) {
 if (!candidate.showtimes || !candidate.showtimes.length) return null;
 for (const st of candidate.showtimes) {
  const ts = sourceTime(st);
  if (!Number.isFinite(ts)) continue;
  const d = localDate(ts);
  if (d !== date) continue;
  const local = new Date(ts + OFFSET);
  const hour = local.getUTCHours();
  if (hour >= slot.startHour && hour < slot.endHour) {
   return st;
  }
 }
 return null;
}

function matchesEventSlot(candidate, date, slot) {
 if (candidate.eventDate) {
  return candidate.eventDate === date;
 }
 if (candidate.starts_at) {
  const startTs = sourceTime(candidate.starts_at);
  const endTs = candidate.ends_at ? sourceTime(candidate.ends_at) : startTs;
  const startDate = localDate(startTs);
  const endDate = localDate(endTs);
  if (startDate && endDate && date >= startDate && date <= endDate) {
   return true;
  }
 }
 return false;
}

function isNearOrSameDistrict(a, b) {
 if (!a || !b) return true;
 if (a.district && b.district && a.district === b.district) return true;
 if (Number.isFinite(a.lat) && Number.isFinite(a.lng) && Number.isFinite(b.lat) && Number.isFinite(b.lng)) {
  return distanceKm(a, b) <= 3;
 }
 return true;
}

function buildSlotItinerary(slot, date, candidates, usedItemIds) {
 const slotTimestamp = Date.parse(`${date}T${String(slot.targetHour).padStart(2, '0')}:00:00+07:00`);

 const available = candidates.filter(item => {
  if (usedItemIds.has(item.id)) return false;
  if (item.kind === 'restaurant' || item.kind === 'cafe') {
   return isPlaceOpenAt(item, slotTimestamp);
  }
  if (item.kind === 'cinema') {
   return Boolean(matchesFilmSlot(item, date, slot));
  }
  if (item.kind === 'event') {
   return matchesEventSlot(item, date, slot);
  }
  return true;
 });

 if (!available.length) return null;

 let picked = [];

 if (slot.id === 'sang') {
  const food = available.find(it => it.kind === 'restaurant' && it.priceVnd > 0);
  if (food) {
   picked.push(food);
   const cafe = available.find(it => it.id !== food.id && it.kind === 'cafe' && it.priceVnd > 0 && isNearOrSameDistrict(food, it));
   if (cafe) picked.push(cafe);
  } else {
   const cafe = available.find(it => it.kind === 'cafe' && it.priceVnd > 0);
   if (cafe) picked.push(cafe);
  }
 } else if (slot.id === 'trua') {
  const food = available.find(it => it.kind === 'restaurant' && it.priceVnd > 0);
  if (food) {
   picked.push(food);
   const cafe = available.find(it => it.id !== food.id && it.kind === 'cafe' && it.priceVnd > 0 && isNearOrSameDistrict(food, it));
   if (cafe) picked.push(cafe);
  } else {
   const cafe = available.find(it => it.kind === 'cafe' && it.priceVnd > 0);
   if (cafe) picked.push(cafe);
  }
 } else if (slot.id === 'chieu') {
  const cafe = available.find(it => it.kind === 'cafe' && it.priceVnd > 0);
  const event = available.find(it => it.kind === 'event');
  if (cafe) {
   picked.push(cafe);
   if (event && isNearOrSameDistrict(cafe, event)) picked.push(event);
  } else if (event) {
   picked.push(event);
  } else {
   const cinema = available.find(it => it.kind === 'cinema');
   if (cinema) picked.push(cinema);
  }
 } else if (slot.id === 'toi') {
  const food = available.find(it => it.kind === 'restaurant' && it.priceVnd > 0);
  if (food) {
   picked.push(food);
   const show = available.find(it => (it.kind === 'cinema' || it.kind === 'event') && isNearOrSameDistrict(food, it));
   if (show) picked.push(show);
   else {
    const cafe = available.find(it => it.id !== food.id && it.kind === 'cafe' && it.priceVnd > 0 && isNearOrSameDistrict(food, it));
    if (cafe) picked.push(cafe);
   }
  } else {
   const show = available.find(it => it.kind === 'cinema' || it.kind === 'event');
   if (show) picked.push(show);
  }
 }

 if (!picked.length) return null;

 for (const item of picked) {
  usedItemIds.add(item.id);
 }

 const slotCost = picked.reduce((sum, it) => sum + (it.priceVnd || 0), 0);
 const primaryDistrict = picked.find(it => it.district)?.district ?? null;

 return {
  slot: slot.id,
  label: slot.label,
  timeRange: slot.timeRange,
  district: primaryDistrict,
  estimatedCostVnd: slotCost,
  estimatedCostLabel: 'ước tính',
  costNote: 'ước tính',
  items: picked.map(it => {
   const matchedShowtime = it.kind === 'cinema' ? matchesFilmSlot(it, date, slot) : null;
   return {
    id: it.id,
    title: it.title,
    kind: it.kind,
    priceVnd: it.priceVnd,
    estimatedCostLabel: 'ước tính',
    costNote: 'ước tính',
    source_ref: it.source_ref,
    directions: it.directions,
    district: it.district,
    goPath: it.goPath,
    ...(matchedShowtime ? {showtime: matchedShowtime} : {}),
    ...(it.eventDate ? {eventDate: it.eventDate} : {})
   };
  })
 };
}

export function visitor48h(dayStartInput, snapshotInput = {}, options = {}) {
 let dayStart = dayStartInput;
 let snapshot = snapshotInput;

 if (dayStart && typeof dayStart === 'object' && !dayStart.dayStart && (dayStart.shelves || dayStart.places)) {
  snapshot = dayStart;
  dayStart = options.dayStart ?? options.now ?? Date.now();
 } else if (dayStart && typeof dayStart === 'object' && dayStart.dayStart) {
  const opts = dayStart;
  dayStart = opts.dayStart;
  snapshot = opts.snapshot ?? snapshot;
 }

 const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();

 let date1 = null;
 if (typeof dayStart === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dayStart)) {
  date1 = dayStart.slice(0, 10);
 } else if (typeof dayStart === 'number' && Number.isFinite(dayStart)) {
  date1 = localDate(dayStart);
 } else if (dayStart instanceof Date && !isNaN(dayStart)) {
  date1 = localDate(dayStart.getTime());
 } else {
  date1 = localDate(now);
 }

 const date2 = addDays(date1, 1);
 const rawItems = extractItemsFromSnapshot(snapshot);
 const candidates = rawItems.map(normalizeCandidate).filter(Boolean);

 const usedItemIds = new Set();
 const days = [];

 for (const [dayIndex, date] of [date1, date2].entries()) {
  const dayNumber = dayIndex + 1;
  const filledSlots = [];

  for (const slot of SLOTS) {
   const slotResult = buildSlotItinerary(slot, date, candidates, usedItemIds);
   if (slotResult && Array.isArray(slotResult.items) && slotResult.items.length > 0) {
    filledSlots.push(slotResult);
   }
  }

  const dayCost = filledSlots.reduce((sum, s) => sum + s.estimatedCostVnd, 0);

  days.push({
   date,
   dayNumber,
   slotsFilled: filledSlots.length,
   estimatedCostVnd: dayCost,
   estimatedCostLabel: 'ước tính',
   costNote: 'ước tính',
   slots: filledSlots
  });
 }

 const totalSlotsFilled = days[0].slots.length + days[1].slots.length;
 const totalCost = days[0].estimatedCostVnd + days[1].estimatedCostVnd;

 return {
  schema: 'jayt-visitor-48h-v1',
  generatedAt: new Date(now).toISOString(),
  dayStart: date1,
  timeZone: 'Asia/Ho_Chi_Minh',
  totalSlotsPossible: 8,
  totalSlotsFilled,
  estimatedCostVnd: totalCost,
  estimatedCostLabel: 'ước tính',
  costNote: 'ước tính',
  days
 };
}

export default visitor48h;
