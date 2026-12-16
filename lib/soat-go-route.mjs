// lib/soat-go-route.mjs (17/12 M2, TĐH B1): soát link /go trong gói xuất ra.
// Vòng gói: mọi link thiếu route là dừng export (giữ gói cũ, không đẩy link chết) như luật 30/11.
// Khâu chỉ ghi mã (CHI_MA) dựng gói để lấy kệ vouchers-*: chỉ link của mã thiếu route mới chặn;
// link deal/sách/quán thiếu route là việc của vòng gói, ghi cảnh báo BUNDLE_GO_ROUTE_MISSING_NGOAI_MA, không làm đỏ khâu ghi mã.
export const CHI_MA = new Set(['kv-ma-refresh', 'coupon-shopee-hourly']);

export function soatGoRoute({referenced = [], maRefs = [], have = new Set(), job = ''} = {}) {
  const missing = [...new Set(referenced)].filter(p => !have.has(p));
  const loi = list => list.length ? `BUNDLE_GO_ROUTE_MISSING ${list.length}: ${list.slice(0, 5).join(', ')}` : null;
  if (!CHI_MA.has(job)) return {loi: loi(missing), ngoai_ma: []};
  const ma = new Set(maRefs);
  return {loi: loi(missing.filter(p => ma.has(p))), ngoai_ma: missing.filter(p => !ma.has(p))};
}