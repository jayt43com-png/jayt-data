// shopee-live-shop-items-job.mjs (12/12 M1, TĐH go-live-3 P1): săn live ghép món 0/9 phiên vì deals:shopee không có món của các gian đang live.
// Nguồn riêng: lật HẾT datafeed Shopee của AccessTrade (con trỏ trang qua nhiều lượt, luật 16), giữ món của các gian có lịch live
// (đang live + sắp live), giá thật do nguồn khai (price/discount), link mua là aff_link AccessTrade của JayT qua /go.
// Ghi khóa RIÊNG jayt_kv 'live-shop-items:shopee' (không đè deals:shopee) + bảng tra /go resolver_links 'go:<goPath>' (đã có, không đổi lược đồ).
// Gặp 403/429 thì dừng (không vượt). Nguồn lỗi thì giữ món tốt cũ <= 24 giờ.
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {AT_DATAFEED_API, shopItemFromRow, datafeedContract} from './shopee-coupon-shop-deals-job.mjs';

export const KEY = 'live-shop-items:shopee';
export const LIVE_NOW_URL = 'https://jayt-san-live.jaytran1009.workers.dev/now';
export const KEEP_MS = 24 * 3600000, PER_SHOP = 30, LIMIT = 50, GO_DAYS = 7;
const int = v => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };

/** Mọi gian có lịch (đang live hoặc sắp live): gom món trước để lúc lên sóng là có sẵn. Worker tự lọc gian live/hôm nay. */
export function watchShops(doc) {
 return [...new Set((doc?.sessions || []).map(s => String(s?.shop_id ?? '')).filter(s => /^\d{3,15}$/.test(s)))];
}

