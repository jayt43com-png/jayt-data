// cau-noi-lazada-tiktok.mjs (12/12 M1, TĐH P0): Lazada + TikTok vào thẳng live_deals_multi, không chờ vòng mây.
// Gốc: Shopee/Tiki/CellphoneS có gom-deal (Cloudflare) ghi D1 mỗi 10 phút; Lazada/TikTok chỉ vào D1 qua vòng mây, nên vòng hỏng
// từ 15:27Z 11/12 là hai sàn đứng giờ, trong khi các lượt quét vẫn xanh (chúng chỉ ghi nhánh at-scan / tệp trên main).
// Nguồn: Lazada = state/inbox/lazada/lazada-catalog-cloud.json (máy quét trang công khai, có giờ đọc từng món);
//        TikTok = AccessTrade /v2/tiktokshop_product_feeds đọc ngay trong lượt này (v1 chỉ ra 9 món hợp lệ / 1.200 dòng).
// KHÔNG dùng kho AccessTrade Lazada (at-scan): 87.043/87.043 dòng có update_time 2021.
// Luật ghi: observed_at = giờ món đó thật sự được đọc ở nguồn. Món không đọc lại thì không đụng. Không bao giờ lùi giờ. 403/429 thì dừng.
import {readFile} from 'node:fs/promises';
import {loadLazadaPortalCandidates} from './cloud-feed-jobs.mjs';
import {merge, toDeal, SITES} from '../src/gom-deal.js';
import {publishGoAliases} from './publish-live-deals-multi.mjs';
import {ghiGioDoc, docGioDoc, ganGio, SQL_NOI_DUNG, LAM_MOI_GIO} from '../lib/ghi-it-dong.mjs';
import {classifyItemCategory} from '../lib/item-category.mjs';
import {tiktokWatchRecords} from '../lib/tiktok-watch.mjs';
import {readFileSync} from 'node:fs';
import {idsGhim} from '../lib/de-xuat.mjs';
import {DEFAULT_KEYWORDS} from './tiktok-deep-deals-cloud.mjs';
import {isChildrenBook, isExcludedJunkSku} from '../lib/hero-pick.mjs';
import {laTenRac} from '../lib/lam-sach-deal.mjs';
import {anhLazada} from '../lib/anh-lazada.mjs';
import {DEAL_KEY} from '../lib/tiktok-price-days.mjs';
import {nhomRieng, NHOM_RIENG, SUAT_NHOM} from '../lib/nhom-suat-rieng.mjs';

export const MAX_AGE_MS = 24 * 3600000, HIDE_MS = 86400000, TIKTOK_TARGET = 150, LAZADA_TARGET = 300, LAZADA_TUOI_MS = 3 * 3600000; // bằng TikTok; kệ khách chỉ lấy món <= 6 giờ nên phải bù món mới sớm
const API = 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds';
const LAZADA_IMG = /^https:\/\/(?:[a-z0-9-]+\.)*(?:slatic\.net|lazcdn\.com|alicdn\.com|lazada\.vn)\//;
const BAN = /thực phẩm chức năng|viên uống|thuốc|giảm cân|sinh lý|kích dục|bao cao su|người lớn|18\+|rượu|vape|cá cược|bảo hiểm|(?:^|\s)(?:cũ|test|demo|trưng bày)(?:\s|$)/iu;

// 16/12 M1 (luật 24): món của lời đề xuất (data/de-xuat.json) đọc được thì luôn ghi, ngoài mức đích của sàn; kèm tên shop từ dòng gốc.
const DE_XUAT = JSON.parse(readFileSync(new URL('../data/de-xuat.json', import.meta.url), 'utf8')), GHIM = new Set(idsGhim(DE_XUAT));
export const tenGhimTiktok = (doc = DE_XUAT) => [...new Set((doc.de_xuat || []).flatMap(m => [m.chon, ...(m.so_voi || [])]).filter(x => x?.platform === 'tiktokshop').map(x => x.title))];
const nhom = name => classifyItemCategory(name)?.category || null;

