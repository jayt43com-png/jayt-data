const clock = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
const names = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export function openingHoursSummary(intervals) {
 if (!Array.isArray(intervals) || !intervals.length) return null;
 const days = Array.from({length: 7}, () => new Set());
 for (const interval of intervals) {
  const open = clock(interval?.open), close = clock(interval?.close);
  if (!Number.isFinite(open) || !Number.isFinite(close) || !Array.isArray(interval?.days) || !interval.days.length ||
      interval.days.some(day => !Number.isInteger(day) || day < 0 || day > 6) || typeof interval.closes_next_day !== 'boolean' ||
      (!interval.closes_next_day && close <= open) || (interval.closes_next_day && close > open)) return null;
  for (const day of interval.days) days[(day + 6) % 7].add(`${interval.open}-${interval.close}`);
 }
 const schedules = days.map(day => [...day].sort().join(', '));
 if (schedules[0] && schedules.every(schedule => schedule === schedules[0])) return `Hàng ngày ${schedules[0]}`;
 const groups = [];
 for (let i = 0; i < 7;) {
  if (!schedules[i]) { i++; continue; }
  let end = i;
  while (end + 1 < 7 && schedules[end + 1] === schedules[i]) end++;
  groups.push(`${names[i]}${end > i ? `-${names[end]}` : ''} ${schedules[i]}`);
  i = end + 1;
 }
 return groups.join('; ') || null;
}
