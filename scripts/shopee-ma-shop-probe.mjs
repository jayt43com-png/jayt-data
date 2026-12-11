// shopee-ma-shop-probe.mjs (12/12 M2, TĐH: "dựng nguồn món cho chính các shop Shopee đang có mã chép được").
// CHỈ ĐO, KHÔNG GHI D1: lấy danh sách shop có mã chép được từ jayt_kv ma:shopee (1 dòng), lật HẾT feed AccessTrade
// /v1/datafeeds?domain=shopee.vn (luật 16, theo count), đếm món thuộc các shop đó và xem feed có giá gốc / % giảm không.
// Gặp 403/429/trang chặn: dừng, không vượt. Không in khóa. Kết quả: state/out/shopee-ma-shop-probe.json + dòng PROBE.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {rawGet, readToken, ORIGIN} from './deal-feed-job.mjs';
import {envelope} from '../src/accesstrade.js';
import {d1Client} from './price-feed-job.mjs';

const shopOf = x => { const d = String(x?.shop_id ?? '').trim(); if (/^[1-9]\d{0,29}$/.test(d)) return d; const m = /^https:\/\/shopee\.vn\/product\/(\d+)\/\d+/.exec(String(x?.url ?? '')); return m ? m[1] : null; };
export function shopsWithCode(maPayload) {
  const m = new Map();
  for (const it of maPayload?.items || []) { const c = it?.ma_chep ?? it?.code; if (!c || !it.shop_id || it.loai_nhap === 'luu_trong_app') continue; const s = String(it.shop_id); m.set(s, (m.get(s) || 0) + 1); }
  return m;
}
export function tallyRow(x, shops, acc) {
  const s = shopOf(x); if (!s || !shops.has(s)) return;
  acc.rows++; acc.shops.add(s);
  const price = Number(x.price), disc = Number(x.discount), rate = Number(x.discount_rate), amt = Number(x.discount_amount);
  if (price > 0) acc.coGia++;
  if (disc > price && price > 0) acc.coGiaGoc++;               // discount có thể là giá sau giảm hoặc giá gốc tùy feed
  if (rate > 1 && rate < 100) acc.coTyLe++;
  if (disc >= 30 && disc < 100) { acc.giam30 = (acc.giam30 || 0) + 1; (acc.shop30 ||= new Set()).add(s); } // Shopee: discount = % sàn khai (gom-deal)
  if (amt > 0) acc.coTienGiam++;
  if (acc.mau.length < 5) acc.mau.push({shop_id: s, product_id: x.product_id, price: x.price, discount: x.discount, discount_rate: x.discount_rate, discount_amount: x.discount_amount, update_time: x.update_time, keys: Object.keys(x).slice(0, 30)});
}

async function main() {
  const db = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: db, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const row = (await query("SELECT payload FROM jayt_kv WHERE key = 'ma:shopee'")).results?.[0];
  const shops = shopsWithCode(row ? JSON.parse(row.payload) : {});
  const nowIso = new Date().toISOString();
  // Kho mã đầy đủ (1 lần đọc ~5 nghìn dòng): mã shop còn hạn.
  if (process.env.PROBE_POOL === '1') for (const r of (await query("SELECT shop_id, count(*) n FROM coupon_feed_shopee WHERE scope = 'shop' AND shop_id IS NOT NULL AND (expires_at > ? OR expiry_known = 0) GROUP BY shop_id", [nowIso])).results || []) shops.set(String(r.shop_id), Math.max(shops.get(String(r.shop_id)) || 0, r.n));
  const token = await readToken(process.env.ACCESSTRADE_ENV_FILE);
  const acc = {rows: 0, shops: new Set(), coGia: 0, coGiaGoc: 0, coTyLe: 0, coTienGiam: 0, mau: []};
  let page = 1, count = null, pages = 0, stop = 'PAGE_CAP', total = 0;
  const maxPages = Number(process.env.PROBE_MAX_PAGES || 400);
  while (pages < maxPages) {
    let x;
    try { x = await rawGet(`${ORIGIN}/v1/datafeeds?domain=shopee.vn&limit=50&page=${page}${process.env.PROBE_Q || ''}`, token, fetch, () => Date.now(), {tries: 1}); }
    catch (e) { stop = 'FETCH_' + (e?.http_status || String(e?.message || e).slice(0, 40)); break; }
    let body; try { body = JSON.parse(x.text.replace(/:\s*NaN\b/g, ': null')); } catch { stop = 'JSON_INVALID'; break; }
    const e = envelope(body); pages++;
    if (Number.isSafeInteger(e.count)) count = e.count;
    for (const r of e.rows) { total++; tallyRow(r, shops, acc); }
    if (e.rows.length < 50) { stop = 'SHORT_PAGE'; break; }
    if (count != null && page * 50 >= count) { stop = 'COUNT_REACHED'; break; }
    page++;
    await new Promise(r => setTimeout(r, Number(process.env.PROBE_PAUSE_MS || 1500)));
  }
  const out = {at: new Date().toISOString(), shops_co_ma: shops.size, ma_chep: [...shops.values()].reduce((a, b) => a + b, 0), feed: {count, pages, total_rows: total, stop},
    mon_shop_co_ma: acc.rows, shop_khop: acc.shops.size, co_gia: acc.coGia, co_gia_goc: acc.coGiaGoc, co_ty_le: acc.coTyLe, co_tien_giam: acc.coTienGiam, giam_30: acc.giam30 || 0, shop_giam_30: acc.shop30?.size || 0, mau: acc.mau};
  await mkdir('state/out', {recursive: true});
  await writeFile('state/out/shopee-ma-shop-probe.json', JSON.stringify(out, null, 1));
  console.log('PROBE ' + JSON.stringify({...out, mau: out.mau.slice(0, 2)}));
}
if (process.argv[1]?.endsWith('shopee-ma-shop-probe.mjs')) main().catch(e => { console.error('PROBE_FAIL', String(e?.message || e).slice(0, 160)); process.exit(1); });
