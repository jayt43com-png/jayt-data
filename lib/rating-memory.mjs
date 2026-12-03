// 03/12 TĐH (Chủ tịch "Làm theo khối"): khối "món có sao" không được tụt chỉ vì lượt dữ liệu mới thiếu sao.
// Mỗi lượt ghi nhớ sao THẬT đã thấy theo id món (kèm giờ nguồn + /go của món). Lượt sau món thiếu sao thì gắn lại
// sao đã nhớ, chỉ khi: cùng id, cùng /go, giờ nguồn <= 72 giờ (cùng hạn site-snapshot.mjs dùng để gỡ sao cũ).
// Không có giờ nguồn thì không nhớ; quá hạn thì xóa; không bao giờ tự tính hay đoán sao.
import {ratingLine} from './rating-line.mjs';

export const RATING_MEMORY_MAX_AGE_MS = 72 * 3600000;
const validRating = (r, c) => r > 0 && r <= 5 && Number.isSafeInteger(c) && c > 0;
const sourceAt = item => Date.parse(item?.ratingSource?.checkedAt ?? item?.ratingSource?.observedAt ?? '');
const shelfItems = snapshot => (Array.isArray(snapshot?.shelves) ? snapshot.shelves : [])
  .flatMap(shelf => Array.isArray(shelf?.items) ? shelf.items : []).filter(item => item && typeof item.id === 'string');

// Cập nhật bộ nhớ từ các thẻ đang có sao có nguồn; bỏ mục quá hạn. Trả bộ nhớ mới (không sửa bản cũ).
export function rememberRatings(memory, snapshot, now = Date.now()) {
  const rows = {...(memory?.ratings && typeof memory.ratings === 'object' ? memory.ratings : {})};
  for (const item of shelfItems(snapshot)) {
    const rating = Number(item.rating_avg ?? item.rating_value), count = item.review_count;
    const at = sourceAt(item);
    if (!validRating(rating, count) || !Number.isFinite(at) || at > now || !item.goPath) continue;
    // Sao gắn lại giữ nguyên giờ nguồn cũ nên không làm mới hạn (old.observedAt >= at).
    const old = rows[item.id];
    if (old && Date.parse(old.observedAt) >= at) continue;
    rows[item.id] = {rating_avg: rating, review_count: count, goPath: item.goPath, observedAt: new Date(at).toISOString()};
  }
  for (const [id, row] of Object.entries(rows)) {
    const at = Date.parse(row?.observedAt);
    if (!Number.isFinite(at) || at > now || now - at >= RATING_MEMORY_MAX_AGE_MS) delete rows[id];
  }
  return {updatedAt: new Date(now).toISOString(), ratings: rows};
}

// Gắn sao đã nhớ cho thẻ thiếu sao. Trả số thẻ được gắn.
export function applyRatingMemory(snapshot, memory, now = Date.now()) {
  const rows = memory?.ratings && typeof memory.ratings === 'object' ? memory.ratings : null;
  if (!rows) return 0;
  let n = 0;
  for (const item of shelfItems(snapshot)) {
    if (Number(item.rating_avg ?? item.rating_value) > 0) continue;
    const row = rows[item.id];
    const at = Date.parse(row?.observedAt ?? '');
    if (!row || !Number.isFinite(at) || at > now || now - at >= RATING_MEMORY_MAX_AGE_MS) continue;
    if (!item.goPath || row.goPath !== item.goPath || !validRating(row.rating_avg, row.review_count)) continue;
    item.rating_avg = row.rating_avg; item.rating_value = row.rating_avg; item.review_count = row.review_count;
    item.ratingSource = {checkedAt: row.observedAt, goPath: item.goPath};
    if (!item.rating_line) { const line = ratingLine({rating_avg: item.rating_avg, review_count: item.review_count, sold: item.sold}); if (line) item.rating_line = line.label; }
    n++;
  }
  return n;
}
