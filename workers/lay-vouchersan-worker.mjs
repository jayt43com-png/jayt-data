// 10/12 M5: vouchersan.com trả 403 cho máy GitHub (dao-keo-cloud hỏng từ 09/12 15:07), IP Cloudflare đọc được (thử 200).
// Worker này chỉ ĐỌC (GET) trang của vouchersan.com cho máy đào ưu đãi Đà Nẵng; mọi host khác bị từ chối; đệm 30 phút để không gọi dồn.
// Không khóa, không cookie, không ghi gì. Gỡ bằng: DELETE /accounts/<id>/workers/scripts/jayt-lay-vouchersan
const HOST = /^https:\/\/(www\.)?vouchersan\.com\/[^\s<>"']*$/;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
export default {
 async fetch(req, env, ctx) {
  if (req.method !== 'GET') return new Response('chi GET', {status: 405});
  const u = new URL(req.url).searchParams.get('u') || '';
  if (!HOST.test(u)) return new Response('chi vouchersan.com', {status: 400});
  const cache = caches.default, key = new Request('https://lay-vouchersan.cache/' + encodeURIComponent(u));
  const hit = await cache.match(key); if (hit) return hit;
  const r = await fetch(u, {headers: {'user-agent': UA, accept: 'text/html,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'vi-VN,vi;q=0.9'}, redirect: 'follow'});
  const body = await r.text();
  const out = new Response(body, {status: r.status, headers: {'content-type': r.headers.get('content-type') || 'text/html; charset=utf-8', 'cache-control': 'public, max-age=1800', 'x-nguon-status': String(r.status)}});
  if (r.ok) ctx.waitUntil(cache.put(key, out.clone()));
  return out;
 }
};
