// cau-noi-lazada-tiktok.mjs (12/12 M1, TĐH P0): Lazada + TikTok vào thẳng live_deals_multi, không chờ vòng mây.
// Gốc: Shopee/Tiki/CellphoneS có gom-deal (Cloudflare) ghi D1 mỗi 10 phút; Lazada/TikTok chỉ vào D1 qua vòng mây, nên vòng hỏng
// từ 15:27Z 11/12 là hai sàn đứng giờ, trong khi các lượt quét vẫn xanh (chúng chỉ ghi nhánh at-scan / tệp trên main).
// Nguồn: Lazada = state/inbox/lazada/lazada-catalog-cloud.json (máy quét trang công khai, có giờ đọc từng món);
//        TikTok = AccessTrade /v1/tiktokshop_product_feeds đọc ngay trong lượt này.
// KHÔNG dùng kho AccessTrade Lazada (at-scan): 87.043/87.043 dòng có update_time 2021.
// Luật ghi: observed_at = giờ món đó thật sự được đọc ở nguồn. Món không đọc lại thì không đụng. Không bao giờ lùi giờ. 403/429 thì dừng.
import {readFile} from 'node:fs/promises';
import {loadLazadaPortalCandidates} from './cloud-feed-jobs.mjs';
import {merge} from '../src/gom-deal.js';
import {tiktokWatchRecords} from '../lib/tiktok-watch.mjs';
import {isChildrenBook, isExcludedJunkSku} from '../lib/hero-pick.mjs';

export const MAX_AGE_MS = 24 * 3600000, HIDE_MS = 86400000, TIKTOK_TARGET = 150, LAZADA_TARGET = 300;
const API = 'https://api.accesstrade.vn/v1/tiktokshop_product_feeds?limit=20';
const LAZADA_IMG = /^https:\/\/(?:[a-z0-9-]+\.)*(?:slatic\.net|lazcdn\.com|alicdn\.com|lazada\.vn)\//;
const BAN = /thực phẩm chức năng|viên uống|thuốc|giảm cân|sinh lý|kích dục|bao cao su|người lớn|18\+|rượu|vape|cá cược|bảo hiểm|(?:^|\s)(?:cũ|test|demo|trưng bày)(?:\s|$)/iu;

/** Món Lazada đã đọc trên trang công khai -> dạng chung, kèm giờ đọc thật. */
export function lazadaDeals(records, now = Date.now()) {
 return (records || []).flatMap(r => {
  const at = Date.parse(r.observed_at), name = String(r.name || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!Number.isFinite(at) || at > now || now - at > MAX_AGE_MS || name.length < 8 || /[<>]|https?:/i.test(name) || BAN.test(name) || !LAZADA_IMG.test(r.image || '')) return [];
  if (!(r.listing_price_vnd > r.price_vnd) || r.price_vnd < 10000 || isExcludedJunkSku(r) || isChildrenBook(name)) return [];
  const pct = Math.round((r.listing_price_vnd - r.price_vnd) * 100 / r.listing_price_vnd);
  if (pct < 30 || pct > 90) return [];
  const iso = new Date(at).toISOString(), id = String(r.product_id);
  return [{ids: ['lazada:' + id], platform: 'Lazada', domain: 'lazada.vn', name, category: null, priceVnd: r.price_vnd, listingPriceVnd: r.listing_price_vnd, discountRate: pct,
   sourceUrl: `https://www.lazada.vn/products/pdp-i${id}.html`, image: r.image, sourceUpdatedAt: iso, docLuc: iso, extra: {...(r.rating ? {rating_value: r.rating, ratingAvg: r.rating} : {}), ...(r.review_count ? {rating_count: r.review_count, reviewCount: r.review_count} : {})}}];
 });
}

/** Món TikTok đang bán (giá niêm yết, không khai giảm): giữ đúng hạng C như vòng mây, không bịa giá gốc. */
export function tiktokDeals(products, now = Date.now()) {
 const iso = new Date(now).toISOString();
 return tiktokWatchRecords(products, {now, limit: 1000, perShop: 1000}).records.filter(r => !isExcludedJunkSku(r) && !isChildrenBook(r.name)).map(r => ({
  ids: ['tiktokshop:tiktok.com:' + r.id.split(':').pop()], platform: 'TikTok', domain: 'tiktok.com', name: r.name.slice(0, 200), category: null, priceVnd: r.listingPrice, listingPriceVnd: null, discountRate: null,
  sourceUrl: r.product_url, image: r.image, sourceUpdatedAt: iso, docLuc: iso, shop: r.shop_name, ban: r.units_sold, extra: {units_sold: r.units_sold, soldCount: r.units_sold}}));
}

/** Đọc feed TikTok theo con trỏ. 403/429 hoặc lỗi: dừng ngay, giữ phần đã đọc (không thử lại, không vòng qua). */
export async function docTiktok({token, pages = 60, pauseMs = 1300, fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms))}) {
 const rows = []; let cursor = '', trang = 0, dung = '';
 while (trang < pages) {
  let r; try { r = await fetchImpl(API + (cursor ? '&page_token=' + encodeURIComponent(cursor) : ''), {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(25000)}); } catch (e) { dung = String(e?.name || 'loi-mang'); break; }
  if (r.status !== 200) { dung = 'http_' + r.status; break; }
  const data = (await r.json().catch(() => null))?.data; const list = Array.isArray(data?.products) ? data.products : [];
  if (!list.length) { dung = 'trang_rong'; break; }
  rows.push(...list); trang++;
  cursor = typeof data.next_page_token === 'string' ? data.next_page_token.trim() : '';
  if (!cursor) { dung = 'het_trang'; break; }
  await wait(pauseMs);
 }
 return {rows, trang, dung: dung || 'du_trang'};
}

