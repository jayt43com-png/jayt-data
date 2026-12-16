// ma-pham-vi.mjs (11/12 M2, Chủ tịch qua TĐH: sửa trang /ma). Thêm trường phạm vi cho từng mã, mô tả từ dữ liệu
// nguồn (không bịa điều kiện), xếp mã toàn sàn / freeship / hợp giỏ <= 300K lên trước, mã riêng shop xuống sau,
// gắn mã riêng shop sang món cùng shop_id, và tính "Lợi nhất cho giỏ X" kèm phạm vi. Tên trường: M2_MA_PHAM_VI.md.
import {TU_AP_RE} from './item-coupon-matcher.mjs';
export const PHAM_VI = Object.freeze(['toan_san', 'freeship', 'nganh_hang', 'chuong_trinh', 'rieng_shop']);
const SAN = {shopee: 'Shopee', lazada: 'Lazada', tiktokshop: 'TikTok', tiktok: 'TikTok', tiki: 'Tiki', cellphones: 'CellphoneS'};
const HOP_GIO_MAX = 300000;
export const GIO_MAU = Object.freeze([100000, 200000, 300000, 500000]);

export const vnd = n => Math.round(n).toLocaleString('de-DE') + 'đ';
const so = v => (Number.isFinite(+v) && +v > 0 ? +v : null);

export function shopTen(it) {
 if (it?.shop_name) return String(it.shop_name);
 const m = String(it?.title || '').match(/^\[([^\]]{2,60})\]\s*-/);
 return m ? m[1] : null;
}

// Thẻ ngân hàng / ví: chỉ đọc từ chữ nguồn ("thanh toán qua X cho đơn", "[JCB]").
export function theThanhToan(it) {
 const s = `${it?.reason || ''} ${it?.title || ''}`;
 const m = s.match(/thanh toán qua (.{2,40}?) cho đơn/i) || s.match(/^\[(JCB|Visa|Mastercard|VPBank|ZaloPay|MoMo|VNPay|ShopeePay)[^\]]*\]/i) || s.match(/\bthẻ (VPBank|JCB|Visa|Mastercard|TPBank|VIB|HSBC|Techcombank|Sacombank)[\w ]{0,20}/i);
 return m ? m[1].trim() : null;
}

// Số tiền trong chữ nguồn: "500K", "1 Triệu", "120.000đ".
export function soTien(s) {
 const m = String(s || '').match(/^(\d+(?:[.,]\d+)?)\s*(k|nghìn|tr|triệu|đ|vnđ)?/i);
 if (!m) return null;
 const unit = (m[2] || '').toLowerCase();
 if (unit === 'k' || unit === 'nghìn') return Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
 if (unit === 'tr' || unit === 'triệu') return Math.round(parseFloat(m[1].replace(',', '.')) * 1e6);
 const n = Number(m[1].replace(/[.,]/g, ''));
 return n >= 1000 ? n : null;
}
// Chỉ đọc từ tiêu đề nguồn: trần ("tối đa / lên đến X"), đơn tối thiểu ("từ X"), đoạn mô tả món sau "giảm (đến) N%".
export function tuTieuDe(it) {
 // 15/12 S69: "hoá đơn / hóa đơn từ 400K" là đơn tối thiểu, không phải tên hàng "hoá".
 const t = String(it?.title || '').normalize('NFC').replace(/ho[áa]\s*đơn|hóa\s*đơn/giu, 'đơn');
 const max = soTien((t.match(/(?:tối đa|lên đến)\s+([\d.,]+\s*(?:k|nghìn|triệu|tr|đ)?)/i) || [])[1]);
 const min = soTien((t.match(/\btừ\s+([\d.,]+\s*(?:k|nghìn|triệu|tr|đ)?)/i) || [])[1]);
 const sau = (t.match(/giảm(?: giá)?\s+(?:đến\s+)?\d+%\s*(.*)$/i) || [])[1] || '';
 const mon = sau.replace(/(?:tối đa|lên đến)\s+[\d.,]+\s*(?:k|nghìn|triệu|tr|đ)?/ig, '').replace(/(?:cho\s+)?(?:đơn(?: hàng)?|khi mua)?\s*từ\s+[\d.,]+\s*(?:k|nghìn|triệu|tr|đ)?/ig, '').replace(/^(?:cho|khi|mua|sắm|đơn hàng|đơn)\s+/i, '').trim();
 return {max, min, mon: mon.length >= 3 ? mon : '', den: /giảm(?: giá)?\s+đến\s+\d+%/i.test(t)};
}

