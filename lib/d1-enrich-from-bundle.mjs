// V2-11673 phần 2 (03/12 TĐH): vòng dữ liệu đẩy D1 bằng build-snapshot (không qua export-studio-bundle) -> thẻ deal trên D1 thiếu
// mã ghép, giá sau mã, so sàn... Sau mỗi lần export, gắn các trường đó vào snapshot D1 theo id, CÙNG priceVnd, chỉ trường D1 chưa có;
// mã hết hạn (hoặc giá sau mã không nhỏ hơn giá) thì bỏ cả nhóm mã. Cùng luật với khối gắn lại trong _worker.js (studio b6ef86f7).
export const COUPON_KEYS = ['best_coupon', 'price_after_coupon', 'coupon_scope', 'final_price_view'];
export const ENRICH_KEYS = [...COUPON_KEYS, 'cross_compare', 'price_by_platform', 'canonical_group_key', 'shop_id', 'coupons_applicable',
 'price_original', 'saving_vnd', 'deal_tier', 'deal_bucket', 'category', 'unit', 'quantity', 'units_sold', 'swipeGroup'];

export function enrichSnapshotFromBundle(snapshot, bundleSnapshot, {now = Date.now()} = {}) {
 const out = {items: 0, coupons: 0, cross: 0};
 if (!snapshot || !Array.isArray(snapshot.shelves) || !bundleSnapshot || !Array.isArray(bundleSnapshot.shelves)) return out;
 const byId = new Map(), byShelf = new Map();
 for (const sh of bundleSnapshot.shelves) for (const x of Array.isArray(sh?.items) ? sh.items : []) if (x?.id) {
  if (!byId.has(x.id)) byId.set(x.id, x);
  if (!byShelf.has(sh.id + '|' + x.id)) byShelf.set(sh.id + '|' + x.id, x);
 }
 for (const sh of snapshot.shelves) {
  if (!sh || !Array.isArray(sh.items) || /^vouchers-/.test(sh.id || '')) continue;
  sh.items = sh.items.map(it => {
   const s = it?.id && (byShelf.get(sh.id + '|' + it.id) || byId.get(it.id));
   if (!s || !(Number(it.priceVnd) > 0) || Number(s.priceVnd) !== Number(it.priceVnd)) return it;
   const exp = Date.parse(s.best_coupon?.expires_at || s.best_coupon?.expiresAt || '');
   const cpOk = !!s.best_coupon && Number.isFinite(exp) && exp > now && Number(s.price_after_coupon) > 0 && Number(s.price_after_coupon) < Number(it.priceVnd) && !it.best_coupon;
   let add = null;
   for (const k of ENRICH_KEYS) {
    if (s[k] === undefined || s[k] === null || it[k] !== undefined) continue;
    if (COUPON_KEYS.includes(k) && !cpOk) continue;
    (add ??= {})[k] = s[k];
   }
   if (!add) return it;
   out.items++; if (add.best_coupon) out.coupons++; if (add.cross_compare) out.cross++;
   return {...it, ...add};
  });
 }
 return out;
}
