// gom-deal (09/12 TDH, Chu tich: "chuyen luon vong lay deal sang Cloudflare"): lay deal tren Cloudflare, khong can may nha.
import {withCampaign, normalizeDealPayload} from '../lib/aff-campaign.mjs';
import {suaDau} from '../lib/sua-dau.mjs';
import {publishGoAliases} from '../lib/go-alias.mjs';
// Moi 10 phut doc MOT trang 50 mon AccessTrade datafeeds, loc giam 30-59% ngay o nguon, ghi live_deals_multi. 18 buoc = 3 gio/vong (< han hien 6 gio).
// Chay trong Worker jayt-data (da giu khoa AccessTrade) qua cua noi bo GomDeal, jayt-kiem-nhanh goi. Khong them cron.
// Chua co Lazada (nguon nay ghi ngay cap nhat 2021) va TikTok (nguon khac): vong may nha van lo.
export const MONITOR = 'gom-deal', LIMIT = 50, TARGET = 150, PUB = '7056405346456083290', STEPS = 6;
const API = 'https://api.accesstrade.vn/v1/datafeeds', MAX_FEED_AGE = 36 * 3600000, VISIBLE_MS = 6 * 3600000, HIDE_MS = 86400000;
export const SITES = {
 shopee: {domain: 'shopee.vn', platform: 'Shopee', blocks: 5, q: '&discount_from=30&discount_to=59', ids: p => [`shopee:shopee:${p}`, `shopee:shopee:${p.split('_').pop()}`], dest: /^https:\/\/shopee\.vn\/product\/\d+\/\d+/, img: /^https:\/\/down-vn\.img\.susercontent\.com\/file\//},
 tiki: {domain: 'tiki.vn', platform: 'Tiki', blocks: 18, q: '&discount_rate_from=0.3', ids: p => [`tiki:tiki.vn:${p}`], dest: /^https:\/\/tiki\.vn\//, img: /^https:\/\/salt\.tikicdn\.com\//},
 cps: {domain: 'cellphones.com.vn', platform: 'CellphoneS', blocks: 6, q: '&discount_rate_from=0.3', ids: p => [`cellphones:cellphones.com.vn:${p}`], dest: /^https:\/\/cellphones\.com\.vn\//, img: /^https:\/\/cdn2\.cellphones\.com\.vn\//}
};
const KEYS = Object.keys(SITES);
// Moi 2 ngay doi sang nhom trang khac de khach thay hang moi.
export function stepOf(i, now) {
 const n = i % (STEPS * KEYS.length), key = KEYS[n % KEYS.length], block = Math.floor(now / (2 * 86400000)) % SITES[key].blocks;
 return {n, key, page: block * STEPS + Math.floor(n / KEYS.length) + 1};
}
const BAN = /thực phẩm chức năng|viên uống|thuốc|collagen|giảm cân|sinh lý|kích dục|bao cao su|người lớn|18\+|rượu|vape|cá cược|bảo hiểm|(?:^|\s)(?:cũ|test|demo|trưng bày)(?:\s|$)/iu;

export function feedTime(v) { const m = /^(\d\d)-(\d\d)-(\d{4})T(\d\d):(\d\d):(\d\d)/.exec(String(v)); return m ? Date.UTC(+m[3], m[2] - 1, +m[1], m[4] - 7, +m[5], +m[6]) : NaN; }
export function parseFeed(text) {
 try { return JSON.parse(text); } catch { return JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|-?\b(?:NaN|Infinity)\b/g, (m, s) => s ?? 'null')); }
}

export function toDeal(r, site, now, {tu = 30} = {}) {
 const shopee = site.platform === 'Shopee', a = Number(r?.price), b = Number(r?.discount);
 // Shopee: price = gia ban, discount = % san khai (khong co gia goc that nen khong ghi gia goc). San khac: price = gia goc, discount = gia ban.
 const sale = shopee ? a : b, list = shopee ? null : a, pct = shopee ? b : Math.floor((a - b) * 100 / a);
 if (!Number.isSafeInteger(sale) || sale < 20000 || sale > 5000000 || (list !== null && !Number.isSafeInteger(list)) || !Number.isInteger(pct) || pct < tu || pct > 59) return null;
 const name = suaDau(String(r.name || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 200)), url = String(r.url || ''), pid = String(r.product_id || '').trim();
 const img = String(r.image || '').replace(/^https:\/\/cf\.shopee\.vn\/file\//, 'https://down-vn.img.susercontent.com/file/');
 if (name.length < 8 || /[<>]|https?:/i.test(name) || BAN.test(name) || /[\s<>"]/.test(url) || !site.dest.test(url) || !site.img.test(img) || !/^[\w.-]{3,60}$/.test(pid)) return null;
 const upd = feedTime(r.update_time);
 if (!(upd <= now + 3600000 && now - upd <= MAX_FEED_AGE)) return null;
 return {ids: site.ids(pid), platform: site.platform, domain: site.domain, name, category: String(r.cate || '').slice(0, 80) || null, priceVnd: sale, listingPriceVnd: list, discountRate: pct, sourceUrl: url, image: img, sourceUpdatedAt: new Date(Math.min(upd, now)).toISOString()};
}

async function sha24(text) { const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); let s = ''; for (let i = 0; i < 12; i++) s += h[i].toString(16).padStart(2, '0'); return s; }
// Gia doi thi ma ghep va gia sau ma cu khong con dung.
const PRICE_BOUND = ['best_coupon', 'price_after_coupon', 'coupons_applicable', 'coupon_scope', 'final_price_view', 'cross_compare', 'verifiedAt', 'verifiedPriceVnd', 'decision', 'price_original', 'discountEvidence', 'sale_pct_declared'];

export async function merge(d, old, iso) {
 const price = {priceVnd: d.priceVnd, listingPriceVnd: d.listingPriceVnd, discountRate: d.discountRate, unverifiedDiscount: false, ...(d.listingPriceVnd ? {price_original: d.listingPriceVnd, discountEvidence: {listingPrice: d.listingPriceVnd, salePrice: d.priceVnd, sourceUrl: d.sourceUrl, observedAt: iso, basis: 'SAME_LISTING_SAME_OBSERVATION'}} : {sale_pct_declared: d.discountRate})};
 const seen = {observedAt: iso, sourceUpdatedAt: d.sourceUpdatedAt};
 if (old) {
  const out = {...old, ...seen}; normalizeDealPayload(out); // 10/12 M3-A: deep link luon neu chien dich
  for (const k of ['hiddenReason', 'hiddenAt', 'hiddenPriceVnd']) delete out[k];
  if (Number(old.priceVnd) === d.priceVnd) return out;
  // 10/12 M3: may kiem nong da doc trang san va sua gia; nguon van ra gia cu thi giu gia da kiem (toi 24 gio).
  if (Number(old.priceFixedFrom) === d.priceVnd && Date.parse(iso) - Date.parse(old.priceFixedAt) < HIDE_MS) return out;
  for (const k of PRICE_BOUND) delete out[k];
  return {...out, ...price};
 }
 const aff = withCampaign(`https://go.isclix.com/deep_link/${PUB}?url=${encodeURIComponent(d.sourceUrl)}`), shop = /shopee\.vn\/product\/(\d+)\//.exec(d.sourceUrl);
 return {id: d.ids[0], domain: d.domain, platform: d.platform, merchant: d.platform, name: suaDau(d.name), category: d.category, ...price, deal_tier: 'B', affiliateUrl: aff, goPath: '/go/snapshot-' + await sha24(aff), sourceUrl: d.sourceUrl, image: d.image, ...seen, ...(shop ? {shop_id: shop[1]} : {}), nguon: 'gom-deal', route: {aff_link: aff, destination_url: d.sourceUrl}};
}

export async function run({db, token, now = Date.now(), write = true, fetchImpl = fetch}) {
 const iso = new Date(now).toISOString(), cut = new Date(now - VISIBLE_MS).toISOString();
 const saved = await db.prepare('SELECT details FROM health_state WHERE monitor = ?').bind(MONITOR).first();
 let st = {}; try { st = JSON.parse(saved?.details || '{}'); } catch {}
 const {n, key, page} = stepOf(st.i || 0, now), site = SITES[key], rec = {luc: iso, page, http: 0, doc: 0, hop: 0, lamMoi: 0, them: 0, giaDoi: 0};
 let sample = null;
 try {
  const r = await fetchImpl(`${API}?domain=${site.domain}&limit=${LIMIT}&page=${page}${site.q}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(25000)});
  rec.http = r.status;
  let rows = [];
  if (r.status === 200) { const body = parseFeed(await r.text()); rows = Array.isArray(body?.data) ? body.data : []; rec.total = body?.total; } else await r.body?.cancel();
  rec.doc = rows.length;
  const deals = new Map(); for (const x of rows) { const d = toDeal(x, site, now); if (d) deals.set(d.ids[0], d); }
  rec.hop = deals.size;
  if (deals.size) {
   const ids = [...deals.values()].flatMap(d => d.ids), olds = new Map();
   for (let k = 0; k < ids.length; k += 90) { const part = ids.slice(k, k + 90); for (const x of (await db.prepare(`SELECT id, observed_at, payload FROM live_deals_multi WHERE id IN (${part.map(() => '?').join(',')})`).bind(...part).all()).results || []) { try { olds.set(x.id, {shown: x.observed_at > cut, d: JSON.parse(x.payload)}); } catch {} } }
   const vis = Number((await db.prepare('SELECT COUNT(*) AS n FROM live_deals_multi WHERE observed_at > ? AND platform = ?').bind(cut, site.platform).first())?.n || 0);
   let room = Math.max(0, TARGET - vis); const out = [];
   for (const d of [...deals.values()].sort((a, b) => b.discountRate - a.discountRate)) {
    const hit = d.ids.map(i => olds.get(i)).find(Boolean);
    if (hit?.d.hiddenReason && now - Date.parse(hit.d.hiddenAt) < HIDE_MS) continue; // may kiem nhanh vua an vi het hang, tang gia
    if (!hit?.shown && room-- <= 0) continue;
    if (hit?.shown) { rec.lamMoi++; if (Number(hit.d.priceVnd) !== d.priceVnd) rec.giaDoi++; } else rec.them++;
    out.push(await merge(d, hit?.d, iso));
   }
   if (write) for (let k = 0; k < out.length; k += 18) {
    const part = out.slice(k, k + 18);
    await db.prepare('INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + part.map(() => '(?, ?, ?, ?, ?)').join(', ') + ' ON CONFLICT (id) DO UPDATE SET observed_at = excluded.observed_at, payload = excluded.payload').bind(...part.flatMap(d => [d.id, d.platform, iso, JSON.stringify(d), iso])).run();
   }
   // 13/12 M1: ghi khoa 'go:<goPath>' vao resolver_links, khong thi /go phai do ca bang. Loi thi ghi vao rec.goLoi, mon da ghi van giu.
   if (write && out.length) { try { rec.go = await publishGoAliases((sql, p = []) => db.prepare(sql).bind(...p).run(), out.map(d => ({payload: JSON.stringify(d)})), iso, {don: false}); } catch (e) { rec.goLoi = String(e?.message || e).slice(0, 80); } }
   rec.hien = vis + rec.them; sample = out.find(d => d.nguon) || out[0] || null;
  }
  // Dau moi vong (3 gio): don mon tu them qua 7 ngay, bao web bo ban nho dem cu.
  if (write && n === 0) {
   await db.prepare(`DELETE FROM live_deals_multi WHERE observed_at < ? AND published_at < ? AND payload LIKE '%"nguon":"gom-deal"%'`).bind(new Date(now - 7 * 86400000).toISOString(), new Date(now - 7 * 86400000).toISOString()).run();
   await db.prepare('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)').bind(iso).run();
  }
 } catch (e) { rec.loi = String(e?.message || e).slice(0, 80); }
 const ok = rec.http === 200 && rec.doc > 0 && !rec.loi;
 const next = {i: n + 1, luot: (st.luot || 0) + 1, loiLienTiep: ok ? 0 : (st.loiLienTiep || 0) + 1, san: {...st.san, [site.platform]: rec}};
 if (write) await db.prepare('INSERT INTO health_state (monitor, lease_token, lease_until, details, checked_at) VALUES (?, NULL, 0, ?, ?) ON CONFLICT (monitor) DO UPDATE SET details = excluded.details, checked_at = excluded.checked_at').bind(MONITOR, JSON.stringify(next), iso).run();
 return {...next, rec, sample};
}