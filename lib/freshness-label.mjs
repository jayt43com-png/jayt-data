const HOUR = 60 * 60 * 1000;

function timestamp(value) {
  if (!(value instanceof Date) && (typeof value !== 'string' || !value.trim())) return NaN;
  return new Date(value).getTime();
}

export function freshnessLabel(checkedAt, now = new Date()) {
  const checked = timestamp(checkedAt);
  const current = timestamp(now);
  const age = current - checked;
  if (!Number.isFinite(age) || age < 0) return { level: 'unknown', label: null };
  if (age < HOUR) return { level: 'fresh', label: 'Vừa kiểm' };
  if (age < 24 * HOUR) return { level: 'ok', label: `Kiểm ${Math.floor(age / HOUR)} giờ trước` };
  if (age <= 72 * HOUR) {
    const days = Math.floor(age / (24 * HOUR));
    return { level: 'ok', label: days === 1 ? 'Kiểm hôm qua' : `Kiểm ${days} ngày trước` };
  }
  return { level: 'stale', label: null };
}
