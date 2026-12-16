// chon-ma.mjs (12/12 M2, T4 bảng kiểm go-live-3, luật 23): chọn sẵn MỘT mã lợi nhất cho đúng món từ kệ ma:<sàn>.
// TĐH 12/12: đủ đơn thì chọn 1 mã; thiếu đơn thì nói còn thiếu bao nhiêu; Lazada, TikTok là "lưu mã trong app trước khi thanh toán", không nói đã giảm;
// ưu đãi theo thẻ ngân hàng (CellphoneS) chỉ ghi điều kiện, không chọn sẵn. Hàm thuần, không import: Worker studio dùng nguyên khối này.
const CM_SAN = { shopee: "shopee", lazada: "lazada", tiktok: "tiktok", tiktokshop: "tiktok", tiki: "tiki", cellphones: "cellphones" };
const CM_THE = /(^|[^\p{L}])(thẻ|ngân hàng|trả góp|tín dụng|home credit|[\p{L}]*bank|visa|mastercard|jcb|ví (điện tử|momo|zalopay|shopeepay|vnpay)|zalopay|momo|shopeepay)(?=[^\p{L}]|$)/iu;
const CM_RIENG = /khách mới|người mới|lần đầu|bạn mới|lazmall|livestream|phiên live|chỉ trong live/iu;
// 16/12 (TĐH): cùng luật với lib/can-cu-gia.mjs (test so hai bản). Mã chưa đủ căn cứ không được chọn sẵn, không tính giá cuối.
const CM_NHIEU = /mua\s+(?:nhiều|càng nhiều|từ\s+\d+\s+(?:sản phẩm|món|sp)|[2-9]\d*\s+(?:sản phẩm|món|sp|tặng|giảm))|khi mua\s+[2-9]\d*/iu;
const CM_MIEN = { shopee: /^(?:[\w-]+\.)*shopee\.vn$/i, lazada: /^(?:[\w-]+\.)*lazada\.vn$/i, tiki: /^(?:(?:[\w-]+\.)*tiki\.vn|tiki-promotion-rules)$/i, tiktok: /^(?:[\w-]+\.)*tiktok\.com$/i, cellphones: /^(?:[\w-]+\.)*cellphones\.com\.vn$/i };
function cmDu(x, san, chu) {
  if (x.chua_xac_nhan === true || x.can_the === true || x.gan_toan_san === true || /gần toàn sàn/iu.test(chu) || CM_NHIEU.test(chu)) return false;
  if (Number(x.so_nguon) >= 2 || x.may_xac_nhan === true || /^tiki:rule-/.test(String(x.voucher_id || x.id || ""))) return true;
  const nhan = String((x.source && typeof x.source === "object" ? x.source.label : x.source) || "").trim();
  if (!nhan) return x.radar !== true && x.ma_ngay !== true && (x.scope === "shop" || x.pham_vi === "rieng_shop" || x.shop_id != null);
  return !/tổng hợp/iu.test(nhan) && (x.nguon_chinh_thuc === true || CM_MIEN[san].test(nhan));
}
const cmSo = (v) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? n : null; };
const cmHan = (x) => Date.parse(x.expiresAt || x.expires_at || "");
// Số tiền bớt thật của một mã trên một mức giá; không đủ dữ kiện (phần trăm không trần) thì null.
function cmBot(x, gia) {
  if (x.kind === "PERCENT") {
    const tran = cmSo(x.max_discount ?? x.giam_toi_da), pt = cmSo(x.value);
    return pt > 0 && pt <= 100 && tran > 0 ? Math.min(Math.floor(gia * pt / 100), tran) : null;
  }
  if (x.kind === "AMOUNT") { const v = cmSo(x.discount_vnd ?? x.value); return v > 0 ? v : null; }
  return null;
}
export function chonMaChoMon(mon, keMa, now = Date.now()) {
  const san = CM_SAN[String(mon && mon.platform || "").toLowerCase()], gia = cmSo(mon && mon.priceVnd);
  const ra = { chon: null, thieu: null, the: [] };
  if (!san || !(gia > 0)) return ra;
  const shop = String(mon.shop_id ?? mon.shopId ?? ""), ten = String(mon.title || mon.name || ""), ung = [], rieng = mon.best_coupon && typeof mon.best_coupon === "object" ? [{ ...mon.best_coupon, id: mon.best_coupon.voucher_id, _rieng: true }] : [];
  for (const x of rieng.concat(Array.isArray(keMa) ? keMa : [])) {
    if (!x || (x.status && x.status !== "AVAILABLE")) continue;
    const han = cmHan(x), kiem = Date.parse((x.source && x.source.checkedAt) || x.checked_at || "");
    if (!(han > now) || !(kiem <= now && now - kiem <= 48 * 3600000)) continue;
    const chu = [x.title, x.terms, x.label, x.pham_vi_nhan].filter(Boolean).join(" "), donTu = cmSo(x.don_toi_thieu ?? x.min_spend);
    const goPath = (x.source && x.source.goPath) || x.goPath || x.go_path || null;
    if (CM_THE.test(chu)) {
      const rieng18 = /iphone/iu.test(chu);
      if (donTu != null && gia >= donTu && (!rieng18 || /iphone (18|duo)/iu.test(ten))) ra.the.push({ voucher_id: x.id, dieu_kien: String(x.title || x.label || "").slice(0, 160), don_tu: donTu, han: new Date(han).toISOString(), goPath });
      continue;
    }
    if (!cmDu(x, san, chu)) continue;
    if (x.new_user_only === true || CM_RIENG.test(chu) || x.freeshipHighlight === true || x.pham_vi === "freeship") continue;
    const dungShop = x.pham_vi === "rieng_shop" || x.scope === "shop"
      ? (shop && x.shop_id != null && String(x.shop_id) === shop) || (Array.isArray(x.mon_cua_shop) && x.mon_cua_shop.some((m) => m && m.goPath && m.goPath === mon.goPath))
      : x.pham_vi === "toan_san";
    // Mã đã gắn riêng cho món (API khuyến mãi Tiki, mã shop Shopee) đã qua kiểm phạm vi ở phía dữ liệu.
    if (!x._rieng && !dungShop) continue;
    if (donTu == null) continue;
    const bot = cmBot(x.kind ? x : { kind: "AMOUNT", discount_vnd: x.save_vnd ?? x.discount_vnd }, Math.max(gia, donTu));
    if (!(bot > 0) || bot >= Math.max(gia, donTu)) continue;
    const code = x.ma_chep || x.code || null, luu = san === "lazada" || san === "tiktok" || !code;
    ung.push({ voucher_id: x.id, code: luu ? null : code, cach: luu ? "luu_trong_app" : "chep_ma", bot_vnd: bot, don_tu: donTu, han: new Date(han).toISOString(), chi_shop: x.shop_ten || x.shop_name || null, nguon: (x.source && x.source.label) || null, goPath, thieu_vnd: Math.max(0, donTu - gia) });
  }
  const du = ung.filter((x) => !x.thieu_vnd).sort((a, b) => b.bot_vnd - a.bot_vnd || Date.parse(a.han) - Date.parse(b.han));
  if (du.length) { const { thieu_vnd, ...m } = du[0]; ra.chon = { ...m, gia_sau_du_kien: gia - m.bot_vnd }; }
  // Chỉ gợi ý mua thêm khi phần thiếu không quá nửa giá món: không đẩy khách tiêu quá tay vì một mã.
  else ra.thieu = ung.filter((x) => x.thieu_vnd <= gia / 2).sort((a, b) => a.thieu_vnd - b.thieu_vnd || b.bot_vnd - a.bot_vnd)[0] || null;
  ra.the = ra.the.sort((a, b) => b.don_tu - a.don_tu).slice(0, 3);
  return ra;
}
