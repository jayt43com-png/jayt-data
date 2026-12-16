// 16/12 M1 (TĐH, luật 24): nối 20 lời đề xuất của JayT (data/de-xuat.json) vào kệ deals của gói khách nhận.
// Gọi ở publish-d1-enrich.mjs, là bước dựng kệ deals sau cùng trước khi ghi D1 (build-snapshot còn bị bù/đổi món phía sau).
// ghimMon: món chọn và món so thiếu trong kệ thì lấy đúng dòng đó ở live_deals_multi (WHERE id IN, ~55 dòng), chỉ món còn bán và đọc giá trong 24 giờ.
// Không bỏ món nào khỏi kệ, không nới hạn, không tự thay món.
import {readFile} from 'node:fs/promises';
import {idsGhim, ganDeXuat} from './de-xuat.mjs';

export const DE_XUAT_FILE = 'data/de-xuat.json', LAZADA_FILE = 'state/inbox/lazada/lazada-catalog-cloud.json';
export const docDeXuat = async (file = DE_XUAT_FILE) => JSON.parse(await readFile(file, 'utf8'));
const HAN_MS = 24 * 3600000, SAN_KE = {Shopee: 'shopee', Lazada: 'lazada', TikTok: 'tiktokshop', Tiki: 'tiki', CellphoneS: 'cellphones'};
const keDeals = snap => (snap?.shelves || []).find(s => s?.id === 'deals');
const luc = x => Date.parse(x?.source?.checkedAt || '');
const dungDuoc = (x, now) => x?.status === 'AVAILABLE' && Number(x.priceVnd) > 0 && /^\/go\//.test(String(x.goPath || '')) && now - luc(x) <= HAN_MS;

export async function docDongGhim(query, ids) {
 const ra = [];
 for (let i = 0; i < ids.length; i += 90) {
  const p = ids.slice(i, i + 90);
  for (const r of (await query(`SELECT id, observed_at, payload FROM live_deals_multi WHERE id IN (${p.map(() => '?').join(',')})`, p)).results || []) { try { ra.push({...JSON.parse(r.payload), id: r.id, giaLuc: r.observed_at}); } catch {} }
 }
 return ra;
}

// Trả {them, loai, dong}: dong là dòng gốc của món vừa ghim, để nơi gọi thêm đường mua /go.
export function ghimMon(snap, {doc, rows = [], bo = {}, now = Date.now()} = {}) {
 const ke = keDeals(snap), out = {can: 0, them: 0, loai: {}, dong: []};
 if (!ke || !Array.isArray(ke.items)) return out;
 const viTri = new Map(ke.items.map((x, i) => [x?.id, i])), theoId = new Map(rows.map(r => [r.id, r]));
 for (const id of idsGhim(doc)) {
  const i = viTri.get(id); if (i != null && dungDuoc(ke.items[i], now)) continue;
  out.can++;
  const r = theoId.get(id), p = SAN_KE[r?.platform], t = Math.max(Date.parse(r?.giaLuc || ''), Date.parse(r?.sourceUpdatedAt || '') || 0);
  const anh = [r?.image, r?.imageUrl, r?.imageRemote].find(v => /^https:\/\//.test(String(v || '')));
  const vi = !r ? 'khong_co_o_kho' : bo[id] || r.hiddenReason ? 'san_het_hoac_tang_gia' : !(now - t <= HAN_MS && t <= now) ? 'gia_qua_24_gio' : !p || !anh || !(Number(r.priceVnd) > 0) || !/^\/go\//.test(String(r.goPath || '')) ? 'thieu_truong' : null;
  if (vi) { out.loai[id] = vi; continue; }
  const {route, affiliateUrl, name, giaLuc, imageRemote, media, ...y} = r, iso = new Date(t).toISOString(), url = r.sourceUrl || r.route?.destination_url;
  const mon = {...y, image: anh, title: r.title || name, platform: p, status: 'AVAILABLE', added_by: 'de-xuat', source: {label: r.domain || r.platform, ...(url ? {url} : {}), checkedAt: iso, goPath: r.goPath}, expiresAt: new Date(t + HAN_MS).toISOString()};
  if (i != null) ke.items[i] = {...ke.items[i], ...mon}; else ke.items.push(mon);
  out.them++; out.dong.push(r);
 }
 return out;
}

// Tên shop từ dòng gốc. CellphoneS bán trực tiếp; Lazada: người bán trên trang tìm kiếm công khai; TikTok/Shopee: shop_name của nguồn đối tác; Tiki: API công khai theo mã p<số>.
export async function docShop({doc, snap, rows = [], lazada = [], fetchImpl = fetch} = {}) {
 const ra = new Map(), mon = new Map((keDeals(snap)?.items || []).map(x => [x?.id, x])), theoId = new Map(rows.map(r => [r.id, r])), laz = new Map(lazada.map(r => ['lazada:' + r.product_id, r]));
 const ten = v => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s && s.length <= 80 && !/[<>]|https?:/i.test(s) ? s : null; };
 const ghi = (id, s, them) => { const t = ten(s); if (t) ra.set(id, {ten: t, loai: 'shop', ...them}); };
 for (const id of [...new Set((doc?.de_xuat || []).map(m => m?.chon?.id).filter(Boolean))]) {
  if (id.startsWith('cellphones:')) { ra.set(id, {ten: 'CellphoneS bán trực tiếp', loai: 'chuoi', nguon: 'cellphones.com.vn'}); continue; }
  const l = laz.get(id), r = theoId.get(id), x = mon.get(id);
  if (l) ghi(id, l.sellerName, {nguon: 'lazada.vn', ...(l.observed_at ? {doc_luc: l.observed_at} : {})});
  else if (id.startsWith('tiki:')) {
   const ma = /-p(\d+)\.html/.exec(String(x?.source?.url || x?.sourceUrl || r?.sourceUrl || ''))?.[1]; if (!ma) continue;
   try { const k = await fetchImpl('https://tiki.vn/api/v2/products/' + ma, {headers: {accept: 'application/json', 'user-agent': 'Mozilla/5.0'}, signal: AbortSignal.timeout(8000)}); if (k.ok) ghi(id, (await k.json())?.current_seller?.name, {nguon: 'tiki.vn', doc_luc: new Date().toISOString()}); } catch {}
  } else ghi(id, r?.shop_name, {nguon: id.startsWith('tiktokshop:') ? 'shop.tiktok.com' : 'shopee.vn'});
  if (!ra.has(id) && x?.de_xuat?.shop) ra.set(id, x.de_xuat.shop);
 }
 return ra;
}

export function ganVaoKe(snap, {doc, shop = new Map(), now = Date.now()} = {}) {
 const ke = keDeals(snap); if (!ke) return null;
 const {shelves, baoCao} = ganDeXuat({shelves: [ke], doc, now, shopOf: m => shop.get(m.id) || null});
 ke.items = shelves[0].items;
 return {...baoCao, co_shop: ke.items.filter(x => x?.de_xuat?.shop).length};
}