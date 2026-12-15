import {chuanMon} from './ke-deal-kv.mjs';
// V2-11673 phần 2 (03/12 TĐH): vòng dữ liệu đẩy D1 bằng build-snapshot (không qua export-studio-bundle) -> thẻ deal trên D1 thiếu
// mã ghép, giá sau mã, so sàn... Sau mỗi lần export, gắn các trường đó vào snapshot D1 theo id, CÙNG priceVnd, chỉ trường D1 chưa có;
// mã hết hạn (hoặc giá sau mã không nhỏ hơn giá) thì bỏ cả nhóm mã. Cùng luật với khối gắn lại trong _worker.js (studio b6ef86f7).
// 08/12 V1 (GOP 252 / b7-i7-ssr-hat-giong-lech-d1-0712): gắn thêm discountEvidence + source.url đã kiểm (cùng giá, <= 48h, không list_over_history,
// không bao giờ chép ảnh /assets cục bộ sang D1) và đồng bộ món Hero SSR lên deals[0] trên D1 khi cùng id + cùng giá + còn hạn.
export const COUPON_KEYS = ['best_coupon', 'price_after_coupon', 'coupon_scope', 'final_price_view'];
export const ENRICH_KEYS = [...COUPON_KEYS, 'cross_compare', 'price_by_platform', 'canonical_group_key', 'shop_id', 'coupons_applicable',
 'price_original', 'saving_vnd', 'deal_tier', 'deal_bucket', 'category', 'unit', 'quantity', 'units_sold', 'swipeGroup'];

const EVIDENCE_MAX_AGE_MS = 48 * 3600 * 1000;

function heroHist(d) {
 const sp = d && Array.isArray(d.sparkline) ? d.sparkline : [];
 let max = 0, n = 0;
 const dk = new Set();
 for (const r of sp) {
  const p = Number(r && r.price_vnd);
  const t = Date.parse((r && r.observed_at) || '');
  if (!(p > 0) || !Number.isFinite(t)) continue;
  n++;
  if (p > max) max = p;
  dk.add(Math.floor((t + 252e5) / 864e5));
 }
 const days = dk.size;
 return n >= 5 && days >= 14 ? {max, days} : null;
}

function isHonestListPrice(d, listPrice) {
 if (d?.list_over_history === true) return false;
 const h = heroHist(d);
 return !(h && Number(listPrice) > h.max * 1.15);
}

