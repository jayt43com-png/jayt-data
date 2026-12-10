// 10/12 M3 (Chu tich: hien so luong thap that, ro va de thay). Mot noi duy nhat dung nhan so luong cho the va trang chi tiet.
// Chi hien khi: so that tu trang/API san (stock_left, voucher_used_pct), co gio doc, doc <= 2 gio. Khong co so thi khong co nhan (cam so gia).
export const STOCK_MAX_AGE_MS = 2 * 3600000;
export const LOW_STOCK_MAX = 50; // chi hien khi con it (Tiki tra tran 1000 cho hang nhieu)
export const VOUCHER_USED_MIN = 50; // chi hien khi ma da dung tu 50%

const fresh = (at, now) => { const t = Date.parse(at ?? ''); return Number.isFinite(t) && t <= now + 300000 && now - t <= STOCK_MAX_AGE_MS; };
const hhmm = (at) => new Date(Date.parse(at) + 7 * 3600000).toISOString().slice(11, 16); // gio Viet Nam

export function stockLabel(item, now = Date.now()) {
  const n = item?.stock_left;
  if (!Number.isSafeInteger(n) || n <= 0 || n > LOW_STOCK_MAX || !fresh(item.stock_read_at, now)) return null;
  return {kind: 'stock', count: n, readAt: item.stock_read_at, text: `Còn ${n} cái · JayT xem lúc ${hhmm(item.stock_read_at)}`};
}

export function voucherUsedLabel(voucher, now = Date.now()) {
  const p = voucher?.voucher_used_pct;
  if (!Number.isFinite(p) || p < VOUCHER_USED_MIN || p >= 100 || !fresh(voucher.voucher_read_at, now)) return null;
  const pct = Math.floor(p);
  return {kind: 'voucher', pct, readAt: voucher.voucher_read_at, text: `Mã đã dùng ${pct}% · JayT xem lúc ${hhmm(voucher.voucher_read_at)}`};
}
