// 10/12 M1 (TĐH giao, nguồn M4 tìm): Shopee Flash Sale công khai -> deal Shopee giảm >= 30% có HẠN THẬT (giờ kết thúc phiên),
// tồn kho thật, link mua qua JayT. M4 giữ phần giờ vàng/live; M1 chỉ đưa món vào kệ deal.
// Chỉ lấy phiên ĐANG CHẠY; mỗi món mang expires_at = giờ hết phiên (giá flash không còn đúng sau giờ đó, luật 19e).
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {wrapShopeeAffiliate} from '../lib/shopee-live-schedule.mjs';
import {chonPhien, monCuaPhien} from '../lib/phien-flash.mjs';

export const FLASH_SCHEMA = 'jayt-at-deep-deals-v1';
export const FLASH_OUT = 'state/out/shopee-flash-deals.json';
const API = 'https://shopee.vn/api/v4/flash_sale';
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const MIN_PCT = 30, MAX_PCT = 90, MIN_VND = 20000, MAX_VND = 20000000;

export function flashItemToRecord(it, {now = Date.now(), observedAt = new Date(now).toISOString(), phienKe = false} = {}) {
 if (!it || typeof it !== 'object') return {drop: 'INVALID'};
 const itemid = String(it.itemid ?? ''), shopid = String(it.shopid ?? '');
 if (!/^\d{5,}$/.test(itemid) || !/^\d{3,}$/.test(shopid)) return {drop: 'ID_INVALID'};
 if (it.hidden_price_display) return {drop: 'PRICE_HIDDEN'};
 if (it.is_adult || it.is_sexual || it.need_kyc) return {drop: 'ADULT'};
 const price = Math.round(Number(it.price) / 100000), orig = Math.round(Number(it.price_before_discount) / 100000);
 if (!(price >= MIN_VND && price <= MAX_VND) || !(orig > price)) return {drop: 'PRICE_INVALID'};
 const pct = Math.round(100 * (orig - price) / orig);
 if (pct < MIN_PCT || pct > MAX_PCT) return {drop: 'PCT_OUT'};
 const stock = Number(it.flash_sale_stock ?? it.stock);
 if (!(stock > 0)) return {drop: 'SOLD_OUT'};
 const end = Number(it.end_time) * 1000, start = Number(it.start_time) * 1000;
 if (!(end > now) || (phienKe ? !(start > now) : !(start <= now))) return {drop: 'NOT_RUNNING'};
 const name = String(it.name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
 if (!name) return {drop: 'NAME_MISSING'};
 if (!/^[\w-]{10,}$/.test(String(it.image ?? ''))) return {drop: 'IMAGE_INVALID'};
 const url = `https://shopee.vn/product/${shopid}/${itemid}`;
 const rating = Number(it.item_rating?.rating_star);
 return {record: {
  id: `shopee:${itemid}`, product_id: itemid, platform: 'shopee', merchant: 'shopee', domain: 'shopee.vn',
  title: name.slice(0, 160), name: name.slice(0, 160), category: null,
  price_vnd: price, price_original: orig, listing_price_vnd: orig, sale_pct_declared: pct,
  image: `https://down-vn.img.susercontent.com/file/${it.image}`, url, product_url: url,
  aff_link: wrapShopeeAffiliate(url), observed_at: observedAt, source_updated_at: observedAt,
  expires_at: new Date(end).toISOString(), flash_sale: {starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(), stock, promotionid: String(it.promotionid ?? '')},
  ...(Number.isFinite(rating) && rating > 0 ? {rating: Math.round(rating * 10) / 10} : {}),
  ...(Number(it.historical_sold) > 0 ? {units_sold: Number(it.historical_sold)} : {}),
  source: 'SHOPEE_FLASH_SALE_PUBLIC', fixtureOnly: false
 }};
}

async function getJson(url, fetchImpl) {
 const r = await fetchImpl(url, {headers: {'User-Agent': UA, Accept: 'application/json', Referer: 'https://shopee.vn/flash_sale', 'Accept-Language': 'vi-VN,vi;q=0.9'}, signal: AbortSignal.timeout(20000)});
 const text = await r.text();
 let json = null; try { json = JSON.parse(text); } catch {}
 return {status: r.status, json};
}

export async function runShopeeFlash({now = Date.now(), fetchImpl = globalThis.fetch, out = FLASH_OUT, maxPages = 20, pauseMs = 800} = {}) {
 const observedAt = new Date(now).toISOString(), diag = {sessions: 0, running: 0, pages: 0, items: 0, http: [], dropped: {}};
 const s = await getJson(`${API}/get_all_sessions?category_personalization_type=0`, fetchImpl);
 diag.http.push(s.status);
 const sessions = Array.isArray(s.json?.data?.sessions) ? s.json.data.sessions : [];
 diag.sessions = sessions.length;
 const running = sessions.filter(x => Number(x.start_time) * 1000 <= now && Number(x.end_time) * 1000 > now);
 diag.running = running.length;
 const byId = new Map();
 for (const ses of running) {
  const daDoc = new Set();
  for (let p = 0; p < maxPages; p++) {
   const r = await getJson(`${API}/flash_sale_get_items?promotionid=${encodeURIComponent(ses.promotionid)}&limit=50&offset=${p * 50}&categoryid=0`, fetchImpl);
   diag.pages++; if (r.status !== 200) { diag.http.push(r.status); break; }
   const items = Array.isArray(r.json?.data?.items) ? r.json.data.items : [];
   if (!items.length) break;
   // 14/12: API bỏ qua offset, trả lại đúng 50 món đầu; trang không có mã mới thì dừng (trước đây đọc lặp 20 trang).
   const moi = items.filter(x => !daDoc.has(String(x?.itemid))); if (!moi.length) break;
   for (const x of moi) daDoc.add(String(x?.itemid));
   diag.items += moi.length;
   for (const it of moi) { const {record, drop} = flashItemToRecord(it, {now, observedAt}); if (record) byId.set(record.id, record); else diag.dropped[drop] = (diag.dropped[drop] ?? 0) + 1; }
   if (pauseMs) await new Promise(res => setTimeout(res, pauseMs));
  }
 }
 // 14/12 M1 (TĐH S4): phiên kế cho web báo giờ. Hỏi phiên kế, API có lúc trả lại món của phiên đang chạy: món sai giờ bị loại, trang đầu
 // không có món đúng phiên thì dừng. Không có món thật thì phiên kế chỉ mang giờ, không mang giá. Lỗi ở đây không làm hỏng phiên đang chạy.
 const {dangChay, phienKe} = chonPhien(sessions, now), monKe = []; diag.phien_ke = {sai_phien: 0, http: null};
 if (phienKe) try {
  for (let p = 0; p < Math.min(maxPages, 4); p++) {
   const r = await getJson(`${API}/flash_sale_get_items?promotionid=${encodeURIComponent(phienKe.promotionid)}&limit=50&offset=${p * 50}&categoryid=0`, fetchImpl);
   diag.phien_ke.http = r.status; if (r.status !== 200) break;
   const items = Array.isArray(r.json?.data?.items) ? r.json.data.items : [], k = monCuaPhien(items, phienKe, now, it => flashItemToRecord(it, {now, observedAt, phienKe: true}));
   diag.phien_ke.sai_phien += k.saiPhien; monKe.push(...k.records);
   if (!items.length || k.saiPhien === items.length) break;
   if (pauseMs) await new Promise(res => setTimeout(res, pauseMs));
  }
 } catch (e) { diag.phien_ke.loi = String(e?.message || e).slice(0, 120); }
 const records = [...byId.values()].sort((a, b) => b.sale_pct_declared - a.sale_pct_declared);
 const gio = x => ({starts_at: new Date(Number(x.start_time) * 1000).toISOString(), ends_at: new Date(Number(x.end_time) * 1000).toISOString()});
 const phien = [...(dangChay ? [{...gio(dangChay), records: records.filter(r => r.flash_sale.ends_at === gio(dangChay).ends_at)}] : []), ...(phienKe ? [{...gio(phienKe), records: monKe}] : [])];
 const status = s.status !== 200 ? `HTTP_${s.status}` : !running.length ? 'NO_RUNNING_SESSION' : records.length ? 'OK' : 'ZERO_DEALS';
 const payload = {schema: FLASH_SCHEMA, job: 'shopee-flash-deals', platform: 'shopee', domain: 'shopee.vn', observed_at: observedAt, status, count: records.length, diagnostics: diag, records, sessions: phien};
 // 14/12: phiên không có món giảm >= 30% vẫn ghi giờ phiên, để web không giữ phiên cũ đã hết.
 if (records.length || phien.length) {
  const file = resolve(out); await mkdir(dirname(file), {recursive: true});
  const tmp = `${file}.tmp-${process.pid}`; await writeFile(tmp, JSON.stringify(payload, null, 1) + '\n', 'utf8'); await rename(tmp, file);
 }
 return payload;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const r = await runShopeeFlash();
 process.stdout.write(JSON.stringify({job: r.job, status: r.status, count: r.count, ge50: r.records.filter(x => x.sale_pct_declared >= 50).length, diagnostics: r.diagnostics}) + '\n');
 // Nguồn trả 200 mà 0 món, hoặc 403/429 = LỖI (luật cứng 3); không có phiên đang chạy (khoảng giữa phiên) thì không lỗi.
 if (r.status !== 'OK' && r.status !== 'NO_RUNNING_SESSION') process.exitCode = 2;
}
