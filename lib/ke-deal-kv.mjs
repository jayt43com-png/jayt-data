// 12/12 M2 (TĐH giao, bước A của PHUONG_AN_TACH_GOI_THEO_SAN.md): kệ deals từng sàn ghi vào bảng jayt_kv sẵn có, khóa ke-deal:<sàn>.
// Gốc: cổng ghi gói đòi cả 5 sàn cùng đủ, một sàn hụt 1 món là cả gói bị giữ, khách xem giá cũ của cả 5 sàn.
// Luật: mỗi sàn một cổng "không ít hơn" (không nới ngưỡng); sàn hụt thì chỉ sàn đó giữ bản cũ; món hết hàng, hết bán, tăng giá
// bị gỡ khỏi cả bản mới lẫn bản cũ và không được tính là "hụt". Không có khóa thì Worker dùng kệ trong gói như hôm nay.
import {fillShortPlatforms} from './d1-enrich-from-bundle.mjs';

export const KE_DEAL_SCHEMA = 'jayt-ke-deal-v1';
export const KE_DEAL_KEYS = Object.freeze({shopee: 'ke-deal:shopee', lazada: 'ke-deal:lazada', tiktokshop: 'ke-deal:tiktok', tiki: 'ke-deal:tiki', cellphones: 'ke-deal:cellphones'});
export const KE_DEAL_MAX_BYTES = 1000 * 1000;
const HAN_MS = 24 * 3600000;
const ms = v => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : NaN; };
const so = v => Number(v) || 0;

// Worker chỉ cho khách thấy món có source.checkedAt <= bây giờ và expiresAt > bây giờ. Món d1-enrich thiếu hai trường này nên đang bị lọc hết
// (đo 12/12: kệ trong gói có 142 món Lazada, 24 món TikTok, khách nhận 0). Giờ kiểm lấy đúng giờ đọc thật, hạn 24 giờ như kệ live_deals_multi.
export function chuanMon(x) {
 if (Number.isFinite(ms(x?.source?.checkedAt)) && Number.isFinite(ms(x?.expiresAt))) return x;
 const luc = [x?.verifiedAt, x?.observedAt, x?.observed_at].find(v => Number.isFinite(ms(v)));
 if (!luc) return null;
 const url = x.sourceUrl || x.source_url || x.source?.url;
 return {...x, title: x.title || x.name, status: x.status || 'AVAILABLE',
  source: {label: x.domain || x.merchant || x.platform, ...(url ? {url} : {}), ...(x.source || {}), checkedAt: new Date(ms(luc)).toISOString(), goPath: x.goPath},
  expiresAt: new Date(ms(luc) + HAN_MS).toISOString()};
}

// Món đưa khách xem: có giá, có /go, còn trong hạn 24 giờ. Link affiliate thô không để trong kệ, đường mua tra ở resolver_links go:<goPath>.
function monSong(x0, now) {
 const x = x0?.id && KE_DEAL_KEYS[x0.platform] && /^\/go\//.test(String(x0.goPath || '')) && so(x0.priceVnd) > 0 ? chuanMon(x0) : null;
 if (!x || !(ms(x.source.checkedAt) <= now) || !(ms(x.expiresAt) > now)) return null;
 const {route, affiliateUrl, ...y} = x;
 return y;
}
// snap: gói đã bung nén, chỉ đọc. cu: {<sàn>: payload khóa đang có}. bo: {id: lý do} từ live-deal-verify.
export function dungKe(snap, {cu = {}, goiCu = {}, live = [], bo = {}, now = Date.now()} = {}) {
 const san = Object.keys(KE_DEAL_KEYS), co = new Set(), ke = {id: 'deals', items: []};
 const them = ds => { for (const x0 of ds) { const x = x0?.id && !bo[x0.id] && !co.has(x0.id) ? monSong(x0, now) : null; if (x) { co.add(x.id); ke.items.push(x); } } };
 them((Array.isArray(snap?.shelves) ? snap.shelves : []).find(s => s?.id === 'deals')?.items || []);
 const can = Object.fromEntries(san.map(p => [p, Array.isArray(cu[p]?.items) ? cu[p].items.length : so(goiCu[p])]));
 const tam = {shelves: [{id: 'deals', items: [...ke.items]}]};
 fillShortPlatforms(tam, can, (Array.isArray(live) ? live : []).filter(x => x?.id && !bo[x.id] && monSong({...x, platform: 'tiki'}, now)));
 them(tam.shelves[0].items);
 return Object.fromEntries(san.map(p => [p, ke.items.filter(x => x.platform === p)]));
}

