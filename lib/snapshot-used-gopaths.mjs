// 04/12 TĐH: MỘT nguồn cho tập /go mà snapshot dùng. build-snapshot (ghi snapshot-routes) và snapshot-gate (soát lại routes)
// phải tính giống hệt nhau: 14:11 build-snapshot thêm bước gom mọi /go/snapshot- còn cổng không thêm -> SNAPSHOT_REGISTRY_MISMATCH,
// vòng dữ liệu đứng 14:10–21:25, khách thấy Shopee/Lazada/TikTok = 0 deal.
export function snapshotUsedGoPaths(snapshot) {
 const s = snapshot ?? {};
 const used = new Set((s.shelves ?? []).flatMap(shelf => (shelf.items ?? []).map(item => item.goPath)).filter(Boolean));
 for (const detail of s.productDetails ?? []) for (const row of [...(detail.platform_prices ?? []), ...(detail.similar ?? [])]) used.add(row.goPath);
 for (const cell of Object.values(s.assistantCombos?.budgets ?? {})) if (cell?.answer) {
  used.add(cell.answer.product?.goPath); used.add(cell.answer.coupon?.goPath);
 }
 for (const combo of s.assistantCombos?.tonight ?? []) used.add(combo.goPath);
 for (const entry of [...(s.copy?.tips ?? []), ...Object.values(s.copy?.blockLeads ?? {})]) for (const source of entry?.sources ?? []) used.add(source.goPath);
 for (const offer of [...Object.values(s.basketFiller ?? {}), ...Object.values(s.groupBuyOffer ?? {})]) {
  for (const candidate of offer?.fillerCandidates ?? (offer ? [offer] : []))
   for (const source of candidate?.copy?.sources ?? []) used.add(source.goPath);
 }
 for (const shelf of s.shelves ?? []) for (const item of shelf.items ?? []) if (item.best_coupon?.source?.goPath) used.add(item.best_coupon.source.goPath);
 for (const offer of s.listingOffers ?? []) {
  if (offer?.goPath) used.add(offer.goPath);
  if (offer?.best_coupon?.source?.goPath) used.add(offer.best_coupon.source.goPath);
 }
 // Góc sách và mọi khối mới: gom mọi /go/snapshot- có trong snapshot (đúng tập export kiểm BUNDLE_GO_ROUTE_MISSING).
 for (const p of JSON.stringify(s).match(/\/go\/snapshot-[A-Za-z0-9_-]+/g) ?? []) used.add(p);
 used.delete(undefined); used.delete(null);
 return used;
}
