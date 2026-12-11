// 11/12 M5: máy GrabFood Đà Nẵng. Chỉ đọc trang công khai (food.grab.com cho phép trang quán, Crawl-delay 2).
// Danh sách quán: sitemap city-cuisine (trang dựng sẵn, __NEXT_DATA__). Món giảm: dữ liệu trang quán tự tải khi mở bằng trình duyệt thật.
// Không gọi thẳng API (403 WAF), không tài khoản, không vượt chặn. Gặp chặn thì dừng và báo LỖI.

export const SITEMAP = 'https://growth-public.grab.com/grabfood-com/sitemap/vn/da-nang/city-cuisine.xml';
export const CONG_QUAN = 50; // >= 50 quán Đà Nẵng có món giảm, mỗi món có giá trước/sau thật
export const linkQuan = id => `https://food.grab.com/vn/vi/restaurant/online-delivery/${encodeURIComponent(id)}`;

export function sitemapLinks(xml) {
 return [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim()).filter(u => /^https:\/\/food\.grab\.com\/vn\/[a-z]{2}\/da-nang\/cuisines\//.test(u));
}

export function nextData(html) {
 const m = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
 if (!m) return null;
 try { return JSON.parse(m[1]); } catch { return null; }
}

// Quán trong một trang món ăn của thành phố (chỉ quán ở Đà Nẵng, có cờ ưu đãi).
export function quanTuTrangMon(html) {
 const e = nextData(html)?.props?.initialReduxState?.pageCityCuisineRestaurants?.entities?.cityCuisineRestaurants;
 if (!e) return null;
 return Object.values(e).flatMap(x => x?.merchants || []).filter(m => m?.id && m?.name && /da nang|đà nẵng/i.test(String(m.city || ''))).map(m => ({
  id: String(m.id), ten: String(m.name).trim(), dia_chi: String(m.address || '').trim(), mon: Array.isArray(m.cuisine) ? m.cuisine.slice(0, 3) : [],
  sao: Number(m.rating) || 0, anh: m.photoSmallHref || m.photoHref || '', co_uu_dai: !!m.hasPromo, gio: m.openHours?.displayedHours || ''
 }));
}

const so = v => Number.isFinite(Number(v)) ? Math.round(Number(v)) : NaN;

// Món giảm thật từ dữ liệu quán: còn bán, giá sau < giá trước, bớt >= 1.000đ.
export function monGiam(merchant) {
 const items = (merchant?.menu?.categories || []).flatMap(c => c?.items || []), seen = new Set(), out = [];
 for (const i of items) {
  const truoc = so(i?.priceInMinorUnit), sau = so(i?.discountedPriceInMin);
  if (!i?.available || !(truoc > 0) || !(sau >= 0) || truoc - sau < 1000) continue;
  const k = i.ID || i.name; if (seen.has(k)) continue; seen.add(k);
  const nhan = (i.campaigns || []).flatMap(c => (c.campaignTags || []).map(t => t.tag)).find(Boolean) || i.campaignName || '';
  out.push({ ten: String(i.name || '').trim().slice(0, 80), gia: truoc, gia_giam: sau, bot: truoc - sau, phan_tram: Math.round((truoc - sau) / truoc * 100), nhan: String(nhan).slice(0, 40), anh: i.imgHref || '' });
 }
 return out.sort((a, b) => b.phan_tram - a.phan_tram || b.bot - a.bot);
}

export function quanDayDu(q, merchant) {
 const mg = monGiam(merchant);
 return { ...q, ten: merchant?.name || q.ten, dia_chi: merchant?.address?.combined_address || q.dia_chi, quan_huyen: merchant?.address?.suburb || '',
  gio: merchant?.openingHours?.displayedHours || q.gio, link: linkQuan(q.id), so_mon_giam: mg.length, bot_nhieu_nhat: mg.reduce((a, m) => Math.max(a, m.phan_tram), 0), mon_giam: mg.slice(0, 6) };
}

// Cổng: đủ quán có món giảm, mỗi món có giá trước/sau thật. Trả '' nếu đạt, không thì lý do LỖI.
export function congGoi(g, cong = CONG_QUAN) {
 const quan = Array.isArray(g?.quan) ? g.quan : [];
 const dat = quan.filter(q => q.mon_giam?.length && q.mon_giam.every(m => m.gia > m.gia_giam && m.gia_giam >= 0));
 if (g?.chan) return 'nguon chan: ' + g.chan;
 if (dat.length < cong) return `chi ${dat.length} quan co mon giam (can >= ${cong})`;
 return '';
}
