const DAY = 86400000;
const OFFSET = 7 * 3600000;

function parseTime(value, dateEnd = false) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'string' || !value.trim()) return NaN;
  const date = /^(\d{4})[/-](\d{2})[/-](\d{2})$/.exec(value);
  if (date) {
    const [, year, month, day] = date;
    const utc = Date.UTC(+year, +month - 1, +day);
    const check = new Date(utc);
    if (check.getUTCFullYear() !== +year || check.getUTCMonth() !== +month - 1 || check.getUTCDate() !== +day) return NaN;
    return utc - OFFSET + (dateEnd ? DAY - 1 : 0);
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  return Date.parse(value);
}

export function couponExpiryLabel(endTime, now) {
  const end = parseTime(endTime, true);
  const current = parseTime(now);
  if (!Number.isFinite(end) || !Number.isFinite(current)) return { state: 'unknown', label: null };
  if (end < current) return { state: 'expired', label: null };
  if (end - current > 90 * DAY) return { state: 'unknown', label: null };
  const days = Math.floor((end + OFFSET) / DAY) - Math.floor((current + OFFSET) / DAY);
  if (days === 0) return { state: 'today', label: 'Hết hạn hôm nay' };
  if (days <= 3) return { state: 'soon', label: `Còn ${days} ngày` };
  return { state: 'ok', label: null };
}
