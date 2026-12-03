// 03/12 Chủ tịch: kệ sách phải là sách HOT, GIẢM SÂU cho giới trẻ/sinh viên, không phải 138 cuốn luyện tiếng Anh + sách bé từ datafeed.
// Nguồn: danh sách bán chạy của chính Tiki (top_seller) theo ngành giới trẻ đọc; số đã bán + sao là số Tiki công khai.
// Link mua = deep link AccessTrade cùng tiền tố với các dòng Tiki đã kiểm (lấy từ dữ liệu, không viết cứng), rồi đi qua cùng cổng redirect như mọi link.
export const HOT_CATEGORIES = [
 {id: 870, label: 'Kỹ năng sống'}, {id: 846, label: 'Kinh tế'}, {id: 839, label: 'Văn học'},
 {id: 316, label: 'Sách tiếng Việt'}, {id: 1084, label: 'Truyện tranh, manga'}
];
export const HOT_PAGES = 2;
const KIDS_PATH = /(^|\/)393(\/|$)/; // Sách thiếu nhi
export const listingUrl = (category, page) => `https://tiki.vn/api/personalish/v1/blocks/listings?limit=40&category=${category}&sort=top_seller&page=${page}`;

// Tiền tố deep link Tiki của JayT, lấy từ một link đã có trong dữ liệu.
export function tikiDeepLinkPrefix(affiliateUrls = []) {
 for (const value of affiliateUrls) {
  try {
   const u = new URL(value);
   if (u.protocol !== 'https:' || !/^\/deep_link\/\d+\/\d+$/.test(u.pathname)) continue;
   const dest = new URL(u.searchParams.get('url'));
   if (dest.origin === 'https://tiki.vn') return u.origin + u.pathname + '?url=';
  } catch { /* next */ }
 }
 return null;
}

// Một dòng từ API danh sách Tiki -> dòng ứng viên cho bookCandidates; null nếu không đạt (bớt < 20%, bán < 100, sao thấp, sách bé, thiếu id).
export function hotListingRow(item, {prefix, category, now = Date.now()} = {}) {
 const id = String(item?.id ?? ''), spid = String(item?.seller_product_id ?? '');
 const price = Number(item?.price), list = Number(item?.original_price || item?.list_price);
 const sold = Number(item?.quantity_sold?.value ?? 0), rating = Number(item?.rating_average ?? 0), reviews = Number(item?.review_count ?? 0);
 if (!prefix || !/^\d{3,20}$/.test(id) || !/^\d{3,20}$/.test(spid) || !/^[a-z0-9-]{3,200}$/.test(String(item?.url_key ?? ''))) return null;
 if (!Number.isSafeInteger(price) || !Number.isSafeInteger(list) || price <= 0 || price * 100 > list * 80) return null;
 if (!(sold >= 100) || rating > 0 && rating < 4.5 || item?.inventory_status && item.inventory_status !== 'available') return null;
 if (KIDS_PATH.test(String(item?.primary_category_path ?? ''))) return null;
 // url_key của API listing thường đã kèm "-p<id>": không ghép lặp.
 const key = String(item.url_key).replace(new RegExp(`-p${id}$`), '');
 const source = `https://tiki.vn/${key}-p${id}.html?spid=${spid}`;
 return {platform: 'tiki', product_id: id, price_vnd: price, listing_price_vnd: list, affiliate_url: prefix + encodeURIComponent(source), image: item.thumbnail_url ?? null,
  popularity: {sold, rating: rating || null, reviews, category, source: 'TIKI_TOP_SELLER', observed_at: new Date(now).toISOString()}};
}

// Điểm hot: phần trăm bớt × (1 + log10 số đã bán) × hệ số sao. Không có số bán Tiki = 0 (xếp sau, giữ thứ tự cũ).
export function hotScore(row) {
 const sold = Number(row?.popularity?.sold), price = Number(row?.price_vnd), list = Number(row?.listing_price_vnd);
 if (!(sold > 0) || !(price > 0) || !(list > price)) return 0;
 const pct = 100 * (list - price) / list, rating = Number(row.popularity.rating);
 return pct * (1 + Math.log10(1 + sold)) * (rating >= 4.7 ? 1.1 : rating >= 4.5 ? 1 : 0.9);
}

// Sắp xếp ổn định: sách hot trước theo điểm, sách không có số bán giữ thứ tự cũ phía sau.
export function orderByHot(rows) {
 return (Array.isArray(rows) ? rows : []).map((row, index) => ({row, index, score: hotScore(row)}))
  .sort((a, b) => b.score - a.score || a.index - b.index).map(x => x.row);
}

export async function fetchHotRows(http, {prefix, now = Date.now(), categories = HOT_CATEGORIES, pages = HOT_PAGES, paceMs = 400, sleep = ms => new Promise(r => setTimeout(r, ms))} = {}) {
 const rows = [], seen = new Set(), stats = {requests: 0, items: 0, kept: 0, failed: 0};
 if (!prefix) return {rows, stats: {...stats, reason: 'NO_TIKI_DEEPLINK_PREFIX'}};
 for (const cat of categories) for (let page = 1; page <= pages; page++) {
  stats.requests++;
  try {
   const res = await http.get(listingUrl(cat.id, page), {accept: 'application/json'});
   if (res.status !== 200 || !Array.isArray(res.body?.data)) throw Error('HTTP');
   for (const item of res.body.data) {
    stats.items++;
    const row = hotListingRow(item, {prefix, category: cat.label, now});
    if (!row || seen.has(row.product_id)) continue;
    seen.add(row.product_id); rows.push(row); stats.kept++;
   }
  } catch { stats.failed++; }
  await sleep(paceMs);
 }
 return {rows: orderByHot(rows), stats};
}
