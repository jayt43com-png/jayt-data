const MAX_PLAN_SHARDS = 100000;
const ceilDiv = (value, divisor) => (value + divisor - 1n) / divisor;

function integer(value, name, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
 if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(name + '_INVALID');
 return BigInt(value);
}

/**
 * Pure query planner; no requests or state writes.
 * categories: distinct nonblank strings or positive integer IDs.
 * priceBands: {min_price, max_price} in whole VND, BOTH endpoints inclusive.
 * Reversed bounds are empty; populated bands must be adjacent and disjoint.
 * totalHint is the total across all categories and bands. Estimates assume an
 * equal share per category and uniform density per integer price, NOT measured
 * shard counts. A future caller must recheck actual totals before fetching.
 * Throws if even a single-price shard exceeds the cap, or a plan exceeds
 * 100,000 shards; never silently truncates coverage or max_pages.
 */
export function planShards({totalHint, pageCap = 50, pageSize, categories, priceBands} = {}) {
 const total = integer(totalHint, 'TOTAL_HINT');
 const cap = integer(pageCap, 'PAGE_CAP', 1, 50);
 const size = integer(pageSize, 'PAGE_SIZE', 1);
 if (!Array.isArray(categories)) throw new TypeError('CATEGORIES_INVALID');
 const seen = new Set();
 for (const category of categories) {
  if (!(typeof category === 'string' && category.trim() === category && category.length > 0 ||
      Number.isSafeInteger(category) && category > 0)) throw new TypeError('CATEGORY_INVALID');
  // Numeric/string forms of the same ID must not schedule the same query twice.
  const key = String(category);
  if (seen.has(key)) throw new RangeError('CATEGORY_DUPLICATE');
  seen.add(key);
 }
 if (!Array.isArray(priceBands)) throw new TypeError('PRICE_BANDS_INVALID');
 const bands = priceBands.map(band => {
  const min = integer(band?.min_price, 'MIN_PRICE');
  const max = integer(band?.max_price, 'MAX_PRICE');
  return {min, max};
 }).filter(band => band.min <= band.max).sort((a, b) => a.min < b.min ? -1 : a.min > b.min ? 1 : 0);
 let width = 0n;
 for (let index = 0; index < bands.length; index++) {
  const band = bands[index], previous = bands[index - 1];
  if (previous && band.min <= previous.max) throw new RangeError('PRICE_BANDS_OVERLAP');
  if (previous && band.min > previous.max + 1n) throw new RangeError('PRICE_BANDS_GAP');
  width += band.max - band.min + 1n;
 }
 if (!total || !categories.length || !bands.length) return [];

 const denominator = BigInt(categories.length) * width;
 const maxWidth = cap * size * denominator / total;
 if (maxWidth < 1n) throw new RangeError('SHARD_PRICE_UNSPLITTABLE');
 const shardCount = bands.reduce((count, band) => count + ceilDiv(band.max - band.min + 1n, maxWidth), 0n) * BigInt(categories.length);
 if (shardCount > BigInt(MAX_PLAN_SHARDS)) throw new RangeError('SHARD_PLAN_TOO_LARGE');

 const plan = [];
 for (const category of categories) for (const band of bands) {
  for (let min = band.min; min <= band.max;) {
   const max = min + maxWidth - 1n < band.max ? min + maxWidth - 1n : band.max;
   const pages = ceilDiv(total * (max - min + 1n), denominator * size);
   plan.push({category, min_price: Number(min), max_price: Number(max), max_pages: Number(pages)});
   min = max + 1n;
  }
 }
 return plan;
}

/** Sum query page budgets, not unique products, shops or proven coverage. */
export function estimateCoverage(plan) {
 if (!Array.isArray(plan)) throw new TypeError('PLAN_INVALID');
 let total = 0n;
 for (const shard of plan) total += integer(shard?.max_pages, 'MAX_PAGES', 1, 50);
 if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('TOTAL_MAX_PAGES_INVALID');
 return {shardCount: plan.length, totalMaxPages: Number(total)};
}
