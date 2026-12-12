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
  if (a) { const v = +a[1], c = +a[2], best = +a[3]; if (best === 100 && v > 0 && v <= 100 && c > 0) return {pct: Math.round(v), count: c}; }
 }
 return null;
}

// 03/12 (Chủ tịch: phim MỚI ra rạp mới cần phân tích): Moveek chưa có điểm khán giả thì lấy tên gốc + năm từ trang Moveek,
// tra Rotten Tomatoes (điểm phê bình) và Letterboxd (điểm khán giả quốc tế). Khớp tên gốc + năm lệch <= 1, không khớp thì bỏ.
export function moveekMeta(html) {
 const s = String(html), i = s.indexOf('</h1>');
 const spans = i < 0 ? [] : [...s.slice(i, i + 700).split('</p>')[0].matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(m => m[1].replace(/\s*·\s*$/, '').trim()).filter(Boolean);
 const year = Number(spans.find(x => /^\d{4}$/.test(x)) || s.match(/"datePublished":"(\d{4})/)?.[1]) || null;
 const orig = spans[0] && !/^\d{4}$/.test(spans[0]) && !/phút$/.test(spans[0]) ? unEnt(spans[0]) : null;
 const director = unEnt(s.match(/"director"\s*:\s*\[\s*\{[^}]*?"name"\s*:\s*"([^"]+)"/)?.[1] || '') || null;
 return {orig, year, director};
}
const unEnt = t => String(t).replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();
// đạo diễn trên trang RT có trùng đạo diễn Moveek không (dùng để nhận phim chiếu lại, vd Spirited Away 2001 chiếu 2025)
export function rtSameDirector(pageHtml, director) {
 if (!director) return false;
 const m = ld(pageHtml).match(/"director"\s*:\s*\[([^\]]*)\]/)?.[1] || '';
 return [...m.matchAll(/"name"\s*:\s*"([^"]+)"/g)].some(x => foldVi(unEnt(x[1])) === foldVi(director));
}
// Tên rạp (Metiz) so với tên Moveek: trùng tên, trùng tên gốc/tên ngắn, hoặc trùng vế sau dấu ':' (>= 3 từ, rạp hay viết sai vế đầu: HEXE/Hexed)
export function filmMatch(ours, name, orig) {
 const clean = s => String(s ?? '').replace(/^\([^)]*\)\s*/u, '').split(/\s+\/\s+/)[0];
 const a = filmKey(clean(ours)), b = filmKey(name), o = filmKey(orig);
 if (!a) return false;
 if (a === b || (o && a === o)) return true;
 const sub = s => foldVi(String(s ?? '').split(':').slice(1).join(' '));
 const sa = sub(clean(ours)), sb = sub(name);
 const long = x => x.split(' ').length >= 3;
 // Moveek đôi khi bỏ dấu ':' (Hexed Thế Giới Phép Thuật): vế sau của bên này là đuôi tên bên kia
 return (long(sa) && (sa === sb || b.endsWith(' ' + sa))) || (long(sb) && a.endsWith(' ' + sb));
}
// Phim đang chiếu Đà Nẵng theo sitemap Moveek (robots.txt cấm /tim-kiem/ nên không dùng ô tìm)
export const moveekDanangSlugs = xml => [...new Set([...String(xml).matchAll(/<loc>https:\/\/moveek\.com(\/phim\/[a-z0-9-]+\/)lich-chieu-da-nang\/<\/loc>/g)].map(m => m[1]))];
// Bài review biên tập Moveek cho phim mới (chưa đủ điểm khán giả): /bai-viet/review-<slug phim>[-.../]<id>, mới nhất trước
export function moveekReviewPost(postsXml, filmSlug) {
 const name = String(filmSlug ?? '').replace(/^\/phim\//, '').replace(/\/$/, '');
 if (!/^[a-z0-9-]{3,}$/.test(name)) return null;
 const re = new RegExp('^https://moveek\\.com/bai-viet/review-' + name + '(?:-[a-z0-9-]+)?/\\d+$');
 return [...String(postsXml).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).find(u => re.test(u)) || null;
}
export function postMeta(html) {
 const s = String(html), title = unEnt(s.match(/og:title" content="([^"]+)"/)?.[1] || '').replace(/\s*[-|]\s*Moveek\s*$/i, '');
 const date = s.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1] || null;
 return title ? {title: title.slice(0, 120), date} : null;
}
const ld = html => [...String(html).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
export function rtPick(searchHtml, orig, year) {
 if (!orig) return null;
 const rows = [];
 for (const m of String(searchHtml).matchAll(/<search-page-media-row([^>]*)>([\s\S]*?)<\/search-page-media-row>/g)) {
  const ry = Number(m[1].match(/release-year="(\d{4})"/)?.[1]), sc = m[1].match(/tomatometer-score="(\d{1,3})"/)?.[1];
  const url = m[2].match(/href="(https:\/\/www\.rottentomatoes\.com\/m\/[a-z0-9_-]+)"/)?.[1], alt = m[2].match(/<img[^>]*alt="([^"]+)"/)?.[1];
  if (!url || !sc || !alt || foldVi(unEnt(alt)) !== foldVi(orig)) continue;
  rows.push({pct: Number(sc), url, year: ry || null});
 }
 if (!year) return rows.length === 1 ? {...rows[0], reissue: true} : null; // không năm: job phải đối đạo diễn
 const same = rows.find(r => year && r.year && Math.abs(r.year - year) <= 1);
 if (same) return same;
 // không có bản cùng năm: chỉ một bản cũ hơn trùng tên -> có thể là phim chiếu lại, job phải đối đạo diễn mới nhận
 const older = rows.filter(r => year && r.year && r.year < year - 1);
 return older.length === 1 && rows.length === 1 ? {...older[0], reissue: true} : null;
}
export function rtCount(pageHtml) {
 const a = ld(pageHtml).match(/"aggregateRating"\s*:\s*\{[^}]*"name"\s*:\s*"Tomatometer"[^}]*\}/)?.[0] || '';
 const c = Number(a.match(/"ratingCount"\s*:\s*(\d+)/)?.[1]);
 return c > 0 ? c : 0;
}
export function letterboxdRating(html, year) {
 const s = String(html), t = s.match(/og:title" content="([^"]+)"/)?.[1] || '';
 if (year && !new RegExp('\\((' + (year - 1) + '|' + year + '|' + (year + 1) + ')\\)').test(t)) return null;
 const a = s.match(/"aggregateRating"\s*:\s*\{[^}]*\}/)?.[0] || '';
 const v = Number(a.match(/"ratingValue"\s*:\s*([\d.]+)/)?.[1]), c = Number(a.match(/"ratingCount"\s*:\s*(\d+)/)?.[1]);
 return v > 0 && v <= 5 && c >= 10 ? {avg: Math.round(v * 10) / 10, count: c} : null;
}

// 04/12 TĐH (Chủ tịch: "Review chi tiết về phim, sách, quán ăn đâu"): lời review thật, ngắn, có nguồn.
// Chỉ lấy câu chữ người dùng đã đăng công khai; tối đa 2 câu/món, <= 160 ký tự, bỏ tên người viết, bỏ review hé lộ tình tiết.
export function clipQuote(s, n = 160, min = 25) {
 let t = unEnt(String(s ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').replace(/\.{3}\s*Xem thêm\s*$/i, '').trim();
 if (t.length < min || /https?:\/\/|\b0\d{9}\b/.test(t)) return '';
 if (t.length <= n) return t;
 const cut = t.slice(0, n), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
 return end >= 60 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:\-–]$/, '') + '…';
}
const pushQ = (arr, q, extra) => { if (q && arr.length < 2 && !arr.some(x => x.text === q)) arr.push({text: q, ...extra}); };
// Tiki /api/v2/reviews (sort hữu ích): ưu tiên người đã mua; kèm phân bố sao.
export function tikiReviewQuotes(j) {
 const items = [];
 const rows = Array.isArray(j?.data) ? j.data : [];
 for (const pass of [true, false]) for (const x of rows) if (Boolean(x?.created_by?.purchased) === pass) { const st = Number(x?.rating); pushQ(items, clipQuote(x?.content), {stars: st >= 1 && st <= 5 ? st : null, bought: pass}); }
 const dist = {};
 for (const k of ['5', '4', '3', '2', '1']) { const c = Number(j?.stars?.[k]?.count); if (Number.isInteger(c) && c >= 0) dist[k] = c; }
 return items.length ? {items, dist: Object.keys(dist).length === 5 ? dist : null} : null;
}
// Trang quán Foody: các khối lời review (rd-des).
export function foodyReviewQuotes(html) {
 const items = [];
 for (const m of String(html).matchAll(/class="rd-des[^"]*"[^>]*>([\s\S]*?)<\/div>/g)) pushQ(items, clipQuote(m[1]), {});
 return items.length ? {items} : null;
}
// Trang phim Moveek, mục "Đánh giá từ cộng đồng": bỏ review hé lộ tình tiết (<details>).
export function moveekCommunityQuotes(html) {
 const s = String(html), a = s.indexOf('id="danh-gia"');
 if (a < 0) return null;
 const sec = s.slice(a, s.indexOf('</section>', a) > a ? s.indexOf('</section>', a) : a + 20000);
 const items = [];
 for (const li of sec.split('<li>').slice(1)) {
  if (/<details/.test(li)) continue;
  const verdict = li.match(/<span[^>]*>\s*(Thích|Không thích)\s*<\/span>/)?.[1] || null;
  const ps = [...li.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map(m => m[1]).filter(x => !/<b>/.test(x));
  pushQ(items, clipQuote(ps[ps.length - 1] || '', 160, 12), {verdict});
 }
 return items.length ? {items} : null;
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
   // lời người đã mua sách (Tiki): gắn cả khi sao đã có từ nguồn khác
   if (b && fresh(b, now) && b.quotes?.items?.length && !it.review && b.url) { it.review = {provider: 'TIKI', quotes: b.quotes.items, dist: b.quotes.dist || null, url: b.url, observedAt: b.observedAt}; out.bookQuotes = (out.bookQuotes || 0) + 1; }
   const v = ledger.venues?.[it.id];
   // 12/12 TĐH: điểm Foody không vào gói production (giao diện tự ẩn dòng điểm)
   if (v && fresh(v, now) && !it.review && String(v.provider || '').toUpperCase() !== 'FOODY' && /^danang-(places|coffee)$/.test(sh.id || '')) { it.review = {provider: v.provider, score: v.score, scale: v.scale, count: v.count, url: v.url, observedAt: v.observedAt, ...(v.quotes?.items?.length ? {quotes: v.quotes.items} : {})}; out.venues++; }
  }
 }
 for (const c of Array.isArray(snapshot.movieShowtimes) ? snapshot.movieShowtimes : []) for (const d of Array.isArray(c?.days) ? c.days : []) for (const mv of Array.isArray(d?.movies) ? d.movies : []) {
  const f = mv?.title && ledger.films?.[filmKey(mv.title)];
  if (!f || !fresh(f, now) || mv.review) continue;
  const list = [];
  if (f.pct > 0 && f.count >= 3 && f.url) list.push({provider: 'MOVEEK', pct: f.pct, count: f.count, url: f.url, observedAt: f.observedAt});
  if (f.critic?.url && f.critic.pct >= 0) list.push({provider: 'RT', pct: f.critic.pct, count: f.critic.count || 0, url: f.critic.url, observedAt: f.observedAt});
  if (f.lb?.url && f.lb.avg > 0) list.push({provider: 'LETTERBOXD', avg: f.lb.avg, count: f.lb.count, url: f.lb.url, observedAt: f.observedAt});
  if (f.post?.url && f.post.title && /^https:\/\/moveek\.com\/bai-viet\//.test(f.post.url)) list.push({provider: 'MOVEEK_POST', title: f.post.title, url: f.post.url, date: f.post.date || null, observedAt: f.observedAt});
  if (f.quotes?.items?.length && f.quotesUrl && /^https:\/\/moveek\.com\//.test(f.quotesUrl)) mv.quotes = {provider: 'MOVEEK', items: f.quotes.items, url: f.quotesUrl};
  if (list.length) { mv.review = list[0]; if (list.length > 1) mv.reviews = list; out.films++; }
  else if (mv.quotes) out.films++;
 }
 return out;
}
