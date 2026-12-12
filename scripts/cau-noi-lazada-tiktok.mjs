// cau-noi-lazada-tiktok.mjs (12/12 M1, TĐH P0): Lazada + TikTok vào thẳng live_deals_multi, không chờ vòng mây.
// Gốc: Shopee/Tiki/CellphoneS có gom-deal (Cloudflare) ghi D1 mỗi 10 phút; Lazada/TikTok chỉ vào D1 qua vòng mây, nên vòng hỏng
// từ 15:27Z 11/12 là hai sàn đứng giờ, trong khi các lượt quét vẫn xanh (chúng chỉ ghi nhánh at-scan / tệp trên main).
// Nguồn: Lazada = state/inbox/lazada/lazada-catalog-cloud.json (máy quét trang công khai, có giờ đọc từng món);
//        TikTok = AccessTrade /v2/tiktokshop_product_feeds đọc ngay trong lượt này (v1 chỉ ra 9 món hợp lệ / 1.200 dòng).
// KHÔNG dùng kho AccessTrade Lazada (at-scan): 87.043/87.043 dòng có update_time 2021.
// Luật ghi: observed_at = giờ món đó thật sự được đọc ở nguồn. Món không đọc lại thì không đụng. Không bao giờ lùi giờ. 403/429 thì dừng.
import {readFile} from 'node:fs/promises';
import {loadLazadaPortalCandidates} from './cloud-feed-jobs.mjs';
import {merge} from '../src/gom-deal.js';
import {classifyItemCategory} from '../lib/item-category.mjs';
import {tiktokWatchRecords} from '../lib/tiktok-watch.mjs';
import {DEFAULT_KEYWORDS} from './tiktok-deep-deals-cloud.mjs';
import {isChildrenBook, isExcludedJunkSku} from '../lib/hero-pick.mjs';

export const MAX_AGE_MS = 24 * 3600000, HIDE_MS = 86400000, TIKTOK_TARGET = 150, LAZADA_TARGET = 300;
const API = 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds';
const LAZADA_IMG = /^https:\/\/(?:[a-z0-9-]+\.)*(?:slatic\.net|lazcdn\.com|alicdn\.com|lazada\.vn)\//;
const BAN = /thực phẩm chức năng|viên uống|thuốc|giảm cân|sinh lý|kích dục|bao cao su|người lớn|18\+|rượu|vape|cá cược|bảo hiểm|(?:^|\s)(?:cũ|test|demo|trưng bày)(?:\s|$)/iu;

const nhom = name => classifyItemCategory(name)?.category || null;

/** Món Lazada đã đọc trên trang công khai -> dạng chung, kèm giờ đọc thật. */
export function lazadaDeals(records, now = Date.now()) {
 return (records || []).flatMap(r => {
  const at = Date.parse(r.observed_at), name = String(r.name || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!Number.isFinite(at) || at > now || now - at > MAX_AGE_MS || name.length < 8 || /[<>]|https?:/i.test(name) || BAN.test(name) || !LAZADA_IMG.test(r.image || '')) return [];
  if (!(r.listing_price_vnd > r.price_vnd) || r.price_vnd < 10000 || isExcludedJunkSku(r) || isChildrenBook(name)) return [];
  const pct = Math.round((r.listing_price_vnd - r.price_vnd) * 100 / r.listing_price_vnd);
  if (pct < 30 || pct > 90) return [];
  const iso = new Date(at).toISOString(), id = String(r.product_id);
  return [{ids: ['lazada:' + id], platform: 'Lazada', domain: 'lazada.vn', name, category: nhom(name), priceVnd: r.price_vnd, listingPriceVnd: r.listing_price_vnd, discountRate: pct,
   sourceUrl: `https://www.lazada.vn/products/pdp-i${id}.html`, image: r.image, sourceUpdatedAt: iso, docLuc: iso, extra: {...(r.rating ? {rating_value: r.rating, ratingAvg: r.rating} : {}), ...(r.review_count ? {rating_count: r.review_count, reviewCount: r.review_count} : {})}}];
 });
}

