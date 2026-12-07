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
  }
  out[domain] = {rows, deep30: deep, deep50, calls, sample_keys: null};
 }
 const tt = await page(`${TT}?limit=${limit}&page=1`, token).catch(e => ({http: 'ERR', rows: [], error: String(e.message).slice(0, 80)}));
 out.tiktokshop = {http: tt.http, rows: tt.rows.length, deep30: tt.rows.filter(r => deepPct(r) >= 30).length, keys: tt.rows[0] ? Object.keys(tt.rows[0]).slice(0, 25) : tt.keys};
 return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const token = process.env.ACCESSTRADE_API_TOKEN;
 if (!token) { console.log('AT_TOKEN_MISSING'); process.exit(1); }
 const plain = await probe({token, pages: Number(process.env.PROBE_PAGES || 10)});
 const filtered = await probe({token, pages: 3, extra: '&discount_rate_from=30'});
 const result = {at: new Date().toISOString(), plain, server_filter_30: filtered};
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/at-deep-probe.json', JSON.stringify(result, null, 1) + '\n');
 for (const [k, v] of Object.entries(plain)) console.log('PLAIN', k, JSON.stringify({rows: v.rows, deep30: v.deep30, deep50: v.deep50, calls: v.calls?.map(c => `${c.p}:${c.http}:${c.n}`).join(' '), total: v.calls?.[0]?.total, keys: v.calls?.[0]?.keys ?? v.keys}));
 for (const [k, v] of Object.entries(filtered)) console.log('FILTER30', k, JSON.stringify({rows: v.rows, deep30: v.deep30, calls: v.calls?.map(c => `${c.p}:${c.http}:${c.n}`).join(' ')}));
}
