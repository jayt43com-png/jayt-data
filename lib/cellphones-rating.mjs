// Sao + số đánh giá CellphoneS lấy từ JSON-LD aggregateRating trên trang món (số công khai của chính sàn).
// Chỉ nhận số hợp lệ: 0 < sao <= 5, số đánh giá nguyên dương. Không có thì không gắn (không đoán).
export const CPS_RATING_MAX_AGE_MS = 7 * 24 * 3600000;

export function parseCellphonesRating(html) {
  const s = String(html || '');
  const m = /"aggregateRating"\s*:\s*\{([^{}]{0,400})\}/.exec(s);
  if (!m) return null;
  const num = key => { const r = new RegExp('"' + key + '"\\s*:\\s*"?(\\d+(?:\\.\\d+)?)"?').exec(m[1]); return r ? Number(r[1]) : NaN; };
  const rating = num('ratingValue'), count = num('reviewCount');
  if (!(rating > 0 && rating <= 5) || !Number.isSafeInteger(count) || count <= 0) return null;
  return {rating_avg: Math.round(rating * 10) / 10, review_count: count};
}

export function cellphonesPdpUrl(rec) {
  for (const raw of [rec?.product_url, rec?.url, rec?.affiliate_url]) {
    if (typeof raw !== 'string' || !raw) continue;
    let u = raw;
    try { const q = new URL(raw).searchParams.get('url'); if (q) u = q; } catch { continue; }
    try { const p = new URL(u); if (p.protocol === 'https:' && p.hostname === 'cellphones.com.vn' && /\.html$/.test(p.pathname)) return p.origin + p.pathname; } catch { /* bỏ */ }
  }
  return '';
}

export const cellphonesKey = pid => `cellphones:cellphones.com.vn:${pid}`;

// Gắn sao cho thẻ CellphoneS còn thiếu; trả số thẻ đã gắn.
export function applyCellphonesRatings(snapshot, file, now = Date.now()) {
  const rows = file && typeof file === 'object' && file.ratings && typeof file.ratings === 'object' ? file.ratings : null;
  if (!rows || !Array.isArray(snapshot?.shelves)) return 0;
  let n = 0;
  for (const shelf of snapshot.shelves) for (const item of (Array.isArray(shelf?.items) ? shelf.items : [])) {
    if (!item || String(item.platform || '').toLowerCase() !== 'cellphones' || Number(item.rating_avg) > 0) continue;
    const r = rows[item.id];
    const at = Date.parse(r?.observedAt || '');
    if (!r || !Number.isFinite(at) || at > now || now - at > CPS_RATING_MAX_AGE_MS) continue;
    if (!(r.rating_avg > 0 && r.rating_avg <= 5) || !Number.isSafeInteger(r.review_count) || r.review_count <= 0) continue;
    item.rating_avg = r.rating_avg; item.rating_value = r.rating_avg; item.review_count = r.review_count;
    item.ratingSource = {provider: 'CELLPHONES_PDP_JSONLD', sourceUrl: r.sourceUrl, observedAt: r.observedAt};
    n++;
  }
  return n;
}