function isValidDiscountEvidence(ev, priceVnd, {now = Date.now(), fallbackUrl = '', listOverHistory = false} = {}) {
 if (listOverHistory || !ev || typeof ev !== 'object') return false;
 const price = Number(priceVnd);
 if (!(price > 0)) return false;
 if (ev.salePrice !== undefined && ev.salePrice !== null && Number(ev.salePrice) !== price) return false;
 if (!(Number(ev.listingPrice) > price)) return false;
 if (ev.basis && ev.basis !== 'SAME_LISTING_SAME_OBSERVATION') return false;
 const srcUrl = String(ev.sourceUrl || fallbackUrl || '');
 if (!/^https:\/\//.test(srcUrl)) return false;
 const at = Date.parse(ev.observedAt || '');
 return Number.isFinite(at) && at <= now && now - at <= EVIDENCE_MAX_AGE_MS;
}

export function pickSsrHeroId(items, {now = Date.now()} = {}) {
 if (!Array.isArray(items)) return null;
 const baseFilter = (requireLocalImg) => items.filter(d => d
  && d.status === 'AVAILABLE'
  && !d.list_over_history
  && !/^(?:sách|sach)\b/iu.test(d.title || '')
  && Number(d.priceVnd) >= 79000 && Number(d.priceVnd) <= 650000
  && (requireLocalImg ? String(d.image || '').startsWith('/assets/deals/') : /^(?:\/assets\/deals\/|https:\/\/)/.test(String(d.image || '')))
  && d.imageKind !== 'banner'
  && (Number(d.saving_vnd) > 0 || Number(d.sale_pct_declared) >= 20));
 const localEligible = baseFilter(true);
 const eligible = localEligible.length ? localEligible : baseFilter(false);
 if (!eligible.length) return null;
 const verified = d => isValidDiscountEvidence(d.discountEvidence, d.priceVnd, {now, fallbackUrl: d.source?.url || '', listOverHistory: !!d.list_over_history});
 const picked = eligible.find(d => verified(d) && isHonestListPrice(d, d.discountEvidence.listingPrice) && Number(d.discountEvidence.listingPrice) - Number(d.priceVnd) >= 80000)
  || eligible.find(d => verified(d) && isHonestListPrice(d, d.discountEvidence.listingPrice))
  || eligible.find(d => Number(d.price_original) > Number(d.priceVnd) && Number(d.saving_vnd) >= 80000 && isHonestListPrice(d, d.price_original))
  || eligible.find(d => { const h = heroHist(d); return h && h.max - Number(d.priceVnd) >= 80000; })
  || eligible[0]
  || null;
 return picked?.id ?? null;
}

export function alignSsrHeroWithD1(snapshot, bundleSnapshot, {now = Date.now()} = {}) {
 if (!snapshot || !Array.isArray(snapshot.shelves) || !bundleSnapshot || !Array.isArray(bundleSnapshot.shelves)) {
  return {aligned: false, reason: 'INVALID_INPUT'};
 }
 const d1Deals = snapshot.shelves.find(s => s?.id === 'deals' && Array.isArray(s.items));
 const bundleDeals = bundleSnapshot.shelves.find(s => s?.id === 'deals' && Array.isArray(s.items));
 if (!d1Deals || !bundleDeals) return {aligned: false, reason: 'NO_DEALS_SHELF'};
 const heroId = pickSsrHeroId(bundleDeals.items, {now});
 if (!heroId) return {aligned: false, reason: 'NO_SSR_HERO'};
 const bundleHero = bundleDeals.items.find(x => x?.id === heroId);
 const fromIndex = d1Deals.items.findIndex(x => x?.id === heroId);
 if (fromIndex < 0) return {aligned: false, heroId, reason: 'NOT_IN_D1'};
 const d1Hero = d1Deals.items[fromIndex];
 if (!d1Hero || d1Hero.status !== 'AVAILABLE') return {aligned: false, heroId, reason: 'NOT_AVAILABLE'};
 if (!(Number(d1Hero.priceVnd) > 0) || Number(d1Hero.priceVnd) !== Number(bundleHero?.priceVnd)) {
  return {aligned: false, heroId, reason: 'PRICE_MISMATCH'};
 }
 if (d1Hero.expiresAt) {
  const exp = Date.parse(d1Hero.expiresAt);
  if (!Number.isFinite(exp) || exp <= now) return {aligned: false, heroId, reason: 'EXPIRED'};
 }
 if (d1Hero.list_over_history === true || bundleHero?.list_over_history === true) {
  return {aligned: false, heroId, reason: 'LIST_OVER_HISTORY'};
 }
 const checkList = d1Hero.discountEvidence?.listingPrice ?? d1Hero.price_original;
 if (checkList && !isHonestListPrice(d1Hero, checkList)) {
  return {aligned: false, heroId, reason: 'LIST_OVER_HISTORY'};
 }
 if (!/^https:\/\//.test(String(d1Hero.image || ''))) {
  return {aligned: false, heroId, reason: 'NON_HTTPS_IMAGE'};
 }
 if (fromIndex === 0) return {aligned: false, heroId, fromIndex: 0, reason: 'ALREADY_FIRST'};
 const reordered = [d1Hero, ...d1Deals.items.slice(0, fromIndex), ...d1Deals.items.slice(fromIndex + 1)];
 d1Deals.items = reordered.map((item, idx) => (item && typeof item === 'object' ? {...item, rank: idx + 1} : item));
 return {aligned: true, heroId, fromIndex};
}

export function enrichSnapshotFromBundle(snapshot, bundleSnapshot, {now = Date.now()} = {}) {
 const out = {items: 0, coupons: 0, cross: 0};
 if (!snapshot || !Array.isArray(snapshot.shelves) || !bundleSnapshot || !Array.isArray(bundleSnapshot.shelves)) return out;
 const byId = new Map(), byShelf = new Map();
 for (const sh of bundleSnapshot.shelves) for (const x of Array.isArray(sh?.items) ? sh.items : []) if (x?.id) {
  if (!byId.has(x.id)) byId.set(x.id, x);
  if (!byShelf.has(sh.id + '|' + x.id)) byShelf.set(sh.id + '|' + x.id, x);
 }
 for (const sh of snapshot.shelves) {
  if (!sh || !Array.isArray(sh.items) || /^vouchers-/.test(sh.id || '')) continue;
  sh.items = sh.items.map(it => {
   const s = it?.id && (byShelf.get(sh.id + '|' + it.id) || byId.get(it.id));
   if (!s || !(Number(it.priceVnd) > 0) || Number(s.priceVnd) !== Number(it.priceVnd)) return it;
   const exp = Date.parse(s.best_coupon?.expires_at || s.best_coupon?.expiresAt || '');
   const cpOk = !!s.best_coupon && Number.isFinite(exp) && exp > now && Number(s.price_after_coupon) > 0 && Number(s.price_after_coupon) < Number(it.priceVnd) && !it.best_coupon;
   let add = null;
   for (const k of ENRICH_KEYS) {
    if (s[k] === undefined || s[k] === null || it[k] !== undefined) continue;
    if (COUPON_KEYS.includes(k) && !cpOk) continue;
    (add ??= {})[k] = s[k];
   }
   if (it.discountEvidence === undefined && !it.list_over_history && !s.list_over_history
    && isValidDiscountEvidence(s.discountEvidence, it.priceVnd, {now, fallbackUrl: s.source?.url || it.source?.url || ''})
    && isHonestListPrice(it, s.discountEvidence.listingPrice)) {
    (add ??= {}).discountEvidence = s.discountEvidence;
   }
   if (it.source && typeof it.source === 'object' && !it.source.url && /^https:\/\//.test(String(s.source?.url || ''))) {
    (add ??= {}).source = {...it.source, url: s.source.url};
   }
   if (!add) return it;
   out.items++; if (add.best_coupon) out.coupons++; if (add.cross_compare) out.cross++;
   return {...it, ...add};
  });
 }
 return out;
}

// 11/12 M1 (TĐH, M2 đo): bundle có deal mang mã (Lazada 196, CellphoneS 85) nhưng kệ deals trên D1 không có các món đó, nên enrich theo id gắn được 0 mã.
// Luật 22: mọi deal có mã còn hạn phải vào gói. Thêm vào cuối kệ deals (không thay món đang có), chỉ món có ảnh https, có /go, giá sau mã < giá, mã còn hạn.
// 11/12 M1 (đo bundle 48705471046): 404/404 deal có mã bị loại vì ảnh là /assets/deals/* (chưa deploy). Dùng imageRemote (CDN chính thức, cùng
// cách publish-live-deals-multi) lấy từ chính món hoặc từ liveDealsMulti cùng id; lấy thêm món từ liveDealsMulti.
// Kệ deals trên D1 dùng tên sàn chữ thường (shopee, tiki, cellphones, lazada, tiktokshop); liveDealsMulti dùng tên hiển thị.
const SHELF_PLATFORM = {Shopee: 'shopee', Lazada: 'lazada', TikTok: 'tiktokshop', Tiki: 'tiki', CellphoneS: 'cellphones'};
// 12/12 M2 (lượt 48989026120: 303 món thêm vào gói, khách thấy 0): Worker chỉ hiện món có source.checkedAt và expiresAt còn hạn, món từ liveDealsMulti không có.
// Gắn theo giờ đọc giá THẬT, hạn 24 giờ; không có giờ thật thì để nguyên (Worker ẩn). Đường mua tra ở routes theo goPath nên bỏ affiliateUrl; name trùng title, source.url trùng sourceUrl cũng bỏ cho nhẹ gói.
const choKhach = x => { const y = chuanMon(x); if (!y) return x; const {affiliateUrl, name, ...z} = y; if (z.sourceUrl && z.source?.url === z.sourceUrl) { const {url, ...s} = z.source; z.source = s; } return z; };
export const conHan = (x, now = Date.now()) => Date.parse(x?.source?.checkedAt) <= now && Date.parse(x?.expiresAt) > now;
export function appendCouponDeals(snapshot, bundleSnapshot, {now = Date.now(), shelfId = 'deals', liveDealsMulti = []} = {}) {
 const out = {added: 0, byPlatform: {}, ids: [], noImage: 0};
 const shelf = (snapshot?.shelves || []).find(s => s?.id === shelfId);
 if (!shelf || !Array.isArray(shelf.items) || !Array.isArray(bundleSnapshot?.shelves)) return out;
 const have = new Set(shelf.items.map(x => x?.id).filter(Boolean));
 const remote = new Map((Array.isArray(liveDealsMulti) ? liveDealsMulti : []).filter(d => d?.id && /^https:\/\//.test(String(d.imageRemote || ''))).map(d => [d.id, d.imageRemote]));
 const lists = [...bundleSnapshot.shelves.filter(sh => sh && !/^vouchers-/.test(sh.id || '') && Array.isArray(sh.items)).map(sh => sh.items), Array.isArray(liveDealsMulti) ? liveDealsMulti : []];
 for (const list of lists) {
  for (const x0 of list) {
   const x = x0;
   if (!x?.id || have.has(x.id) || !x.best_coupon || typeof x.best_coupon !== 'object') continue;
   const price = Number(x.priceVnd), after = Number(x.price_after_coupon);
   const exp = Date.parse(x.best_coupon?.expires_at || x.best_coupon?.expiresAt || '');
   if (!(price > 0) || !(after > 0) || !(after < price) || !Number.isFinite(exp) || exp <= now) continue;
   const img = [x.image, x.imageUrl, x.imageRemote, remote.get(x.id)].map(v => String(v || '')).find(v => /^https:\/\//.test(v));
   if (!img) { out.noImage++; continue; }
   if (!/^\/go\//.test(String(x.goPath || ''))) continue;
   // Giữ best_coupon + giá sau mã; danh sách mã áp được (≈2,4 KB/món) đổi thành coupon_ids, chi tiết mã có ở kệ vouchers-* / khóa ma:<sàn>.
   const item = {...x, image: img, platform: SHELF_PLATFORM[x.platform] || x.platform, added_by: 'd1-enrich'}; delete item.imageRemote; delete item.media;
   if (Array.isArray(item.coupons_applicable)) { item.coupon_ids = item.coupons_applicable.map(c => c?.voucher_id || c?.id || c?.code).filter(Boolean); delete item.coupons_applicable; }
   shelf.items.push(choKhach(item)); have.add(x.id); out.added++; out.ids.push(x.id);
   const p = x.platform || '?'; out.byPlatform[p] = (out.byPlatform[p] || 0) + 1;
  }
 }
 return out;
}

// 12/12 M2 (TĐH U2, luật 22 + 19g): cổng ghi D1 đòi mỗi sàn trên kệ deals không ít hơn gói đang chạy, trong khi live-deal-verify bỏ món hết hàng/tăng giá
// (lượt 48960285190: CellphoneS 114 < 117, TikTok 23 < 24 -> giữ cả gói, khách xem gói cũ gần một ngày). Bù đúng phần hụt bằng món VỪA KIỂM của chính sàn đó
// (liveDealsMulti sau live-deal-verify), giảm sâu trước. Không lấy lại món cũ, không đổi ngưỡng cổng; kho không đủ món thì vẫn hụt và cổng vẫn chặn.
export function fillShortPlatforms(snapshot, currentByPlatform, liveDealsMulti, {shelfId = 'deals', now = Date.now()} = {}) {
 const out = {added: 0, byPlatform: {}, short: {}};
 const shelf = (snapshot?.shelves || []).find(s => s?.id === shelfId);
 if (!shelf || !Array.isArray(shelf.items) || !currentByPlatform) return out;
 const have = new Set(shelf.items.map(x => x?.id).filter(Boolean)), n = {};
 for (const x of shelf.items) n[x?.platform || '?'] = (n[x?.platform || '?'] || 0) + 1;
 const pool = (Array.isArray(liveDealsMulti) ? liveDealsMulti : []).map(x => ({x, p: SHELF_PLATFORM[x?.platform] || x?.platform, img: [x?.image, x?.imageUrl, x?.imageRemote].map(v => String(v || '')).find(v => /^https:\/\//.test(v))}))
  .filter(({x, img}) => x?.id && img && Number(x.priceVnd) > 0 && /^\/go\//.test(String(x.goPath || '')))
  .sort((a, b) => (Number(b.x.discountRate) || 0) - (Number(a.x.discountRate) || 0));
 for (const [p, want] of Object.entries(currentByPlatform)) {
  for (const {x, p: q, img} of pool) {
   if ((n[p] || 0) >= want) break;
   if (q !== p || have.has(x.id)) continue;
   const item = {...x, image: img, platform: p, added_by: 'd1-enrich'}; delete item.imageRemote; delete item.media;
   if (Array.isArray(item.coupons_applicable)) { item.coupon_ids = item.coupons_applicable.map(c => c?.voucher_id || c?.id || c?.code).filter(Boolean); delete item.coupons_applicable; }
   // 15/12 M1 (vòng 49425145480): món bù vẫn lên vì giá còn thật, nhưng mã đã hết hạn thì bỏ cùng giá sau mã, khách không áp được.
   if (Date.parse(item.best_coupon?.expires_at || item.best_coupon?.expiresAt || '') <= now) { delete item.best_coupon; delete item.price_after_coupon; delete item.coupons_applicable; delete item.coupon_ids; }
   shelf.items.push(choKhach(item)); have.add(x.id); n[p] = (n[p] || 0) + 1; out.added++; out.byPlatform[p] = (out.byPlatform[p] || 0) + 1;
  }
  if ((n[p] || 0) < want) out.short[p] = want - (n[p] || 0);
 }
 return out;
}


// 12/12 M2 (lượt 48967428072, 48969886168 bị giữ: Lazada 0 < 142, TikTok 1 < 24): gói sau gắn mã vượt trần thì bản cũ hoãn TRỌN mọi deal có mã vừa thêm,
// kéo cả sàn xuống dưới mốc "không ít hơn" và cổng giữ cả gói (khách xem gói cũ hơn 20 giờ). Nay hoãn ÍT NHẤT có thể:
// món cần để mỗi sàn đạt mốc gói đang chạy giữ trước (giảm sâu trước), phần dư hoãn từ món giảm ít nhất cho tới khi vừa trần. Không cắt món có sẵn.
export function hoanDealCoMa(shelf, ids, goiCu, vua, now = Date.now()) {
 const out = {giu: 0, hoan: 0, can: {}};
 if (!shelf || !Array.isArray(shelf.items) || !ids?.length) return out;
 const them = new Set(ids), n = {}, sau = x => Number(x?.discountRate ?? x?.discount_rate) || 0;
 for (const x of shelf.items) if (!them.has(x?.id)) n[x?.platform || '?'] = (n[x?.platform || '?'] || 0) + 1;
 const ung = shelf.items.filter(x => them.has(x?.id)).sort((a, b) => conHan(b, now) - conHan(a, now) || sau(b) - sau(a)), phai = new Set(), du = [];
 for (const x of ung) { const p = x?.platform || '?'; if ((n[p] || 0) < (Number(goiCu?.[p]) || 0)) { phai.add(x.id); n[p] = (n[p] || 0) + 1; out.can[p] = (out.can[p] || 0) + 1; } else du.push(x); }
 const goc = shelf.items, dat = k => { const bo = new Set(du.slice(k).map(x => x.id)); shelf.items = goc.filter(x => !bo.has(x?.id)); return vua(); };
 // Tìm số món dư lớn nhất còn vừa trần (giữ món giảm sâu trước).
 let lo = 0, hi = du.length;
 if (!dat(0)) { out.hoan = du.length; out.giu = phai.size; out.vua = false; return out; }
 while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (dat(m)) lo = m; else hi = m - 1; }
 dat(lo);
 return {...out, giu: phai.size + lo, hoan: du.length - lo, vua: true};
}
