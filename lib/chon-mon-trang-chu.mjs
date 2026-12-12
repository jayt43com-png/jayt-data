// lib/chon-mon-trang-chu.mjs (12/12 M1, TRANG_CHU_GO_LIVE_3.md mục 7 việc 3): bộ chọn trang chủ.
// - mon_lon: một món cho mỗi mức tiền 50K/100K/200K/500K. Bắt buộc có căn cứ trong lịch sử giá JayT (deal_history >= 7 ngày,
//   qua lib/lich-su-gia.mjs): đang thấp nhất 30 ngày, hoặc rẻ hơn tuần trước, hoặc giá không tăng so với tuần trước. Không có thì null.
// - nam_mon: đúng 5 nhu cầu (học, làm, mặc, ăn uống, nhà trọ), mỗi nhu cầu một món <= 200.000đ khi có; ưu tiên dưới 100.000đ (đích >= 60%).
// - Chốt bộ một lần mỗi ngày (06:00 giờ VN). Trong ngày chỉ thay món khi món hết trong nguồn, hết điều kiện hoặc TĂNG giá (luật 19b).
// - hom_qua: tối đa 3 món của bộ lần trước kèm giá đọc lại hôm nay (giữ / hạ / tăng). Chỉ món có giá đọc thật trong 24 giờ.
// Giá lớn = priceVnd (giá khách thấy ở sàn, luật 19e); giá sau mã đi kèm ở final_price_view. Không bịa giá gốc, không câu chữ (M7 viết).
import {tomTatLichSu} from './lich-su-gia.mjs';
import {classifyItemCategory} from './item-category.mjs';
import {tenSaiChinhTa} from './chinh-ta-viet.mjs'; // 12/12 TĐH F2: tên sai chính tả không lên trang chủ
import {isChildrenBook, isExcludedJunkSku, isNicheAccessory, isBulkyAppliance, isMassAppealItem} from './hero-pick.mjs';

export const MUC_TIEN = [50000, 100000, 200000, 500000];
export const MUC_MAC_DINH = 100000;
export const NHU_CAU = ['hoc', 'lam', 'mac', 'an', 'tro'];
export const KHOA_KV = 'trang-chu:chon';
const GIO = 3600e3, VN = 7 * GIO, TUOI_TOI_DA = 6 * GIO, TUOI_HOM_NAY = 24 * GIO, GIAM_TOI_THIEU = 15;
const NHOM = {
  hoc: ['Sách', 'Văn phòng phẩm'],
  lam: ['Điện tử', 'Phụ kiện', 'electronic_accessories', 'phone_tablets'],
  mac: ['Thời trang', 'Giày dép'],
  an: ['Thực phẩm & đồ uống'],
  tro: ['Gia dụng', 'domestic_application', 'lifestyle'],
};

// Ngày của bộ chọn: đổi lúc 06:00 giờ VN.
export const ngayChot = (now) => new Date(now + VN - 6 * GIO).toISOString().slice(0, 10);
export const histKey = (domain, id) => `${domain}|${String(id).split(':').pop()}`;

export function nhuCau(x) {
  const cat = classifyItemCategory(x?.name, x?.category).category;
  for (const k of NHU_CAU) if (NHOM[k].includes(cat)) return k;
  return null;
}

const tuoi = (x, now) => now - Date.parse(x?.observed_at || x?.observedAt || '');

// Món chỉ vừa một đời máy (ốp lưng, kính cường lực, dây đeo đồng hồ) không hợp số đông: không lên trang chủ (vẫn ở /mua).
export const VUA_MOT_MAY = /(?<![\p{L}])(?:ốp lưng|ốp điện thoại|bao da|miếng dán|kính cường lực|cường lực|dây đeo apple watch|dây đeo đồng hồ)(?![\p{L}])/iu;
// Điều kiện chung của mọi món được chọn: ảnh thật, link JayT, giá đọc trong 6 giờ, giảm đã kiểm >= 15%, không cờ giá gạch giả.
export function duDieuKien(x, now) {
  const p = Number(x?.priceVnd);
  return !!x && /^https:\/\//.test(String(x.image || '')) && String(x.goPath || '').startsWith('/go/') &&
    Number.isSafeInteger(p) && p >= 10000 && p <= MUC_TIEN[MUC_TIEN.length - 1] && tuoi(x, now) <= TUOI_TOI_DA &&
    Number(x.discountRate) >= GIAM_TOI_THIEU && x.unverifiedDiscount !== true && x.list_over_history !== true &&
    x.gach_co_trong_lich_su !== false && !(Number(x.gia_dung_yen_ngay) >= 7) && x.het_mua !== true && x.stock_left !== 0 &&
    !tenSaiChinhTa(x.name) && !VUA_MOT_MAY.test(String(x.name || '').normalize('NFC')) && !isExcludedJunkSku(x) && !isChildrenBook(x) && !isNicheAccessory(x) && !isBulkyAppliance(x);
}

