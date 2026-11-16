const DAY = 86400000;
const OFFSET = 7 * 3600000;

function parse(value, endOfDay = false) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'string' || !value) return NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = Date.parse(`${value}T00:00:00+07:00`);
    if (!Number.isFinite(time) || new Date(time + OFFSET).toISOString().slice(0, 10) !== value) return NaN;
    return time + (endOfDay ? DAY - 1 : 0);
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
  return Date.parse(value);
}

export function eventDateLabel(startsAt, endsAt, now) {
  const start = parse(startsAt);
  const end = parse(endsAt, true);
  const current = parse(now);
  if (![start, end, current].every(Number.isFinite) || end < start) return { state: 'unknown', label: null };
  if (end < current) return { state: 'past', label: null };
  const startDay = Math.floor((start + OFFSET) / DAY);
  const endDay = Math.floor((end + OFFSET) / DAY);
  const today = Math.floor((current + OFFSET) / DAY);
  if (startDay <= today) return { state: 'today', label: 'Hôm nay' };
  if (startDay === today + 1) return { state: 'soon', label: 'Ngày mai' };
  const weekday = new Date(today * DAY).getUTCDay();
  const startWeekday = new Date(startDay * DAY).getUTCDay();
  if ((startWeekday === 6 || startWeekday === 0) && startDay <= today + (7 - weekday) % 7) {
    return { state: 'soon', label: 'Cuối tuần này' };
  }
  const format = day => {
    const date = new Date(day * DAY);
    return `${date.getUTCDate()}/${date.getUTCMonth() + 1}`;
  };
  let label = format(startDay);
  if (startDay !== endDay) {
    const first = new Date(startDay * DAY);
    const last = new Date(endDay * DAY);
    label = first.getUTCMonth() === last.getUTCMonth() && first.getUTCFullYear() === last.getUTCFullYear()
      ? `${first.getUTCDate()}–${format(endDay)}` : `${format(startDay)}–${format(endDay)}`;
  }
  return { state: 'upcoming', label };
}
