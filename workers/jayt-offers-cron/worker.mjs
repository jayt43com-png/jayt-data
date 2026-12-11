// jayt-offers-cron (11/12 M2, TĐH giao (A)): Worker RIÊNG, không đụng _worker.js studio / jayt43.com.
// Lấy hộ (từ IP Cloudflare) các trang ưu đãi công khai mà IP GitHub bị chặn (dorabot 403, iPrice lúc được lúc 403).
// Job tiktok-offers / lazada-offers trên vòng mây GitHub gọi /raw?u=<URL> rồi đi qua đúng bộ đọc + cổng của chúng
// (chỉ nhận mã có số tiền/trần + hạn thật; dưới ngưỡng thì HELD, không ghi đè bản cũ).
// /raw chỉ phục vụ 2 host cố định iprice.vn và dorabot.io/ma-giam-gia/ (không phải proxy mở); /probe và /cps-probe chỉ gọi URL cố định trong mã, không nhận URL từ ngoài. Không lưu trữ, không ghi/đọc D1, không dùng lịch cron
// (khóa API không có quyền KV; tạo bảng D1 mới bị cấm) => dữ liệu luôn lấy mới lúc vòng mây chạy.
export const SOURCES = Object.freeze({
 dorabot_tiktok: 'https://dorabot.io/ma-giam-gia/tiktok-shop/',
 dorabot_lazada: 'https://dorabot.io/ma-giam-gia/lazada/',
 iprice_wp_tiktok: 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=25&per_page=50&_fields=id,date,link,title,offerexpiration',
 iprice_wp_lazada: 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=15&per_page=50&_fields=id,date,link,title,offerexpiration',
 iprice_list_tiktok: 'https://iprice.vn/coupons/tiktok-shop/',
 iprice_list_lazada: 'https://iprice.vn/coupons/lazada/'
});
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const BLOCK_RE = /cf-chl|challenge-platform|Just a moment|Attention Required|captcha|Access denied/i;
const MIN_BYTES = 1500;

// Trang chi tiết từng mã trên iPrice (job đi theo link từ wp-json/list) cũng bị chặn IP GitHub -> cho phép mọi trang https://iprice.vn/ và dorabot.io/ma-giam-gia/ (chỉ 2 host này, chỉ GET).
export function allowed(url) {
 try { const x = new URL(url); return x.protocol === 'https:' && (x.hostname === 'iprice.vn' || (x.hostname === 'dorabot.io' && x.pathname.startsWith('/ma-giam-gia/'))); } catch { return false; }
}

export function judge(status, body) {
 if (status !== 200) return 'HTTP_' + status;
 if (!body || body.length < MIN_BYTES) return 'TOO_SMALL';
 if (BLOCK_RE.test(body.slice(0, 20000))) return 'CHALLENGE';
 return 'OK';
}

export async function grab(url, fetchImpl = fetch) {
 try {
  const r = await fetchImpl(url, {headers: {'User-Agent': UA, Accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'vi-VN,vi;q=0.9'}});
  const body = await r.text();
  return {status: r.status, body, verdict: judge(r.status, body)};
 } catch { return {status: 0, body: '', verdict: 'FETCH_ERROR'}; }
}

// 11/12 TĐH: bắt buộc khóa bí mật (Worker secret OFFER_KEY = GitHub secret JAYT_OFFER_KEY) qua header x-jayt-key; thiếu/sai => 404 như không tồn tại.
// 11/12 soát M6: băm SHA-256 cả hai rồi so từng byte (độ dài cố định 32) -> không lộ độ dài khóa qua thời gian phản hồi.
export async function keyOk(req, env) {
 const want = env && env.OFFER_KEY, got = req.headers.get('x-jayt-key') || '';
 if (!want) return false;
 const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
 const [a, b] = await Promise.all([h(want), h(got)]);
 let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
 return d === 0;
}
const NO_STORE = {'cache-control': 'no-store'};