// Căn cứ lịch sử JayT: 3 = thấp nhất 30 ngày (giá có đổi), 2 = rẻ hơn tuần trước, 1 = không tăng so với tuần trước. 0 = không có.
export function canCu(x, ds, now) {
  const ls = ds?.length ? tomTatLichSu(ds, x.priceVnd, now) : null;
  if (!ls) return {hang: 0};
  const p = Number(x.priceVnd), tt = ls.gia_tuan_truoc;
  const goc = {so_ngay: ls.so_ngay_lich_su, gia_min_30n: ls.gia_min_30n, gia_min_30n_ngay: ls.gia_min_30n_ngay, ...(tt != null ? {gia_tuan_truoc: tt} : {})};
  if (ls.dang_thap_nhat_30n && ls.gia_doi_30n) return {hang: 3, loai: 'thap-nhat-30n', ...goc};
  if (tt != null && p < tt) return {hang: 2, loai: 're-hon-tuan-truoc', ...goc};
  if (!ls.dang_cao_hon_tuan_truoc) return {hang: 1, loai: 'khong-tang-7n', ...goc};
  return {hang: 0};
}

export function the(x, cc) {
  const o = {id: x.id, platform: x.platform, domain: x.domain, name: x.name, image: x.image, priceVnd: x.priceVnd,
    listingPriceVnd: x.listingPriceVnd, discountRate: x.discountRate, goPath: x.goPath, affiliateUrl: x.affiliateUrl,
    observedAt: x.observed_at || x.observedAt};
  if (x.final_price_view) o.final_price_view = x.final_price_view;
  if (x.best_coupon) o.best_coupon = x.best_coupon;
  if (cc?.hang) { const {hang, ...r} = cc; o.can_cu = r; }
  return o;
}

// Món lớn: căn cứ lịch sử là điều kiện, điểm ưu tiên món đời thường hợp túi (sách chỉ đứng khi mức đó không có món khác).
const laSach = (x) => classifyItemCategory(x?.name, x?.category).category === 'Sách';
const diemLon = (x, cc, muc, duoi) => cc.hang * 25 + Number(x.discountRate) + (x.priceVnd > duoi ? 50 : 0) + (isMassAppealItem(x) ? 40 : 0) - (laSach(x) ? 60 : 0);
const diemNam = (x, cc) => cc.hang * 12 + Number(x.discountRate) + (x.priceVnd <= 100000 ? 40 : 15) + (isMassAppealItem(x) ? 10 : 0);
export const TRAN_NAM_MON = 200000; // 5 món: chỉ món <= 200.000đ khi nhu cầu đó có; không có mới lên tới 500.000đ.

