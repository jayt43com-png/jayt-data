// ma-pham-vi.mjs (11/12 M2, Chủ tịch qua TĐH: sửa trang /ma). Thêm trường phạm vi cho từng mã, mô tả từ dữ liệu
// nguồn (không bịa điều kiện), xếp mã toàn sàn / freeship / hợp giỏ <= 300K lên trước, mã riêng shop xuống sau,
// gắn mã riêng shop sang món cùng shop_id, và tính "Lợi nhất cho giỏ X" kèm phạm vi. Tên trường: M2_MA_PHAM_VI.md.
import {duCanCu} from './can-cu-gia.mjs';
import {danhCanCuCheo, freeshipDatNoiBat} from './can-cu-cheo.mjs';
export {duCanCu, nguonChinhThuc} from './can-cu-gia.mjs';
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

// 17/12 TĐH B7: mã toàn sàn chưa có căn cứ (dat_noi_bat === false) -> nói điều nguồn ghi, có tên nguồn; JayT không tự cam kết "mọi shop".
export function nguonGhi(it) {
 const san = SAN[it?.platform] || it?.platform || 'sàn';
 const src = it?.source, nhan = String((src && typeof src === 'object' ? src.label : src) || '').replace(/\s*\(.*?\)\s*$/, '').trim();
 return `${nhan || 'nguồn'} ghi áp toàn sàn ${san}`;
}
export function phamViNhan(it, pv = phamVi(it)) {
 const san = SAN[it?.platform] || it?.platform || 'sàn';
 if (pv === 'chuong_trinh' && it?.pham_vi_ghi) return String(it.pham_vi_ghi); // phạm vi ghi đúng như nguồn
 if (pv === 'rieng_shop') return shopTen(it) ? `chỉ shop ${shopTen(it)}` : 'chỉ một shop';
 if (pv === 'freeship') return /xtra/i.test(`${it?.title || ''} ${it?.terms || ''}`) ? `áp ở shop có Freeship Xtra trên ${san}` : 'miễn phí vận chuyển';
 if (pv === 'nganh_hang') { const m = tuTieuDe(it).mon; return m ? `chỉ áp cho ${m}` : 'chỉ một số ngành hàng'; }
 if (pv === 'chuong_trinh') {
  if (/flash\s*sale/i.test(it?.title || '')) return `áp cho món có nhãn Flash Sale trên ${san}`;
  const m = tuTieuDe(it).mon; if (m) return `áp cho món trong chương trình: ${m}`;
  if (phaiLuu(it)) return `chỉ món trong chương trình trên ${san}, lưu mã trong app`;
  return `tự áp cho món trong chương trình trên ${san}`;
 }
 if (it?.dat_noi_bat === false) return nguonGhi(it);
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

// 17/12 TĐH B7 (S69): mã toàn sàn CÓ CĂN CỨ (dat_noi_bat) đứng đầu, giảm nhiều nhất trước; toàn sàn chưa xác nhận xuống cùng hạng freeship.
const TIER = {toan_san: 1, freeship: 1, nganh_hang: 2, chuong_trinh: 2, rieng_shop: 3};
export function sapXep(items) {
 const key = it => {
  if (it.dat_noi_bat === true) return [0, it.pham_vi === 'freeship' ? 1 : 0, -(giamToiDa(it) ?? 0)]; // 17/12 TĐH: mã giảm có căn cứ trước, freeship sau
  const pv = it.pham_vi, min = donToiThieu(it) ?? 0;
  const hop = min <= HOP_GIO_MAX ? 0 : 1;
  return [TIER[pv] ?? 2, hop, -(giamToiDa(it) ?? 0)];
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
   // 17/12 B7: "dùng mọi shop" chỉ nhận mã toàn sàn có căn cứ.
   const b = k === 'dung_moi_shop' ? items.filter(it => it.pham_vi === 'toan_san' && it.dat_noi_bat === true).map(it => ({it, g: giamChoGio(it, gio)})).filter(x => x.g > 0).sort((a, b) => b.g - a.g)[0] : best(pv);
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

export function datNoiBat(o, now = Date.now()) {
 if (o?.pham_vi === 'freeship') return freeshipDatNoiBat(o, now); // 17/12 TĐH: freeship nguồn chính thức, có hạn thật, không câu lạc bộ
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
 danhCanCuCheo(withPv); // 17/12 TĐH B7: 2 nhóm nguồn khớp đủ 5 trường
 for (const o of withPv) { o.dat_noi_bat = datNoiBat(o); if (o.pham_vi === 'toan_san' && !o.dat_noi_bat) { o.pham_vi_nhan = phamViNhan(o, 'toan_san'); o.mo_ta = moTa(o, 'toan_san'); } }
 const sorted = sapXep(withPv);
 const gan = ganMonCuaShop(sorted, deals);
 const dem = {}; for (const it of sorted) dem[it.pham_vi] = (dem[it.pham_vi] || 0) + 1;
 return {items: sorted, loi_nhat_gio: loiNhatGio(sorted), dem_pham_vi: dem, gan_mon_shop: gan, nhom_freeship: nhomFreeship(sorted), toan_san: tomToanSan(sorted)};
}

// 17/12 B7: kéo mã nổi bật (toàn sàn có căn cứ) lên đầu theo mức giảm, phần còn lại giữ nguyên thứ tự; có rank thì đánh lại.
export function xepNoiBat(items = []) {
 const fs = it => (it?.pham_vi === 'freeship' ? 1 : 0); // mã giảm có căn cứ trước, freeship sau
 const nb = items.filter(it => it?.dat_noi_bat === true).sort((a, b) => fs(a) - fs(b) || (giamToiDa(b) ?? b.giam_toi_da ?? 0) - (giamToiDa(a) ?? a.giam_toi_da ?? 0));
 const out = [...nb, ...items.filter(it => it?.dat_noi_bat !== true)];
 return out.some(it => it && 'rank' in it) ? out.map((it, i) => ({...it, rank: i + 1})) : out;
}
// Tóm tắt cho giao diện: bao nhiêu mã toàn sàn, bao nhiêu có căn cứ, mã đứng đầu (null khi không có mã toàn sàn có căn cứ).
export function tomToanSan(items = []) {
 const ts = items.filter(it => it?.pham_vi === 'toan_san'), cc = ts.filter(it => it.dat_noi_bat === true);
 const dau = cc.slice().sort((a, b) => (b.giam_toi_da ?? giamToiDa(b) ?? 0) - (a.giam_toi_da ?? giamToiDa(a) ?? 0))[0];
 // 17/12 TĐH: không có mã giảm toàn sàn có căn cứ thì freeship có căn cứ (đơn tối thiểu thấp nhất) đứng ô; nhãn đúng loại, không "giảm", không "Lợi nhất".
 const fsx = items.filter(it => it?.pham_vi === 'freeship' && it.dat_noi_bat === true).sort((a, b) => (donToiThieu(a) ?? 0) - (donToiThieu(b) ?? 0))[0];
 const o = dau || fsx;
 return {so_ma: ts.length, co_can_cu: cc.length, so_freeship_can_cu: items.filter(it => it?.pham_vi === 'freeship' && it.dat_noi_bat === true).length,
  loai_dau: dau ? 'giam' : fsx ? 'freeship' : null, dau_id: o?.id ?? null, dau_code: o?.code ?? null,
  giam_toi_da: dau ? (dau.giam_toi_da ?? giamToiDa(dau) ?? null) : null,
  nhan_dau: dau ? null : fsx ? `Freeship đơn từ ${vnd(donToiThieu(fsx) ?? 0)}` : null};
}
