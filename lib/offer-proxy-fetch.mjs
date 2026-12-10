// 11/12 M2: fetch cho tiktok-offers / lazada-offers trên runner GitHub. URL nằm trong danh sách bị chặn IP GitHub
// thì đọc bản Worker jayt-offers-cron đã lấy (KV) nếu bản đó còn mới (<= maxAgeMs); không có/cũ/lỗi thì gọi thẳng như cũ.
export const PROXIED_URLS = new Set([
 'https://dorabot.io/ma-giam-gia/tiktok-shop/',
 'https://dorabot.io/ma-giam-gia/lazada/',
 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=25&per_page=50&_fields=id,date,link,title,offerexpiration',
 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=15&per_page=50&_fields=id,date,link,title,offerexpiration',
 'https://iprice.vn/coupons/tiktok-shop/',
 'https://iprice.vn/coupons/lazada/'
]);

// Mọi trang iprice.vn (kể cả trang chi tiết từng mã) và dorabot.io/ma-giam-gia/ — khớp allowed() của Worker.
export function isProxied(url) {
 try { const x = new URL(url); return x.protocol === 'https:' && (x.hostname === 'iprice.vn' || (x.hostname === 'dorabot.io' && x.pathname.startsWith('/ma-giam-gia/'))); } catch { return false; }
}

export function makeOfferProxyFetch(proxyBase, {baseFetch = globalThis.fetch, now = Date.now, maxAgeMs = 6 * 3600e3, log = () => {}} = {}) {
 if (!proxyBase) return baseFetch;
 const base = String(proxyBase).replace(/\/+$/, '');
 return async (url, init) => {
  const s = String(url);
  if (isProxied(s)) {
   try {
    const r = await baseFetch(base + '/raw?u=' + encodeURIComponent(s), {signal: init?.signal});
    const at = Date.parse(r.headers.get('x-fetched-at') || '');
    if (r.ok && Number.isFinite(at) && now() - at <= maxAgeMs) { log({url: s, via: 'worker', age_min: Math.round((now() - at) / 60000)}); return r; }
    log({url: s, via: 'direct', why: r.ok ? 'STALE' : 'HTTP_' + r.status});
   } catch (e) { log({url: s, via: 'direct', why: 'PROXY_ERROR'}); }
  }
  return baseFetch(url, init);
 };
}
