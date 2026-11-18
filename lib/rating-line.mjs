export function ratingLine({ rating_avg, review_count, sold } = {}) {
  if (typeof rating_avg !== 'number' || !Number.isFinite(rating_avg) || rating_avg < 0 || rating_avg > 5 ||
      !Number.isSafeInteger(review_count) || review_count < 5) return null;

  let label = `Đánh giá ${rating_avg.toFixed(1).replace('.', ',')} (${review_count})`;
  if (Number.isSafeInteger(sold) && sold >= 0) {
    const soldLabel = sold >= 1000 ? `${(Math.floor(sold / 100) / 10).toFixed(1).replace('.', ',')}k` : String(sold);
    label += ` · ${soldLabel} đã bán`;
  }
  return { label };
}
