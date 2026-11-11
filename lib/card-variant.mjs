const DAY = 24 * 3600000;
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const time = value => typeof value === 'string' && value.trim() ? Date.parse(value) : NaN;
const sourced = value => text(value?.source?.label) && Number.isFinite(time(value.source.checkedAt));
const image = media => text(media?.src) && positive(media.width) && positive(media.height) && media.fallback?.active !== true;

/** Select presentation for already gated snapshot data; never create evidence.
 * null means use the existing text/list fallback, not a homepage deal card.
 * The build caller must compute dailyMaxSavingsVnd over the eligible daily set;
 * a single item cannot establish that it has the day's largest saving.
 * best_coupon is an already matched coupon with discount_vnd (not shipping).
 * media is the approved deriveMedia output. No URL is created or rewritten here.
 */
export function pickVisual(item, {now = Date.now(), dailyMaxSavingsVnd} = {}) {
 if (!item || typeof item !== 'object' || !Number.isFinite(now) || !sourced(item) || time(item.source.checkedAt) > now) return null;
 // expiresAt is a display cap; only expires_at establishes real urgency.
 if (['expires_at', 'expiresAt'].some(key => item[key] != null && !(time(item[key]) > now))) return null;
 const evidence = ['original', 'min30', 'cross_platform', 'drop_week'].includes(item.evidence_level);
 const priced = positive(item.priceVnd);
 const saving = priced && positive(item.price_original) && item.price_original > item.priceVnd
  ? item.price_original - item.priceVnd : null;
 if (evidence && saving && positive(dailyMaxSavingsVnd) && saving === dailyMaxSavingsVnd &&
     image(item.media) && Math.min(item.media.width, item.media.height) >= 960) return 'hero';
 if (evidence && priced) {
  const prices = Array.isArray(item.price_by_platform) ? item.price_by_platform.filter(row =>
   text(row?.platform) && positive(row.price_vnd) && sourced(row) && time(row.source.checkedAt) <= now) : [];
  if (new Set(prices.map(row => row.platform)).size >= 2) return 'card-proof';
  if (item.best_coupon && text(item.best_coupon.voucher_id) && positive(item.best_coupon.discount_vnd) &&
      item.best_coupon.discount_vnd < item.priceVnd) return 'card-coupon';
  if (saving) return 'card-saving';
  const remaining = time(item.expires_at) - now;
  if (remaining > 0 && remaining <= DAY) return 'card-expiring';
  if (item.evidence_level === 'min30' && positive(item.price_min_30d) ||
      item.evidence_level === 'drop_week' && text(item.evidence_label)) return 'card-plain';
 }
 if (item.isOpenNow === true && image(item.media) && item.media.ratio === '3:2') return 'venue-open';
 if (time(item.next_showtime) >= now && image(item.media) && item.media.ratio === '2:3') return 'poster';
 return null;
}