/** Chọn dòng cần ghi: món đang bày được đọc lại thì làm mới đúng giờ đọc; món mới chỉ thêm khi sàn còn dưới mức đích. */
export async function chon(deals, olds, {now = Date.now(), target, perShop = 2}) {
 const dong = [], so = {doc: deals.length, lamMoi: 0, them: 0, giaDoi: 0, daMoiHon: 0, dangAn: 0};
 const conSong = [...olds.values()].filter(o => now - Date.parse(o.observed_at) <= MAX_AGE_MS).length;
 let room = Math.max(0, target - conSong); const shops = new Map();
 for (const d of [...deals].sort((a, b) => (b.discountRate || 0) - (a.discountRate || 0) || (b.ban || 0) - (a.ban || 0))) {
  const hit = d.ids.map(i => olds.get(i)).find(Boolean), old = hit?.d, song = hit && now - Date.parse(hit.observed_at) <= MAX_AGE_MS;
  if (old?.hiddenReason && now - Date.parse(old.hiddenAt) < HIDE_MS) { so.dangAn++; continue; }
  if (song && Date.parse(hit.observed_at) >= Date.parse(d.docLuc)) { so.daMoiHon++; continue; }
  if (!song) {
   if (d.shop) { const n = shops.get(d.shop) || 0; if (n >= perShop) continue; shops.set(d.shop, n + 1); }
   if (room-- <= 0) continue;
   so.them++;
  } else { so.lamMoi++; if (Number(old.priceVnd) !== d.priceVnd) so.giaDoi++; }
  const p = {...await merge(d, old, d.docLuc), ...d.extra};
  if (d.platform === 'TikTok') { Object.assign(p, {listingPriceVnd: p.priceVnd, discountRate: null, listing_tier: 'C', unverifiedDiscount: false}); delete p.sale_pct_declared; delete p.deal_tier; delete p.discountEvidence; }
  else if (d.discountRate >= 60) p.unverifiedDiscount = true; // cùng luật vòng mây: sàn khai từ 60% thì không khoe là đã kiểm
  dong.push({id: p.id, platform: d.platform, observed_at: d.docLuc, payload: JSON.stringify(p)});
 }
 return {dong, so};
}

export async function chay({query, lazada, tiktok, now = Date.now(), write = true}) {
 const out = {};
 for (const [platform, deals, target] of [['Lazada', lazada, LAZADA_TARGET], ['TikTok', tiktok, TIKTOK_TARGET]]) {
  const cu = (await query('SELECT id, observed_at, payload FROM live_deals_multi WHERE platform = ?', [platform])).results || [];
  const olds = new Map(); for (const x of cu) { try { olds.set(x.id, {observed_at: x.observed_at, d: JSON.parse(x.payload)}); } catch {} }
  const moiNhat = list => list.map(x => x.observed_at).filter(Boolean).sort().at(-1) || null;
  const {dong, so} = await chon(deals, olds, {now, target});
  if (write) for (let i = 0; i < dong.length; i += 18) {
   const part = dong.slice(i, i + 18), iso = new Date(now).toISOString();
   // Chốt ở SQL: dòng mà máy khác vừa ghi mới hơn thì giữ, không lùi giờ.
   await query('INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + part.map(() => '(?, ?, ?, ?, ?)').join(', ') + ' ON CONFLICT (id) DO UPDATE SET observed_at = excluded.observed_at, payload = excluded.payload WHERE excluded.observed_at > live_deals_multi.observed_at', part.flatMap(r => [r.id, r.platform, r.observed_at, r.payload, iso]));
  }
  // Báo Worker bỏ bản nhớ đệm cũ (cùng cách gom-deal).
  if (write && dong.length) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [new Date(now).toISOString()]);
  out[platform] = {...so, ghi: write ? dong.length : 0, truoc: moiNhat(cu), sau: moiNhat([...cu, ...dong])};
 }
 return out;
}

if (process.argv[1]?.endsWith('cau-noi-lazada-tiktok.mjs')) {
 const write = !process.argv.includes('--dry-run'), now = Date.now();
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 try {
  const lz = await loadLazadaPortalCandidates({now, directory: 'state/inbox/lazada-affiliate'});
  const token = process.env.ACCESSTRADE_API_TOKEN || '';
  const tt = token ? await docTiktok({token, pages: Number(process.env.TIKTOK_PAGES || 60)}) : {rows: [], trang: 0, dung: 'thieu_khoa'};
  const res = await chay({query, lazada: lazadaDeals(lz, now), tiktok: tiktokDeals(tt.rows, Date.now()), now: Date.now(), write});
  console.log('CAU_NOI ' + JSON.stringify({ghi: write, nguon: {lazada: lz.length, tiktok: tt.rows.length, tiktok_trang: tt.trang, tiktok_dung: tt.dung}, ...res}));
  if (!tt.rows.length) { console.log('::error::TikTok doc 0 dong: ' + tt.dung); process.exitCode = 2; }
 } catch (e) { console.error('cau-noi FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); }
}