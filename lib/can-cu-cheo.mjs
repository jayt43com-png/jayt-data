// can-cu-cheo.mjs (17/12 M2, TĐH duyệt B7 việc 2): căn cứ chéo cho mã toàn sàn và freeship.
// Có căn cứ khi HAI NHÓM NGUỒN KHÁC NHAU cùng ghi một mã và khớp đủ 5 trường:
// mã (hoặc tên voucher khi không có mã), mức giảm, đơn tối thiểu, hạn (cùng ngày giờ VN), phạm vi.
// Ba nhóm: chinh_thuc (AccessTrade / tên miền của chính sàn), telegram (kênh t.me), tong_hop (iprice, bloggiamgia,
// magiamgia, dealngon... cả nhóm tính MỘT nguồn vì chép nhau). Bài Telegram dẫn link về trang tổng hợp tính vào tong_hop.
// Chỉ so mã đang nằm trong cùng một gói (không đọc D1, không gọi mạng): vòng nào nguồn mất mã thì căn cứ mất theo.
// Không so nguon_ds đã gộp sẵn của radar: radar gộp theo bộ số, không so tên voucher, nên chưa đủ 5 trường.
import {giamToiDa, phamVi} from './ma-pham-vi.mjs';

export const TONG_HOP_RE = /tổng hợp|iprice|bloggiamgia|magiamgia|dealngon|mgg\.vn|ma-?giam-?gia|voucher(?:s)?\.vn|coupon|accesstrade\.vn\/blog|santhuong|chiaseuudai|ecomkey/iu;
const MIEN_CHINH_THUC = /(?:^|\.)(?:shopee\.vn|lazada\.vn|tiki\.vn|tiktok\.com|cellphones\.com\.vn)$/i;

const nhanNguon = o => String((o?.source && typeof o.source === 'object' ? o.source.label : o?.source) || '').trim();
const urlNguon = o => String((o?.source && typeof o.source === 'object' ? o.source.url : '') || o?.link_goc || '');

