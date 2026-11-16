const DAY = 86400000;
const vnDay = time => Math.floor((time + 7 * 3600000) / DAY);

export function priceDropLabel(observations, now) {
  const end = now instanceof Date ? now.getTime() : typeof now === 'string' ? Date.parse(now) : NaN;
  if (!Number.isFinite(end) || !Array.isArray(observations)) return null;
  const points = observations.flatMap(item => {
    if (!item || typeof item.observed_at !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(item.observed_at) ||
        typeof item.price_vnd !== 'number' || !Number.isFinite(item.price_vnd) || item.price_vnd <= 0) return [];
    const time = Date.parse(item.observed_at);
    return Number.isFinite(time) && time >= end - 7 * DAY && time <= end ? [{ time, price: item.price_vnd }] : [];
  }).sort((a, b) => a.time - b.time);
  if (points.length < 2 || end - points[0].time < 6 * DAY || vnDay(points.at(-1).time) !== vnDay(end) ||
      vnDay(points[0].time) === vnDay(points.at(-1).time)) return null;
  const saving = points[0].price - points.at(-1).price;
  if (saving < 5000 || saving / points[0].price < 0.05) return null;
  return `Rẻ hơn ${Math.floor(saving / points[0].price * 100)}% so với 7 ngày trước`;
}
