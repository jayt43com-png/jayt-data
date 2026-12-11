// 12/12 M4 (TĐH CT-02): gắn sao + số đánh giá của CHÍNH SÀN (job đọc trên mây) vào món trước khi build-snapshot dựng thẻ,
// kèm fieldEvidence để snapshotRatingFields đưa ra marketplaceEvidence/ratingSource đúng luật (đúng món, có link nguồn, < 72 giờ).
// Không có số thật, số hỏng hoặc quá hạn thì giữ nguyên món (không hiện sao, không đoán).
import {ratingFields} from './product-ratings.mjs';

export const PLATFORM_RATING_MAX_AGE_MS = 72 * 3600000;

export function withPlatformRating(row, file, now = Date.now()) {
  const rows = file && typeof file === 'object' && file.ratings && typeof file.ratings === 'object' ? file.ratings : null;
  if (!rows || !row || typeof row !== 'object' || row.id == null) return row;
  const platform = String(row.platform ?? row.merchant ?? '').toLowerCase();
  if (platform !== 'cellphones') return row;
  if (Number(row.rating_avg) > 0 && row.fieldEvidence?.rating_avg) return row; // nguồn feed đã có số kèm bằng chứng
  const r = rows[platform + ':' + row.id];
  const at = Date.parse(r?.observedAt || '');
  if (!r || !Number.isFinite(at) || at > now || now - at >= PLATFORM_RATING_MAX_AGE_MS) return row;
  if (!(r.rating_avg > 0 && r.rating_avg <= 5) || !Number.isSafeInteger(r.review_count) || r.review_count <= 0) return row;
  if (typeof r.sourceUrl !== 'string' || !/^https:\/\/cellphones\.com\.vn\/[^\s]+\.html$/.test(r.sourceUrl)) return row;
  const f = ratingFields({rating_avg: r.rating_avg, review_count: r.review_count}, 'cellphones',
    {sourceUrl: r.sourceUrl, productUrl: r.sourceUrl, observedAt: new Date(at).toISOString(), provider: file.provider || 'CELLPHONES_PDP_JSONLD'});
  if (!f.fieldEvidence) return row;
  return {...row, ...f, fieldEvidence: {...(row.fieldEvidence || {}), ...f.fieldEvidence},
    marketplaceEvidence: {...(row.marketplaceEvidence || {}), ...f.marketplaceEvidence}};
}