/** Món Lazada đã đọc trên trang công khai -> dạng chung, kèm giờ đọc thật. */
export function lazadaDeals(records, now = Date.now()) {
 return (records || []).flatMap(r => {
  const at = Date.parse(r.observed_at), name = String(r.name || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!Number.isFinite(at) || at > now || now - at > MAX_AGE_MS || name.length < 8 || /[<>]|https?:/i.test(name) || (BAN.test(name) || laTenRac(name)) || !LAZADA_IMG.test(r.image || '')) return [];
  if (!(r.listing_price_vnd > r.price_vnd) || r.price_vnd < 10000 || isExcludedJunkSku(r) || isChildrenBook(name)) return [];
  const pct = Math.round((r.listing_price_vnd - r.price_vnd) * 100 / r.listing_price_vnd);
  if (pct < 30 || pct > 90) return [];
  const iso = new Date(at).toISOString(), id = String(r.product_id);
  return [{ids: ['lazada:' + id], platform: 'Lazada', domain: 'lazada.vn', name, category: nhom(name), priceVnd: r.price_vnd, listingPriceVnd: r.listing_price_vnd, discountRate: pct,
   sourceUrl: `https://www.lazada.vn/products/pdp-i${id}.html`, image: anhLazada(r.image), sourceUpdatedAt: iso, docLuc: iso, extra: {...(r.rating ? {rating_value: r.rating, ratingAvg: r.rating} : {}), ...(r.review_count ? {rating_count: r.review_count, reviewCount: r.review_count} : {})}}];
 });
}

/** Món TikTok đang bán (giá niêm yết, không khai giảm): giữ đúng hạng C như vòng mây, không bịa giá gốc. */
// trungVi (12/12 M1, B3): {<mã món>: {median_vnd, points, from, to}} từ khóa tiktok-deal:trung-vi = giá thường 30 ngày JayT tự ghi (>= 7 ngày giá). Giá vừa đọc thấp hơn >= 30% thì là deal, căn cứ ghi rõ.
export function giamSoTrungVi(gia, tv) {
 if (!tv || !Number.isSafeInteger(tv.median_vnd) || !(tv.points >= 7) || !(gia > 0 && gia < tv.median_vnd)) return null;
 const pct = Math.round((tv.median_vnd - gia) * 100 / tv.median_vnd);
 return pct >= 30 && pct <= 90 ? pct : null;
}
export function tiktokDeals(products, now = Date.now(), trungVi = {}) {
 const iso = new Date(now).toISOString();
 return tiktokWatchRecords(products, {now, limit: 1000, perShop: 1000}).records.filter(r => !isExcludedJunkSku(r) && !isChildrenBook(r.name) && !laTenRac(r.name)).map(r => ({
  ids: ['tiktokshop:tiktok.com:' + r.id.split(':').pop()], platform: 'TikTok', domain: 'tiktok.com', name: r.name.slice(0, 200), category: nhom(r.name), priceVnd: r.listingPrice, listingPriceVnd: null, discountRate: null,
  sourceUrl: r.product_url, image: r.image, sourceUpdatedAt: iso, docLuc: iso, shop: r.shop_name, ban: r.units_sold, extra: {units_sold: r.units_sold, soldCount: r.units_sold}})).map(d => {
  const tv = trungVi[d.ids[0].split(':').pop()], pct = giamSoTrungVi(d.priceVnd, tv);
  return pct ? {...d, discountRate: pct, trungVi: tv} : d;
 });
}