const THE_RE = /\bbank\b|(?:VP|Techcom|Vietcom|Vietin|Sacom|PVcom|HD|TP|MB|Vikki)\s?bank|\bBIDV\b|\bJCB\b|mastercard|\bvisa\b|home credit|thẻ tín dụng|chủ thẻ/iu;
export function phamVi(it) {
 const sc = String(it?.scope || ''), kind = String(it?.kind || '').toUpperCase(), terms = String(it?.terms || '');
 if (kind === 'FREESHIP' || sc === 'freeship') return 'freeship';
 if (sc === 'shop' || it?.shop_id || /Chỉ áp (cho shop này|tại gian hàng)/i.test(terms) || shopTen(it)) return 'rieng_shop';
 const td = tuTieuDe(it);
 if (sc === 'chuong_trinh' || (!it?.code && (kind === 'AUTO_APPLY' || it?.kenh === 'flash' || it?.is_upto_only || td.den))) return 'chuong_trinh';
 if (sc === 'category' || td.mon) return 'nganh_hang';
 if (THE_RE.test(String(it?.title || ''))) return 'chuong_trinh'; // 16/12: ưu đãi theo thẻ/ngân hàng không phải mã mọi khách dùng được
 return 'toan_san';
}

export function giamToiDa(it) {
 const kind = String(it?.kind || '').toUpperCase();
 if (kind === 'AMOUNT') return so(it.discount_vnd) ?? so(it.value);
 if (kind === 'PERCENT') return so(it.max_discount) ?? so(it.upto_vnd) ?? tuTieuDe(it).max;
 return so(it?.discount_vnd) ?? so(it?.max_discount);
}
const donToiThieu = it => so(it?.min_spend) ?? tuTieuDe(it).min;

// 15/12 S62: voucher không có mã để chép thì khách phải lưu trong app; chỉ gọi "tự áp" khi nguồn ghi rõ.
export const phaiLuu = it => !it?.code && (it?.needs_save === true || (/^(lazada|tiktok|tiktokshop)$/.test(String(it?.platform || '')) && /voucher/iu.test(String(it?.title || '')) && !TU_AP_RE.test(`${it?.title || ''} ${it?.terms || ''}`)));

export function phamViNhan(it, pv = phamVi(it)) {
 const san = SAN[it?.platform] || it?.platform || 'sàn';
 if (pv === 'chuong_trinh' && it?.pham_vi_ghi) return String(it.pham_vi_ghi); // phạm vi ghi đúng như nguồn
 if (pv === 'rieng_shop') return shopTen(it) ? `chỉ shop ${shopTen(it)}` : 'chỉ một shop';
 if (pv === 'freeship') return 'miễn phí vận chuyển';
 if (pv === 'nganh_hang') { const m = tuTieuDe(it).mon; return m ? `chỉ áp cho ${m}` : 'chỉ một số ngành hàng'; }
 if (pv === 'chuong_trinh') {
  if (/flash\s*sale/i.test(it?.title || '')) return `áp cho món có nhãn Flash Sale trên ${san}`;
  const m = tuTieuDe(it).mon; if (m) return `áp cho món trong chương trình: ${m}`;
  if (phaiLuu(it)) return `chỉ món trong chương trình trên ${san}, lưu mã trong app`;
  return `tự áp cho món trong chương trình trên ${san}`;
 }
 const the = theThanhToan(it);
 return the ? `dùng mọi shop · trả bằng ${the}` : 'dùng mọi shop';
}

// Mô tả chỉ ghép từ trường đã có (giảm, trần, đơn tối thiểu, số món áp dụng, phạm vi). Thiếu thì bỏ phần đó.
export function moTa(it, pv = phamVi(it)) {
 const kind = String(it?.kind || '').toUpperCase(), parts = [];
 const max = giamToiDa(it), min = donToiThieu(it);
 if (kind === 'PERCENT' && so(it?.value)) parts.push(`Giảm ${+it.value}%` + (max ? ` tối đa ${vnd(max)}` : ''));
 else if (kind === 'AMOUNT' && max) parts.push(`Giảm ${vnd(max)}`);
 else if (kind === 'FREESHIP') parts.push('Miễn phí vận chuyển' + (max ? ` tối đa ${vnd(max)}` : ''));
 else if (pv === 'chuong_trinh' && so(it?.value) && it?.is_upto_only !== false) parts.push(`Giảm đến ${+it.value}%`);
 if (min) parts.push(`đơn từ ${vnd(min)}`);
 else if (it?.min_known === true) parts.push('không cần đơn tối thiểu');
 if (so(it?.applies_count)) parts.push(`áp cho ${+it.applies_count} món`);
 if (pv !== 'freeship') parts.push(phamViNhan(it, pv));
 return parts.join(' · ');
}

const TIER = {toan_san: 0, freeship: 0, nganh_hang: 1, chuong_trinh: 1, rieng_shop: 2};
export function sapXep(items) {
 const key = it => {
  const pv = it.pham_vi, min = donToiThieu(it) ?? 0;
  const hop = min <= HOP_GIO_MAX ? 0 : 1;
  return [TIER[pv] ?? 1, hop, -(giamToiDa(it) ?? 0)];
 };
 return items.map((it, i) => ({it, i, k: key(it)})).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2] || a.i - b.i).map((x, r) => ({...x.it, rank: r + 1}));
}

