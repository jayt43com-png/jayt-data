// Correlations suggest meanings; they do not establish source semantics.
const names = ['price', 'discount', 'discount_rate', 'price_min', 'price_max'];
const number = value => {
 if (value == null || typeof value === 'boolean' || (typeof value === 'string' && !value.trim())) return null;
 const n = Number(value);
 return Number.isFinite(n) ? n : null;
};

export function auditFeedRows(rows, platform) {
 if (!Array.isArray(rows)) throw new TypeError('rows must be an array');
 const fields = {};
 for (const name of names) {
  const values = rows.map(row => number(row?.[name])).filter(n => n !== null).sort((a, b) => a - b);
  const count = values.length, mid = Math.floor(count / 2), equalRate = {};
  for (const other of names.filter(n => n !== name)) {
   const pairs = rows.map(row => [number(row?.[name]), number(row?.[other])]).filter(([a, b]) => a !== null && b !== null);
   equalRate[other] = pairs.length ? pairs.filter(([a, b]) => a === b).length / pairs.length : null;
  }
  fields[name] = {count, min: count ? values[0] : null, max: count ? values[count - 1] : null,
   median: count ? (count % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2) : null,
   zeroRate: count ? values.filter(n => n === 0).length / count : null, equalRate};
 }
 const scores = [];
 for (const listing of names.filter(n => n !== 'discount_rate')) for (const sale of names.filter(n => n !== 'discount_rate' && n !== listing)) {
  let eligible = 0, matches = 0;
  for (const row of rows) {
   const a = number(row?.[listing]), b = number(row?.[sale]), rate = number(row?.discount_rate);
   if (!(a > 0 && b > 0 && rate !== null && rate > 0 && rate <= 100)) continue;
   eligible++;
   if (b < a && Math.abs((rate <= 1 ? rate * 100 : rate) - (1 - b / a) * 100) <= 1) matches++;
  }
  if (matches) scores.push({listing, sale, discountRate: 'discount_rate', matches, eligible});
 }
 scores.sort((a, b) => b.matches - a.matches || b.matches / b.eligible - a.matches / a.eligible);
 const best = scores[0], tied = best && scores.filter(s => s.matches === best.matches && s.matches / s.eligible === best.matches / best.eligible);
 const candidate = tied?.length === 1 && best.matches === best.eligible ? best : null, suspicious = [];
 if (!candidate) suspicious.push(scores.length ? 'AMBIGUOUS_PRICE_FIELDS' : 'INSUFFICIENT_PRICE_EVIDENCE');
 // marketplace-deals.mjs:37-44 rejects missing AT sale, discounts below 20%,
 // and mismatched rates; feed-price-evidence.mjs:6-7 holds invalid prices,
 // non-higher listing prices, and variant ranges. These are audit clues only.
 if (candidate && (candidate.listing !== 'price' || candidate.sale !== 'discount')) suspicious.push('POSSIBLE_FIELD_MEANING_CHANGE');
 if (rows.some(row => { const rate = number(row?.discount_rate); return rate !== null && (rate < 0 || rate > 100); })) suspicious.push('INVALID_DISCOUNT_RATE');
 if (rows.some(row => names.filter(n => n !== 'discount_rate').some(n => { const value = number(row?.[n]); return value !== null && (value < 0 || !Number.isSafeInteger(value)); }))) suspicious.push('POSSIBLE_PRICE_UNIT_ERROR');
 if (rows.some(row => { const min = number(row?.price_min), max = number(row?.price_max); return min !== null && max !== null && min !== max; })) suspicious.push('VARIANT_PRICE_RANGE');
 return {platform, fields, candidate, suspicious};
}
