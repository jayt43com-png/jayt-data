// 03/12 TĐH (Chủ tịch: phim, quán ăn, sách phải có đánh giá thật): sổ đánh giá từ nguồn công khai.
// Sách: Tiki API sản phẩm (rating_average, review_count, quantity_sold). Quán: Foody (AvgRating /10, TotalReview, đúng chi nhánh theo địa chỉ).
// Phim: Moveek JSON-LD aggregateRating (% thích, số đánh giá). Không bịa: thiếu số thì không gắn.
export const REVIEW_MAX_AGE_MS = 7 * 86400000;

export const foldVi = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const filmKey = t => foldVi(String(t ?? '').replace(/^\([^)]*\)\s*/u, '').replace(/\s*\((?:P|K|T\d+|C\d+)\)\s*$/iu, '').replace(/\s*-\s*(?:T\d+|K|P)\s*$/iu, ''));

// Số nhà + tên đường trong địa chỉ quán JayT phải có trong địa chỉ Foody (chuỗi cửa hàng nhiều chi nhánh).
export function sameBranch(ourAddress, foodyAddress) {
 const a = foldVi(ourAddress), b = foldVi(foodyAddress);
 if (!a || !b) return false;
 // Mọi cặp "số nhà + tên đường" trong địa chỉ của JayT (kể cả "Tầng 4 Vincom, 910A Ngô Quyền"); bỏ "tầng/lầu/lô N".
 for (const m of a.matchAll(/(?:^|\s)(\d+[a-z]?)\s+([a-z]+(?:\s[a-z]+){1,2})/g)) {
  const before = a.slice(Math.max(0, m.index - 6), m.index + 1);
  if (/(tang|lau|lo|kiot|so)\s?$/.test(before.trim()) && !/so\s?$/.test(before.trim())) continue;
  const num = m[1], street = m[2].split(' ').filter(w => !/^(p|q|phuong|quan|tp)$/.test(w)).slice(0, 2).join(' ');
  if (street.split(' ').length < 2) continue;
  if (new RegExp(`(^|\\s)${num}(\\s|$)`).test(b) && b.includes(street)) return true;
 }
 return false;
}

export function pickFoody(items, venue) {
 const nm = foldVi(venue.name_vi || venue.title || venue.name);
 for (const x of Array.isArray(items) ? items : []) {
  const score = Number(String(x?.AvgRating ?? x?.AvgRatingText ?? '').replace(',', '.'));
  const count = Number(x?.TotalReview);
  if (!(score > 0 && score <= 10) || !(Number.isInteger(count) && count > 0) || !/^\/da-nang\//.test(String(x?.DetailUrl || ''))) continue;
  const addrOk = venue.address ? sameBranch(venue.address, x.Address) : false;
  const tok = nm.split(' ').filter(w => w.length > 2), fn = foldVi(x.Name);
  const nameOk = tok.length > 0 && tok.filter(w => fn.includes(w)).length / tok.length >= 0.6;
  if (addrOk && nameOk) return {score: Math.round(score * 10) / 10, scale: 10, count, url: 'https://www.foody.vn' + x.DetailUrl, provider: 'FOODY', name: String(x.Name)};
 }
 return null;
}

export function moveekRating(html) {
 for (const m of String(html).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
  const a = m[1].match(/"aggregateRating"\s*:\s*\{[^}]*"ratingValue"\s*:\s*([\d.]+)[^}]*"ratingCount"\s*:\s*(\d+)[^}]*"bestRating"\s*:\s*(\d+)/);
  if (a) { const v = +a[1], c = +a[2], best = +a[3]; if (best === 100 && v >= 0 && v <= 100 && c > 0) return {pct: Math.round(v), count: c}; }
 }
 return null;
}

const fresh = (r, now) => r && Number.isFinite(Date.parse(r.observedAt)) && now - Date.parse(r.observedAt) <= REVIEW_MAX_AGE_MS;

// Gắn sổ đánh giá vào snapshot (sửa tại chỗ). Trả số đã gắn theo loại.
export function attachReviews(snapshot, ledger, {now = Date.now()} = {}) {
 const out = {books: 0, venues: 0, films: 0};
 if (!snapshot || !ledger) return out;
 for (const sh of Array.isArray(snapshot.shelves) ? snapshot.shelves : []) {
  for (const it of Array.isArray(sh?.items) ? sh.items : []) {
   if (!it?.id) continue;
   const b = ledger.books?.[it.id];
   if (b && fresh(b, now) && !(Number(it.rating_avg) > 0) && !it.marketplaceEvidence) {
    if (b.rating_avg > 0 && b.rating_avg <= 5 && b.review_count > 0) { it.rating_avg = b.rating_avg; it.review_count = b.review_count; }
    if (b.sold > 0 && !(Number(it.units_sold) > 0)) it.units_sold = b.sold;
    if (it.rating_avg > 0 || it.units_sold > 0) { it.ratingSource = {provider: 'TIKI_API', url: b.url, observedAt: b.observedAt}; out.books++; }
   }
   const v = ledger.venues?.[it.id];
   if (v && fresh(v, now) && !it.review && /^danang-(places|coffee)$/.test(sh.id || '')) { it.review = {provider: v.provider, score: v.score, scale: v.scale, count: v.count, url: v.url, observedAt: v.observedAt}; out.venues++; }
  }
 }
 for (const c of Array.isArray(snapshot.movieShowtimes) ? snapshot.movieShowtimes : []) for (const d of Array.isArray(c?.days) ? c.days : []) for (const mv of Array.isArray(d?.movies) ? d.movies : []) {
  const f = mv?.title && ledger.films?.[filmKey(mv.title)];
  if (f && fresh(f, now) && !mv.review) { mv.review = {provider: 'MOVEEK', pct: f.pct, count: f.count, url: f.url, observedAt: f.observedAt}; out.films++; }
 }
 return out;
}
