// 10/12 M5: nguồn quán Đà Nẵng mới thay nguồn cà phê chết (cafe_40_argon còn 2/40 trên trang nguồn).
// Foody trả danh sách JSON (ảnh CDN Shopee, quận, toạ độ, điểm + số đánh giá) và trang quán có giờ mở từng khung, giá món.
// Không đoán: thiếu ảnh, giá, giờ hay quận thì không thành dòng. Mỗi dòng có nguồn, giờ đọc và hạn đọc lại (7 ngày).
export const FOODY = 'https://www.foody.vn';
export const DISTRICTS = ['Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ'];
export const VALID_DAYS = 7;
export const MIN_REVIEWS = 50;
export const MIN_RATING_10 = 7.0;
const BOUNDS = {latMin: 15.93, latMax: 16.17, lngMin: 108.05, lngMax: 108.34};

export function districtOf(text) {
 const s = String(text ?? '').replace(/^(Quận|Q\.)\s*/i, '').trim();
 return DISTRICTS.includes(s) ? s : null;
}

// "<span>&nbsp;06:00 - 10:30</span> ... 15:00 - 21:00" trong khối micro-timesopen -> [["06:00","10:30"],["15:00","21:00"]]
export function parseHours(html) {
 const i = String(html ?? '').indexOf('micro-timesopen');
 if (i < 0) return [];
 const block = html.slice(i, html.indexOf('opening-time-btn', i) > i ? html.indexOf('opening-time-btn', i) : i + 600);
 const out = [];
 for (const m of block.matchAll(/([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-4]):([0-5]\d)/g)) {
  const o = `${m[1]}:${m[2]}`, c = m[3] === '24' ? '23:59' : `${m[3]}:${m[4]}`;
  if (o !== c && !out.some(w => w[0] === o && w[1] === c)) out.push([o, c]);
 }
 return out.slice(0, 3);
}

// <span itemprop="priceRange"> <span>15.000đ - <span>35.000</span>đ -> {min:15000,max:35000}
export function parsePrice(html) {
 const i = String(html ?? '').indexOf('itemprop="priceRange"');
 if (i < 0) return null;
 const nums = (html.slice(i, i + 220).replace(/<[^>]+>/g, ' ').match(/\d{1,3}(?:\.\d{3})+/g) ?? []).map(x => Number(x.replace(/\./g, '')));
 const min = nums[0], max = nums[1] ?? nums[0];
 if (!Number.isSafeInteger(min) || min < 5000 || !Number.isSafeInteger(max) || max < min || max > 2000000) return null;
 return {min, max};
}

const inBounds = (lat, lng) => lat >= BOUNDS.latMin && lat <= BOUNDS.latMax && lng >= BOUNDS.lngMin && lng <= BOUNDS.lngMax;
const isCafe = item => Number(item?.MainCategoryId) === 2 || [].concat(item?.Categories ?? []).some(c => /caf[eé]|dessert/i.test(String(c?.Name ?? '')));

// Một mục danh sách Foody + trang quán -> dòng qua được cổng lib/venue-quality-gate.mjs, hoặc {loi}.
export function foodyRow(item, html, nowIso) {
 if (!item || !item.Id || !item.Name || !item.DetailUrl) return {loi: 'thieu_ten'};
 const district = districtOf(item.District);
 if (!district || String(item.City ?? 'Đà Nẵng') !== 'Đà Nẵng') return {loi: 'ngoai_noi_thanh'};
 const lat = Number(item.Latitude), lng = Number(item.Longitude);
 if (!inBounds(lat, lng)) return {loi: 'toa_do'};
 const image = String(item.PicturePathLarge || item.MobilePicturePath || item.PhotoUrl || '');
 if (!/^https:\/\/down-vn\.img\.susercontent\.com\/[\w-]+@resize_ss640x400$/.test(image)) return {loi: 'anh'};
 const rating = Number(item.AvgRatingOriginal ?? item.AvgRating), reviews = Number(item.TotalReview ?? item.TotalReviews);
 if (!(rating >= MIN_RATING_10) || !(reviews >= MIN_REVIEWS)) return {loi: 'diem_it'};
 const hours = parseHours(html), price = parsePrice(html);
 if (!hours.length) return {loi: 'gio'};
 if (!price) return {loi: 'gia'};
 if (/đã đóng cửa|ngừng kinh doanh|tạm ngưng/i.test(String(html).slice(0, 200000).replace(/<[^>]+>/g, ' ').match(/micro-timesopen[\s\S]{0,300}/)?.[0] ?? '')) return {loi: 'dong_cua'};
 const cafe = isCafe(item), url = FOODY + item.DetailUrl, exp = new Date(Date.parse(nowIso) + VALID_DAYS * 864e5).toISOString();
 const address = `${String(item.Address).trim()}, ${district}, Đà Nẵng`;
 return {row: {
  id: 'foody:' + item.Id, name: String(item.Name).trim().slice(0, 90), name_vi: String(item.Name).trim().slice(0, 90), title: String(item.Name).trim().slice(0, 90), address: address.slice(0, 140), district, lat, lng,
  shelf: cafe ? 'danang-coffee' : 'danang-places', place_type: cafe ? 'Quán cà phê' : 'Quán ăn',
  image, imageSource: url, image_credit: 'Foody',
  price_range: {min_vnd: price.min, max_vnd: price.max, unit: cafe ? 'cup' : 'person', source_url: url, observedAt: nowIso, expires_at: exp},
  hours, open_label: hours.map(w => w.join(' - ')).join(', '), hours_source_url: url,
  rating_avg: Math.round(rating * 10) / 10, rating_scale: 10, review_count: reviews, rating_source_url: url, rating_observed_at: nowIso,
  review_note: `Foody ${String(Math.round(rating * 10) / 10).replace('.', ',')}/10 từ ${reviews} lượt đánh giá`,
  reason: `Foody ${String(Math.round(rating * 10) / 10).replace('.', ',')}/10 từ ${reviews} lượt đánh giá`,
  ...(item.HasDelivery && /^https:\/\/shopeefood\.vn\//.test(String(item.DeliveryUrl)) ? {delivery_url: item.DeliveryUrl} : {}),
  source_url: url, observed_at: nowIso, expires_at: exp, verified: true}};
}

// Chọn tối đa perKind quán mỗi loại: hợp túi trước, rồi điểm có trọng số số đánh giá; xoay vòng theo quận để sinh viên Liên Chiểu, Ngũ Hành Sơn cũng có quán gần.
export function chonQuan(rows, {perKind = 15} = {}) {
 const out = [];
 for (const shelf of ['danang-places', 'danang-coffee']) {
  const cap = shelf === 'danang-coffee' ? 60000 : 100000;
  const score = r => (r.price_range.max_vnd <= cap ? 2 : r.price_range.min_vnd <= cap * 0.7 ? 1 : 0) * 10 + (r.rating_avg * r.review_count + 7 * 100) / (r.review_count + 100);
  const pool = rows.filter(r => r.shelf === shelf && r.price_range.min_vnd <= cap).sort((a, b) => score(b) - score(a));
  const byD = new Map(DISTRICTS.map(d => [d, pool.filter(r => r.district === d)]));
  const picked = [];
  while (picked.length < perKind && [...byD.values()].some(l => l.length)) {
   for (const d of DISTRICTS) { const l = byD.get(d); if (l.length && picked.length < perKind) picked.push(l.shift()); }
  }
  out.push(...picked.sort((a, b) => score(b) - score(a)));
 }
 return out;
}
