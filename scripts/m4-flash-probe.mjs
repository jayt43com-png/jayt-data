// 12/12 M4 (TĐH): dò nguồn flash sale công khai các sàn ngoài Shopee + live Lazada/TikTok, CHẠY TRÊN MÂY.
// Chỉ đọc, không đăng nhập, không vượt: 403/429/captcha/đòi chữ ký thì ghi lại và bỏ host đó.
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const T = [
  ['tiki', 'https://tiki.vn/api/v2/widget/deals/collection?page=1&per_page=20'],
  ['tiki', 'https://tiki.vn/api/v2/widget/deals/hot?page=1&per_page=20'],
  ['tiki', 'https://tiki.vn/api/v2/events/deals/?type=now&page=1&per_page=20'],
  ['tiki', 'https://tiki.vn/api/personalish/v1/blocks/listings?limit=20&page=1&urlKey=deal-hot'],
  ['tiki', 'https://api.tiki.vn/flash-deal/v1/deals?page=1&limit=20'],
  ['tiki', 'https://tiki.vn/api/v2/widget/deals/collection?page=1&per_page=20&tag_id=1'],
  ['tiki', 'https://tiki.vn/deal-hot'],
  ['lazada', 'https://www.lazada.vn/wow/i/vn/LandingPage/flashsale'],
  ['lazada', 'https://pages.lazada.vn/wow/gcp/lazada/channel/vn/flashsale/fs'],
  ['lazada', 'https://www.lazada.vn/lazlive/'],
  ['cellphones', 'https://cellphones.com.vn/hot-sale'],
  ['cellphones', 'https://cellphones.com.vn/flash-sale'],
  ['cellphones', 'https://api.cellphones.com.vn/v2/graphql/query'],
  ['tiktok', 'https://www.tiktok.com/@tiktokshop_vn/live'],
  ['tiktok', 'https://shop.tiktok.com/vn/flash-sale'],
];
const blocked = new Set();
const keysOf = (o) => (o && typeof o === 'object' ? Object.keys(o).slice(0, 15).join(',') : typeof o);
for (const [host, url] of T) {
  if (blocked.has(host)) { console.log(JSON.stringify({host, url, skip: 'host_blocked'})); continue; }
  let out = {host, url};
  try {
    const r = await fetch(url, {headers: {'user-agent': UA, accept: 'application/json,text/html;q=0.9', 'accept-language': 'vi-VN'}, redirect: 'follow', signal: AbortSignal.timeout(15000)});
    const t = await r.text();
    out.status = r.status; out.final = r.url.slice(0, 120); out.ct = (r.headers.get('content-type') || '').slice(0, 40); out.len = t.length;
    const cap = /captcha|punish|x5sec|_____tmd_____|verify.*human|slide to verify/i.test(t);
    if ([403, 429].includes(r.status) || cap) { out.block = cap ? 'captcha' : r.status; blocked.add(host); }
    let j = null; try { j = JSON.parse(t); } catch {}
    if (j) {
      out.keys = keysOf(j); const d = j.data ?? j.items ?? j.result;
      const arr = Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : Array.isArray(d?.data) ? d.data : null;
      out.n = arr ? arr.length : null; if (arr?.[0]) { out.item_keys = keysOf(arr[0]); out.sample = JSON.stringify(arr[0]).slice(0, 700); }
      else out.sample = t.slice(0, 300);
    } else {
      out.title = (t.match(/<title>([^<]{0,100})/i) || [])[1] || null;
      out.hints = [...new Set((t.match(/(flash[_-]?sale|flashsale|deal_status|special_price|countdown|end_time|discount_price)/gi) || []).map((x) => x.toLowerCase()))].slice(0, 8);
      const nd = t.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]{0,200})/); if (nd) out.next_data = nd[1].slice(0, 160);
    }
  } catch (e) { out.err = String(e.message || e).slice(0, 100); }
  console.log(JSON.stringify(out));
}