export async function handle(req, env = {}, fetchImpl = fetch, now = Date.now()) {
 const u = new URL(req.url);
 if (!(await keyOk(req, env))) return new Response('not found', {status: 404});
 if (u.pathname === '/status') {
  const out = {};
  for (const [k, url] of Object.entries(SOURCES)) { const g = await grab(url, fetchImpl); out[k] = g.status; } // chỉ mã HTTP
  return new Response(JSON.stringify(out), {headers: {...NO_STORE, 'content-type': 'application/json'}});
 }
 if (u.pathname === '/raw') {
  const want = u.searchParams.get('u') || '';
  if (!allowed(want)) return new Response('unknown source', {status: 404});
  const g = await grab(want, fetchImpl);
  if (g.verdict !== 'OK') return new Response(g.verdict, {status: 502, headers: {...NO_STORE, 'x-source-status': String(g.status)}});
  return new Response(g.body, {headers: {...NO_STORE, 'content-type': /wp-json/.test(want) ? 'application/json' : 'text/html; charset=utf-8', 'x-fetched-at': new Date(now).toISOString(), 'x-source-status': String(g.status)}});
 }
 // 11/12 M1 (TĐH, M2 cho phép): dò sau ghi gói từ Cloudflare vì WAF chặn IP GitHub (403). Chỉ gọi đúng một URL cố định, 3 lần, trả mã HTTP + thời gian; không nhận URL từ ngoài.
 if (u.pathname === '/probe') {
  const calls = [];
  for (let i = 0; i < 3; i++) {
   const t0 = Date.now();
   let status = 0, ray = '';
   try { const r = await fetchImpl(PROBE_URL, {headers: {'user-agent': 'Mozilla/5.0 (compatible; JayT-probe/1.0)', 'cache-control': 'no-cache'}}); status = r.status; ray = r.headers.get('cf-ray') || ''; await r.arrayBuffer().catch(() => null); } catch { status = 0; }
   calls.push({status, ms: Date.now() - t0, ray: ray.slice(0, 24)});
  }
  return new Response(JSON.stringify({url: PROBE_URL, at: new Date(now).toISOString(), calls}), {headers: {...NO_STORE, 'content-type': 'application/json'}});
 }
 // 11/12 M2 (TĐH 22:30): dò link CellphoneS từ Cloudflare (IP khác máy nhà/GitHub). URL cố định, mỗi URL 1 lần, không nhận URL từ ngoài.
 if (u.pathname === '/cps-probe') {
  const out = [];
  for (const [ua, target] of CPS_PROBES) {
   let status = 0, location = '', body = '';
   try { const r = await fetchImpl(target, {redirect: 'manual', headers: {'user-agent': CPS_UA[ua], accept: 'text/html,application/json'}}); status = r.status; location = (r.headers.get('location') || '').slice(0, 160); body = (await r.text()).replace(/\s+/g, ' ').slice(0, 120); } catch { body = 'FETCH_ERROR'; }
   out.push({ua, target: target.slice(0, 120), status, location, body});
  }
  return new Response(JSON.stringify({at: new Date(now).toISOString(), colo: (req.cf && req.cf.colo) || null, calls: out}), {headers: {...NO_STORE, 'content-type': 'application/json'}});
 }
 return new Response('not found', {status: 404});
}

export const CPS_UA = {
 android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
 iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
};
export const CPS_OPEN_APP = 'https://link.cps.onl/open-app?request_path=router-wifi-tenda-f6-chuan-n-toc-do-300-mbps.html&is_affiliate=1&utm_medium=aff&utm_source=accesstrade';
export const CPS_LANDING = 'https://cellphones.com.vn/router-wifi-tenda-f6-chuan-n-toc-do-300-mbps.html?utm_medium=aff&utm_source=accesstrade&aff_sid=jayt-probe';
export const CPS_PROBES = [['android', 'https://link.cps.onl/'], ['android', CPS_OPEN_APP], ['iphone', CPS_OPEN_APP], ['android', CPS_LANDING], ['iphone', CPS_LANDING]];
export const PROBE_URL = 'https://jayt43.com/studio-api/snapshot?part=lite';

export default { fetch: (req, env) => handle(req, env) };
