// lib/danang-open.mjs
const VN_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MIN = 1440;
const HOUR_MS = 3600 * 1000;
const OVERDUE_MS = 48 * HOUR_MS;

function toEpochMs(t) {
  if (t === null || typeof t === 'boolean') return Number.NaN;
  if (t instanceof Date) return t.getTime();
  if (typeof t === 'number') return Number.isFinite(t) ? t : Number.NaN;
  if (typeof t === 'string' && t.trim() !== '') return Date.parse(t);
  return Number.NaN;
}

function toMin(hhmm) {
  if (hhmm == null) return null;
  const raw = String(hhmm).trim().replace(':', '');
  if (!/^\d{1,4}$/.test(raw)) return null;
  const s = raw.padStart(4, '0');
  const h = Number(s.slice(0, 2));
  const m = Number(s.slice(2, 4));
  if (h === 24 && m === 0) return DAY_MIN;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function vnParts(t = Date.now()) {
  const ms = toEpochMs(t);
  if (Number.isNaN(ms)) {
    throw new RangeError('Mốc thời gian không hợp lệ');
  }
  const d = new Date(ms + VN_OFFSET_MS);
  return {
    ymd: d.toISOString().slice(0, 10),
    day: d.getUTCDay(),
    min: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

function prevYmd(ymd) {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function makeSpan(startMin, closeMin) {
  if (startMin === null || startMin === DAY_MIN) return null;
  if (closeMin === null) return { start: 0, len: DAY_MIN };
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

// ca -> {start, len} (phút); len 1440 = mở cả ngày
function spanFromPeriod(p) {
  if (!p || typeof p !== 'object' || !p.open || typeof p.open !== 'object') return null;
  const start = toMin(p.open.time);
  if (start === null) return null;
  if (!p.close) return { start: 0, len: DAY_MIN };
  const close = toMin(p.close.time);
  if (close === null) return null;
  return makeSpan(start, close);
}

// ngoai_le: [{ngay:'YYYY-MM-DD', dong:true} | {ngay, khoang:[{mo:'1600', dong:'2000'}]}]
function spansForDate(ymd, day, periods, ngoaiLe) {
  const ex = ngoaiLe.find((e) => e && typeof e === 'object' && e.ngay === ymd);
  if (ex) {
    if (ex.dong) return [];
    const khoang = Array.isArray(ex.khoang) ? ex.khoang : [];
    const spans = [];
    for (const k of khoang) {
      if (!k || typeof k !== 'object') continue;
      const start = toMin(k.mo);
      const close = toMin(k.dong);
      if (start === null || close === null) continue;
      const span = makeSpan(start, close);
      if (span) spans.push(span);
    }
    return spans;
  }

  if (isAlwaysOpen247(periods)) {
    return [{ start: 0, len: DAY_MIN }];
  }

  const spans = [];
  for (const p of periods) {
    if (!p || typeof p !== 'object' || !p.open || p.open.day !== day) continue;
    const span = spanFromPeriod(p);
    if (span) spans.push(span);
  }
  return spans;
}

export function isOpenAt(place, nowMsOrDate = Date.now()) {
  if (!place || typeof place !== 'object') return false;
  const ms = toEpochMs(nowMsOrDate);
  if (Number.isNaN(ms)) return false;

  const periods = Array.isArray(place.periods) ? place.periods : [];
  const ngoaiLe = Array.isArray(place.ngoai_le) ? place.ngoai_le : [];
  if (periods.length === 0 && ngoaiLe.length === 0) return false;

  const { ymd, day, min } = vnParts(ms);

  for (const s of spansForDate(ymd, day, periods, ngoaiLe)) {
    if (min >= s.start && min < s.start + s.len) return true;
  }
  // ca từ hôm qua kéo qua nửa đêm
  const yDay = (day + 6) % 7;
  for (const s of spansForDate(prevYmd(ymd), yDay, periods, ngoaiLe)) {
    if (s.start + s.len > DAY_MIN && min < s.start + s.len - DAY_MIN) return true;
  }
  return false;
}

function isOpenReport(r) {
  if (!r || typeof r !== 'object') return false;
  return r.xu_ly == null || String(r.xu_ly).trim() === '';
}

function reporterKey(r) {
  if (r.user_hash == null) return '__an_danh__';
  const s = String(r.user_hash).trim();
  return s === '' ? '__an_danh__' : s;
}

// reports: [{venue_id, user_hash, loai, ts, xu_ly}] của MỘT quán
export function trangThaiTuPhieu(reports) {
  if (!Array.isArray(reports) || reports.length === 0) return 'binh_thuong';
  const nguoi = new Set();
  for (const r of reports) {
    if (!isOpenReport(r)) continue;
    nguoi.add(reporterKey(r));
  }
  if (nguoi.size >= 2) return 'an';          // >= 2 phiếu từ 2 người khác nhau: ẩn ngay
  if (nguoi.size === 1) return 'hang_kiem';  // 1 người báo: kiểm trong 24 giờ
  return 'binh_thuong';
}

// bộ dò: phiếu chưa xử lý > 48 giờ (ngưỡng báo > 0)
export function phieuQuaHan(reports, now = Date.now()) {
  if (!Array.isArray(reports) || reports.length === 0) return [];
  const nowMs = toEpochMs(now);
  if (Number.isNaN(nowMs)) return [];
  return reports.filter((r) => {
    if (!isOpenReport(r)) return false;
    const tsMs = toEpochMs(r.ts);
    if (Number.isNaN(tsMs)) return false;
    return nowMs - tsMs > OVERDUE_MS;
  });
}
