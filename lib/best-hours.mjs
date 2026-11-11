// V2-326 (FABLE_D #8): "Giờ vàng thật" - best_hours[category][platform] from real hourly price observations.
// A claim exists only when (1) the history spans at least 30 days, (2) the cheaper hours have at least 20 real observations and
// (3) their median price is at least 5% below the median of all the other hours. Never an invented hour; nothing below the thresholds.
const DAY = 86400000, HOUR_TZ = 7 * 3600000;
export const BEST_HOURS_RULES = Object.freeze({minDays: 30, minObservations: 20, minGapPct: 5});
const median = values => {
 const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round1 = value => Math.round(value * 10) / 10;
const vnHour = at => new Date(at + HOUR_TZ).getUTCHours();
// 0 = Monday ... 6 = Sunday, Vietnam calendar.
const vnWeekday = at => (new Date(at + HOUR_TZ).getUTCDay() + 6) % 7;

// points: [{item_id, platform, category, price_vnd, observed_at, fixtureOnly?}]
export function bestHours(points = [], {now = Date.now(), rules = BEST_HOURS_RULES} = {}) {
 const valid = (Array.isArray(points) ? points : []).filter(point => point && typeof point.item_id === 'string' && point.item_id &&
  typeof point.platform === 'string' && point.platform && typeof point.category === 'string' && point.category.trim() &&
  !/[<>]|https?:\/\//i.test(point.category) && Number.isSafeInteger(point.price_vnd) && point.price_vnd > 0 &&
  point.fixtureOnly !== true && Number.isFinite(Date.parse(point.observed_at)) && Date.parse(point.observed_at) <= now)
  .map(point => ({...point, at: Date.parse(point.observed_at)}));
 const first = valid.length ? Math.min(...valid.map(point => point.at)) : null;
 const historyDays = first === null ? 0 : Math.floor((now - first) / DAY);
 const summary = {history_days: historyDays, eligible_from: first === null ? null : new Date(first + rules.minDays * DAY).toISOString(), subsections: 0};
 if (first === null || now - first < rules.minDays * DAY) return {best_hours: {}, ...summary};
 // Each price is compared with its own item's median so cheap and dear products can be pooled.
 const byItem = new Map();
 for (const point of valid) {
  const key = JSON.stringify([point.platform, point.item_id]);
  if (!byItem.has(key)) byItem.set(key, []);
  byItem.get(key).push(point);
 }
 const groups = new Map();
 for (const list of byItem.values()) {
  if (list.length < 2) continue;
  const baseline = median(list.map(point => point.price_vnd));
  for (const point of list) {
   const key = JSON.stringify([point.category.trim(), point.platform]);
   if (!groups.has(key)) groups.set(key, []);
   groups.get(key).push({hour: vnHour(point.at), weekday: vnWeekday(point.at), ratio: point.price_vnd / baseline});
  }
 }
 const gapPct = (inside, outside) => outside.length && inside.length ? round1((1 - median(inside) / median(outside)) * 100) : null;
 const result = {};
 for (const [key, rows] of groups) {
  const qualifying = [];
  for (let hour = 0; hour < 24; hour++) {
   const inside = rows.filter(row => row.hour === hour), outside = rows.filter(row => row.hour !== hour);
   const gap = gapPct(inside.map(row => row.ratio), outside.map(row => row.ratio));
   if (inside.length >= rules.minObservations && gap !== null && gap >= rules.minGapPct) qualifying.push(hour);
  }
  if (!qualifying.length) continue;
  const inHours = rows.filter(row => qualifying.includes(row.hour)), rest = rows.filter(row => !qualifying.includes(row.hour));
  const gap = gapPct(inHours.map(row => row.ratio), rest.map(row => row.ratio));
  if (gap === null || gap < rules.minGapPct) continue;
  let day = null, best = -Infinity;
  for (let weekday = 0; weekday < 7; weekday++) {
   const inside = inHours.filter(row => row.weekday === weekday), outside = inHours.filter(row => row.weekday !== weekday);
   const dayGap = gapPct(inside.map(row => row.ratio), outside.map(row => row.ratio));
   if (inside.length >= rules.minObservations && dayGap !== null && dayGap >= rules.minGapPct && dayGap > best) { day = weekday; best = dayGap; }
  }
  const [category, platform] = JSON.parse(key);
  (result[category] ??= {})[platform] = {hours: qualifying, day_of_week: day, median_gap_pct: gap, n: inHours.length};
  summary.subsections++;
 }
 return {best_hours: result, ...summary};
}
