// gom-deal (09/12 TDH, Chu tich: "chuyen luon vong lay deal sang Cloudflare"): lay deal tren Cloudflare, khong can may nha.
import {withCampaign, normalizeDealPayload} from '../lib/aff-campaign.mjs';
import {currentEvidence, identity, insertNewDealsSQL, conflict, matchesSource} from '../lib/radar-nguon.mjs';
import {evaluateObservation, parseSourceTimeMs} from '../lib/radar-gia-thuc.mjs';
import {suaDau} from '../lib/sua-dau.mjs';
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

// Preserve explicit partner attributes through this worker. Local item IDs and
// titles are not cross-market product codes. No inferred size, quantity or stock.
const RADAR_FACTS = ['productCode','gtin','ean','modelCode','variant','qty','unit','condition','inStock',
 'stock','stock_left','stock_read_at','con_hang','het_hang','has_inventory','hasInventory','outOfStock',
 'out_of_stock','shippingVnd','shippingDestination','shippingConfirmed'];
export function partnerFacts(deal, row, now) {
 const sourceMs=parseSourceTimeMs(row?.update_time);
 if (!(sourceMs<=now) || sourceMs!==parseSourceTimeMs(deal.sourceUpdatedAt)) return null;
 const evidence=currentEvidence(deal,row);
 const reasons=evaluateObservation(evidence,now).reasons;
 if (reasons.some(reason=>['HET_HANG','HET_KHUYEN_MAI','HAN_BAN_KHONG_HOP_LE','GIA_KHOANG',
   'DUONG_MUA_KHONG_HOP_LE','GIA_VND_KHONG_HOP_LE','TON_KHO_CU_HOAC_SAI_GIO','DA_AN','PHI_SHIP_KHONG_HOP_LE','GIA_NIEM_YET','TIEN_TE_KHONG_PHAI_VND','GIAM_GIA_CHUA_XAC_MINH'].includes(reason))) return null;
 const out={...evidence};
 if (row.name) out.name=suaDau(String(row.name).normalize('NFC').replace(/\s+/g,' ').trim().slice(0,200));
 if(out.listingPriceVnd>out.priceVnd){
  out.price_original=out.listingPriceVnd;
  out.discountEvidence={listingPrice:out.listingPriceVnd,salePrice:out.priceVnd,sourceUrl:out.sourceUrl,observedAt:out.sourceUpdatedAt,basis:'SAME_LISTING_SAME_OBSERVATION'};
 }
 delete out.rawSourceUpdatedAt;
 delete out.priceFixedCarried;
 for(const field of RADAR_FACTS)delete out[field];
 delete out.stock_source;
 const source=identity(row.url);
 if(!source || source.key!==identity(out.sourceUrl)?.key) return null;
 if(source.platform==='Shopee'){
  const [,shop,item]=source.key.split(':');
  if(!matchesSource(row,{item,shop}))return null;
  out.shop_id=shop;
 }
 for(const k of RADAR_FACTS){
  const value=evidence[k];
  if (typeof value==='string' && value.length<=160 && !/[<>\\\u0000-\u001f]|https?:/i.test(value) ||
      typeof value==='boolean'||Number.isSafeInteger(value)) out[k]=value;
 }
 if(evidence.stock_read_at!=null && out.stock_read_at==null) return null;
 if(out.stock_left!=null && out.stock_read_at!=null) out.stock_source=out.sourceUrl;
 return out;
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
  const deals = new Map(), originals = new Map(), conflicts=new Set();
  for (const x of rows) {
   const d=toDeal(x,site,now);
   if (!d || !(parseSourceTimeMs(x.update_time)<=now)) continue;
   if(site.platform==='Shopee') {
    const item=String(x.product_id).split('_').at(-1);
    const source=identity(x.url);
    // An empty shop_id is common in the partner feed. Use the shop in the
    // canonical URL only when the product ID and any supplied SKU agree.
    if(!source||!matchesSource(x,{item,shop:source.key.split(':')[1]}))continue;
    d.ids=[...new Set([...d.ids,'shopee:shopee:322_'+item])];
   }
   const id=site.platform==='Shopee'?'shopee:shopee:'+String(x.product_id).split('_').at(-1):d.ids[0], prior=deals.get(id);
   if(conflicts.has(id))continue;
   if(prior && (prior.sourceUrl!==d.sourceUrl || (prior.sourceUpdatedAt===d.sourceUpdatedAt && prior.priceVnd!==d.priceVnd))){
    conflicts.add(id);deals.delete(id);continue;
   }
   if(prior && prior.sourceUpdatedAt>=d.sourceUpdatedAt) continue;
   deals.set(id,d);
   originals.set(d.ids[0],x);
  }
  rec.hop = deals.size;
  if (deals.size) {
   const ids = [...new Set([...deals.values()].flatMap(d => d.ids))], olds = new Map();
   for (let k = 0; k < ids.length; k += 90) { const part = ids.slice(k, k + 90); for (const x of (await db.prepare(`SELECT id, observed_at, payload FROM live_deals_multi WHERE id IN (${part.map(() => '?').join(',')})`).bind(...part).all()).results || []) { try { const d=JSON.parse(x.payload); if(d.id!==x.id || d.platform!==site.platform)throw Error('ROW_ID'); olds.set(x.id, {shown: x.observed_at > cut,d,prior:x.payload}); } catch {olds.set(x.id,{invalid:true});} } }
   const vis = Number((await db.prepare('SELECT COUNT(*) AS n FROM live_deals_multi WHERE observed_at > ? AND platform = ?').bind(cut, site.platform).first())?.n || 0);
   let room = Math.max(0, TARGET - vis); const out = [];
   for (const d of [...deals.values()].sort((a, b) => b.discountRate - a.discountRate)) {
    const hits=[...new Set(d.ids)].map(i=>olds.get(i)).filter(Boolean);
    if (hits.length>1 || hits[0]?.invalid) continue;
    const hit=hits[0], old=hit?.d;
    if (old) {
     if(conflict(old,d))continue;
     if (old.hidden || old.hiddenReason && !(now-parseSourceTimeMs(old.hiddenAt)>=HIDE_MS)) continue;
     if (old.sourceUrl!==d.sourceUrl && (!identity(old.sourceUrl) || identity(old.sourceUrl).key!==identity(d.sourceUrl)?.key)) continue;
     const at=parseSourceTimeMs(old.rawSourceUpdatedAt??old.sourceUpdatedAt);
     const next=parseSourceTimeMs(d.sourceUpdatedAt);
     if (at>next || (at===next && Number(old.priceVnd)!==d.priceVnd)) continue;
    }
    if (!hit?.shown && room<=0) continue;
    const merged=await merge(d,old,iso);
    if(Number(merged.priceVnd)!==d.priceVnd)continue; // never retime a separate price correction
    const current=partnerFacts({...merged,name:d.name,image:d.image,category:d.category,listingPriceVnd:d.listingPriceVnd,discountRate:d.discountRate},originals.get(d.ids[0]),now);
    if(!current) continue;
    if (hit?.shown) { rec.lamMoi++; if (Number(old.priceVnd) !== d.priceVnd) rec.giaDoi++; } else {room--;rec.them++;}
    out.push(current);
   }
   if (write) {
    const add=out.filter(x=>!olds.has(x.id)), update=out.filter(x=>olds.has(x.id));
    for (let k=0;k<add.length;k+=18) {
     const part=add.slice(k,k+18);
     const saved=await db.prepare(insertNewDealsSQL(part.length)).bind(...part.flatMap(d=>[d.id,d.platform,iso,JSON.stringify(d),iso])).run();
     rec.stored=(rec.stored||0)+(saved?.meta?.changes??0);
    }
    for (let k=0;k<update.length;k+=15) {
     const part=update.slice(k,k+15);
     const sql='WITH incoming(id, platform, prior, payload, seen) AS (VALUES '+part.map(()=>'(?,?,?,?,?)').join(',')+
      ') UPDATE live_deals_multi AS d SET payload=incoming.payload, observed_at=incoming.seen FROM incoming WHERE d.id=incoming.id AND d.platform=incoming.platform AND d.payload=incoming.prior';
     const saved=await db.prepare(sql).bind(...part.flatMap(d=>[d.id,d.platform,olds.get(d.id).prior,JSON.stringify(d),iso])).run();
     rec.stored=(rec.stored||0)+(saved?.meta?.changes??0);
    }
   }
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
