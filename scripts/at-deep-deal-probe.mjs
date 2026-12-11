import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// 08/12 TĐH (Chủ tịch: "phải trên 100 deal giảm sâu và sốc" mỗi sàn, chạy trên GitHub + Cloudflare).
// Máy cũ chỉ lấy datafeeds limit=50&page=1 mỗi sàn. Bộ thăm dò này (chỉ đọc, workflow_dispatch) lật nhiều trang AccessTrade
// datafeeds từ IP GitHub, thử cả lọc discount_rate_from phía máy chủ, đếm món giảm >= 30% theo sàn. Không in khóa.
export const DOMAINS = ['shopee.vn', 'lazada.vn', 'tiki.vn', 'cellphones.com.vn'];
const API = 'https://api.accesstrade.vn/v1/datafeeds';
const TT = 'https://api.accesstrade.vn/v1/tiktokshop_product_feeds';

export function deepPct(row) {
 const price = Number(row?.price), sale = Number(row?.discount);
 if (!(price > 0 && sale > 0 && sale < price && sale * 10 >= price)) return 0;
 return Math.round((price - sale) / price * 100);
}

async function page(url, token) {
 const t0 = Date.now();
 const r = await fetch(url, {headers: {Authorization: 'Token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)});
 const text = await r.text();
 let body = null; try { body = JSON.parse(text); } catch {}
 const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
 return {http: r.status, ms: Date.now() - t0, rows, total: body?.total ?? body?.count ?? null, keys: body && !Array.isArray(body) ? Object.keys(body).slice(0, 8) : []};
}

export async function probe({token, pages = 10, limit = 200, extra = ''} = {}) {
 const out = {};
 for (const domain of DOMAINS) {
  const seen = new Set(); let deep = 0, deep50 = 0, rows = 0, calls = [];
  for (let p = 1; p <= pages; p++) {
   const res = await page(`${API}?domain=${domain}&limit=${limit}&page=${p}${extra}`, token).catch(e => ({http: 'ERR', ms: 0, rows: [], error: String(e.message).slice(0, 80)}));
   calls.push({p, http: res.http, n: res.rows.length, ms: res.ms, total: res.total, keys: p === 1 ? res.keys : undefined});
   for (const row of res.rows) {
    const id = row.product_id ?? row.sku ?? row.url;
    if (seen.has(id)) continue; seen.add(id); rows++;
    const pct = deepPct(row); if (pct >= 30) deep++; if (pct >= 50) deep50++;
   }
   if (res.rows.length < limit) break;
   await new Promise(r => setTimeout(r, 1500)); // 429 ở CellphoneS trang 2 khi gọi liền
  }
  out[domain] = {rows, deep30: deep, deep50, calls, sample_keys: null};
 }
 const tt = await page(`${TT}?limit=${limit}&page=1`, token).catch(e => ({http: 'ERR', rows: [], error: String(e.message).slice(0, 80)}));
 out.tiktokshop = {http: tt.http, rows: tt.rows.length, deep30: tt.rows.filter(r => deepPct(r) >= 30).length, keys: tt.rows[0] ? Object.keys(tt.rows[0]).slice(0, 25) : tt.keys};
 return out;
}

// Nguồn phụ: TikTok v2, top_products (Shopee có giá giảm?), mẫu khóa của 1 dòng Shopee để xem trường giá.
export async function probeExtra(token) {
 const out = {};
 const day = d => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10).split('-').reverse().join('-');
 const urls = {
  tiktok_v2: 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds?limit=100&page=1',
  top_shopee: `https://api.accesstrade.vn/v1/top_products?date_from=${day(7)}&date_to=${day(0)}&merchant=shopee`,
  top_lazada: `https://api.accesstrade.vn/v1/top_products?date_from=${day(7)}&date_to=${day(0)}&merchant=lazada`,
  shopee_row: `${API}?domain=shopee.vn&limit=3&page=1`,
  // 11/12 M1 (TĐH P1 TikTok >= 100): tìm nguồn AT có giá gốc thật cho TikTok Shop ngoài feed v2 (v2: sales = original 8.020/9.273 dòng).
  top_tiktokshop: `https://api.accesstrade.vn/v1/top_products?date_from=${day(7)}&date_to=${day(0)}&merchant=tiktokshop`,
  top_tiktok: `https://api.accesstrade.vn/v1/top_products?date_from=${day(7)}&date_to=${day(0)}&merchant=tiktok`,
  feed_tiktok: `${API}?domain=tiktok.com&limit=100&page=1`,
  feed_tiktokshop: `${API}?campaign=${'6648523843406889655'}&limit=100&page=1`,
  tiktok_v2_discount: 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds?limit=100&page=1&sort=discount'
 };
 for (const [k, u] of Object.entries(urls)) {
  const r = await page(u, token).catch(e => ({http: 'ERR', rows: [], keys: [String(e.message).slice(0, 60)]}));
  const s = r.rows[0] ?? {};
  out[k] = {http: r.http, rows: r.rows.length, deep30: r.rows.filter(x => deepPct(x) >= 30).length, keys: Object.keys(s).slice(0, 30), top: r.keys,
   price_fields: Object.fromEntries(Object.entries(s).filter(([key]) => /price|discount|sale|percent|rate/i.test(key)))};
  await new Promise(res => setTimeout(res, 1500));
 }
 return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const token = process.env.ACCESSTRADE_API_TOKEN;
 if (!token) { console.log('AT_TOKEN_MISSING'); process.exit(1); }
 const plain = await probe({token, pages: Number(process.env.PROBE_PAGES || 10)});
 const filtered = {};
 const extra = await probeExtra(token);
 for (const [k, v] of Object.entries(extra)) console.log('EXTRA', k, JSON.stringify(v).slice(0, 900));
 const result = {at: new Date().toISOString(), plain, extra};
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/at-deep-probe.json', JSON.stringify(result, null, 1) + '\n');
 for (const [k, v] of Object.entries(plain)) console.log('PLAIN', k, JSON.stringify({rows: v.rows, deep30: v.deep30, deep50: v.deep50, calls: v.calls?.map(c => `${c.p}:${c.http}:${c.n}`).join(' '), total: v.calls?.[0]?.total, keys: v.calls?.[0]?.keys ?? v.keys}));
 for (const [k, v] of Object.entries(filtered)) console.log('FILTER30', k, JSON.stringify({rows: v.rows, deep30: v.deep30, calls: v.calls?.map(c => `${c.p}:${c.http}:${c.n}`).join(' ')}));
}
