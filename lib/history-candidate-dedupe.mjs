const identifier = value => typeof value === 'string' && value.trim() !== '' ||
 typeof value === 'number' && Number.isFinite(value);
const validPrice = row => (typeof row.price_vnd === 'number' ||
 typeof row.price_vnd === 'string' && row.price_vnd.trim() !== '') &&
 Number.isFinite(Number(row.price_vnd)) && Number(row.price_vnd) > 0;
const observed = row => typeof row.observed_at === 'string' && Number.isFinite(Date.parse(row.observed_at))
 ? Date.parse(row.observed_at) : -Infinity;

// Keep whole observations together: never borrow a price, source or link from another row.
// Groups without a valid price retain their latest observation for the existing gates.
export function dedupeHistoryCandidates(records) {
 const result = [], groups = new Map();
 for (const row of records) {
  if (!row || ![row.platform, row.item_id, row.shop_id].every(identifier)) {
   result.push(row);
   continue;
  }
  const key = JSON.stringify([row.platform, String(row.item_id), String(row.shop_id)]);
  const group = groups.get(key);
  if (!group) {
   groups.set(key, {index: result.length, count: 1});
   result.push({...row, merged_from: 1});
   continue;
  }
  const current = result[group.index];
  const better = validPrice(row) && !validPrice(current) ||
   validPrice(row) === validPrice(current) && observed(row) > observed(current);
  group.count++;
  result[group.index] = {...(better ? row : current), merged_from: group.count};
 }
 return result;
}