/** Món TikTok đang bán (giá niêm yết, không khai giảm): giữ đúng hạng C như vòng mây, không bịa giá gốc. */
export function tiktokDeals(products, now = Date.now()) {
 const iso = new Date(now).toISOString();
 return tiktokWatchRecords(products, {now, limit: 1000, perShop: 1000}).records.filter(r => !isExcludedJunkSku(r) && !isChildrenBook(r.name)).map(r => ({
  ids: ['tiktokshop:tiktok.com:' + r.id.split(':').pop()], platform: 'TikTok', domain: 'tiktok.com', name: r.name.slice(0, 200), category: nhom(r.name), priceVnd: r.listingPrice, listingPriceVnd: null, discountRate: null,
  sourceUrl: r.product_url, image: r.image, sourceUpdatedAt: iso, docLuc: iso, shop: r.shop_name, ban: r.units_sold, extra: {units_sold: r.units_sold, soldCount: r.units_sold}}));
}

/** Kế hoạch đọc TikTok mỗi lượt: bán chạy, 6 từ khóa xoay vòng theo nửa giờ, rồi tìm lại từng món đang bày (cũ nhất trước) theo tên. */
export function keHoachTiktok({dangBay = [], now = Date.now(), soTim = 70} = {}) {
 const luot = Math.floor(now / 1800000), tuKhoa = Array.from({length: 6}, (_, i) => DEFAULT_KEYWORDS[(luot * 6 + i) % DEFAULT_KEYWORDS.length]);
 const tim = dangBay.filter(x => now - Date.parse(x.observed_at) > 3600000).sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at)).slice(0, soTim)
  .map(x => String(x.name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 6).join(' ')).filter(x => x.length >= 6);
 return [{loai: 'ban_chay', tk: '', trang: 20}, ...[...new Set(tim)].map(tk => ({loai: 'tim_lai', tk, trang: 1})), ...tuKhoa.map(tk => ({loai: 'tu_khoa', tk, trang: 4}))]; // 12/12: han muc AccessTrade chung cho moi may, 429 giua chung thi mon dang bay da duoc doc truoc
}
/** Đọc feed TikTok v2. 403/429 hoặc lỗi mạng: dừng cả lượt, giữ phần đã đọc (không thử lại, không vòng qua). */
export async function docTiktok({token, keHoach, pauseMs = 1300, fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms))}) {
 const byId = new Map(); let goi = 0, dong = 0, dung = '';
 for (const q of keHoach) {
  let cursor = '';
  for (let p = 0; p < q.trang; p++) {
   const u = new URL(API); u.searchParams.set('sort_field', 'BEST_SELLERS'); u.searchParams.set('limit', '20');
   if (q.tk) u.searchParams.set('title_keywords', q.tk); if (cursor) u.searchParams.set('page_token', cursor);
   if (goi) await wait(pauseMs);
   let r; goi++; try { r = await fetchImpl(u.href, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(25000)}); } catch (e) { dung = String(e?.name || 'loi-mang'); break; }
   if (r.status !== 200) { dung = 'http_' + r.status; break; }
   const data = (await r.json().catch(() => null))?.data, list = Array.isArray(data?.products) ? data.products : [];
   dong += list.length; for (const x of list) if (x?.id && !byId.has(x.id)) byId.set(x.id, x);
   cursor = typeof data?.next_page_token === 'string' ? data.next_page_token.trim() : '';
   if (!list.length || !cursor) break;
  }
  if (dung) break;
 }
 return {rows: [...byId.values()], goi, dong, dung: dung || 'xong'};
}
/** Chọn dòng cần ghi: món đang bày được đọc lại thì làm mới đúng giờ đọc; món mới chỉ thêm khi sàn còn dưới mức đích. */
export async function chon(deals, olds, {now = Date.now(), target, perShop = 2, tuoiMs = MAX_AGE_MS}) {
 const dong = [], so = {doc: deals.length, lamMoi: 0, them: 0, giaDoi: 0, daMoiHon: 0, dangAn: 0};
 // Đếm món còn tươi sau lượt này (đang tươi, hoặc vừa đọc lại). Món cũ không tìm lại được thì vẫn bày tới 24 giờ, nhưng có món mới bù vào.
 const docLai = new Set(deals.flatMap(d => d.ids));
 const conSong = [...olds].filter(([id, o]) => { const t = now - Date.parse(o.observed_at); return !o.d?.hiddenReason && (t <= tuoiMs || (t <= MAX_AGE_MS && docLai.has(id))); }).length;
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
 for (const [platform, deals, target, tuoiMs] of [['Lazada', lazada, LAZADA_TARGET, MAX_AGE_MS], ['TikTok', tiktok, TIKTOK_TARGET, 3 * 3600000]]) {
  if (!deals) continue; // lượt này không chạy sàn đó
  const cu = (await query('SELECT id, observed_at, payload FROM live_deals_multi WHERE platform = ?', [platform])).results || [];
  const olds = new Map(); for (const x of cu) { try { olds.set(x.id, {observed_at: x.observed_at, d: JSON.parse(x.payload)}); } catch {} }
  const moiNhat = list => list.map(x => x.observed_at).filter(Boolean).sort().at(-1) || null;
  const {dong, so} = await chon(deals, olds, {now, target, tuoiMs});
  if (write) for (let i = 0; i < dong.length; i += 18) {
   const part = dong.slice(i, i + 18), iso = new Date(now).toISOString();
   // Chốt ở SQL: dòng mà máy khác vừa ghi mới hơn thì giữ, không lùi giờ.
   await query('INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + part.map(() => '(?, ?, ?, ?, ?)').join(', ') + ' ON CONFLICT (id) DO UPDATE SET observed_at = excluded.observed_at, payload = excluded.payload WHERE excluded.observed_at > live_deals_multi.observed_at', part.flatMap(r => [r.id, r.platform, r.observed_at, r.payload, iso]));
  }
  // Báo Worker bỏ bản nhớ đệm cũ (cùng cách gom-deal).
  if (write && dong.length) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [new Date(now).toISOString()]);
  // Số món còn hạn 24 giờ ở D1: nguồn bị chặn thì đây là bản tốt đang giữ cho khách.
  const conHan = new Set([...cu, ...dong].filter(x => now - Date.parse(x.observed_at) <= MAX_AGE_MS).map(x => x.id)).size;
  out[platform] = {...so, conHan, ghi: write ? dong.length : 0, truoc: moiNhat(cu), sau: moiNhat([...cu, ...dong])};
 }
 return out;
}

