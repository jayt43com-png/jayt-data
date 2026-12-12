// 12/12 M1 (TĐH, M7 bắt lỗi): reason "Giảm X% · tiết kiệm Yđ · ..." do deal-selector viết từ số sàn tự khai,
// sau đó saving_vnd và price_original được tính lại theo lịch sử giá (history-saving, strike guard) nhưng reason giữ số cũ
// -> khách đọc "tiết kiệm 195.000đ" trong khi bớt thật 35.000đ (giá giả). Bước cuối: số trong reason luôn lấy từ saving_vnd.
const DAU = /^Giảm \d+% · tiết kiệm [\d.]+đ · /u;
const tien = n => new Intl.NumberFormat('vi-VN').format(Math.round(n)).replace(/,/g, '.') + 'đ';

export function khopReasonTietKiem(it) {
 if (!it || typeof it.reason !== 'string' || !DAU.test(it.reason)) return false;
 const sv = Number(it.saving_vnd), gia = Number(it.priceVnd);
 const goc = Number(it.price_original) > 0 ? Number(it.price_original) : gia + sv;
 const cu = it.reason;
 if (Number.isSafeInteger(sv) && sv > 0 && Number.isFinite(gia) && gia > 0 && goc > gia) {
  const pct = Math.floor((sv * 100) / goc);
  it.reason = pct >= 1 ? it.reason.replace(DAU, `Giảm ${pct}% · tiết kiệm ${tien(sv)} · `) : it.reason.replace(DAU, '');
 } else {
  it.reason = it.reason.replace(DAU, '');
 }
 return it.reason !== cu;
}

/** Đếm món reason lệch saving_vnd (số tiền ghi trong reason khác saving_vnd). */
export function demReasonLech(items) {
 let lech = 0;
 for (const it of items || []) {
  const m = typeof it?.reason === 'string' ? /tiết kiệm ([\d.]+)đ/u.exec(it.reason) : null;
  if (m && Number(m[1].replace(/\./g, '')) !== Number(it.saving_vnd)) lech++;
 }
 return lech;
}

export function khopReasonSnapshot(snapshot) {
 let sua = 0;
 for (const sh of snapshot?.shelves || []) for (const it of sh?.items || []) if (khopReasonTietKiem(it)) sua++;
 return sua;
}
