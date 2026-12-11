// 11/12 TĐH (luật 20d, gạch giá trung thực): tính sẵn từ lịch sử giá JayT để Worker chỉ đọc cờ, không đọc price_history.
// series: điểm giá theo ngày (mới nhất mỗi ngày, cũ → mới), mỗi điểm {observed_at, price_vnd}.
// gia_dung_yen_ngay: số ngày gần nhất liên tiếp giá bán = giá hiện tại (null khi lịch sử < 7 ngày).
// gach_co_trong_lich_su: giá gạch từng là giá bán thật (một điểm ≥ 97% giá gạch); null khi lịch sử < 7 ngày hoặc không có giá gạch.
export const MIN_HISTORY_DAYS = 7, STRIKE_TOLERANCE = 0.97;
const DAY = 86400000, OFFSET = 7 * 3600000;

export function honestStrikeFlags({series = [], priceVnd, strikeVnd} = {}) {
 const daily = new Map();
 for (const p of Array.isArray(series) ? series : []) {
  const at = Date.parse(p?.observed_at), price = Number(p?.price_vnd);
  if (Number.isFinite(at) && price > 0) daily.set(Math.floor((at + OFFSET) / DAY), price);
 }
 const days = [...daily.keys()].sort((a, b) => a - b);
 if (days.length < MIN_HISTORY_DAYS) return {gia_dung_yen_ngay: null, gach_co_trong_lich_su: null};
 const current = Number(priceVnd);
 let flat = 0;
 for (let i = days.length - 1; i >= 0 && daily.get(days[i]) === current; i--) flat++;
 const strike = Number(strikeVnd);
 const gach = strike > 0 ? days.some(d => daily.get(d) >= strike * STRIKE_TOLERANCE) : null;
 return {gia_dung_yen_ngay: flat, gach_co_trong_lich_su: gach};
}
