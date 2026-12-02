// lib/danang-open-adapter.mjs
import { isOpenAt, vnParts } from './danang-open.mjs';

const VN_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MIN = 1440;
const MAX_DATE_MS = 8.64e15 - VN_OFFSET_MS;
const DEFAULT_CLOSING_SOON_MIN = 30;
const MAX_LOOKAHEAD_DAYS = 14;
const UNKNOWN_LABEL = 'Chưa rõ giờ mở cửa';
const DAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

function toEpochMs(t) {
  if (t === null || typeof t === 'boolean') return Number.NaN;
  let ms = Number.NaN;
  if (t instanceof Date) ms = t.getTime();
  else if (typeof t === 'number') ms = t;
  else if (typeof t === 'string' && t.trim() !== '') ms = Date.parse(t);
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_DATE_MS) return Number.NaN;
  return ms;
}

function toMin(hhmm) {
  if (hhmm == null) return null;
  const raw = String(hhmm).trim();
  let h;
  let m;
  if (/^\d{4}$/.test(raw)) {
    h = Number(raw.slice(0, 2));
    m = Number(raw.slice(2, 4));
  } else if (/^\d{1,2}:\d{2}$/.test(raw)) {
    const [hs, ms] = raw.split(':');
    h = Number(hs);
    m = Number(ms);
  } else {
    return null;
  }
  if (h === 24 && m === 0) return DAY_MIN;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function formatMin(min) {
  const norm = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function shiftYmd(ymd, deltaDays) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function makeSpan(startMin, closeMin) {
  if (startMin === null || startMin === DAY_MIN || closeMin === null) return null;
  let len = (closeMin - startMin + DAY_MIN) % DAY_MIN;
  if (len === 0) len = DAY_MIN;
  return { start: startMin, len };
}

function isAlwaysOpen247(periods) {
  if (periods.length !== 1) return false;
  const p = periods[0];
  if (!p || typeof p !== 'object' || !p.open || p.close) return false;
  return p.open.day === 0 && toMin(p.open.time) === 0;
}

function extractPlace(venue) {
  const rawPeriods = Array.isArray(venue.periods) ? venue.periods : [];
  let periods;
  if (isAlwaysOpen247(rawPeriods)) {
    periods = rawPeriods;
  } else {
    periods = rawPeriods.filter((p) => {
      if (!p || typeof p !== 'object') return false;
      if (!p.open || typeof p.open !== 'object') return false;
      if (!p.close || typeof p.close !== 'object') return false;
      if (!Number.isInteger(p.open.day) || p.open.day < 0 || p.open.day > 6) return false;
      return toMin(p.open.time) !== null && toMin(p.close.time) !== null;
    });
  }

  const rawNgoaiLe = Array.isArray(venue.ngoai_le) ? venue.ngoai_le : [];
  const ngoai_le = rawNgoaiLe.filter(
    (e) => e && typeof e === 'object' && typeof e.ngay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.ngay),
  );

  return { periods, ngoai_le };
}

function spansForDate(ymd, day, periods, ngoaiLe) {
  const ex = ngoaiLe.find((e) => e.ngay === ymd);
  if (ex) {
    if (ex.dong) return [];
    const khoang = Array.isArray(ex.khoang) ? ex.khoang : [];
    const spans = [];
    for (const k of khoang) {
      if (!k || typeof k !== 'object') continue;
      const span = makeSpan(toMin(k.mo), toMin(k.dong));
      if (span) spans.push(span);
    }
    return spans;
  }

  if (isAlwaysOpen247(periods)) {
    return [{ start: 0, len: DAY_MIN }];
  }

  const spans = [];
  for (const p of periods) {
    if (p.open.day !== day) continue;
    const span = makeSpan(toMin(p.open.time), toMin(p.close.time));
    if (span) spans.push(span);
  }
  return spans;
}

function findActiveClose(ymd, day, min, periods, ngoaiLe) {
  let activeEnd = -1;

  const yYmd = shiftYmd(ymd, -1);
  const yDay = (day + 6) % 7;
  for (const s of spansForDate(yYmd, yDay, periods, ngoaiLe)) {
    if (s.start + s.len > DAY_MIN) {
      const overflowEnd = s.start + s.len - DAY_MIN;
      if (min < overflowEnd && overflowEnd > activeEnd) {
        activeEnd = overflowEnd;
      }
    }
  }

  const todaySpans = spansForDate(ymd, day, periods, ngoaiLe);
  for (const s of todaySpans) {
    if (min >= s.start && min < s.start + s.len) {
      const end = s.start + s.len;
      if (end > activeEnd) activeEnd = end;
    }
  }

  if (activeEnd < 0) return null;

  let extended = true;
  while (extended) {
    extended = false;
    for (const s of todaySpans) {
      if (s.start <= activeEnd && s.start + s.len > activeEnd) {
        activeEnd = s.start + s.len;
        extended = true;
      }
    }
  }

  for (let offset = 1; offset <= 7; offset++) {
    const base = offset * DAY_MIN;
    if (activeEnd < base) break;
    const nextSpans = spansForDate(shiftYmd(ymd, offset), (day + offset) % 7, periods, ngoaiLe);
    let dayExtended = true;
    while (dayExtended) {
      dayExtended = false;
      for (const s of nextSpans) {
        const sStart = base + s.start;
        const sEnd = sStart + s.len;
        if (sStart <= activeEnd && sEnd > activeEnd) {
          activeEnd = sEnd;
          dayExtended = true;
        }
      }
    }
  }

  if (activeEnd >= 8 * DAY_MIN) {
    return { continuous247: true, closeOffsetMin: null };
  }
  return { continuous247: false, closeOffsetMin: activeEnd };
}

function findNextOpen(ymd, day, min, periods, ngoaiLe) {
  for (let offset = 0; offset <= MAX_LOOKAHEAD_DAYS; offset++) {
    const targetYmd = offset === 0 ? ymd : shiftYmd(ymd, offset);
    const targetDay = (day + offset) % 7;
    const spans = spansForDate(targetYmd, targetDay, periods, ngoaiLe);
    let earliest = null;
    for (const s of spans) {
      if (offset === 0 && s.start <= min) continue;
      if (earliest === null || s.start < earliest) {
        earliest = s.start;
      }
    }
    if (earliest !== null) {
      return { offset, day: targetDay, startMin: earliest };
    }
  }
  return null;
}

function formatClosedLabel(nextOpen) {
  if (!nextOpen) return 'Đóng cửa';
  const hhmm = formatMin(nextOpen.startMin);
  if (nextOpen.offset === 0) return `Đóng cửa · mở ${hhmm}`;
  if (nextOpen.offset === 1) return `Đóng cửa · mở ${hhmm} ngày mai`;
  return `Đóng cửa · mở ${hhmm} ${DAY_LABELS[nextOpen.day]}`;
}

function sanitizeFallbackLabel(label) {
  if (typeof label !== 'string') return UNKNOWN_LABEL;
  const cleaned = label.replace(/!+/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return UNKNOWN_LABEL;
  if (/hoa\s+hồng/i.test(cleaned)) return UNKNOWN_LABEL;
  return cleaned;
}

function hasScheduleForMoment(ymd, place, openNow) {
  if (place.periods.length > 0) return true;
  if (openNow) return true;
  return place.ngoai_le.some((e) => e.ngay === ymd);
}

export function annotateVenueOpenState(venue, nowMs = Date.now(), options = {}) {
  const safeVenue = venue && typeof venue === 'object' ? venue : {};
  const fallbackLabel = sanitizeFallbackLabel(safeVenue.open_label);
  const ms = toEpochMs(nowMs);
  if (Number.isNaN(ms)) {
    return {
      ...safeVenue,
      is_open: null,
      open_state: 'unknown',
      closing_soon: false,
      open_label: fallbackLabel,
    };
  }

  const closingSoonMin =
    options &&
    typeof options.closingSoonMinutes === 'number' &&
    Number.isFinite(options.closingSoonMinutes) &&
    options.closingSoonMinutes > 0
      ? options.closingSoonMinutes
      : DEFAULT_CLOSING_SOON_MIN;

  const place = extractPlace(safeVenue);
  const { ymd, day, min } = vnParts(ms);
  const openNow = isOpenAt(place, ms);

  if (!hasScheduleForMoment(ymd, place, openNow)) {
    return {
      ...safeVenue,
      is_open: null,
      open_state: 'unknown',
      closing_soon: false,
      open_label: fallbackLabel,
    };
  }

  if (openNow) {
    const active = findActiveClose(ymd, day, min, place.periods, place.ngoai_le);
    if (!active || active.continuous247) {
      return {
        ...safeVenue,
        is_open: true,
        open_state: 'open',
        closing_soon: false,
        open_label: 'Đang mở · 24/7',
      };
    }
    const remainingMin = active.closeOffsetMin - min;
    const closingSoon = remainingMin > 0 && remainingMin <= closingSoonMin;
    const hhmm = formatMin(active.closeOffsetMin);
    return {
      ...safeVenue,
      is_open: true,
      open_state: closingSoon ? 'closing_soon' : 'open',
      closing_soon: closingSoon,
      open_label: closingSoon ? `Sắp đóng · tới ${hhmm}` : `Đang mở · tới ${hhmm}`,
    };
  }

  const nextOpen = findNextOpen(ymd, day, min, place.periods, place.ngoai_le);
  return {
    ...safeVenue,
    is_open: false,
    open_state: 'closed',
    closing_soon: false,
    open_label: formatClosedLabel(nextOpen),
  };
}

export function annotateVenuesOpenState(venues, nowMs = Date.now(), options = {}) {
  if (!Array.isArray(venues) || venues.length === 0) return [];
  const result = [];
  for (const venue of venues) {
    if (!venue || typeof venue !== 'object') continue;
    result.push(annotateVenueOpenState(venue, nowMs, options));
  }
  return result;
}
