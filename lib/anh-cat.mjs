// lib/anh-cat.mjs (14/12 M2, TĐH F-3 go-live-3): ảnh món tách nền làm sẵn cho banner trang chủ #jt-home-bt.
// Máy khách đang tự tách nền (~1,5 s, phần tử LCP). Worker không giải mã ảnh được nên Actions làm sẵn, ghi D1 jayt_kv (không đổi lược đồ):
//   'anh-cat:<sha1 url ảnh gốc>' = {webp base64 nền trong suốt, sang, w, h, src, observedAt}; 'anh-cat:bang' = danh sách sha1 đạt/loại kèm sang.
// Hàm tách là bản chép nguyên ui/tach-nen.js của studio (lib/tach-nen-khach.cjs), ảnh vào là bản 320px theo nho() như máy khách.
// Phần thuần ở đây (lọc kho, kế hoạch, trần ghi) để test không cần mạng.
import {createHash} from 'node:crypto';
import tachNen from './tach-nen-khach.cjs';

export const LUAT = 3; // 2 (18/12): ảnh từ 2 mảng món trở lên thì loại "nhieu"; 3 (18/12): "dai" nới 2,4 -> 3 (bàn phím). đổi luật tách (chép lại tach-nen-khach.cjs) thì tăng số này: ảnh cũ không còn khớp và được làm lại
export const TIEN_TO = 'anh-cat:', KHOA_BANG = 'anh-cat:bang';
export const GIA_TRAN = 200000, TOI_DA = 300, GIU_GIO = 48, BYTE_TRAN = 30 * 1024, TRAN_GHI_NGAY = 85000, CANH = 320, CANH_KHACH = 380;
export const CDN_ANH = /^https:\/\/(?:salt\.tikicdn\.com|cdn2\.cellphones\.com\.vn|(?:[a-z0-9-]+\.)*slatic\.net|filebroker-cdn\.lazada\.vn|down-vn\.img\.susercontent\.com|p\d+-oec-[a-z]+\.ibyteimg\.com)\//;
export const {cat, nho} = tachNen;

export const sha1 = (u) => createHash('sha1').update(String(u)).digest('hex');
export const khoaAnh = (u) => TIEN_TO + sha1(u);
// 15/12 M4 S54: món trong gói có title, không có name; trước đây sách trong kệ deals lite không bao giờ bị nhận là sách
export const laSach = (x) => /(^|[^\p{L}])(sách|truyện)([^\p{L}]|$)/iu.test(String(x?.name || x?.title || '').normalize('NFC'));

