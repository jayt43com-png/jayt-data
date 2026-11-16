const DAY = 86400000, OFFSET = 7 * 3600000;
const unknown = () => ({state: 'unknown', label: null});
const clock = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;

export function venueOpenLabel(hours, now) {
 const time = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(now);
 if (!Number.isFinite(time) || !Number.isFinite(new Date(time + OFFSET).getTime()) || !Array.isArray(hours?.intervals) || !hours.intervals.length) return unknown();
 const intervals = [];
 for (const item of hours.intervals) {
  const open = clock(item?.open), close = clock(item?.close);
  if (!Number.isFinite(open) || !Number.isFinite(close) || !Array.isArray(item.days) || !item.days.length || item.days.some(day => !Number.isInteger(day) || day < 0 || day > 6) || typeof item.closes_next_day !== 'boolean' || (!item.closes_next_day && close <= open) || (item.closes_next_day && close > open)) return unknown();
  intervals.push({open, close: close + (item.closes_next_day ? 1440 : 0), days: item.days});
 }
 const local = new Date(time + OFFSET), day = local.getUTCDay();
 const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET;
 const spans = [];
 for (let delta = -1; delta <= 8; delta++) for (const item of intervals) {
  if (item.days.includes((day + delta + 7) % 7)) spans.push({start: midnight + delta * DAY + item.open * 60000, end: midnight + delta * DAY + item.close * 60000});
 }
 spans.sort ( (a, b) => a.start - b.start || a.end - b.end );
 const merged = [];
 for (const span of spans) {
  const last = merged.at(-1);
  if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
  else merged.push({...span});
 }
 const active = merged.find(span => span.start <= time && time < span.end);
 const format = value => new Date(value + OFFSET).toISOString().slice(11, 16);
 if (active) {
  if (active.end >= midnight + 8 * DAY) return {state: 'open', label: 'Mở cửa cả ngày'};
  return {state: 'open', label: `Mở đến ${format(active.end)}`};
 }
 const next = merged.find(span => span.start > time);
 if (!next) return unknown();
 const delta = Math.floor((next.start - midnight) / DAY);
 const days = ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'];
 const when = delta === 0 ? '' : delta === 1 ? 'mai ' : `${days[(day + delta) % 7]} `;
 return {state: 'closed', label: `Đóng cửa, ${when}mở ${format(next.start)}`};
}