export function giamChoGio(it, gio) {
 const min = donToiThieu(it) ?? 0;
 if (min > gio) return 0;
 const kind = String(it.kind || '').toUpperCase();
 if (kind === 'AMOUNT') return Math.min(giamToiDa(it) ?? 0, gio);
 // phần trăm không rõ trần thì không hứa số tiền
 if (kind === 'PERCENT' && so(it.value)) { const cap = giamToiDa(it); return cap ? Math.round(Math.min(gio * +it.value / 100, cap)) : 0; }
 return 0;
}

// "Lợi nhất cho giỏ X": mã dùng mọi shop (toan_san) và mã riêng shop tách riêng, mỗi dòng ghi rõ phạm vi.
export function loiNhatGio(items, gios = GIO_MAU) {
 const out = [];
 for (const gio of gios) {
  const best = pv => items.filter(it => pv.includes(it.pham_vi) && (it.code || pv[0] !== 'rieng_shop')).map(it => ({it, g: giamChoGio(it, gio)})).filter(x => x.g > 0).sort((a, b) => b.g - a.g)[0];
  const row = {gio};
  for (const [k, pv] of [['dung_moi_shop', ['toan_san']], ['rieng_shop', ['rieng_shop']]]) {
   const b = best(pv);
   if (b) row[k] = {giam: b.g, id: b.it.id, code: b.it.code || null, pham_vi: b.it.pham_vi, nhan: `−${vnd(b.g)} · ${SAN[b.it.platform] || b.it.platform} · ${b.it.pham_vi_nhan}`};
  }
  if (row.dung_moi_shop || row.rieng_shop) out.push(row);
 }
 return out;
}

// Mã riêng shop -> món cùng shop_id trên kệ deals (tối đa 6), để giao diện gắn mã vào đúng món.
export function ganMonCuaShop(items, deals = []) {
 const byShop = new Map();
 for (const d of deals) { const s = d?.shop_id != null ? String(d.shop_id) : ''; if (s && d.goPath) { if (!byShop.has(s)) byShop.set(s, []); byShop.get(s).push({goPath: d.goPath, title: d.title_short || d.title || ''}); } }
 let n = 0;
 for (const it of items) { const m = it.shop_id != null && byShop.get(String(it.shop_id)); if (m && m.length) { it.mon_cua_shop = m.slice(0, 6); n++; } }
 return n;
}

// (5) Chuỗi id voucher (FSV-…, dãy số dài) không gõ được: không đưa vào ô mã, khách bấm "Lưu" trong app qua link /go.
const ID_VOUCHER = /^(FSV-\d{6,}|\d{12,})$/i;
export function cachNhap(it) {
 const c = it?.code ? String(it.code).trim() : '';
 if (c && ID_VOUCHER.test(c)) return {loai_nhap: 'luu_trong_app', code: null, ma_chep: null, voucher_id: c, link_luu: it.goPath || null};
 if (c) return {loai_nhap: 'nhap_ma', ma_chep: c};
 return {loai_nhap: it?.pham_vi === 'chuong_trinh' && !phaiLuu(it) ? 'tu_ap' : 'luu_trong_app', ma_chep: null, link_luu: it?.goPath || null};
}
// (8) Freeship cùng sàn gom thành một nhóm: số mã, đơn từ thấp nhất, giảm tối đa cao nhất.
export function nhomFreeship(items) {
 const fs = items.filter(it => it.pham_vi === 'freeship');
 if (!fs.length) return null;
 for (const it of fs) it.nhom = 'freeship';
 const dons = fs.map(it => it.don_tu).filter(v => v != null), maxs = fs.map(it => it.giam_toi_da).filter(v => v != null);
 return {so_ma: fs.length, don_tu_thap_nhat: dons.length ? Math.min(...dons) : null, giam_toi_da_cao_nhat: maxs.length ? Math.max(...maxs) : null, ids: fs.map(it => it.id)};
}