// Cùng bộ lọc "kho" của mountBtV3 (ui/home-v3.js): có ảnh, có đường /go/, 0 < giá <= 200.000đ. Một ảnh một lần.
export function khoBanner(items) {
  const m = new Map();
  for (const x of items || []) {
    const u = String(x?.image || ''), p = Number(x?.priceVnd);
    if (!/^https:\/\//.test(u) || !String(x?.goPath || '').startsWith('/go/') || !(p > 0 && p <= GIA_TRAN) || m.has(u)) continue;
    m.set(u, {url: u, bia: x.__bia === true || laSach(x), san: x.__san || '', ...(x.__uu ? {uu: true} : {})});
  }
  return [...m.values()];
}

// 14/12 M6: kệ deals của bản lite trang chủ (snapshot?part=lite&trang=chu) làm TRƯỚC. Giữ thứ tự kệ,
// món có bớt có căn cứ (discountEvidence hoặc giá gạch > giá) lên trước món còn lại. Trả món dạng deals để đi qua khoBanner.
// 15/12 M4 S54 (Chủ tịch 03:56 "sách hot, sách best seller"): kệ books của CÙNG bản lite (đã xếp theo lượt bán, S53) làm ngay sau món giảm từ 30%,
// để tấm "Sách bán chạy" trang chủ có bìa tách nền. Không thêm lượt đọc D1: cùng một lần GET gói công khai.
export function keUuTien(lite) {
  const keOf = (id) => { const ke = Array.isArray(lite?.shelves) ? lite.shelves.find((s) => (s?.id || s?.key) === id) : lite?.shelves?.[id]; return (Array.isArray(ke) ? ke : Array.isArray(ke?.items) ? ke.items : []).filter((x) => x && typeof x === 'object'); };
  const l = keOf('deals');
  const coBot = (x) => Boolean(x.discountEvidence) || Number(x.listingPriceVnd) > Number(x.priceVnd);
  // 14/12 M6 (fae204a5): do dung bot tu 30% truoc, roi co bot, roi con lai; sach sau cung. sort() giu thu tu ke trong tung nhom.
  const hang = (x) => laSach(x) ? 3 : Number(x.listingPriceVnd) > 0 && 1 - Number(x.priceVnd) / Number(x.listingPriceVnd) >= 0.3 ? 0 : coBot(x) ? 1 : 2;
  const deals = [...l].sort((a, b) => hang(a) - hang(b)).map((x) => ({...x, __san: x.__san || x.platform || '', __uu: true}));
  const sach = keOf('books').map((x) => ({...x, __san: x.__san || x.platform || '', __uu: true, __bia: true})), sau = deals.findIndex((x) => hang(x) > 0);
  return sau < 0 ? [...deals, ...sach] : [...deals.slice(0, sau), ...sach, ...deals.slice(sau)];
}

// Cỡ ảnh máy khách vẽ vào canvas trước khi tách: chỉ thu nhỏ, cạnh dài tối đa 380 (anh() trong tach-nen.js).
export function coKhach(W, H, canh = CANH_KHACH) {
  const t = Math.min(1, canh / Math.max(W, H));
  return {w: Math.max(1, Math.round(W * t)), h: Math.max(1, Math.round(H * t))};
}

// bang: {v, luat, cap_nhat, anh: {sha1: {t: 'dat'|'loai', ly?, sang?, w?, h?, kb?, thay, luc}}}. Bảng khác luật thì làm lại từ đầu.
export function bangRong(now) { return {v: 1, luat: LUAT, cap_nhat: new Date(now).toISOString(), anh: {}}; }
// Đổi luật thì chỉ làm lại ảnh mà luật mới có thể cho kết quả khác (banner chỉ lấy món có trong bảng; xóa trắng bảng là trống banner):
//   luật 1 -> 2 SIẾT: ảnh đạt gắn cu:true để làm lại, còn hiện tới khi có kết quả; ảnh đã loại vẫn loại. Luật 2 -> 3 NỚI "dai": chỉ ảnh loại vì "dai" làm lại.
// Thêm luật mới: ghi rõ vào đây, không rõ thì tăng LUAT_CU_NHAT để làm lại từ đầu.
export const LUAT_CU_NHAT = 1;
export function docBang(p, now) {
  if (!p || !p.anh || typeof p.anh !== 'object') return bangRong(now);
  if (p.luat === LUAT) return p;
  if (!(p.luat >= LUAT_CU_NHAT && p.luat < LUAT)) return bangRong(now);
  return {...p, luat: LUAT, anh: Object.fromEntries(Object.entries(p.anh).filter(([, e]) => e?.t === 'dat' || (e?.t === 'loai' && e.ly !== 'dai')).map(([h, e]) => [h, e.t === 'dat' && p.luat < 2 ? {...e, cu: true} : e]))};
}

// Loại tay (config/anh-cat.json loai_tay: {sha1 12 ký tự: lý do}): ảnh cat() cho đạt nhưng xem mắt thấy bẩn, ví dụ hình minh họa đè lên món nên dính thành một mảng.
// Trả các khóa D1 cần xóa (ảnh đang đạt).
export function loaiTayVao(bang, kho, ds, now) {
  const iso = new Date(now).toISOString(), xoa = [];
  for (const k of kho) { const h = sha1(k.url), e = bang.anh[h]; if (!ds?.[h.slice(0, 12)] || e?.ly === 'tay') continue; if (e?.t === 'dat') xoa.push(TIEN_TO + h); bang.anh[h] = {t: 'loai', ly: 'tay', thay: iso, luc: iso}; }
  return xoa;
}

// Kế hoạch một lượt: cập nhật 'thay' cho ảnh còn trong kho, ảnh mới (chưa có trong bảng, đúng CDN) tối đa toiDa và vừa phần ghi còn lại,
// ảnh rời kho quá 48 giờ thì xóa (ảnh đạt có dòng D1 riêng nên tốn 1 lần ghi).
// conGhi = trần ngày - số dòng đã ghi hôm nay (cả tài khoản); null = không đọc được số thì không ghi gì.
// moiDong: số dòng D1 tính cho mỗi lần ghi/xóa (run 49224514697: upsert jayt_kv trả rows_written = 2, gồm chỉ mục khóa).
// 14/12 TĐH: món trang chủ (uu) trước, còn lại xoay vòng theo sàn để sàn đứng cuối kho (TikTok) không phải chờ.
export function xoaVong(l) {
  const uu = l.filter((k) => k.uu), nhom = new Map();
  for (const k of l) if (!k.uu) { const s = k.san || ''; if (!nhom.has(s)) nhom.set(s, []); nhom.get(s).push(k); }
  const out = [...uu], ds = [...nhom.values()];
  for (let i = 0; out.length < l.length; i++) for (const g of ds) if (i < g.length) out.push(g[i]);
  return out;
}

export function keHoach(kho, bangCu, now, {toiDa = TOI_DA, daGhi = null, tran = TRAN_GHI_NGAY, moiDong = 2} = {}) {
  const bang = {...bangCu, anh: {...bangCu.anh}}, iso = new Date(now).toISOString(), co = new Set();
  for (const k of kho) { const h = sha1(k.url); co.add(h); if (bang.anh[h]) bang.anh[h] = {...bang.anh[h], thay: iso}; }
  const xoa = Object.entries(bang.anh).filter(([h, e]) => !co.has(h) && now - Date.parse(e.thay) > GIU_GIO * 3600e3).map(([h, e]) => ({h, dong: e.t === 'dat'}));
  const ngoai = kho.filter((k) => !CDN_ANH.test(k.url)).length;
  const cho = xoaVong(kho.filter((k) => CDN_ANH.test(k.url) && (!bang.anh[sha1(k.url)] || bang.anh[sha1(k.url)].cu)));
  if (!Number.isFinite(daGhi)) return {bang, moi: [], xoa: [], cho: cho.length, ngoai, ly: 'KHONG_DOC_DUOC_SO_GHI'};
  const xoaDong = xoa.filter((x) => x.dong).length, con = Math.floor((tran - daGhi) / moiDong) - 1 - xoaDong; // 1 = dòng bảng
  if (con < 0) return {bang, moi: [], xoa: [], cho: cho.length, ngoai, ly: 'HET_TRAN_GHI'};
  return {bang, moi: cho.slice(0, Math.min(toiDa, con)), xoa, cho: cho.length, ngoai, ly: cho.length > Math.min(toiDa, con) ? (con < toiDa ? 'CHAM_TRAN_GHI' : 'TOI_DA_LUOT') : 'OK'};
}

export function ghiKetQua(bang, url, r, now) {
  const iso = new Date(now).toISOString(), h = sha1(url);
  bang.anh[h] = r.ok ? {t: 'dat', sang: r.sang, w: r.w, h: r.h, kb: Math.round(r.byte / 102.4) / 10, thay: iso, luc: iso} : {t: 'loai', ly: r.ly, thay: iso, luc: iso};
  return bang;
}
export function xoaKhoi(bang, ds) { for (const x of ds) delete bang.anh[x.h]; return bang; }

// Nội dung dòng ảnh (skill jayt-anh, ảnh phái sinh: ghi nguồn gốc, cách làm, lúc lấy).
export function dongAnh(url, r, now) {
  return {v: 1, luat: LUAT, webp: r.buf.toString('base64'), sang: Math.round(r.sang * 1000) / 1000, w: r.w, h: r.h, bia: !!r.bia, src: url, nho: r.nho,
    observedAt: new Date(now).toISOString(), phai_sinh: {tu: url, cach: 'cat() của ui/tach-nen.js trên bản 320px, nền trong suốt, webp', boi: 'anh-cat.yml (M2)'}};
}

export function bangGon(bang, now) {
  const so = {dat: 0, loai: 0}; for (const e of Object.values(bang.anh)) so[e.t === 'dat' ? 'dat' : 'loai']++;
  return {...bang, cap_nhat: new Date(now).toISOString(), so};
}