import {guardRecord} from './truth-and-affiliate-guard.mjs';
// Product-level fields only. Seller scores and abbreviated counts are not reviews.
const fields = {
 shopee: [['rating_avg', 'rating_star', 'item_rating.rating_star'], ['review_count', 'reviewCount', 'rating_count']],
 tiktokshop: [['rating_avg', 'product_rating'], ['review_count', 'reviewCount', 'review_count_total']],
 lazada: [['rating_avg', 'rating', 'ratingAverage', 'rating_average'], ['review_count', 'reviewCount', 'rating_count']],
 tiki: [['rating_avg', 'rating_average', 'ratingAverage'], ['review_count', 'reviewCount']],
 cellphones: [['rating_avg', 'rating', 'rating_average', 'aggregateRating.ratingValue'], ['review_count', 'reviewCount', 'aggregateRating.reviewCount']]
};
const at = (row, key) => key.split('.').reduce((value, part) => value?.[part], row);
const numeric = value => typeof value === 'number' ? value : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
function metric(row, keys, count) {
 const values = keys.map(key => at(row, key)).filter(value => value !== undefined && value !== null && value !== '');
 if (!values.length) return undefined;
 const numbers = values.map(numeric);
 if (numbers.some(value => !Number.isFinite(value) || value < 0 || (count ? !Number.isSafeInteger(value) : value > 5)) || new Set(numbers).size !== 1) return undefined;
 return numbers[0];
}
export function parseProductRatings(row, platform) {
 const keys = fields[platform];
 if (!keys || !row || typeof row !== 'object') return {};
 const rating_avg = metric(row, keys[0], false), review_count = metric(row, keys[1], true);
 return {...(rating_avg === undefined ? {} : {rating_avg}), ...(review_count === undefined ? {} : {review_count})};
}

// Each alias is bound to the same product and source clock for the truth guard.
export function ratingFields(row, platform, {sourceUrl, productUrl, observedAt, provider} = {}) {
 const values = parseProductRatings(row, platform);
 if (!Object.keys(values).length) return {};
 const clock = typeof observedAt === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(observedAt) && Date.parse(observedAt);
 if (!Number.isFinite(clock) || !/^https:\/\//.test(sourceUrl ?? '') || !/^https:\/\//.test(productUrl ?? '')) return {};
 const aliases = {...values, ...(values.rating_avg === undefined ? {} : {rating: values.rating_avg}),
  ...(values.review_count === undefined ? {} : {reviewCount: values.review_count})};
 const marketplaceEvidence = {...aliases, provider, observedAt};
 const fieldEvidence = {};
 for (const [key, value] of Object.entries(aliases)) for (const prefix of ['', 'marketplaceEvidence.']) fieldEvidence[prefix + key] = {
  value, source_url: sourceUrl, product_url: productUrl, observed_at: observedAt, provider
 };
 return {...aliases, marketplaceEvidence, fieldEvidence};
}

export function snapshotRatingFields(record, goPath, {now = Date.now()} = {}) {
 if (!goPath || guardRecord(record, {now}).status !== 'AVAILABLE') return {};
 const values = {}, clocks = [];
 for (const key of ['rating_avg', 'review_count']) {
  const value = record[key], proof = record.fieldEvidence?.[key], checked = Date.parse(proof?.observed_at);
  if (value === undefined || proof?.value !== value || !(checked <= now && now - checked < 72 * 3600000)) continue;
  values[key] = value; clocks.push(checked);
 }
 return clocks.length ? {...values, ratingSource: {checkedAt: new Date(Math.min(...clocks)).toISOString(), goPath}} : {};
}
