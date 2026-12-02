export const BASKET_DEFAULT = 300000;
export const MISSED_RUNS_DEAD = 2;

const H = 3600000;

const finiteOr = (value, fallback) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const clamp01 = (x) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x));
};

const norm = (x, lo, hi) => {
  if (
    typeof x !== 'number' ||
    typeof lo !== 'number' ||
    typeof hi !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(lo) ||
    !Number.isFinite(hi) ||
    hi <= lo
  ) {
    return 0;
  }
  return clamp01((x - lo) / (hi - lo));
};

const money = (n) => {
  const safe = typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
};

function toMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

function isReportedDead(c) {
  if (!c || typeof c !== 'object') return true;
  if (c.expired === true || c.dead === true) return true;
  const missedRuns = finiteOr(c.missed_runs ?? c.missedRuns, 0);
  return missedRuns >= MISSED_RUNS_DEAD;
}

export function giaTriQuyTien(c, basket = BASKET_DEFAULT) {
  if (!c || typeof c !== 'object') return 0;
  const safeBasket =
    basket == null ? BASKET_DEFAULT : Math.max(0, finiteOr(basket, 0));

  if (c.type === 'fixed') {
    return Math.max(0, finiteOr(c.value, 0));
  }
  if (c.type === 'percent') {
    const percent = Math.min(100, Math.max(0, finiteOr(c.percent, 0)));
    const raw = (percent / 100) * safeBasket;
    const cap = finiteOr(c.cap, 0);
    return Math.max(0, cap > 0 ? Math.min(raw, cap) : raw);
  }
  return 0;
}

export function khan(h) {
  if (typeof h !== 'number' || !Number.isFinite(h) || h <= 0) return 0;
  if (h < 6) return 1;
  if (h < 24) return 0.6;
  return 0;
}

export function moi(h) {
  if (typeof h !== 'number' || !Number.isFinite(h) || h < 0) return 0;
  if (h < 6) return 1;
  if (h < 24) return 0.5;
  return 0;
}

export function couponHeat(c, ctx) {
  if (isReportedDead(c)) {
    return { score: null, expired: true, reasons: [], dieuKien: [] };
  }

  const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
  const now = toMs(safeCtx.now) ?? Date.now();

  let hoursLeft = Infinity;
  if (c.expiresAt != null) {
    const expMs = toMs(c.expiresAt);
    if (expMs === null) {
      return { score: null, expired: true, reasons: [], dieuKien: [] };
    }
    hoursLeft = (expMs - now) / H;
  }

  if (hoursLeft <= 0) {
    return { score: null, expired: true, reasons: [], dieuKien: [] };
  }

  const firstSeenRaw = c.firstSeen ?? c.first_seen;
  const firstSeenMs = firstSeenRaw == null ? null : toMs(firstSeenRaw);
  const hoursNew = firstSeenMs === null ? Infinity : (now - firstSeenMs) / H;

  const basketRaw = finiteOr(safeCtx.basket, 0);
  const basket = basketRaw > 0 ? basketRaw : BASKET_DEFAULT;
  const valueMax = finiteOr(safeCtx.valueMax, 0);
  const minOrderMax = finiteOr(safeCtx.minOrderMax, 0);

  const v = giaTriQuyTien(c, basket);
  const minOrder = Math.max(0, finiteOr(c.minOrder, 0));
  const copies24h = Math.max(0, finiteOr(c.copies24h, 0));
  const community = Math.min(0.15, copies24h * 0.003);

  const score =
    0.45 * norm(v, 0, valueMax) +
    0.20 * (1 - norm(minOrder, 0, minOrderMax)) +
    0.15 * (c.allPlatform ? 1 : 0.4) +
    0.10 * khan(hoursLeft) +
    0.10 * moi(hoursNew) +
    community;

  const reasons = [];
  if (c.type === 'fixed') {
    reasons.push(
      minOrder > 0
        ? `Bớt ${money(v)} cho đơn từ ${money(minOrder)}`
        : `Bớt ${money(v)} cho mọi đơn`
    );
  } else if (c.type === 'percent') {
    const percent = Math.min(100, Math.max(0, finiteOr(c.percent, 0)));
    const cap = finiteOr(c.cap, 0);
    reasons.push(
      `Giảm ${percent}%` +
        (cap > 0 ? ` tối đa ${money(cap)}` : '') +
        (minOrder > 0 ? ` cho đơn từ ${money(minOrder)}` : ' cho mọi đơn')
    );
  }

  if (hoursLeft < 24) {
    reasons.push(
      hoursLeft < 1 ? 'Còn dưới 1 giờ' : `Còn ${Math.ceil(hoursLeft)} giờ`
    );
  }
  if (hoursNew >= 0 && hoursNew < 24) {
    reasons.push(
      hoursNew < 1 ? 'Mới vài phút trước' : `Mới ${Math.floor(hoursNew)} giờ trước`
    );
  }

  const dieuKien = [
    c.newUserOnly && 'Chỉ cho khách mới',
    c.appOnly && 'Chỉ dùng trong app',
  ].filter(Boolean);

  return { score, expired: false, reasons: reasons.slice(0, 3), dieuKien };
}

export function xepHang(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  const valid = list.filter((c) => {
    if (isReportedDead(c)) return false;
    return typeof c.score === 'number' && Number.isFinite(c.score) && c.score >= 0;
  });
  if (valid.length === 0) return [];

  const sorted = [...valid].sort((a, b) => b.score - a.score);
  const nBest = Math.ceil(sorted.length * 0.05);
  const nHunt = Math.ceil(sorted.length * 0.20);

  return sorted.map((c, i) => {
    const ok = !c.newUserOnly && !c.appOnly;
    const tier =
      i < nBest && ok ? 'DANG_CHOT_NHAT' : i < nHunt ? 'DANG_DUOC_SAN' : null;
    return { ...c, tier };
  });
}

export default {
  BASKET_DEFAULT,
  MISSED_RUNS_DEAD,
  giaTriQuyTien,
  khan,
  moi,
  couponHeat,
  xepHang,
};
