import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {https} from './importers/shopee-csv-importer.mjs';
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
// Only exact product counts and explicit shipping flags; never badges or estimates.
const soldKeys = {
 shopee: ['sold', 'sold_count', 'productSold', 'historical_sold'],
 tiktokshop: ['sold', 'sold_count', 'productSold', 'units_sold'],
 lazada: ['sold', 'sold_count', 'productSold'],
 tiki: ['sold', 'quantity_sold.value'],
 cellphones: ['sold', 'sold_count']
};
function shipping(row) {
 const values = ['freeship', 'is_freeship', 'free_shipping'].map(key => row[key]).filter(value => value !== undefined && value !== null && value !== '');
 const flags = values.map(value => value === true || value === 'true' ? true : value === false || value === 'false' ? false : undefined);
 return flags.length && !flags.includes(undefined) && new Set(flags).size === 1 ? flags[0] : undefined;
}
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
 if (!soldKeys[platform] || !row || typeof row !== 'object') return {};
 const sold = metric(row, soldKeys[platform], true), freeship = shipping(row);
 if (sold !== undefined) values.sold = sold;
 if (freeship !== undefined) values.freeship = freeship;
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
 for (const key of ['rating_avg', 'review_count', 'sold', 'freeship']) {
  const value = record[key], proof = record.fieldEvidence?.[key], checked = Date.parse(proof?.observed_at);
  if (value === undefined || proof?.value !== value || !(checked <= now && now - checked < 72 * 3600000)) continue;
  values[key] = value; clocks.push(checked);
 }
 if (!clocks.length) return {};
 const checkedAt = new Date(Math.min(...clocks)).toISOString();
 const productId = String(record.platform ?? record.merchant ?? record.partner) + ':' + record.id;
 const productUrl = (https(record.product_url) || https(record.source_url) ||
  https(https(record.aff_link ?? record.affiliate_url)?.searchParams.get('url')))?.href;
 const hasRating = values.rating_avg !== undefined, hasSold = values.sold !== undefined;
 const marketplaceEvidence = hasRating || hasSold ? {
  productId, sourceUrl: productUrl, observedAt: checkedAt,
  ...(hasRating ? {rating: {value: values.rating_avg, max: 5,
   ...(values.review_count === undefined ? {} : {count: values.review_count})}} : {}),
  ...(hasSold ? {sold: values.sold} : {})
 } : undefined;
 return {...(marketplaceEvidence ? {marketplaceEvidence} : {}), ...values, ...(values.rating_avg === undefined ? {} : {rating: values.rating_avg}),
  ...(values.review_count === undefined ? {} : {rating_count: values.review_count}), meta_fetched_at: checkedAt,
  ...(values.rating_avg === undefined && values.review_count === undefined ? {} : {ratingSource: {checkedAt, goPath}})};
}
