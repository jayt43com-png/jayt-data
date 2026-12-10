const DAY = 86400000;
const MAX_TOTAL = 30;
const MAX_PER_KIND = 15;
const CENTRAL = {lat: 16.0678, lng: 108.2208};
const DISTRICTS = new Set(['Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ', 'Hòa Vang']);
const validHttps = value => {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }
  catch { return false; }
};
const readAt = (row, now) => {
  const value = row?.observed_at ?? row?.observedAt;
  const time = Date.parse(value);
  return typeof value === 'string' && Number.isFinite(time) && time <= now;
};
const isDaNangAddress = row => {
  const address = String(row?.address ?? '').trim();
  return /Đà Nẵng/i.test(address) || [...DISTRICTS].some(district => address.includes(district));
};
const imageInfo = row => {
  const image = typeof row?.image === 'string' ? row.image : row?.image?.src ?? row?.image?.url ?? row?.media?.src;
  const source = row?.imageSource ?? row?.image_source ?? row?.photo_credit?.source_url ?? row?.image?.source_url ?? row?.media?.source_url;
  return Boolean(typeof image === 'string' && image.trim() && validHttps(source));
};
const usableRange = (range, now) => {
  if (!range || !Number.isSafeInteger(range.min_vnd) || range.min_vnd <= 0 ||
      range.max_vnd != null && (!Number.isSafeInteger(range.max_vnd) || range.max_vnd < range.min_vnd) ||
      !validHttps(range.source_url)) return false;
  const at = Date.parse(range.observedAt ?? range.observed_at);
  const until = Date.parse(range.expires_at ?? range.expiresAt ?? '');
  return Number.isFinite(at) && at <= now && Number.isFinite(until) && until > now && until > at;
};
const readableHours = value => typeof value === 'string' &&
  /(?:[01]\d|2[0-3]):[0-5]\d\s*[-–]\s*(?:[01]\d|2[0-3]):[0-5]\d/.test(value) && value.length <= 80 && !/chưa rõ|chưa có/i.test(value);
const currentPromo = (row, now) => {
  const promos = Array.isArray(row?.venue_promos) ? row.venue_promos : row?.venue_promo ? [row.venue_promo] : [];
  return promos.some(promo => {
    const start = Date.parse(promo?.starts_at ?? promo?.valid_from ?? '');
    const end = Date.parse(promo?.expires_at ?? promo?.valid_until ?? '');
    return validHttps(promo?.source_url) && Number.isFinite(Date.parse(promo?.observed_at)) &&
      Date.parse(promo.observed_at) <= now && Number.isFinite(end) && end > now &&
      (!Number.isFinite(start) || start <= now) && end > Date.parse(promo.observed_at) &&
      (Number.isFinite(promo.discount_pct) && promo.discount_pct > 0 || typeof promo.title === 'string' && promo.title.trim());
  });
};
const sourcedDishes = (row, now) => Array.isArray(row?.dishes) && row.dishes.some(dish =>
  typeof dish?.name === 'string' && dish.name.trim() && validHttps(dish.source_url ?? row.dishes_source_url ?? row.source_url) &&
  (readAt(dish, now) || readAt(row.dishes_source, now) || readAt(row, now)));
// 10/12 M5: Foody chấm thang 10 và khắt khe (quán đông khách thường 7–8/10), nên ngưỡng riêng: >= 7.0/10 với >= 50 lượt.
const evidencedRating = (row, now) => Number.isFinite(row?.rating_avg) && (row.rating_scale === 10 ? row.rating_avg >= 7 && row.review_count >= 50 : row.rating_avg >= 4.3) &&
  Number.isSafeInteger(row?.review_count) && row.review_count >= 30 &&
  validHttps(row.rating_source_url) && readAt({observed_at: row.rating_observed_at}, now);
const kindOf = row => /cafe|cà phê/i.test(`${row?.shelf ?? ''} ${row?.place_type ?? ''} ${row?.kind ?? ''}`) ? 'cafe' : 'restaurant';
const haversineKm = (lat1, lon1, lat2, lon2) => {
  const rad = value => value * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};
