const text = value => typeof value === 'string' && value.trim().length > 0;
const validSku = value => text(value) || Number.isSafeInteger(value) && value >= 0;

function counts(rows) {
 if (!Array.isArray(rows)) throw new TypeError('HISTORY_ARRAY_REQUIRED');
 const result = new Map();
 for (const row of rows) {
  const sku = row?.sku ?? row?.item_id;
  if (!validSku(sku) || !text(row?.platform))
   throw new TypeError('HISTORY_SKU_PLATFORM_REQUIRED');
  for (const field of ['variant_key', 'seller_key']) {
   if (row[field] != null && !text(row[field])) throw new TypeError('HISTORY_VARIANT_SELLER_INVALID');
  }
  const identity = {platform: row.platform, sku: String(sku),
   variant_key: row.variant_key ?? null, seller_key: row.seller_key ?? null};
  const key = JSON.stringify(Object.values(identity));
  const entry = result.get(key);
  if (entry) entry.count++;
  else result.set(key, {...identity, count: 1});
 }
 return result;
}

// Compare the complete stored rows before replacing a history file. No date
// filtering: even an old SKU's last point must survive. The caller must invoke
// this inside its existing read/merge/write lock, before writing or renaming.
// Counts protect each platform/SKU/variant/seller, not just the overall total.
export function assertPriceHistoryNotShrunk(before, after) {
 const previous = counts(before), next = counts(after), shrunk = [];
 for (const [key, entry] of previous) {
  const count = next.get(key)?.count ?? 0;
  if (count < entry.count) {
   const {count: oldCount, ...identity} = entry;
   shrunk.push({...identity, before: oldCount, after: count});
  }
 }
 if (shrunk.length) {
  const error = new Error('PRICE_HISTORY_SHRINK');
  error.code = 'PRICE_HISTORY_SHRINK';
  error.shrunk = shrunk;
  throw error;
 }
 return {skus_before: previous.size, skus_after: next.size,
  points_before: before.length, points_after: after.length};
}
