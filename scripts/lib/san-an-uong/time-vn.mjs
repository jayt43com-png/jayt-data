export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';

function asciiFold(input) {
  if (typeof input !== 'string') return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toVnParts(dateInput) {
  if (dateInput === null || dateInput === undefined || dateInput === '') return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const shifted = new Date(d.getTime() + VN_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek: shifted.getUTCDay(),
    dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
    minutesOfDay: hour * 60 + minute,
    epochMs: d.getTime(),
  };
}

export function formatVnIso(dateInput) {
  const p = toVnParts(dateInput);
  if (!p) return null;
  return `${p.dateKey}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}+07:00`;
}

export function makeVnDate(year, month, day, hour = 0, minute = 0, second = 0) {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - VN_OFFSET_MS;
  const d = new Date(utcMs);
  const check = toVnParts(d);
  if (!check || check.year !== year || check.month !== month || check.day !== day) {
    return null;
  }
  return d;
}

export function parseTimeWindow(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const norm = asciiFold(text).toLowerCase();
  const re =
    /(?:(?:khung\s+gio|tu)\s+)?(?<![0-9/])(\d{1,2})\s*(?::|h)\s*(\d{2})?\s*(?:-|–|—|den|toi)\s*(\d{1,2})\s*(?::|h)\s*(\d{2})?(?!\d)/i;
  const m = re.exec(norm);
  if (!m) return null;

  const startHour = Number.parseInt(m[1], 10);
  const startMin = m[2] ? Number.parseInt(m[2], 10) : 0;
  const endHour = Number.parseInt(m[3], 10);
  const endMin = m[4] ? Number.parseInt(m[4], 10) : 0;

  const validStart = startHour >= 0 && startHour <= 23 && startMin >= 0 && startMin <= 59;
  const validEnd =
    (endHour >= 0 && endHour <= 23 && endMin >= 0 && endMin <= 59) ||
    (endHour === 24 && endMin === 0);
  if (!validStart || !validEnd) return null;

  const startTotal = startHour * 60 + startMin;
  const endTotal = endHour * 60 + endMin;
  if (endTotal <= startTotal) return null;

  return {
    startHour,
    startMin,
    endHour,
    endMin,
    label: `${pad2(startHour)}:${pad2(startMin)} - ${pad2(endHour)}:${pad2(endMin)}`,
  };
}

function vnDayTokenToDow(token) {
  const clean = token.replace(/\s+/g, ' ').trim();
  if (clean === 'chu nhat' || clean === 'cn') return 0;
  const m = /^(?:thu\s+|t)([2-7])$/.exec(clean);
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  return num - 1;
}

export function parseAllowedWeekdays(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const norm = asciiFold(text).toLowerCase();
  const days = new Set();

  // Range: "thu 2 - thu 6", "tu thu 2 den thu 6", "t2 - t6"
  const rangeRe =
    /(?:tu\s+)?(thu\s+[2-7]|t[2-7]|chu\s+nhat|cn)\s*(?:-|–|—|den|toi)\s*(thu\s+[2-7]|t[2-7]|chu\s+nhat|cn)\b/gi;
  let m;
  while ((m = rangeRe.exec(norm)) !== null) {
    const start = vnDayTokenToDow(m[1]);
    const end = vnDayTokenToDow(m[2]);
    if (start === null || end === null) continue;
    let cur = start;
    for (let guard = 0; guard < 7; guard += 1) {
      days.add(cur);
      if (cur === end) break;
      cur = (cur + 1) % 7;
    }
  }

  // Weekend restriction: "chi cuoi tuan", "ap dung cuoi tuan", "vao cuoi tuan"
  if (/(?:chi|ap\s+dung|vao|moi|hang)\s+(?:dip\s+)?cuoi\s+tuan\b/i.test(norm)) {
    days.add(0);
    days.add(6);
  }

  // Recurring specific weekday: "thu 4 hang tuan", "chu nhat hang tuan"
  const weeklyRe = /\b(thu\s+[2-7]|chu\s+nhat)\s+hang\s+tuan\b/gi;
  while ((m = weeklyRe.exec(norm)) !== null) {
    const dow = vnDayTokenToDow(m[1]);
    if (dow !== null) days.add(dow);
  }

  // Explicit weekday restriction: "chi ap dung thu 3", "vao thu 4, thu 6"
  // Does NOT match "ly thu 2", "mon thu 2", "lan thu 2".
  const explicitRe =
    /\b(?:chi(?:\s+ap\s+dung)?|ap\s+dung(?:\s+vao)?|vao(?:\s+ngay)?|moi)\s+((?:thu\s+[2-7]|chu\s+nhat)(?:\s*(?:,|va|&)\s*(?:thu\s+[2-7]|chu\s+nhat))*)\b/gi;
  while ((m = explicitRe.exec(norm)) !== null) {
    const listStr = m[1];
    const tokRe = /(thu\s+[2-7]|chu\s+nhat)/gi;
    let tm;
    while ((tm = tokRe.exec(listStr)) !== null) {
      const dow = vnDayTokenToDow(tm[1]);
      if (dow !== null) days.add(dow);
    }
  }

  return days.size > 0 ? Array.from(days).sort((a, b) => a - b) : null;
}

export function parseDateRangeFromText(text, nowDate) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const nowVn = toVnParts(nowDate);
  if (!nowVn) return null;
  const norm = asciiFold(text).toLowerCase();

  // 1. Date range: "tu 01/12 den 15/12/2026" or "01/12 - 15/12"
  const rangeRe =
    /(?:tu\s+(?:ngay\s+)?)?(?<![\d.,])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?![\d.,])\s*(?:-|–|—|den(?:\s+het)?(?:\s+ngay)?|toi(?:\s+het)?(?:\s+ngay)?)\s*(?<![\d.,])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?![\d.,])/i;
  const rangeMatch = rangeRe.exec(norm);
  if (rangeMatch) {
    const sd = Number.parseInt(rangeMatch[1], 10);
    const sm = Number.parseInt(rangeMatch[2], 10);
    const ed = Number.parseInt(rangeMatch[4], 10);
    const em = Number.parseInt(rangeMatch[5], 10);
    let sy = rangeMatch[3] ? Number.parseInt(rangeMatch[3], 10) : nowVn.year;
    let ey = rangeMatch[6] ? Number.parseInt(rangeMatch[6], 10) : nowVn.year;
    if (!rangeMatch[3] && !rangeMatch[6] && sm > em) {
      if (nowVn.month >= sm) ey = nowVn.year + 1;
      else sy = nowVn.year - 1;
    }
    const startsAt = makeVnDate(sy, sm, sd, 0, 0, 0);
    const expiresAt = makeVnDate(ey, em, ed, 23, 59, 59);
    if (startsAt && expiresAt && expiresAt.getTime() >= startsAt.getTime()) {
      return { startsAt, expiresAt, source: 'text_date_range' };
    }
  }

  // 2. End date: "den het ngay 15/12/2026", "hsd: 10/12", "het han 09/12"
  const endRe =
    /(?:den(?:\s+het)?|het(?:\s+han)?|hsd|han(?:\s+dung)?|ap\s+dung\s+den)(?:\s+ngay)?[:\s]+(?<![\d.,])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?![\d.,])/i;
  const endMatch = endRe.exec(norm);
  if (endMatch) {
    const ed = Number.parseInt(endMatch[1], 10);
    const em = Number.parseInt(endMatch[2], 10);
    const ey = endMatch[3] ? Number.parseInt(endMatch[3], 10) : nowVn.year;
    const expiresAt = makeVnDate(ey, em, ed, 23, 59, 59);
    if (expiresAt) {
      return { startsAt: null, expiresAt, source: 'text_end_date' };
    }
  }

  // 3. Explicit "hom nay DD/MM(/YYYY)?" (guards against stale "hom nay" posts from yesterday)
  const todayWithDateRe = /\bhom\s+nay\s+(?:ngay\s+)?(?<![\d.,])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?![\d.,])/i;
  const todayDateMatch = todayWithDateRe.exec(norm);
  if (todayDateMatch) {
    const d = Number.parseInt(todayDateMatch[1], 10);
    const m = Number.parseInt(todayDateMatch[2], 10);
    const y = todayDateMatch[3] ? Number.parseInt(todayDateMatch[3], 10) : nowVn.year;
    const startsAt = makeVnDate(y, m, d, 0, 0, 0);
    const expiresAt = makeVnDate(y, m, d, 23, 59, 59);
    if (startsAt && expiresAt) {
      return { startsAt, expiresAt, source: 'text_today_dated' };
    }
  }

  // 4. Plain "hom nay" / "duy nhat hom nay" / "trong ngay hom nay"
  if (/\b(?:duy\s+nhat\s+hom\s+nay|chi\s+hom\s+nay|trong\s+ngay\s+hom\s+nay|ap\s+dung\s+hom\s+nay|hom\s+nay)\b/i.test(norm)) {
    const startsAt = makeVnDate(nowVn.year, nowVn.month, nowVn.day, 0, 0, 0);
    const expiresAt = makeVnDate(nowVn.year, nowVn.month, nowVn.day, 23, 59, 59);
    return { startsAt, expiresAt, source: 'text_today' };
  }

  // 5. Single day: "duy nhat ngay 09/12/2026" or "ngay 09/12"
  const singleRe = /\b(?:duy\s+nhat\s+ngay|chi\s+ngay|ngay)\s+(?<![\d.,])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?![\d.,])/i;
  const singleMatch = singleRe.exec(norm);
  if (singleMatch) {
    const d = Number.parseInt(singleMatch[1], 10);
    const m = Number.parseInt(singleMatch[2], 10);
    const y = singleMatch[3] ? Number.parseInt(singleMatch[3], 10) : nowVn.year;
    const startsAt = makeVnDate(y, m, d, 0, 0, 0);
    const expiresAt = makeVnDate(y, m, d, 23, 59, 59);
    if (startsAt && expiresAt) {
      return { startsAt, expiresAt, source: 'text_single_date' };
    }
  }

  return null;
}

