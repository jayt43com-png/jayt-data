const DAY = 86400000, VN_OFFSET = 7 * 3600000;
const FEED_KINDS = new Set(['feed', 'ACCESSTRADE_DATAFEED', 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED',
 'ACCESSTRADE_TIKTOK_FEED_ORIGINAL_PRICE_OBSERVED', 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEED',
 'LAZADA_OPEN_API_PRICE_OBSERVED']);
const identifier = value => typeof value === 'string' && value.trim().length > 0 ||
 Number.isSafeInteger(value) && value >= 0;
const candidateFile = value => typeof value === 'string' &&
 /(?:^|\/)state\/out\/[^/]+-history-candidates\.json$/.test(value.trim().replaceAll('\\', '/'));

/** Classify recorded provenance, never infer a feed from product identity alone.
 * Readers of candidate files must retain their path in source_file/source_path.
 * Candidate provenance wins even when the row still carries feed identifiers.
 */
export function tagObservation(obs) {
 if (!obs || typeof obs !== 'object' || Array.isArray(obs)) return 'UNKNOWN';
 if ([obs.source, obs.source_file, obs.source_path, obs.source_url].some(candidateFile) ||
  obs.source_kind === 'candidate' || obs.source === 'candidate') return 'candidate';
 if (obs.source_kind === 'manual' || obs.source === 'manual') return 'manual';
 if (identifier(obs.item_id) && (FEED_KINDS.has(obs.source_kind) ||
  obs.source === 'feed' && identifier(obs.shop_id))) return 'feed';
 return 'UNKNOWN';
}

function observationTime(value) {
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(value)) return NaN;
 const at = Date.parse(value), date = new Date(value.slice(0, 10) + 'T00:00:00Z');
 return Number.isFinite(at) && date.toISOString().slice(0, 10) === value.slice(0, 10) ? at : NaN;
}

/** Count distinct Vietnam days for one already selected SKU/history window.
 * Selecting the SKU, source, variant and 30-day window remains the caller's job.
 */
export function countHistoryDays(observations) {
 if (!Array.isArray(observations)) throw new TypeError('PRICE_OBSERVATIONS_ARRAY_REQUIRED');
 const days = new Set();
 for (const obs of observations) {
  const tag = tagObservation(obs);
  if (tag !== 'feed' && tag !== 'manual') continue;
  const at = observationTime(obs.observed_at);
  if (Number.isFinite(at)) days.add(Math.floor((at + VN_OFFSET) / DAY));
 }
 return days.size;
}