function scoreVenue(row, kind, flags, now) {
  const promo = (Array.isArray(row.venue_promos) ? row.venue_promos : row.venue_promo ? [row.venue_promo] : [])
    .filter(p => validHttps(p?.source_url) && Number.isFinite(Date.parse(p?.expires_at)) && Date.parse(p.expires_at) > now);
  const bestDiscount = Math.max(0, ...promo.map(p => Number(p.discount_pct) || 0));
  const nearestExpiry = Math.min(...promo.map(p => Date.parse(p.expires_at)), Infinity);
  const urgencyPoints = nearestExpiry - now <= 7 * DAY ? 5 : 0;
  const discountPoints = flags.promo ? Math.min(25, 10 + Math.floor(bestDiscount / 5) * 3 + urgencyPoints) : 0;
  const maxPrice = row.price_range.max_vnd ?? row.price_range.min_vnd;
  const budgetLimit = kind === 'cafe' ? 60000 : 100000;
  const fitPoints = maxPrice <= budgetLimit ? 20 : maxPrice <= budgetLimit * 1.5 ? 12 : 4;
  const openPoints = row.open_now === true ? 20 : 0;
  const imagePoints = flags.image ? 20 : 0;
  const lat = Number(row.lat), lng = Number(row.lng);
  const distance = Number.isFinite(lat) && Number.isFinite(lng) && lat >= 15.8 && lat <= 16.3 && lng >= 107.8 && lng <= 108.4
    ? haversineKm(lat, lng, CENTRAL.lat, CENTRAL.lng) : null;
  const centralPoints = distance == null ? 0 : distance <= 3 ? 15 : distance <= 6 ? 8 : 0;
  return {score: discountPoints + fitPoints + openPoints + imagePoints + centralPoints, distanceKm: distance};
}

/** Select evidenced Da Nang venues for the customer list; no source values are inferred. */
export function selectVenueQuality(input, {now = Date.now(), maxTotal = MAX_TOTAL, maxPerKind = MAX_PER_KIND} = {}) {
  if (!Number.isFinite(now)) throw new Error('VENUE_QUALITY_CLOCK_INVALID');
  const candidates = Array.isArray(input) ? input : [];
  const report = {input: candidates.length, eligible: 0, shown: 0, rejected: 0, rejectedByReason: {}, cappedByKind: {restaurant: 0, cafe: 0}, shownByKind: {restaurant: 0, cafe: 0}, scores: []};
  const eligible = [];
  candidates.forEach((row, index) => {
    const reasons = [];
    const kind = kindOf(row);
    const image = imageInfo(row);
    const price = usableRange(row?.price_range, now);
    const hoursSource = validHttps(row?.hours_source_url ?? row?.source_url);
    const hours = readableHours(row?.open_label ?? row?.opening_hours) && hoursSource && readAt(row, now) &&
      Number.isFinite(Date.parse(row?.expires_at)) && Date.parse(row.expires_at) > now;
    if (!image) reasons.push('photo_missing_or_unattributed');
    if (!hours) reasons.push('hours_missing_unreadable_or_unproved');
    if (!price) reasons.push('price_missing_unreadable_or_unproved');
    if (!isDaNangAddress(row) || !validHttps(row?.source_url) || !readAt(row, now)) reasons.push('address_not_verified_danang');
    const flags = {image, price, hours, promo: currentPromo(row, now), dishes: sourcedDishes(row, now), rating: evidencedRating(row, now)};
    if (!flags.promo && !flags.dishes && !flags.rating) reasons.push('no_sourced_reason_to_visit');
    if (reasons.length) {
      report.rejected++;
      for (const reason of reasons) report.rejectedByReason[reason] = (report.rejectedByReason[reason] ?? 0) + 1;
      return;
    }
    const rated = scoreVenue(row, kind, flags, now);
    eligible.push({row, kind, index, ...rated});
  });
  report.eligible = eligible.length;
  eligible.sort((a, b) => b.score - a.score || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.index - b.index);
  const selected = [];
  for (const entry of eligible) {
    if (selected.length >= maxTotal || report.shownByKind[entry.kind] >= maxPerKind) {
      report.cappedByKind[entry.kind]++;
      continue;
    }
    selected.push(entry.row);
    report.scores.push({id: String(entry.row.id ?? entry.row.venueId ?? ''), score: entry.score});
    report.shownByKind[entry.kind]++;
  }
  report.shown = selected.length;
  report.rejected += eligible.length - selected.length;
  if (eligible.length > selected.length) report.rejectedByReason.display_cap = eligible.length - selected.length;
  return {venues: selected, report};
}





