// 10/12 M2 -> M4: nhãn kênh dùng mã, đọc từ chữ nguồn (tiêu đề, mô tả, điều kiện, loại), không đoán.
// kenh: 'live' = chỉ dùng trong phiên livestream; 'flash' = chỉ trong flash sale / khung giờ; 'ngay' = chỉ một thứ trong tuần.
// Mã không có dấu hiệu thì không gắn gì (mặc định dùng thường). Tên shop trong ngoặc vuông (vd [PINKFLASH Official Store]) bị bỏ trước khi đọc.
const LIVE_RE = /livestream|\blive\s*stream|\bmã\s*live\b|\bphiên\s*live\b|\btrong\s*live\b|\bxem\s*live\b|\blive\s*(voucher|deal|sale)\b|\bvoucher\s*live\b/iu;
const FLASH_RE = /flash\s*(sale|deal)s?|khung\s*giờ\s*vàng|giờ\s*vàng/iu;
const DAY_RE = /^\s*\[\s*(thứ\s*[2-7]|chủ\s*nhật)\s*\]/iu;

export function couponChannel(row) {
  if (!row || typeof row !== 'object') return null;
  const title = String(row.title ?? row.name ?? '');
  const shopless = title.replace(/^\s*\[[^\]]{2,60}\]\s*[-–]?\s*/u, (m) => (DAY_RE.test(m) ? m : ''));
  const blob = `${shopless} ${row.description ?? ''} ${row.terms ?? ''} ${row.conditions_text ?? ''} ${row.kind ?? ''}`;
  if (LIVE_RE.test(blob)) return {kenh: 'live'};
  if (FLASH_RE.test(blob)) return {kenh: 'flash'};
  const d = DAY_RE.exec(title);
  if (d) return {kenh: 'ngay', ngay: d[1].replace(/\s+/g, ' ').toLowerCase()};
  return null;
}

// Gắn nhãn vào mọi mã của snapshot (kệ vouchers-* và liveCouponsMulti). Trả số mã được gắn theo kênh.
export function tagCouponChannels(target) {
  const out = {live: 0, flash: 0, ngay: 0};
  const tag = (row) => {
    if (!row || typeof row !== 'object') return;
    const ch = couponChannel(row);
    if (ch) { Object.assign(row, ch); out[ch.kenh]++; }
  };
  const snap = target?.snapshot ?? target;
  for (const sh of Array.isArray(snap?.shelves) ? snap.shelves : []) if (/^vouchers-/.test(sh?.id ?? '')) (sh.items ?? []).forEach(tag);
  for (const list of [target?.liveCouponsMulti, snap?.liveCouponsMulti]) if (Array.isArray(list)) list.forEach(tag);
  return out;
}