// goiCu: số món sàn đó trong gói đang chạy, là mốc so cho lần ghi đầu tiên (chưa có khóa).
export function quyetDinhKe(cu, moi, {bo = {}, live = new Map(), goiCu = 0} = {}) {
 const truoc = Array.isArray(cu?.items) ? cu.items : null;
 if (!truoc) return moi.length && moi.length >= goiCu ? {ghi: true, vi: 'LAN_DAU', items: moi} : {ghi: false, vi: 'LAN_DAU_HUT', hut: goiCu - moi.length};
 const hong = x => Boolean(bo[x?.id]) || so(live.get(x?.id)?.priceVnd) > so(x?.priceVnd);
 const con = truoc.filter(x => !hong(x));
 if (moi.length && moi.length >= truoc.length) return {ghi: true, vi: 'DU', items: moi};
 if (moi.length && moi.length >= con.length) return {ghi: true, vi: 'DU_SAU_KHI_GO_MON_HONG', items: moi, goHong: truoc.length - con.length};
 const hut = con.length - moi.length;
 return con.length < truoc.length ? {ghi: true, vi: 'GIU_CU_GO_MON_HONG', items: con, giuCu: true, goHong: truoc.length - con.length, hut} : {ghi: false, vi: 'GIU_CU', hut};
}

function dongGoi(platform, items, generatedAt, them) {
 const goi = it => JSON.stringify({schema: KE_DEAL_SCHEMA, shelf: 'deals', platform, generatedAt, count: it.length, ...them, items: it});
 let text = goi(items);
 // Quá 1 MB: không bỏ món; danh sách mã áp được đổi thành coupon_ids, chi tiết mã nằm ở khóa ma:<sàn>.
 if (Buffer.byteLength(text) > KE_DEAL_MAX_BYTES) text = goi(items.map(x => { if (!Array.isArray(x.coupons_applicable)) return x; const {coupons_applicable: c, ...y} = x; return {...y, coupon_ids: c.map(v => v?.voucher_id || v?.id || v?.code).filter(Boolean)}; }));
 return text;
}

// soGia(ds): chặn giá gạch treo theo lịch sử giá trước khi ghi. ghiLink(ds): ghi đường mua go:<goPath> TRƯỚC khi ghi kệ, trả tập goPath có đường mua.
export async function ghiKeDeal(snap, {query, goiCu = {}, live = [], bo = {}, now = Date.now(), soGia = null, ghiLink = null, source = 'jayt-data/ke-deal-kv'} = {}) {
 const san = Object.keys(KE_DEAL_KEYS), khoa = san.map(p => KE_DEAL_KEYS[p]), cu = {};
 for (const r of (await query(`SELECT key, payload FROM jayt_kv WHERE key IN (${khoa.map(() => '?').join(', ')})`, khoa)).results || []) {
  try { const p = JSON.parse(r.payload), s = san.find(k => KE_DEAL_KEYS[k] === r.key); if (s && p?.schema === KE_DEAL_SCHEMA && Array.isArray(p.items)) cu[s] = p; } catch {}
 }
 const ke = dungKe(snap, {cu, goiCu, live, bo, now});
 if (soGia) await soGia(san.flatMap(p => ke[p]));
 const coLink = ghiLink ? await ghiLink(san.flatMap(p => ke[p])) : null;
 const liveMap = new Map((Array.isArray(live) ? live : []).filter(x => x?.id).map(x => [x.id, x])), ra = {}, luc = new Date(now).toISOString();
 for (const p of san) {
  const moi = coLink ? ke[p].filter(x => coLink.has(x.goPath)) : ke[p];
  const q = quyetDinhKe(cu[p], moi, {bo, live: liveMap, goiCu: so(goiCu[p])});
  ra[p] = {vi: q.vi, truoc: cu[p] ? cu[p].items.length : null, moi: moi.length, ...(q.hut > 0 ? {hut: q.hut} : {}), ...(q.goHong ? {goHong: q.goHong} : {})};
  // Bộ dò: sàn đang phải giữ bản cũ bao nhiêu giờ.
  if (cu[p] && (q.giuCu || !q.ghi)) ra[p].tuoiGio = Math.round((now - ms(cu[p].generatedAt)) / 360000) / 10;
  if (!q.ghi) continue;
  // Bản cũ chỉ gỡ món hỏng thì giữ giờ cũ: không ghi giờ mới cho giá chưa đọc lại.
  const gen = q.giuCu ? cu[p].generatedAt : luc, text = dongGoi(p, q.items, gen, q.giuCu ? {goLuc: luc} : {});
  ra[p].bytes = Buffer.byteLength(text);
  if (ra[p].bytes > KE_DEAL_MAX_BYTES) { ra[p].vi = 'QUA_1MB_GIU_CU'; continue; }
  await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
   [KE_DEAL_KEYS[p], text, gen, source, luc]);
  ra[p].sau = q.items.length;
 }
 return ra;
}
