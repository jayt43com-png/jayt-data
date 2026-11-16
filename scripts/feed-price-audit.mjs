const names = ['price', 'discount', 'discount_rate', 'price_min', 'price_max'];
const number = value => {
 if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
 const n = Number(value);
 return Number.isFinite(n) ? n : null;
};

// Ratios use valid numeric observations as their denominator; absent fields have null statistics.
export function auditFeedRows(rows, platform) {
 if (!Array.isArray(rows)) throw new TypeError('rows must be an array');
 const fields = {};
 for (const name of names) {
  const values = rows.map(row => number(row?.[name])).filter(value => value !== null).sort((a, b) => a - b);
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const n = values.length, middle = Math.floor(n / 2);
  fields[name] = {count: n, min: n ? values[0] : null, max: n ? values[n - 1] : null,
   median: n ? (n % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2) : null,
   zeroRatio: n ? (counts.get(0) ?? 0) / n : null,
   equalRatio: n ? [...counts.values()].reduce((max, count) => Math.max(max, count), 0) / n : null};
 }
 let normal = 0, reversed = 0, fractionalRate = 0, percentRate = 0, compared = 0;
 const suspicious = [];
 for (const row of rows) {
  const price = number(row?.price), discount = number(row?.discount), rate = number(row?.discount_rate);
  const min = number(row?.price_min), max = number(row?.price_max);
  if (price !== null && discount !== null && price > 0 && discount > 0) {
   if (price > discount) normal++;
   if (discount > price) reversed++;
   if (rate !== null && price > discount) {
    const expected = 1 - discount / price;
    compared++;
    if (Math.abs(rate - expected) <= 0.01) fractionalRate++;
    if (Math.abs(rate - expected * 100) <= 1) percentRate++;
   }
  }
  if (min !== null && max !== null && min > max && !suspicious.includes('PRICE_RANGE_REVERSED')) suspicious.push('PRICE_RANGE_REVERSED');
 }
 if (reversed) suspicious.push('PRICE_DISCOUNT_POSSIBLY_REVERSED');
 if (compared && percentRate > fractionalRate) suspicious.push('DISCOUNT_RATE_POSSIBLY_PERCENT');
 if (compared && !fractionalRate && !percentRate) suspicious.push('DISCOUNT_RATE_MISMATCH');
 for (const name of ['price', 'discount', 'price_min', 'price_max']) {
  if (fields[name].count && fields[name].min > 0 && fields[name].median < 1000) suspicious.push(`${name.toUpperCase()}_POSSIBLY_WRONG_UNIT`);
 }
 return {fields, candidate: {platform, listing: normal > reversed ? 'price' : reversed > normal ? 'discount' : null,
  sale: normal > reversed ? 'discount' : reversed > normal ? 'price' : null,
  discountRate: compared && (fractionalRate || percentRate) ? 'discount_rate' : null,
  rateUnit: fractionalRate > percentRate ? 'fraction' : percentRate > fractionalRate ? 'percent' : null}, suspicious};
}