/** Món của gian đang theo dõi: giá bán > 0, giá gốc >= giá bán, có ảnh https, có aff_link; shop lấy từ link (datafeed để shop_id rỗng). */
export function pickShopItems(rows, shops, nowIso) {
 const want = new Set(shops), out = [];
 for (const x of Array.isArray(rows) ? rows : []) {
  const ids = shopItemFromRow(x);
  const sid = String(x?.shop_id ?? '').trim() || ids?.shop || '';
  if (!want.has(sid) || !ids || ids.shop !== sid) continue;
  // 12/12 (gốc 9e4af96e, luật 19): datafeed Shopee: price = giá bán, discount = % sàn khai. Không tự dựng giá gốc từ %.
  const sale = int(x?.price), d = Number(x?.discount);
  if (!(sale >= 1000) || !(Number.isFinite(d) && d >= 0 && d < 100)) continue;
  const image = String(x?.image || ''), aff = String(x?.aff_link || '');
  if (!/^https:\/\//.test(image) || !/^https:\/\//.test(aff) || !String(x?.name || '').trim()) continue;
  const rate = Math.round(d);
  const url = `https://shopee.vn/product/${sid}/${ids.item}`;
  out.push({id: 'shopee:' + ids.item, shop_id: sid, name: String(x.name).trim().slice(0, 160), image, priceVnd: sale, listingPrice: null, sale_pct_declared: rate,
   discountRate: rate, goPath: `/go/at-shopee-${ids.item}`, product_url: url, observed_at: nowIso, platform: 'shopee',
   source: 'accesstrade-datafeed', route: {aff_link: aff, url}});
 }
 return out;
}

/** Gộp vào kho: món mới thay món cũ cùng goPath; bỏ món > 24 giờ và gian không còn lịch; mỗi gian giữ PER_SHOP món giảm sâu nhất. */
export function mergeStore(prev, fresh, shops, now) {
 const want = new Set(shops), by = new Map();
 for (const it of [...(prev?.items || []), ...fresh]) {
  const at = Date.parse(it?.observed_at);
  if (!want.has(it?.shop_id) || !Number.isFinite(at) || now - at > KEEP_MS) continue;
  const old = by.get(it.goPath);
  if (!old || Date.parse(old.observed_at) <= at) by.set(it.goPath, it);
 }
 const per = {};
 for (const it of by.values()) (per[it.shop_id] ||= []).push(it);
 const items = Object.values(per).flatMap(l => l.sort((a, b) => b.discountRate - a.discountRate || a.priceVnd - b.priceVnd).slice(0, PER_SHOP));
 return {items, shops: Object.keys(per).length};
}

/** Lật trang datafeed từ con trỏ; 5xx thử lại 2/4/8 s; 403/429 dừng ngay (BLOCKED). */
export async function scan({token, fetchImpl = fetch, startPage = 1, capMs = 480000, pauseMs = 300, now = Date.now, wait = ms => new Promise(r => setTimeout(r, ms))}) {
 const t0 = now(), rows = [];
 let p = startPage, pages = 0, total = null, stop = 'CAP', lapDone = false, http = null;
 for (;; p++) {
  if (now() - t0 >= capMs) break;
  let data = null;
  for (let a = 0; a < 4 && data === null; a++) {
   if (a) await wait(2000 * 2 ** (a - 1));
   let r;
   try { r = await fetchImpl(`${AT_DATAFEED_API}?domain=shopee.vn&limit=${LIMIT}&page=${p}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)}); }
   catch { continue; }
   http = r.status;
   if (r.status === 403 || r.status === 429) return {rows, pages, next_page: p, total, stop: 'BLOCKED', http_status: r.status, lap_done: false};
   if (!r.ok) continue;
   try { const j = await r.json(); data = Array.isArray(j?.data) ? j.data : []; if (Number(j?.total) > 0) total = Number(j.total); } catch { data = null; }
  }
  if (data === null) { stop = 'ERROR'; break; }
  pages++; rows.push(...data);
  if (data.length < LIMIT) { lapDone = true; stop = 'END'; break; }
  if (pauseMs) await wait(pauseMs);
 }
 return {rows, pages, next_page: lapDone ? 1 : p, total, stop, http_status: http, lap_done: lapDone};
}

export function aliasRows(items, prevAliased, nowMs) {
 const exp = new Date(nowMs + GO_DAYS * 86400000).toISOString(), keep = {}, rows = [];
 for (const it of items) {
  const sig = it.route.aff_link;
  keep[it.goPath] = sig;
  if (prevAliased?.[it.goPath] !== sig) rows.push(['go:' + it.goPath, exp, JSON.stringify({goPath: it.goPath, platform: 'shopee', name: it.name, priceVnd: it.priceVnd, route: it.route})]);
 }
 return {rows, aliased: keep};
}

async function readJson(path) { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } }
async function writeAtomic(path, body) { await mkdir(dirname(path), {recursive: true}); await writeFile(path + '.tmp', JSON.stringify(body) + '\n'); await rename(path + '.tmp', path); }

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const STATE = 'state/live-shop-items/shopee.json', DRY = process.argv.includes('--dry-run');
 const token = String(process.env.ACCESSTRADE_API_TOKEN || '').trim();
 const log = o => console.log('LIVE_SHOP_ITEMS ' + JSON.stringify(o));
 if (!token) { log({status: 'NO_TOKEN'}); process.exit(1); }
 const doc = await (await fetch(LIVE_NOW_URL + '?p=' + Date.now())).json();
 const shops = watchShops(doc);
 if (!shops.length) { log({status: 'NO_SHOPS'}); process.exit(1); }
 const state = (await readJson(STATE)) || {};
 const s = await scan({token, startPage: Number.isSafeInteger(state.next_page) && state.next_page > 0 ? state.next_page : 1, capMs: Number(process.env.LIVE_SHOP_CAP_MS || 480000)});
 const nowMs = Date.now(), nowIso = new Date(nowMs).toISOString();
 const contract = datafeedContract(s.rows);
 if (!contract.ok) { log({status: 'HELD', why: 'DATAFEED_CONTRACT_' + contract.why, contract}); process.exit(1); }
 // Số gian datafeed phủ, cộng dồn qua cả vòng 252 trang (đặt lại khi xong vòng).
 const lapShops = new Set(state.lap_shops || []);
 for (const r of s.rows) { const sid = String(r?.shop_id || shopItemFromRow(r)?.shop || ''); if (sid) lapShops.add(sid); }
 const fresh = pickShopItems(s.rows, shops, nowIso);
 const store = mergeStore(state, fresh, shops, nowMs);
 // Đếm món ĐANG GIẢM (giá gốc > giá bán): Worker chỉ hiện món có % giảm thật dưới nhãn "Món của gian này đang giảm".
 const perShop = Object.fromEntries(shops.map(id => [id, store.items.filter(i => i.shop_id === id && i.discountRate > 0).length]));
 const liveShops = [...new Set((doc.sessions || []).filter(x => x.is_live).map(x => String(x.shop_id)))];
 const report = {status: s.stop === 'BLOCKED' ? 'BLOCKED' : 'OK', start_page: state.next_page || 1, pages: s.pages, next_page: s.next_page, total: s.total,
  total_pages: s.total ? Math.ceil(s.total / LIMIT) : null, lap_done: s.lap_done, stop: s.stop, http_status: s.http_status, scanned: s.rows.length,
  watched_shops: shops.length, shops_with_items: store.shops, items: store.items.length, fresh: fresh.length,
  live_sessions_ge3: liveShops.filter(id => (perShop[id] || 0) >= 3).length, live_shops: liveShops.length, per_shop: perShop,
  feed_shops_lap: lapShops.size, watched_in_feed: shops.filter(id => lapShops.has(id)).length, median_sale_vnd: contract.median_sale_vnd};
 let aliased = state.aliased || {};
 if (!DRY && store.items.length) {
  const {d1Client} = await import('./price-feed-job.mjs');
  const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const a = aliasRows(store.items, aliased, nowMs);
  for (let i = 0; i < a.rows.length; i += 25) {
   const chunk = a.rows.slice(i, i + 25);
   await query('INSERT INTO resolver_links (id, expires_at, payload) VALUES ' + chunk.map(() => '(?, ?, ?)').join(', ') + ' ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at, payload = excluded.payload', chunk.flat());
  }
  await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
   [KEY, JSON.stringify({schema: 'jayt-live-shop-items-v1', generatedAt: nowIso, shops: perShop, items: store.items}), nowIso, 'shopee-live-shop-items-job', nowIso]);
  aliased = a.aliased; report.published = true; report.alias_writes = a.rows.length;
 }
 await writeAtomic(STATE, {next_page: s.next_page, total: s.total, updated_at: nowIso, items: store.items, aliased, lap_shops: s.lap_done ? [] : [...lapShops]});
 log(report);
 process.exit(s.stop === 'BLOCKED' || (!s.pages && !store.items.length) ? 1 : 0);
}
