const names = ['price', 'discount', 'discount_rate', 'price_min', 'price_max'];
const number = value => {
 if (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) return null;
 const n = Number(value);
 return Number.isFinite(n) ? n : null;
};

// Ratios use valid numeric observations as their denominator; equalRatio is the modal share.
// Candidates are hypotheses, never price evidence or a conversion of the input units.
// Current rejection sites: lib/feed-price-evidence.mjs:4,6-7 (integer prices/range/order);
// lib/marketplace-deals.mjs:10,36-41 (raw price=listing, discount=sale; >=20%; rate tolerance 1pp).
// marketplace-deals.mjs:33 separately rejects a platform/domain mismatch.
export function auditFeedRows(rows, platform) {
 if (!Array.isArray(rows)) throw new TypeError('rows must be an array');
 const fields = {};
 for (const name of names) {
  const values = rows.map(row => number(row?.[name])).filter(value => value !== null).sort((a, b) => a - b);
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const n = values.length, middle = Math.floor(n / 2);
  fields[name] = {count: n, min: n ? values[0] : null, max: n ? values[n - 1] : null,
   median: n ? (n % 2 ? values[middle] : values[middle - 1] / 2 + values[middle] / 2) : null,
   zeroRatio: n ? (counts.get(0) ?? 0) / n : null,
   equalRatio: n ? [...counts.values()].reduce((max, count) => Math.max(max, count), 0) / n : null};
 }
 let normal = 0, reversed = 0, fractionalRate = 0, percentRate = 0, mismatchedRate = 0;
 const warnings = new Set();
 for (const row of rows) {
  for (const name of names) {
   const raw = row?.[name], value = number(raw);
   if (raw !== undefined && raw !== null && value === null) warnings.add(`${name.toUpperCase()}_INVALID_NUMBER`);
   if (value !== null && name !== 'discount_rate' && (!Number.isSafeInteger(value) || value <= 0)) warnings.add(`${name.toUpperCase()}_INVALID_MONEY`);
  }
  const price = number(row?.price), discount = number(row?.discount), rate = number(row?.discount_rate);
  const min = number(row?.price_min), max = number(row?.price_max);
  if (price !== null && discount !== null && price > 0 && discount > 0) {
   if (price > discount) normal++;
   if (discount > price) reversed++;
   if (rate !== null && price !== discount) {
    const expected = (1 - Math.min(price, discount) / Math.max(price, discount)) * 100;
    const fractionError = Math.abs(rate * 100 - expected), percentError = Math.abs(rate - expected);
    const fractionMatch = rate >= 0 && rate <= 1 && fractionError <= 1 + 1e-9;
    const percentMatch = rate >= 0 && rate <= 100 && percentError <= 1 + 1e-9;
    if (fractionMatch && (!percentMatch || fractionError < percentError)) fractionalRate++;
    else if (percentMatch && (!fractionMatch || percentError < fractionError)) percentRate++;
    else if (!fractionMatch && !percentMatch) mismatchedRate++;
   }
  }
  if (min !== null && max !== null && min > max) warnings.add('PRICE_RANGE_REVERSED');
  if (min !== null && max !== null && min > 0 && min < max) warnings.add('VARIANT_RANGE_NOT_SAME_LISTING');
  if (rate !== null && (rate < 0 || rate > 100)) warnings.add('DISCOUNT_RATE_OUT_OF_RANGE');
 }
 if (reversed) warnings.add('PRICE_DISCOUNT_POSSIBLY_REVERSED');
 if (normal && reversed) warnings.add('PRICE_DISCOUNT_MIXED_MEANING');
 if (percentRate) warnings.add('DISCOUNT_RATE_POSSIBLY_PERCENT');
 if (fractionalRate && percentRate) warnings.add('DISCOUNT_RATE_MIXED_UNITS');
 if (mismatchedRate) warnings.add('DISCOUNT_RATE_MISMATCH');
 for (const name of ['price', 'discount', 'price_min', 'price_max']) {
  // Small amounts are only a signal to check the provider's unit, not proof of an error.
  if (fields[name].count && fields[name].min > 0 && fields[name].median < 1000) warnings.add(`${name.toUpperCase()}_POSSIBLY_WRONG_UNIT`);
 }
 return {fields, candidate: {platform, listing: normal && !reversed ? 'price' : reversed && !normal ? 'discount' : null,
  sale: normal && !reversed ? 'discount' : reversed && !normal ? 'price' : null,
  discountRate: fractionalRate || percentRate ? 'discount_rate' : null,
  rateUnit: fractionalRate && !percentRate ? 'fraction' : percentRate && !fractionalRate ? 'percent' : null}, suspicious: [...warnings]};
}

