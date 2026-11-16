import {buildVoucherShelf} from './voucher-shelf-builder.mjs';

// Adapter: the voucher shelf items of the snapshot (+ their normalized feed rows) -> the display contract of voucher-shelf-builder.
// A code is shown only when every field the builder demands is real: a basket threshold (feed field or the code's own text), a value, a verified /go path, a shop name for shop codes.
const shopNameOf = row => String(row?.title ?? row?.name ?? '').match(/^\s*\[([^\]]{2,60})\]/u)?.[1]?.trim() || null;
export function voucherHubRecords(items, rowsByKey, {minimumOf, now = Date.now()} = {}) {
 const records = [];
 for (const item of items ?? []) {
  const row = rowsByKey.get(item.id) ?? {};
  const percent = row.discount_percentage != null && !(Number(row.discount_value) > 0);
  const freeship = /^FSV-/iu.test(String(item.code ?? '')) || /freeship|vận chuyển/iu.test(String(row.title ?? '') + ' ' + String(row.description ?? ''));
  const minimum = typeof minimumOf === 'function' ? minimumOf(row) : row.minimum_spend;
  records.push({voucher_id: String(row.id ?? item.id), platform: String(item.platform ?? row.platform ?? row.merchant),
   scope: row.scope === 'shop' ? 'shop' : row.scope === 'platform' ? 'platform_wide' : 'category',
   source: item.source?.label ?? 'accesstrade', observed_at: row.observed_at ?? item.source?.checkedAt, checked_at: item.source?.checkedAt,
   expires_at: item.expires_at ?? item.expiresAt, code: item.code, terms: item.terms ?? row.description, go_path: item.goPath,
   min_spend: Number.isSafeInteger(minimum) && minimum >= 0 ? minimum : undefined, new_user_only: row.new_customer_only === true, category_ids: [],
   kind: percent ? 'PERCENT' : freeship ? 'FREESHIP' : 'AMOUNT',
   value: percent ? Number(row.discount_percentage) : Number(row.discount_value) > 0 ? Number(row.discount_value) : Number(row.max_value),
   max_discount: Number(row.max_value) > 0 ? Number(row.max_value) : undefined,
   ...(row.scope === 'shop' ? {shop_id: row.shop_id == null ? undefined : String(row.shop_id), shop_name: shopNameOf(row) ?? undefined} : {})});
 }
 return records;
}
export function voucherHub(items, rowsByKey, options = {}) {
 const shelf = buildVoucherShelf(voucherHubRecords(items, rowsByKey, options), {now: options.now ?? Date.now()});
 const counts = Object.fromEntries(Object.entries(shelf.segments).map(([key, list]) => [key, list.length]));
 return {...shelf, segmentCounts: counts};
}
