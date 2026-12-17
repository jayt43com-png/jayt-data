// can-cu-gia.mjs (16/12 M2, TĐH duyệt): mã nào đủ căn cứ để đứng ô nổi bật và để in giá sau mã.
// Mã không đủ vẫn nằm ở kệ mã, /ma và coupons_applicable (chua_xac_nhan: true); chỉ không làm best_coupon và không trừ vào giá món.
// 16/12 TĐH: nguồn chính thức = nhãn nguồn là tên miền của chính sàn đó, hoặc job ghi rõ nguon_chinh_thuc (API đối tác chính thức).
// Nhìn NHÃN, không nhìn url: mã chép từ trang tổng hợp vẫn mang url shopee.vn/tiki.vn. "(tổng hợp)", iprice, bloggiamgia, t.me... không đạt.
const MIEN_SAN = {shopee: /^(?:[\w-]+\.)*shopee\.vn$/i, lazada: /^(?:[\w-]+\.)*lazada\.vn$/i, tiki: /^(?:[\w-]+\.)*tiki\.vn$/i, tiktok: /^(?:[\w-]+\.)*tiktok\.com$/i, tiktokshop: /^(?:[\w-]+\.)*tiktok\.com$/i, cellphones: /^(?:[\w-]+\.)*cellphones\.com\.vn$/i};
export function nguonChinhThuc(o) {
 const san = String(o?.platform || '').toLowerCase().replace(/\s+/g, ''); // gói sống ghi 'Shopee', 'TikTok Shop'
 const nhan = String((o?.source && typeof o.source === 'object' ? o.source.label : o?.source) || '').trim();
 if (/tổng hợp/iu.test(nhan)) return false;
 if (san === 'tiki' && nhan === 'tiki-promotion-rules') return true; // API mã theo từng món của tiki.vn (scripts/tiki-product-coupons.mjs)
 return o?.nguon_chinh_thuc === true || MIEN_SAN[san]?.test(nhan) === true;
}
// Luật căn cứ dùng chung cho ô nổi bật (datNoiBat) và giá sau mã (best_coupon.du_can_cu).
export function duCanCu(o) {
 if (!o || o.gan_toan_san === true || /gần toàn sàn/iu.test(String(o.terms || ''))) return false; // chính nguồn ghi không áp mọi shop
 // 17/12 TĐH B7: "2 nguồn" = 2 NHÓM nguồn khác nhau khớp đủ 5 trường (lib/can-cu-cheo.mjs). so_nguon đếm cả trang tổng hợp chép nhau nên không còn đủ.
 return Number(o.so_nhom_nguon) >= 2 || o.may_xac_nhan === true || nguonChinhThuc(o);
}

// Chỉ áp khi trả bằng thẻ/ví của một ngân hàng, hoặc phải mua nhiều món: không phải giá mọi khách trả cho một món.
export const THEO_THE_RE = /(?:^|[^\p{L}])(?:thẻ|ngân hàng|trả góp|tín dụng|home credit|\p{L}*bank|visa|mastercard|jcb)(?=[^\p{L}]|$)/iu;
export const MUA_NHIEU_RE = /mua\s+(?:nhiều|càng nhiều|từ\s+\d+\s+(?:sản phẩm|món|sp)|[2-9]\d*\s+(?:sản phẩm|món|sp|tặng|giảm))|khi mua\s+[2-9]\d*/iu;
export function duCanCuGia(c) {
 if (!c || c.chua_xac_nhan === true || c.can_the === true || c.offer_kind === 'BANK_CARD') return false;
 const chu = [c.title, c.name, c.label, c.terms, c.reason, c.description].filter(Boolean).join(' ');
 if (THEO_THE_RE.test(chu) || MUA_NHIEU_RE.test(chu)) return false;
 const nhan = String((c.source && typeof c.source === 'object' ? c.source.label : c.source) || c.source_label || '').trim();
 if (/^tiki:rule-/.test(String(c.voucher_id ?? c.id ?? ''))) return duCanCu({...c, nguon_chinh_thuc: true}); // API mã theo món của tiki.vn
 // Không ghi nguồn: chỉ mã gắn đúng một shop (mã lấy từ feed đối tác theo shop) được dùng; mã toàn sàn không nguồn thì không.
 if (!nhan) return c.scope === 'shop' || Boolean(c.shop_id ?? c.shopId) || (duCanCu(c));
 return duCanCu({...c, platform: c.platform ?? c.merchant, source: {label: nhan}});
}
// TĐH 16/12: giữ cả best_coupon.du_can_cu (M6 đọc) lẫn chua_xac_nhan trong coupons_applicable.
// Lưới cuối trước khi xuất gói: món nào còn giá tính từ mã chưa đủ căn cứ thì về giá sàn. Không bỏ món, không bỏ mã. Trả số đếm theo sàn.
export function chanGiaChuaChac(root) {
 const da = new Set(), dem = {};
 const di = o => {
  if (!o || typeof o !== 'object' || da.has(o)) return;
  da.add(o);
  if (Array.isArray(o)) { for (const x of o) di(x); return; }
  const bc = o.best_coupon;
  if (bc && typeof bc === 'object' && !Array.isArray(bc) && bc.voucher_id) {
   const d = dem[bc.platform || o.platform || '?'] ??= {giu: 0, chan: 0};
   if (duCanCuGia({...bc, platform: bc.platform || o.platform})) { d.giu++; bc.du_can_cu = true; }
   else {
    d.chan++;
    const ds = Array.isArray(o.coupons_applicable) ? o.coupons_applicable : [];
    o.coupons_applicable = ds.some(c => c?.voucher_id === bc.voucher_id) ? ds.map(c => c?.voucher_id === bc.voucher_id ? {...c, chua_xac_nhan: true} : c) : [{...bc, chua_xac_nhan: true}, ...ds];
    delete o.best_coupon; delete o.price_after_coupon; delete o.final_price_view; delete o.coupon_scope;
   }
  }
  if (Array.isArray(o.coupons_applicable)) o.coupons_applicable = o.coupons_applicable.map(c => {
   if (!c || typeof c !== 'object' || c.shipping_only === true) return c;
   const du = duCanCuGia({...c, platform: c.platform || o.platform});
   return du ? {...c, du_can_cu: true} : {...c, du_can_cu: false, chua_xac_nhan: true};
  });
  for (const k of Object.keys(o)) if (k !== 'best_coupon' && k !== 'coupons_applicable') di(o[k]);
 };
 di(root);
 return dem;
}