export function resolveValidityVn({ startsAt, expiresAt, timeWindow, text = '', now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowVn = toVnParts(nowDate);
  if (!nowVn) {
    return { valid: false, reason: 'invalid_reference_now' };
  }

  const todayEnd = makeVnDate(nowVn.year, nowVn.month, nowVn.day, 23, 59, 59);
  let campaignStartsAt = null;
  let campaignExpiresAt = null;

  if (startsAt !== undefined && startsAt !== null && startsAt !== '') {
    const parsedStart = startsAt instanceof Date ? startsAt : new Date(startsAt);
    if (Number.isNaN(parsedStart.getTime())) {
      return { valid: false, reason: 'invalid_starts_at' };
    }
    campaignStartsAt = parsedStart;
  }

  if (expiresAt !== undefined && expiresAt !== null && expiresAt !== '') {
    const parsedEnd = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
    if (Number.isNaN(parsedEnd.getTime())) {
      return { valid: false, reason: 'invalid_expires_at' };
    }
    campaignExpiresAt = parsedEnd;
  } else {
    const fromText = parseDateRangeFromText(text, nowDate);
    if (!fromText || !fromText.expiresAt) {
      return { valid: false, reason: 'missing_expires_at' };
    }
    campaignExpiresAt = fromText.expiresAt;
    if (!campaignStartsAt && fromText.startsAt) {
      campaignStartsAt = fromText.startsAt;
    }
  }

  if (campaignStartsAt && campaignStartsAt.getTime() > todayEnd.getTime()) {
    return {
      valid: false,
      reason: 'starts_after_today',
      startsAt: formatVnIso(campaignStartsAt),
      expiresAt: formatVnIso(campaignExpiresAt),
    };
  }

  if (campaignExpiresAt.getTime() <= nowDate.getTime()) {
    return {
      valid: false,
      reason: 'expired',
      startsAt: campaignStartsAt ? formatVnIso(campaignStartsAt) : null,
      expiresAt: formatVnIso(campaignExpiresAt),
    };
  }

  const allowedWeekdays = parseAllowedWeekdays(text);
  if (allowedWeekdays && !allowedWeekdays.includes(nowVn.dayOfWeek)) {
    return {
      valid: false,
      reason: 'not_valid_today_weekday',
      allowedWeekdays,
      expiresAt: formatVnIso(campaignExpiresAt),
    };
  }

  const parsedWindow =
    (typeof timeWindow === 'string' && parseTimeWindow(timeWindow)) ||
    parseTimeWindow(text);

  if (parsedWindow) {
    const winStart = makeVnDate(
      nowVn.year,
      nowVn.month,
      nowVn.day,
      parsedWindow.startHour,
      parsedWindow.startMin,
      0
    );
    const winEnd =
      parsedWindow.endHour === 24
        ? makeVnDate(nowVn.year, nowVn.month, nowVn.day, 23, 59, 59)
        : makeVnDate(nowVn.year, nowVn.month, nowVn.day, parsedWindow.endHour, parsedWindow.endMin, 0);

    const effectiveExpiresMs = Math.min(campaignExpiresAt.getTime(), winEnd.getTime());
    const effectiveExpires = new Date(effectiveExpiresMs);

    if (nowDate.getTime() >= effectiveExpires.getTime()) {
      return {
        valid: false,
        reason: 'time_window_passed',
        timeWindow: parsedWindow.label,
        expiresAt: formatVnIso(effectiveExpires),
      };
    }

    const effectiveStart =
      campaignStartsAt && campaignStartsAt.getTime() > winStart.getTime()
        ? campaignStartsAt
        : winStart;
    const slotStatus = nowDate.getTime() < effectiveStart.getTime() ? 'upcoming_today' : 'active';

    return {
      valid: true,
      slotStatus,
      timeWindow: parsedWindow.label,
      startsAt: formatVnIso(effectiveStart),
      expiresAt: formatVnIso(effectiveExpires),
      campaignExpiresAt: formatVnIso(campaignExpiresAt),
    };
  }

  const slotStatus =
    campaignStartsAt && nowDate.getTime() < campaignStartsAt.getTime()
      ? 'upcoming_today'
      : 'active';

  return {
    valid: true,
    slotStatus,
    timeWindow: null,
    startsAt: campaignStartsAt ? formatVnIso(campaignStartsAt) : null,
    expiresAt: formatVnIso(campaignExpiresAt),
    campaignExpiresAt: formatVnIso(campaignExpiresAt),
  };
}

export function isExpiredAt(expiresAt, now = new Date()) {
  if (!expiresAt) return true;
  const exp = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  const ref = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(exp.getTime()) || Number.isNaN(ref.getTime())) return true;
  return exp.getTime() <= ref.getTime();
}

export function minutesUntil(targetDate, now = new Date()) {
  if (!targetDate) return null;
  const target = targetDate instanceof Date ? targetDate : new Date(targetDate);
  const ref = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(target.getTime()) || Number.isNaN(ref.getTime())) return null;
  return (target.getTime() - ref.getTime()) / 60000;
}