/** Kế hoạch đọc TikTok mỗi lượt: bán chạy, 6 từ khóa xoay vòng theo nửa giờ, rồi tìm lại từng món đang bày (cũ nhất trước) theo tên. */
// ghim (16/12 M1, luật 24): tên các món trong lời đề xuất, luôn tìm lại trước mọi món khác để giá không quá hạn.
export function keHoachTiktok({dangBay = [], trungVi = {}, ghim = [], now = Date.now(), soTim = 70} = {}) {
 const luot = Math.floor(now / 1800000), tuKhoa = Array.from({length: 6}, (_, i) => DEFAULT_KEYWORDS[(luot * 6 + i) % DEFAULT_KEYWORDS.length]);
 // Món giảm sâu so giá thường tìm trước (tối đa 40, sâu nhất trước), rồi món đang bày cũ nhất.
 const sau = Object.values(trungVi).sort((a, b) => a.price_vnd / a.median_vnd - b.price_vnd / b.median_vnd).slice(0, 40).map(x => ({name: x.name}));
 const tim = [...ghim.map(name => ({name})), ...sau, ...dangBay.filter(x => now - Date.parse(x.observed_at) > 3600000).sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at)).slice(0, Math.max(30, soTim - sau.length))]
  .map(x => String(x.name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 6).join(' ')).filter(x => x.length >= 6);
 return [...[...new Set(tim)].map(tk => ({loai: 'tim_lai', tk, trang: 1})), {loai: 'ban_chay', tk: '', trang: 20}, ...tuKhoa.map(tk => ({loai: 'tu_khoa', tk, trang: 4}))]; // 12/12: han muc AccessTrade chung cho moi may, 429 giua chung thi mon dang bay da duoc doc truoc
}
/** Đọc feed TikTok v2. 403/429 hoặc lỗi mạng: dừng cả lượt, giữ phần đã đọc (không thử lại, không vòng qua). */
export async function docTiktok({token, keHoach, pauseMs = 1300, toiDaGoi = Infinity, fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms))}) {
 const byId = new Map(); let goi = 0, dong = 0, dung = '';
 for (const q of keHoach) {
  let cursor = '';
  for (let p = 0; p < q.trang; p++) {
   if (goi >= toiDaGoi) { dung = 'du_phan'; break; }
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
 return {rows: [...byId.values()], goi, dong, dung: dung || 'xong'}; // du_phan: hết phần gọi của lượt này, lượt sau đọc tiếp món cũ nhất
}
/** Chọn dòng cần ghi: món đang bày được đọc lại thì làm mới đúng giờ đọc; món mới chỉ thêm khi sàn còn dưới mức đích. */
export async function chon(deals, olds, {now = Date.now(), target, perShop = 2, tuoiMs = MAX_AGE_MS, ghim = GHIM}) {
 const dong = [], so = {doc: deals.length, lamMoi: 0, them: 0, giaDoi: 0, daMoiHon: 0, dangAn: 0};
 // Đếm món còn tươi sau lượt này (đang tươi, hoặc vừa đọc lại). Món cũ không tìm lại được thì vẫn bày tới 24 giờ, nhưng có món mới bù vào.
 // 13/12 M1 (TĐH: Lazada sắp về 0): chỉ món ĐỌC LẠI trong tuoiMs mới tính là còn tươi. Trước đây catalog cộng dồn 24 giờ cũng được tính,
 // nên kệ "đủ 300" bằng món cũ và món vừa đọc không vào được (lượt 06:50Z: đọc 85 món, chỉ ghi 25).
 const vuaDoc = d => now - Date.parse(d.docLuc) <= tuoiMs;
 const docLai = new Set(deals.filter(vuaDoc).flatMap(d => d.ids));
 const conSong = [...olds].filter(([id, o]) => { const t = now - Date.parse(o.observed_at); return !o.d?.hiddenReason && (t <= tuoiMs || (t <= MAX_AGE_MS && docLai.has(id))); }).length;
 let room = Math.max(0, target - conSong); const shops = new Map();
 // 15/12 S66: đồ ăn vặt và đồ tiêu dùng có suất riêng (mỗi nhóm SUAT_NHOM món tươi mỗi sàn), vào được cả khi sàn đã đủ mức đích.
 const phongNhom = Object.fromEntries(NHOM_RIENG.map(n => [n, SUAT_NHOM]));
 for (const [id, o] of olds) { const t = now - Date.parse(o.observed_at), n = !o.d?.hiddenReason && (t <= tuoiMs || (t <= MAX_AGE_MS && docLai.has(id))) ? nhomRieng(o.d) : null; if (n) phongNhom[n]--; }
 so.themNhom = 0;
 for (const d of [...deals].sort((a, b) => vuaDoc(b) - vuaDoc(a) || (b.discountRate || 0) - (a.discountRate || 0) || (b.ban || 0) - (a.ban || 0))) {
  const hit = d.ids.map(i => olds.get(i)).find(Boolean), old = hit?.d, song = hit && now - Date.parse(hit.observed_at) <= MAX_AGE_MS;
  if (old?.hiddenReason && now - Date.parse(old.hiddenAt) < HIDE_MS) { so.dangAn++; continue; }
  if (song && Date.parse(hit.observed_at) >= Date.parse(d.docLuc)) { so.daMoiHon++; continue; }
  if (!song) {
   // Deal giảm thật so giá thường luôn được thêm, ngoài 150 suất (luật 22: chỉ nới).
   if (!d.trungVi && !d.ids.some(i => ghim.has(i))) {
    if (d.shop) { const n = shops.get(d.shop) || 0; if (n >= perShop) continue; shops.set(d.shop, n + 1); }
    const nhomR = nhomRieng(d);
    if (nhomR && phongNhom[nhomR] > 0) { phongNhom[nhomR]--; so.themNhom++; room--; }
    else if (room-- <= 0) continue;
   }
   so.them++;
  } else { so.lamMoi++; if (Number(old.priceVnd) !== d.priceVnd) so.giaDoi++; }
  const p = {...await merge(d, old, d.docLuc), ...d.extra, ...(d.shop && d.ids.some(i => ghim.has(i)) ? {shop_name: d.shop} : {})};
  if (d.trungVi) {
   const tv = d.trungVi;
   Object.assign(p, {listingPriceVnd: tv.median_vnd, price_original: tv.median_vnd, discountRate: d.discountRate, unverifiedDiscount: false, price_scope: 'SELF_OBSERVED_MEDIAN_30D',
    discount_label: `Thấp hơn giá thường ${d.discountRate}%`, price_note: `So giá thường ${tv.points} ngày JayT theo dõi (${tv.from} đến ${tv.to})`,
    discountEvidence: {listingPrice: tv.median_vnd, salePrice: d.priceVnd, sourceUrl: d.sourceUrl, observedAt: d.docLuc, basis: 'MEDIAN_30D_SELF_OBSERVED', median_vnd: tv.median_vnd, points: tv.points, from: tv.from, to: tv.to}});
   delete p.listing_tier; delete p.sale_pct_declared;
  } else if (d.platform === 'TikTok') { Object.assign(p, {listingPriceVnd: p.priceVnd, discountRate: null, listing_tier: 'C', unverifiedDiscount: false}); for (const k of ['sale_pct_declared', 'deal_tier', 'discountEvidence', 'price_original', 'price_scope', 'discount_label', 'price_note']) delete p[k]; }
  else if (d.discountRate >= 60) p.unverifiedDiscount = true; // cùng luật vòng mây: sàn khai từ 60% thì không khoe là đã kiểm
  dong.push({id: p.id, platform: d.platform, observed_at: d.docLuc, payload: JSON.stringify(p)});
 }
 return {dong, so};
}

// 14/12 M1 (TĐH duyệt, giảm đọc D1): trước đọc mọi dòng của sàn (~3.600 dòng/lần, cột platform không có chỉ mục).
// Nay: món trong 24 giờ (chỉ mục observed_at) + đúng các món lượt này đọc được (khóa chính id), đủ cho chon():
// đếm món còn sống chỉ cần <= 24 giờ, còn tra giá cũ / món đang ẩn chỉ tra theo id món vừa đọc.
// Hai sàn cùng chạy thì đọc chung MỘT lần (chỉ mục giờ quét chung mọi sàn, đọc riêng từng sàn là quét hai lần).
// 15/12 M1 (TĐH, cổng ngân sách đọc D1 bỏ vòng dựng gói): đọc kho deals:<sàn> (1 dòng/sàn, kv-deals-refresh ghi mỗi giờ,
// payload live_deals_multi + observed_at) thay cho quét ~2.700 dòng/lượt. Kho cũ hơn 2 giờ hoặc hỏng thì quét bảng như cũ.
// Kho chỉ giữ món khách đang thấy (<= 5 giờ) nên đếm món sống có thể thấp hơn -> chon() thêm món, không rớt món (luật 22).
export const KHO_SAN = {Lazada: 'deals:lazada', TikTok: 'deals:tiktok', Tiki: 'deals:tiki'};
export const KHO_TUOI_MS = 2 * 3600000;
export async function docGanDay(query, platforms, now = Date.now()) {
 const tu = new Date(now - MAX_AGE_MS).toISOString(), by = Object.fromEntries(platforms.map(p => [p, []]));
 if (!platforms.length) return by;
 const conQuet = [];
 let kho = [];
 try { if (platforms.every(p => KHO_SAN[p])) kho = ((await query('SELECT key, generated_at, payload FROM jayt_kv WHERE key IN (' + platforms.map(() => '?').join(',') + ')', platforms.map(p => KHO_SAN[p]))) || {}).results || []; } catch { kho = []; }
 kho = kho.filter(x => x && typeof x.key === 'string' && x.key.startsWith('deals:'));
 for (const p of platforms) {
  const k = kho.find(x => x.key === KHO_SAN[p]);
  let items = null;
  if (k && now - Date.parse(k.generated_at) <= KHO_TUOI_MS) { try { items = JSON.parse(k.payload).items; } catch {} }
  if (!Array.isArray(items)) { conQuet.push(p); continue; }
  for (const it of items) if (it?.id && it.observed_at > tu) { const {observed_at, ...d} = it; by[p].push({id: it.id, observed_at, payload: JSON.stringify(d)}); }
 }
 docGanDay.nguon = {kho: platforms.filter(p => !conQuet.includes(p)), quet: conQuet};
 if (!conQuet.length) return by;
 platforms = conQuet;
 const r = (await query('SELECT id, platform, observed_at, payload FROM live_deals_multi WHERE observed_at > ? AND platform IN (' + platforms.map(() => '?').join(',') + ')', [tu, ...platforms])).results || [];
 for (const x of r) by[x.platform]?.push({id: x.id, observed_at: x.observed_at, payload: x.payload});
 return by;
}
// 16/12 M1: món TikTok đang bày kèm giờ đọc thật (giờ ở bảng có thể cũ hơn tới 4 giờ) để lượt sau dò đúng món lâu chưa đọc.
export async function docDangBay(query, now = Date.now()) {
 const rows = (await query("SELECT id, observed_at, payload FROM live_deals_multi WHERE platform = 'TikTok' AND observed_at > ?", [new Date(now - MAX_AGE_MS).toISOString()])).results || [];
 ganGio(rows, await docGioDoc(query), now);
 return rows;
}
export async function docCu(query, platform, deals, now = Date.now(), ganDay = null) {
 const cu = ganDay ? [...ganDay] : (await docGanDay(query, [platform], now))[platform];
 const co = new Set(cu.map(x => x.id));
 const can = [...new Set((deals || []).flatMap(d => d?.ids || []))].filter(i => typeof i === 'string' && i && !co.has(i));
 for (let i = 0; i < can.length; i += 90) {
  const part = can.slice(i, i + 90);
  const r = (await query('SELECT id, observed_at, payload FROM live_deals_multi WHERE id IN (' + part.map(() => '?').join(',') + ') AND platform = ?', [...part, platform])).results || [];
  for (const x of r) if (!co.has(x.id)) { co.add(x.id); cu.push(x); }
 }
 return cu;
}

export async function chay({query, lazada, tiktok, tiki, now = Date.now(), write = true}) {
 const out = {};
 const ganDay = await docGanDay(query, [['Lazada', lazada], ['TikTok', tiktok], ['Tiki', tiki]].filter(([, d]) => d).map(([p]) => p), now);
 for (const [platform, deals, target, tuoiMs] of [['Lazada', lazada, LAZADA_TARGET, LAZADA_TUOI_MS], ['TikTok', tiktok, TIKTOK_TARGET, 3 * 3600000], ['Tiki', tiki, 0, 3 * 3600000]]) {
  if (!deals) continue; // lượt này không chạy sàn đó
  if (platform === 'Lazada' || !out.nguon_doc) out.nguon_doc = docGanDay.nguon || null;
  const cu = await docCu(query, platform, deals, now, ganDay[platform]);
  const olds = new Map(); for (const x of cu) { try { olds.set(x.id, {observed_at: x.observed_at, d: JSON.parse(x.payload)}); } catch {} }
  const moiNhat = list => list.map(x => x.observed_at).filter(Boolean).sort().at(-1) || null;
  const {dong, so} = await chon(deals, olds, {now, target, tuoiMs});
  // 16/12 M1 (TĐH P0, trần ghi D1): giờ đọc của cả lượt gom một dòng jayt_kv; dòng bảng chỉ ghi khi nội dung khách thấy đổi hoặc đã cũ quá 4 giờ.
  // Ghi giờ lỗi thì ghi lại mọi dòng như cũ, để món không bị coi là cũ.
  let dongGhi = null, catLamMoi = new Date(now - LAM_MOI_GIO['cau-noi'] * 3600000).toISOString();
  if (write && dong.length) { try { await ghiGioDoc(query, platform.toLowerCase(), Object.fromEntries(dong.map(x => [x.id, x.observed_at])), now); } catch { catLamMoi = '9999'; } }
  if (write) for (let i = 0; i < dong.length; i += 18) {
   const part = dong.slice(i, i + 18), iso = new Date(now).toISOString();
   // Chốt ở SQL: dòng mà máy khác vừa ghi mới hơn thì giữ, không lùi giờ.
   const kq = await query('INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + part.map(() => '(?, ?, ?, ?, ?)').join(', ') + ' ON CONFLICT (id) DO UPDATE SET observed_at = excluded.observed_at, payload = excluded.payload WHERE excluded.observed_at > live_deals_multi.observed_at AND (live_deals_multi.observed_at <= ? OR ' + SQL_NOI_DUNG('live_deals_multi') + ' <> ' + SQL_NOI_DUNG('excluded') + ')', [...part.flatMap(r => [r.id, r.platform, r.observed_at, r.payload, iso]), catLamMoi]);
   if (Number.isFinite(Number(kq?.meta?.changes))) dongGhi = (dongGhi || 0) + Number(kq.meta.changes);
  }
  // 13/12 M1 (M2, M6 đo): món ghi vào bảng phải có khóa 'go:<goPath>' trong resolver_links, không thì /go dò cả bảng. Lỗi thì báo, không hủy phần đã ghi.
  let go = 0, goLoi; if (write && dong.length) { try { go = await publishGoAliases(query, dong, new Date(now).toISOString(), {don: false}); } catch (e) { goLoi = String(e?.message || e).slice(0, 120); } }
  // Báo Worker bỏ bản nhớ đệm cũ (cùng cách gom-deal).
  if (write && dong.length && dongGhi !== 0) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [new Date(now).toISOString()]);
  // Số món còn hạn 24 giờ ở D1: nguồn bị chặn thì đây là bản tốt đang giữ cho khách.
  const conHan = new Set([...cu, ...dong].filter(x => now - Date.parse(x.observed_at) <= MAX_AGE_MS).map(x => x.id)).size;
  const sauGhi = new Map([...cu, ...dong].map(x => [x.id, x])), tre = ms => [...sauGhi.values()].filter(x => now - Date.parse(x.observed_at) <= ms).length;
  out[platform] = {...so, conHan, trong3gio: tre(3 * 3600000), giamThat: dong.filter(x => x.payload.includes('MEDIAN_30D_SELF_OBSERVED')).length, ghi: write ? dong.length : 0, dong_ghi: dongGhi, go, ...(goLoi ? {goLoi} : {}), truoc: moiNhat(cu), sau: moiNhat([...cu, ...dong])};
 }
 return out;
}

/** 15/12 S66: Tiki chỉ lấy món hai nhóm ăn vặt, tiêu dùng từ khối quét AccessTrade chạy trên mây (tiki.vn-b<k>.json), qua đúng toDeal của gom-deal
 *  (giảm 30-59%, giá nguồn <= 36 giờ, ảnh, link Tiki). Giờ đọc = giờ khối được quét. */
export function tikiNhom(khoi, now = Date.now()) {
 const ra = new Map();
 for (const {ten, doc} of khoi || []) {
  const at = Date.parse(doc?.at);
  if (!/^tiki\.vn-b\d+\.json$/.test(ten) || doc?.domain !== 'tiki.vn' || !(at <= now && now - at <= MAX_AGE_MS) || !Array.isArray(doc.items)) continue;
  for (const x of doc.items) {
   const d = toDeal({...x, price: x.price_original, discount: x.price_vnd}, SITES.tiki, now);
   if (!d || isExcludedJunkSku(d) || isChildrenBook(d.name) || laTenRac(d.name) || !nhomRieng(d)) continue;
   const cu = ra.get(d.ids[0]); if (!cu || Date.parse(cu.docLuc) < at) ra.set(d.ids[0], {...d, docLuc: new Date(at).toISOString(), extra: {}});
  }
 }
 return [...ra.values()];
}

/** Khối at-scan Tiki chỉ quét trọn 1 lần/ngày mà khóa khách bỏ món quá 5 giờ, nên món lên kệ rồi rơi ngay (đo 15/12: 51/54 món quá 6 giờ).
 *  Đọc thẳng feed AccessTrade đã lọc giảm >= 30%, lật hết trang (luật 16), 1 lần thử mỗi trang; lỗi hay 429 thì dừng, giữ phần đã đọc. */
export const TIKI_KHOA = 'cursor:tiki-nhom', TIKI_NHIP_MS = 110 * 60000;
export async function docTikiTrucTiep({doc, now = () => Date.now(), nghi = 4000, toiDa = 80, moiTrang = 200}) {
 const khoi = []; let dung = 'TRAN_TRANG', tong = null, dong = 0, trang = 0;
 for (let p = 1; p <= toiDa; p++) {
  let e; try { e = await doc(p, moiTrang); } catch (x) { dung = 'LOI_' + (x?.http_status || String(x?.message || x).slice(0, 40)); break; }
  trang++; dong += e.rows.length; if (Number.isSafeInteger(e.count)) tong = e.count;
  khoi.push({at: new Date(now()).toISOString(), rows: e.rows});
  if (!e.rows.length || (tong != null ? dong >= tong : e.rows.length < moiTrang)) { dung = 'HET_TRANG'; break; }
  if (nghi) await new Promise(r => setTimeout(r, nghi));
 }
 return {khoi, dung, tong, dong, trang};
}
export function tikiTuFeed(khoi, now = Date.now()) {
 const ra = new Map();
 for (const {at, rows} of khoi || []) for (const x of rows) {
  const d = toDeal(x, SITES.tiki, now);
  if (!d || isExcludedJunkSku(d) || isChildrenBook(d.name) || laTenRac(d.name) || !nhomRieng(d)) continue;
  ra.set(d.ids[0], {...d, docLuc: at, extra: {}});
 }
 return [...ra.values()];
}

/** --san lazada | tiktok | tiki: chỉ chạy một sàn; không ghi thì chạy Lazada và TikTok. */
export function sanCanChay(argv) {
 const i = argv.indexOf('--san'), san = i < 0 ? 'ca-hai' : argv[i + 1];
 if (!['ca-hai', 'lazada', 'tiktok', 'tiki'].includes(san)) throw new Error('--san phai la lazada, tiktok hoac tiki');
 if (san === 'tiki') return {lazada: false, tiktok: false, tiki: true};
 return {lazada: san !== 'tiktok', tiktok: san !== 'lazada'};
}

/** Khóa giá thường (scripts/tiktok-price-kv.mjs deal). Lỗi hay trống thì coi như không có deal nào, không đoán. */
export async function docTrungVi(query, now = Date.now()) {
 try {
  const r = (await query('SELECT payload FROM jayt_kv WHERE key = ?', [DEAL_KEY])).results?.[0], it = r ? JSON.parse(r.payload).items || {} : {};
  return Object.fromEntries(Object.entries(it).filter(([, x]) => now - Date.parse(x.at) <= MAX_AGE_MS && giamSoTrungVi(x.price_vnd, x)));
 } catch (e) { console.log('::warning::khong doc duoc ' + DEAL_KEY + ': ' + String(e?.message || e).slice(0, 80)); return {}; }
}

if (process.argv[1]?.endsWith('cau-noi-lazada-tiktok.mjs')) {
 const write = !process.argv.includes('--dry-run'), now = Date.now();
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 try {
  const can = sanCanChay(process.argv);
  if (can.tiki) {
   const truoc = JSON.parse((await query('SELECT payload FROM jayt_kv WHERE key = ?', [TIKI_KHOA])).results?.[0]?.payload || '{}');
   if (now - Date.parse(truoc.at || 0) < TIKI_NHIP_MS && !process.argv.includes('--ep')) { console.log('CAU_NOI_TIKI doc luc ' + truoc.at + ', ' + truoc.mon + ' mon; chua toi nhip 110 phut'); process.exit(0); }
   const {rawGet, ORIGIN} = await import('./deal-feed-job.mjs'), {envelope} = await import('../src/accesstrade.js'), khoa = process.env.ACCESSTRADE_API_TOKEN || '';
   const tt = khoa ? await docTikiTrucTiep({doc: async (p, n) => envelope(JSON.parse((await rawGet(`${ORIGIN}/v1/datafeeds?domain=tiki.vn&limit=${n}&page=${p}&discount_rate_from=0.3`, khoa, fetch, () => Date.now(), {tries: 1})).text.replace(/:\s*NaN\b/g, ': null')))}) : {khoi: [], dung: 'thieu_khoa', trang: 0, dong: 0, tong: null};
   const tu = tikiTuFeed(tt.khoi, now);
   console.log('CAU_NOI_TIKI ' + JSON.stringify({trang: tt.trang, dong: tt.dong, tong: tt.tong, dung: tt.dung, mon: tu.length}));
   const {extractAtScanBranch} = await import('../lib/at-deep-deals-catalog.mjs'), {docKhoi} = await import('./nhu-cau-mon-job.mjs');
   const quet = await extractAtScanBranch({root: '.', match: /\/tiki\.vn-b\d+\.json$/}), ds = [...new Map([...tikiNhom(quet ? await docKhoi(quet.dir) : [], now), ...tu].map(d => [d.ids[0], d])).values()];
   const r = await chay({query, tiki: ds, now: Date.now(), write});
   console.log('CAU_NOI ' + JSON.stringify({ghi: write, nguon: {tiki: ds.length, khoi: quet?.files ?? 0}, ...r}));
   if (r.Tiki?.goLoi) { console.log('::error::GO_ALIAS_LOI Tiki: ' + r.Tiki.goLoi); process.exitCode = 3; }
   if (write && tu.length) await query('INSERT INTO jayt_kv (key, payload, generated_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, updated_at = excluded.updated_at', [TIKI_KHOA, JSON.stringify({at: new Date().toISOString(), mon: tu.length, trang: tt.trang, dung: tt.dung}), new Date().toISOString(), new Date().toISOString()]);
   if (!tu.length) { console.log('::error::Tiki doc thang 0 mon: ' + tt.dung); process.exitCode = 2; }
   if (!ds.length) { console.log('::error::Tiki nhom rieng 0 mon (khoi ' + (quet?.files ?? 0) + ')'); process.exitCode = 2; }
   process.exit(process.exitCode || 0);
  }
  const lz = can.lazada ? await loadLazadaPortalCandidates({now, directory: 'state/inbox/lazada-affiliate'}) : [];
  const token = process.env.ACCESSTRADE_API_TOKEN || '';
  const trungVi = can.tiktok ? await docTrungVi(query, now) : {};
  // --tep (B7): dòng gốc của tiktok-deep-deals-cloud vừa quét xong, không gọi nguồn thêm lần nào; giờ đọc là giờ bắt đầu quét.
  const tep = process.argv.includes('--tep') ? JSON.parse(await readFile(process.argv[process.argv.indexOf('--tep') + 1], 'utf8')) : null;
  const luc = tep ? Date.parse(tep.at) : null;
  if (tep && !(luc <= now && now - luc < 3600000)) throw new Error('tep quet cu hon 1 gio');
  const tt = tep ? {rows: tep.products, goi: 0, dung: 'tep'} : can.tiktok && token ? await docTiktok({token, pauseMs: 2500, toiDaGoi: 80, keHoach: keHoachTiktok({now, trungVi, ghim: tenGhimTiktok(), dangBay: (await docDangBay(query, now)).map(x => ({observed_at: x.observed_at, name: JSON.parse(x.payload).name}))})}) : {rows: [], goi: 0, dung: 'thieu_khoa'};
  const res = await chay({query, lazada: can.lazada ? lazadaDeals(lz, now) : null, tiktok: can.tiktok ? tiktokDeals(tt.rows, luc ?? Date.now(), trungVi) : null, now: Date.now(), write});
  console.log('CAU_NOI ' + JSON.stringify({ghi: write, nguon: {lazada: lz.length, tiktok: tt.rows.length, tiktok_goi: tt.goi, tiktok_dung: tt.dung, tiktok_gia_thuong: Object.keys(trungVi).length, tiktok_loai: tiktokWatchRecords(tt.rows, {limit: 1000, perShop: 1000}).held}, ...res}));
  for (const [san, x] of Object.entries(res)) if (x.goLoi) { console.log('::error::GO_ALIAS_LOI ' + san + ': ' + x.goLoi); process.exitCode = 3; }
  if (can.tiktok && !tt.rows.length) { console.log('::error::TikTok doc 0 dong: ' + tt.dung + '; D1 giu ' + res.TikTok.conHan + ' mon con han 24 gio'); process.exitCode = 2; }
 } catch (e) { console.error('cau-noi FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); }
}