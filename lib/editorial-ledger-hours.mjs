const DAY = 86400000, MINUTE = 60000, OFFSET = 7 * 3600000;
const clock = (text, end = false) => typeof text === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)
 ? Number(text.slice(0, 2)) * 60 + Number(text.slice(3)) : end && text === '24:00' ? 1440 : NaN;
const dateKey = time => new Date(time + OFFSET).toISOString().slice(0, 10);

export function validateHours(value) {
 if (!value || typeof value !== 'object' || Array.isArray(value) || !value.week || typeof value.week !== 'object' || Array.isArray(value.week) || Object.keys(value).some(k => !['week', 'exceptions'].includes(k)) ||
     Object.keys(value.week).length !== 7 || ![0, 1, 2, 3, 4, 5, 6].every(day => Object.hasOwn(value.week, day))) return false;
 if (value.exceptions !== undefined && (!value.exceptions || typeof value.exceptions !== 'object' || Array.isArray(value.exceptions))) return false;
 for (const [date] of Object.entries(value.exceptions ?? {})) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return false;
 }
 for (const intervals of [...Object.values(value.week), ...Object.values(value.exceptions ?? {})]) {
  if (!Array.isArray(intervals)) return false;
  for (const pair of intervals) {
   if (!Array.isArray(pair) || pair.length !== 2 || !Number.isFinite(clock(pair[0])) || !Number.isFinite(clock(pair[1], true)) || clock(pair[0]) === clock(pair[1], true)) return false;
  }
 }
 return true;
}

// A weekly [] means no starts that day. An explicit date [] closes the whole
// civil day, including yesterday's overnight carry. No implicit holiday guesses.
export function evaluateHours(value, now) {
 if (!Number.isFinite(now) || !validateHours(value)) throw Error('HOURS_INVALID');
 const local = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now).map(p => [p.type, p.value]));
 const midnight = Date.parse(`${local.year}-${local.month}-${local.day}T00:00:00+07:00`);
 const spans = [];
 // Look past the entire 30-day evidence window so a 24/7 schedule never
 // invents a closing time at the edge of today's/tomorrow's projection.
 for (let delta = -1; delta <= 32; delta++) {
  const startDay = midnight + delta * DAY, key = dateKey(startDay), weekday = new Date(startDay + OFFSET).getUTCDay();
  for (const [open, close] of value.exceptions?.[key] ?? value.week[weekday]) {
   const start = startDay + clock(open) * MINUTE;
   let end = startDay + (clock(close, true) + (clock(close, true) < clock(open) ? 1440 : 0)) * MINUTE;
   if (value.exceptions?.[dateKey(startDay + DAY)]?.length === 0) end = Math.min(end, startDay + DAY);
   spans.push({start, end});
  }
 }
 spans.sort((a, b) => a.start - b.start);
 const merged = [];
 for (const span of spans) {
  const last = merged.at(-1);
  if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
  else merged.push({...span});
 }
 const active = merged.find(span => span.start <= now && now < span.end);
 return {timeZone: 'Asia/Ho_Chi_Minh', openNow: Boolean(active),
  openLate: merged.some(span => span.end > midnight + 21 * 60 * MINUTE && span.start < midnight + DAY),
  closeAt: active && active.end < midnight + 33 * DAY ? new Date(active.end).toISOString() : null};
}
