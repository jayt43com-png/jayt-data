const productFields = {
 shopee: [['item_rating.rating_star'], ['rating_count']],
 tiktokshop: [['product_rating'], ['review_count_total']],
 cellphones: [['rating', 'rating_average', 'aggregateRating.ratingValue'], ['aggregateRating.reviewCount']],
 lazada: [['rating', 'ratingAverage', 'rating_average'], ['rating_count']],
 tiki: [['rating_average', 'ratingAverage'], []]
};
const commonFields = [['rating_star', 'rating_avg'], ['review_count', 'reviewCount']];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() !== '';
const at = (row, path) => path.split('.').reduce((value, key) => object(value) ? value[key] : undefined, row);

function metric(row, paths, count) {
 const values = paths.map(path => at(row, path)).filter(value => value !== undefined && value !== null && value !== '');
 if (!values.length) return undefined;
 const numbers = values.map(value => typeof value === 'number' ? value :
  typeof value === 'string' && (count ? /^\d+$/ : /^\d+(?:\.\d+)?$/).test(value.trim()) ? Number(value) : NaN);
 if (numbers.some(value => !Number.isFinite(value) || value <= 0 ||
  (count ? !Number.isSafeInteger(value) : value > 5)) || new Set(numbers).size !== 1) return undefined;
 const result = count ? numbers[0] : Math.round((numbers[0] + Number.EPSILON) * 10) / 10;
 return result > 0 ? result : undefined;
}

/**
 * Return only sourced rating fields for a deal or history candidate; never mutate it.
 * Product aliases imply toan-san-pham; shop ratings require explicit rating_scope.
 * rating_source is {source, observed_at}. An explicit proof must carry its own clock;
 * otherwise source/observed_at are read together from the input record.
 * This is feed metadata, not snapshot v1 output or a customer-facing source link.
 */
export function normalizePlatformRating(row, platform = row?.platform ?? row?.merchant) {
 if (!object(row) || typeof platform !== 'string') return {};
 const key = platform.toLowerCase().replace(/\s+/g, '');
 if (!Object.hasOwn(productFields, key)) return {};
 const rating_scope = row.rating_scope === undefined ? 'toan-san-pham' : row.rating_scope;
 if (!['toan-san-pham', 'shop'].includes(rating_scope)) return {};
 const proof = row.rating_source === undefined ? row :
  typeof row.rating_source === 'string' ? {source: row.rating_source, observed_at: row.observed_at} : row.rating_source;
 if (!object(proof) || !text(proof.source) || typeof proof.observed_at !== 'string' ||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(proof.observed_at) ||
  !Number.isFinite(Date.parse(proof.observed_at))) return {};
 // Date.parse accepts February 30 by rolling into March; validate the source's local calendar date too.
 const date = proof.observed_at.slice(0, 10);
 if (new Date(date).toISOString().slice(0, 10) !== date) return {};
 const paths = commonFields.map((keys, index) => rating_scope === 'shop' ? keys : [...keys, ...productFields[key][index]]);
 const rating_star = metric(row, paths[0], false), review_count = metric(row, paths[1], true);
 if (rating_star === undefined && review_count === undefined) return {};
 return {
  ...(rating_star === undefined ? {} : {rating_star}),
  ...(review_count === undefined ? {} : {review_count}),
  rating_scope, rating_source: {source: proof.source, observed_at: proof.observed_at}
 };
}