// 16/12 TĐH: nguồn chính thức = nhãn nguồn là tên miền của chính sàn đó, hoặc job ghi rõ nguon_chinh_thuc (API đối tác chính thức).
// Nhìn NHÃN, không nhìn url: mã chép từ trang tổng hợp vẫn mang url shopee.vn/tiki.vn. "(tổng hợp)", iprice, bloggiamgia, t.me... không đạt.
const MIEN_SAN = {shopee: /^(?:[\w-]+\.)*shopee\.vn$/i, lazada: /^(?:[\w-]+\.)*lazada\.vn$/i, tiki: /^(?:[\w-]+\.)*tiki\.vn$/i, tiktok: /^(?:[\w-]+\.)*tiktok\.com$/i, tiktokshop: /^(?:[\w-]+\.)*tiktok\.com$/i, cellphones: /^(?:[\w-]+\.)*cellphones\.com\.vn$/i};
export function nguonChinhThuc(o) {
 const nhan = String((o?.source && typeof o.source === 'object' ? o.source.label : o?.source) || '').trim();
 if (/tổng hợp/iu.test(nhan)) return false;
 if (o?.platform === 'tiki' && nhan === 'tiki-promotion-rules') return true; // API mã theo từng món của tiki.vn (scripts/tiki-product-coupons.mjs)
 return o?.nguon_chinh_thuc === true || MIEN_SAN[o?.platform]?.test(nhan) === true;
}
// Luật căn cứ dùng chung cho ô nổi bật (datNoiBat) và giá sau mã (best_coupon.du_can_cu).
export function duCanCu(o) {
 if (!o || o.gan_toan_san === true || /gần toàn sàn/iu.test(String(o.terms || ''))) return false; // chính nguồn ghi không áp mọi shop
 return Number(o.so_nguon) >= 2 || o.may_xac_nhan === true || nguonChinhThuc(o);
}
// Gắn du_can_cu true/false vào best_coupon và coupons_applicable của mọi món; không bỏ mã, không bỏ món. vouchers: mã trên kệ, để lấy so_nguon/may_xac_nhan.
export function ganCanCu(root, vouchers = []) {
 const ke = new Map(vouchers.filter(v => v?.id).map(v => [String(v.id), v])), da = new Set(), dem = {};
 const xet = (c, plat) => { const v = ke.get(String(c.voucher_id ?? c.id ?? '')); return duCanCu({...(v || {}), ...c, platform: c.platform || plat || v?.platform, source: c.source ?? v?.source, terms: [c.terms, v?.terms].filter(Boolean).join(' ')}); };
 const di = o => {
  if (!o || typeof o !== 'object' || da.has(o)) return;
  da.add(o);
  if (Array.isArray(o)) { for (const x of o) di(x); return; }
  const bc = o.best_coupon;
  if (bc && typeof bc === 'object' && !Array.isArray(bc)) {
   bc.du_can_cu = xet(bc, o.platform);
   const d = dem[bc.platform || o.platform || '?'] ??= {true: 0, false: 0}; d[bc.du_can_cu]++;
  }
  if (Array.isArray(o.coupons_applicable)) for (const c of o.coupons_applicable) if (c && typeof c === 'object') c.du_can_cu = xet(c, o.platform);
  for (const k of Object.keys(o)) if (k !== 'best_coupon' && k !== 'coupons_applicable') di(o[k]);
 };
 di(root);
 return dem;
}
export function datNoiBat(o, now = Date.now()) {
 if (!o || o.pham_vi !== 'toan_san' || (o.status && o.status !== 'AVAILABLE')) return false;
 const het = Date.parse(o.expiresAt || o.expires_at || '');
 if (Number.isFinite(het) && het <= now) return false;
 return duCanCu(o);
}
export function themPhamVi(items, {deals = []} = {}) {
 const withPv = items.map(it => { const pv = phamVi(it); const o = {...it, ...(pv === 'rieng_shop' && !it.scope ? {scope: 'shop'} : {}), ...(pv === 'chuong_trinh' && it.scope === 'platform_wide' ? {scope: 'chuong_trinh'} : {}), pham_vi: pv, pham_vi_nhan: phamViNhan(it, pv), shop_ten: pv === 'rieng_shop' ? shopTen(it) : null, giam_toi_da: giamToiDa(it), don_toi_thieu: donToiThieu(it), don_tu: donToiThieu(it), hop_gio: (donToiThieu(it) ?? 0) <= HOP_GIO_MAX}; o.mo_ta = moTa(o, pv); return o; });
 for (const o of withPv) Object.assign(o, cachNhap(o));
 // 16/12 TĐH: ô nổi bật nhận mã toàn sàn còn hạn có MỘT trong ba: 2 nguồn độc lập, máy xác nhận, hoặc nguồn chính thức của sàn/đối tác.
 // Thiếu cả ba thì false, kể cả mã không phải radar (trang tổng hợp một mình không đạt).
 for (const o of withPv) o.dat_noi_bat = datNoiBat(o);
 const sorted = sapXep(withPv);
 const gan = ganMonCuaShop(sorted, deals);
 const dem = {}; for (const it of sorted) dem[it.pham_vi] = (dem[it.pham_vi] || 0) + 1;
 return {items: sorted, loi_nhat_gio: loiNhatGio(sorted), dem_pham_vi: dem, gan_mon_shop: gan, nhom_freeship: nhomFreeship(sorted)};
}