// items: mọi món deals:<sàn>; hist: Map histKey -> [{price_vnd, observed_at}]; truoc: payload trang-chu:chon lần trước (hoặc null).
// tranh: id món nhường cho banner, không đưa vào mon_lon và nam_mon.
// lamLai: bỏ bộ đã chốt trong ngày (chỉ dùng khi sửa luật chọn), vẫn giữ bộ "hôm qua".
export function chonTrangChu(items, hist, truoc, now = Date.now(), {lamLai = false, tranh = new Set()} = {}) {
  const ngay = ngayChot(now), byId = new Map();
  for (const x of items || []) if (x?.id != null && !byId.has(x.id)) byId.set(x.id, x);
  const ok = [...byId.values()].filter((x) => duDieuKien(x, now) && !tranh.has(x.id));
  const cc = new Map(ok.map((x) => [x.id, canCu(x, hist?.get(histKey(x.domain, x.id)), now)]));
  const cungNgay = truoc?.ngay === ngay ? truoc : null, dung = new Set(), chot = lamLai ? null : cungNgay;
  // Giữ món đã chốt trong ngày nếu còn đủ điều kiện, còn trong mức và không tăng giá so với lúc chốt.
  const giu = (cu, hopLe) => {
    if (!cu?.id || dung.has(cu.id) || tranh.has(cu.id)) return null;
    const x = byId.get(cu.id);
    if (!x || !duDieuKien(x, now) || !hopLe(x) || Number(x.priceVnd) > Number(cu.priceVnd)) return null;
    return x;
  };
  const mon_lon = {}, thieu = [];
  MUC_TIEN.forEach((muc, i) => {
    const duoi = i ? MUC_TIEN[i - 1] : 0, hop = (x) => x.priceVnd <= muc && cc.get(x.id)?.hang > 0;
    let x = giu(chot?.mon_lon?.[muc], hop);
    // Có món giảm thật theo lịch sử (hạng >= 2) thì chỉ chọn trong nhóm đó; hạng 1 (không tăng) chỉ là dự phòng.
    // 12/12 TĐH F2 (Điều 0): thứ tự nhóm = đời thường giảm thật > đời thường không tăng > sách giảm thật > sách không tăng.
    const mucNay = ok.filter((y) => !dung.has(y.id) && hop(y));
    const nhom = [(y) => !laSach(y) && cc.get(y.id).hang >= 2, (y) => !laSach(y), (y) => cc.get(y.id).hang >= 2, () => true]
      .map((f) => mucNay.filter(f)).find((g) => g.length) || [];
    if (!x) x = nhom.sort((a, b) => diemLon(b, cc.get(b.id), muc, duoi) - diemLon(a, cc.get(a.id), muc, duoi) || a.priceVnd - b.priceVnd)[0];
    if (x) { dung.add(x.id); mon_lon[muc] = the(x, cc.get(x.id)); } else { mon_lon[muc] = null; thieu.push('mon_lon_' + muc); }
  });
  const nam_mon = [], sanDung = new Map();
  for (const k of NHU_CAU) {
    const hop = (x) => nhuCau(x) === k;
    const cu = chot?.nam_mon?.find((m) => m.nhu_cau === k);
    let x = giu(cu, hop);
    const conLai = ok.filter((y) => !dung.has(y.id) && hop(y)), re = conLai.filter((y) => y.priceVnd <= TRAN_NAM_MON);
    if (!x) x = (re.length ? re : conLai).sort((a, b) =>
      (diemNam(b, cc.get(b.id)) - 15 * (sanDung.get(b.platform) || 0)) - (diemNam(a, cc.get(a.id)) - 15 * (sanDung.get(a.platform) || 0)) || a.priceVnd - b.priceVnd)[0];
    if (x) { dung.add(x.id); sanDung.set(x.platform, (sanDung.get(x.platform) || 0) + 1); nam_mon.push({nhu_cau: k, ...the(x, cc.get(x.id))}); } else thieu.push('nam_mon_' + k);
  }
  // Bộ lần trước: cùng ngày thì giữ nguyên bộ hôm qua đã tính; sang ngày mới thì bộ của lần chốt trước thành "hôm qua".
  const goc = cungNgay ? truoc.hom_qua_goc : truoc?.ngay && truoc.ngay < ngay ? {ngay: truoc.ngay, mon: [...Object.values(truoc.mon_lon || {}), ...(truoc.nam_mon || [])].filter(Boolean).map((m) => ({...m}))} : null;
  const hom_qua = soHomQua(goc, byId, now);
  return {v: 1, generatedAt: new Date(now).toISOString(), ngay, muc_mac_dinh: MUC_MAC_DINH, mon_lon, nam_mon, hom_qua,
    ...(goc ? {hom_qua_goc: goc} : {}), thieu,
    do: {ung_vien: ok.length, co_lich_su: [...cc.values()].filter((c) => c.hang > 0).length,
      nam_duoi_100k: nam_mon.filter((m) => m.priceVnd <= 100000).length}};
}

// 3 món của bộ trước, giá hôm nay đọc lại từ nguồn (trong 24 giờ). Hạ giá lên trước, rồi giữ giá, rồi tăng (nói thật cả khi tăng).
export function soHomQua(goc, byId, now) {
  if (!goc?.mon?.length) return null;
  const thu = {ha: 0, giu: 1, tang: 2}, seen = new Set(), mon = [];
  for (const m of goc.mon) {
    if (!m?.id || seen.has(m.id)) continue;
    seen.add(m.id);
    const x = byId.get(m.id), cu = Number(m.priceVnd), moi = Number(x?.priceVnd);
    if (!x || !(cu > 0) || !(moi > 0) || !(tuoi(x, now) <= TUOI_HOM_NAY)) continue;
    const trang_thai = moi < cu ? 'ha' : moi > cu ? 'tang' : 'giu';
    mon.push({...the(x, m.can_cu ? {hang: 1, ...m.can_cu} : null), gia_hom_qua: cu, gia_hom_nay: moi, chenh: moi - cu, trang_thai});
  }
  mon.sort((a, b) => thu[a.trang_thai] - thu[b.trang_thai] || a.chenh - b.chenh);
  return {ngay: goc.ngay, mon: mon.slice(0, 3)};
}
