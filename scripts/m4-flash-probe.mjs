// 12/12 M4 (TĐH): dò nguồn flash sale công khai các sàn ngoài Shopee, CHẠY TRÊN MÂY.
// Chỉ đọc, không đăng nhập, không vượt: 403/429/captcha thì ghi lại và bỏ host đó.
// Lượt 2: lấy JSON nhúng trong trang (Tiki __NEXT_DATA__, Lazada script), tìm mảng món có giá.
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const T = [
  ['tiki', 'https://tiki.vn/deal-hot'],
  ['tiki', 'https://tiki.vn/api/v2/widget/deals/collection?page=1&per_page=40&tag_id=best_deals'],
  ['tiki', 'https://tiki.vn/api/v2/widget/deals/hot?page=1&per_page=40&category_id=2'],
  ['lazada', 'https://www.lazada.vn/wow/i/vn/LandingPage/flashsale'],
  ['cellphones', 'https://cellphones.com.vn/'],
];
const PRICE = /^(price|sale_?price|special_price|discount_?price|price_?show|promotion_?price|flash_?price|final_?price)$/i;
function walk(o, path, out, depth = 0) {
  if (depth > 14 || !o || typeof o !== 'object') return;
  if (Array.isArray(o)) {
    const objs = o.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
    if (objs.length >= 3 && objs.some((x) => Object.keys(x).some((k) => PRICE.test(k)))) out.push({path, n: o.length, keys: Object.keys(objs[0]).slice(0, 40).join(','), sample: JSON.stringify(objs[0]).slice(0, 900)});
    o.slice(0, 50).forEach((x, i) => walk(x, path + '[' + i + ']', out, depth + 1));
  } else for (const [k, v] of Object.entries(o)) walk(v, path + '.' + k, out, depth + 1);
}
function jsonBlobs(html) {
  const blobs = [];
  for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    const s = m[1].trim(); if (s.length < 200) continue;
    const tries = [s, s.replace(/^[^={]*=\s*/, '').replace(/;\s*$/, '')];
    const brace = s.indexOf('{'); if (brace > 0) tries.push(s.slice(brace, s.lastIndexOf('}') + 1));
    for (const t of tries) { try { blobs.push(JSON.parse(t)); break; } catch {} }
  }
  return blobs;
}
const blocked = new Set();
for (const [host, url] of T) {
  if (blocked.has(host)) { console.log(JSON.stringify({host, url, skip: 'host_blocked'})); continue; }
  const out = {host, url};
  try {
    const r = await fetch(url, {headers: {'user-agent': UA, accept: 'application/json,text/html;q=0.9', 'accept-language': 'vi-VN'}, signal: AbortSignal.timeout(15000)});
    const t = await r.text();
    out.status = r.status; out.len = t.length;
    if ([403, 429].includes(r.status) || /punish|x5sec|_____tmd_____|slide to verify/i.test(t)) { out.block = r.status; blocked.add(host); console.log(JSON.stringify(out)); continue; }
    let j = null; try { j = JSON.parse(t); } catch {}
    const blobs = j ? [j] : jsonBlobs(t);
    out.blobs = blobs.length;
    const arrs = []; blobs.forEach((b, i) => walk(b, 'b' + i, arrs));
    out.arrays = arrs.sort((a, b) => b.n - a.n).slice(0, 4);
    if (j) out.paging = JSON.stringify(j.paging || null);
    if (host === 'cellphones') out.links = [...new Set((t.match(/href="(\/[^"]*(sale|flash|deal|khuyen)[^"]*)"/gi) || []).map((x) => x.slice(6, -1)))].slice(0, 15);
    if (host === 'lazada' && !arrs.length) out.ctx = (t.match(/.{0,300}discount_?price.{0,300}/i) || [''])[0].slice(0, 600);
  } catch (e) { out.err = String(e.message || e).slice(0, 100); }
  console.log(JSON.stringify(out));
}