/** --san lazada | tiktok: chỉ chạy một sàn; không ghi thì chạy cả hai. */
export function sanCanChay(argv) {
 const i = argv.indexOf('--san'), san = i < 0 ? 'ca-hai' : argv[i + 1];
 if (!['ca-hai', 'lazada', 'tiktok'].includes(san)) throw new Error('--san phai la lazada hoac tiktok');
 return {lazada: san !== 'tiktok', tiktok: san !== 'lazada'};
}

if (process.argv[1]?.endsWith('cau-noi-lazada-tiktok.mjs')) {
 const write = !process.argv.includes('--dry-run'), now = Date.now();
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 try {
  const can = sanCanChay(process.argv);
  const lz = can.lazada ? await loadLazadaPortalCandidates({now, directory: 'state/inbox/lazada-affiliate'}) : [];
  const token = process.env.ACCESSTRADE_API_TOKEN || '';
  const tt = can.tiktok && token ? await docTiktok({token, keHoach: keHoachTiktok({now, dangBay: ((await query("SELECT observed_at, payload FROM live_deals_multi WHERE platform = 'TikTok' AND observed_at > ?", [new Date(now - MAX_AGE_MS).toISOString()])).results || []).map(x => ({observed_at: x.observed_at, name: JSON.parse(x.payload).name}))})}) : {rows: [], goi: 0, dung: 'thieu_khoa'};
  const res = await chay({query, lazada: can.lazada ? lazadaDeals(lz, now) : null, tiktok: can.tiktok ? tiktokDeals(tt.rows, Date.now()) : null, now: Date.now(), write});
  console.log('CAU_NOI ' + JSON.stringify({ghi: write, nguon: {lazada: lz.length, tiktok: tt.rows.length, tiktok_goi: tt.goi, tiktok_dung: tt.dung, tiktok_loai: tiktokWatchRecords(tt.rows, {limit: 1000, perShop: 1000}).held}, ...res}));
  if (can.tiktok && !tt.rows.length) { console.log('::error::TikTok doc 0 dong: ' + tt.dung + '; D1 giu ' + res.TikTok.conHan + ' mon con han 24 gio'); process.exitCode = 2; }
 } catch (e) { console.error('cau-noi FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); }
}