export function nhomNguon(o) {
 const nhan = nhanNguon(o);
 if (!nhan) return o?.nguon_chinh_thuc === true ? 'chinh_thuc' : null;
 if (/^t\.me\//i.test(nhan)) return TONG_HOP_RE.test(`${urlNguon(o)} ${(o?.links || []).join(' ')}`) ? 'tong_hop' : 'telegram';
 if (TONG_HOP_RE.test(nhan)) return 'tong_hop';
 if (o?.nguon_chinh_thuc === true || /accesstrade/i.test(nhan) || nhan === 'tiki-promotion-rules' || MIEN_CHINH_THUC.test(nhan)) return 'chinh_thuc';
 return null; // nguồn lạ (ngân hàng, ví...) không tính là nhóm nào
}

// Ngày theo giờ VN của hạn; không có hạn hoặc hạn giả (năm >= 2030) thì null.
export function ngayHan(o) {
 const t = Date.parse(o?.expiresAt || o?.expires_at || '');
 if (!Number.isFinite(t) || new Date(t).getUTCFullYear() >= 2030) return null;
 return new Date(t + 7 * 3600e3).toISOString().slice(0, 10);
}

const BO_CHU = new Set(['mã', 'ma', 'voucher', 'giảm', 'giá', 'tối', 'đa', 'đơn', 'hàng', 'từ', 'cho', 'khi', 'mua', 'lên', 'đến', 'toàn', 'sàn', 'shopee', 'lazada', 'tiki', 'tiktok', 'shop', 'cellphones', 'off', 'và', 'trên', 'đ', 'k', 'vnđ', 'vnd', 'nghìn', 'triệu', 'tr', 'hôm', 'nay', 'mới', 'nhất']);
export function tenKhoa(o) {
 const t = String(o?.title || o?.name || '').normalize('NFC').toLowerCase()
  .replace(/\d[\d.,]*\s*(?:k|đ|%|nghìn|triệu|tr|vnđ)?/giu, ' ').replace(/[^\p{L}\s]/gu, ' ');
 return [...new Set(t.split(/\s+/).filter(w => w && !BO_CHU.has(w)))].sort().join(' ');
}

const donToiThieu = o => { const v = Number(o?.min_spend ?? o?.minimum_spend); return Number.isFinite(v) && v >= 0 && (v > 0 || o?.min_known === true) ? v : null; };

// Bộ 5 trường để so; thiếu trường nào thì null (không đủ để khớp).
export function khoaKhop(o) {
 const pv = o?.pham_vi ?? phamVi(o);
 if (pv !== 'toan_san' && pv !== 'freeship') return null;
 const han = ngayHan(o), min = donToiThieu(o), kind = String(o?.kind || '').toUpperCase();
 const giam = pv === 'freeship' ? `F|${giamToiDa(o) ?? ''}` : kind === 'PERCENT' ? `P|${Number(o?.value)}|${giamToiDa(o) ?? ''}` : `A|${giamToiDa(o) ?? ''}`;
 if (!han || min === null || (pv !== 'freeship' && (/\|$/.test(giam) || /NaN/.test(giam)))) return null;
 return {san: String(o?.platform || '').toLowerCase().replace(/^tiktokshop$/, 'tiktok'), ma: o?.code ? String(o.code).trim().toUpperCase() : null, ten: tenKhoa(o), giam, min, han, pv};
}

export function khop(a, b) {
 if (!a || !b) return false;
 if (a.san !== b.san || a.giam !== b.giam || a.min !== b.min || a.han !== b.han || a.pv !== b.pv) return false;
 if (a.ma && b.ma) return a.ma === b.ma;
 return a.ten === b.ten; // không có mã chữ (voucher lưu trong app): so tên voucher
}

// Gắn so_nhom_nguon + can_cu_cheo lên mã có cặp khớp ở nhóm khác. Trả số mã được gắn. Mã đã gắn ở vòng trước mà
// vòng này không còn cặp thì gỡ (không giữ căn cứ cũ).
export function danhCanCuCheo(items = []) {
 const ds = items.filter(o => o && typeof o === 'object').map(o => ({o, k: khoaKhop(o), n: nhomNguon(o)}));
 for (const x of ds) { delete x.o.can_cu_cheo; delete x.o.so_nhom_nguon; }
 let dem = 0;
 for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
  const a = ds[i], b = ds[j];
  if (!a.n || !b.n || a.n === b.n || !khop(a.k, b.k)) continue;
  for (const [x, y] of [[a, b], [b, a]]) {
   const nhom = new Set([...(x.o.can_cu_cheo?.nhom || [x.n]), y.n]);
   if (!x.o.can_cu_cheo) dem++;
   x.o.can_cu_cheo = {nhom: [...nhom].sort(), khop_voi: [...new Set([...(x.o.can_cu_cheo?.khop_voi || []), y.o.id ?? null])]};
   x.o.so_nhom_nguon = nhom.size;
  }
 }
 return dem;
}

// Freeship được đứng ô nổi bật (TĐH 17/12): nguồn chính thức hoặc 2 nhóm khớp, có hạn thật, không phải mã câu lạc bộ / thành viên mới.
export const CLB_RE = /club|câu lạc bộ|thành viên mới|khách(?: hàng)? mới|bạn mới|người dùng mới|shopee mart|\bmart\b|\bvip\b|livestream|\blive\b/iu;
export function freeshipDatNoiBat(o, now = Date.now()) {
 if (!o || (o.pham_vi ?? phamVi(o)) !== 'freeship' || (o.status && o.status !== 'AVAILABLE')) return false;
 const t = Date.parse(o.expiresAt || o.expires_at || '');
 if (o.han_kieu === 'con_tren_nguon' || o.han_that === false) {
  // 17/12 TÄH: háº¡n "cĂ²n trĂªn nguá»“n" chá»‰ cho freeship nhĂ³m chĂ­nh thá»©c, lÆ°á»£t Ä‘á»c nguá»“n <= 3 giá».
  const xem = Date.parse(o.xem_lai_luc || '');
  if (o.han_kieu !== 'con_tren_nguon' || nhomNguon(o) !== 'chinh_thuc' || !Number.isFinite(xem) || now - xem > 3 * 3600e3 || !(t > now)) return false;
  return !CLB_RE.test(`${o.title || ''} ${o.terms || ''} ${o.reason || ''}`);
 }
 if (!ngayHan(o) || t <= now) return false;
 if (CLB_RE.test(`${o.title || ''} ${o.terms || ''} ${o.reason || ''}`)) return false;
 return nhomNguon(o) === 'chinh_thuc' || Number(o.so_nhom_nguon) >= 2;
}
