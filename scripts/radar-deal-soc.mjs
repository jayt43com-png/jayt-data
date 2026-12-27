// radar-deal-soc.mjs (15/12 M1, TĐH S70): radar deal sốc từ kênh công khai, chạy trên GitHub mỗi giờ.
// 1) Đọc trang công khai t.me/s/<kênh> bằng GET thường; không đăng nhập, không vượt chặn (403/429/captcha thì dừng kênh đó).
// 2) Link rút gọn của người đăng: chỉ đọc ĐỊA CHỈ CHUYỂN HƯỚNG ĐẦU (redirect: manual, không cookie, không đi tiếp) để ra mã món.
//    Không mở trang sàn qua link của người khác. Link rút gọn qua 2 lớp (tuicheck -> s.lazada.vn) thì bỏ, ghi lý do.
// 3) Giá chỉ lấy từ nguồn đối tác AccessTrade (/v1/datafeeds sku); món không tra được giá thì không lên kệ.
//    Shopee không có giá gốc thật: không ghi giá gốc, chỉ % sàn khai (giống gom-deal).
// 4) Bọc link JayT (merge của gom-deal), ghi giờ đọc, gắn loai; món dưới 200.000đ và nhóm ăn vặt, tiêu dùng xếp trước.
// File config/community-sources.json và bộ bóc mã là của M2; phần deal nằm riêng ở đây để không giẫm nhau.
import {identity, matchesSource, conflict, currentEvidence, insertNewDealsSQL, safeShelf, scopedMentions, sourceState} from '../lib/radar-nguon.mjs';
import {writeFile, mkdir, readFile} from 'node:fs/promises';
import {toDeal, merge, SITES} from '../src/gom-deal.js';
import {loaiHang} from '../lib/loai-hang.mjs';
import {nhomRieng} from '../lib/nhom-suat-rieng.mjs';
import {annotateRadarShelfItem, evaluateObservation, parseSourceTimeMs, rankCrossPlatformDeals} from '../lib/radar-gia-thuc.mjs';

export const KENH = ['hoisanma1', 'magiamgiashopee'];
export const TUOI_BAI_MS = 24 * 3600000, TOI_DA_LINK = 160, NGUON = 'radar-deal';
const UA = 'Mozilla/5.0 (compatible; JayT-radar/1.0)';
const giaiMa = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');

/** Bài trong trang t.me/s/<kênh>: giờ đăng, chữ, link kèm tên món (phần chữ ngay trước link trên cùng dòng). */
export function docKenh(html, kenh) {
 const bai = [];
 for (const m of String(html).split('tgme_widget_message_wrap').slice(1)) {
  const luc = (m.match(/datetime="([^"]+)"/) || [])[1], than = (m.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1];
  if (!luc || !than || !Number.isFinite(parseSourceTimeMs(luc))) continue;
  const dong = giaiMa(than.replace(/<br\s*\/?>/g, '\n').replace(/<a [^>]*href="([^"]+)"[^>]*>[\s\S]*?<\/a>/g, ' $1 ').replace(/<[^>]+>/g, '')).split('\n');
  const links = [];
  for (const d of dong) for (const x of d.matchAll(/(?:https?:\/\/)?(s\.shopee\.vn\/[A-Za-z0-9]+|shope\.ee\/[A-Za-z0-9]+|s\.lazada\.vn\/s\.[A-Za-z0-9]+|vt\.tiktok\.com\/[A-Za-z0-9]+|ti\.ki\/[A-Za-z0-9]+|tuicheck\.co\/[A-Za-z0-9]+|(?:(?:www|shop)\.)?(?:shopee\.vn|lazada\.vn|tiki\.vn|tiktok\.com|cellphones\.com\.vn)\/[^\s<>"']+)/g)) {
   const ten = d.slice(0, x.index).replace(/[^\p{L}\p{N}%.,()/+\- ]/gu, ' ').replace(/\b(lưu tại|áp list( sau)?|link|mua|tại|deal|chốt)\s*$/iu, '').replace(/\s+/g, ' ').trim();
   if (x.index > 0 && /[\w@.\/-]/.test(d[x.index-1])) continue;
   if (x[0].startsWith('http://')) continue;
   links.push({url: 'https://' + x[1].replace(/[.,!;:?)\]}…]+$/u,''), ten: ten.slice(0, 120), dong: d.slice(0, 200)});
  }
  const anh = (m.match(/tgme_widget_message_photo_wrap[^>]*background-image:url\('(https:\/\/[^']+)'\)/) || [])[1] || null;
  for (const l of links) l.anh = links.length === 1 ? anh : null; // ảnh bài chỉ đúng món khi bài có một link
  bai.push({kenh, luc: new Date(luc).toISOString(), chu: dong.join(' ').replace(/\s+/g, ' ').trim().slice(0, 300), links});
 }
 return bai;
}

/** Mã món Shopee từ địa chỉ chuyển hướng đầu; trang tìm kiếm, bộ sưu tập, trang mã thì không phải món. */
export function maMon(loc) {
 const u = String(loc || '').replace('https://www.shopee.vn/','https://shopee.vn/');
 const m = /^https:\/\/shopee\.vn\/(?:product\/|[^/?#]+\/)(\d{4,})\/(\d{6,})(?:[?#]|$)/.exec(u) || /^https:\/\/shopee\.vn\/[^?#]*-i\.(\d{4,})\.(\d{6,})(?:[?#]|$)/.exec(u);
 return m ? {san: 'Shopee', shop: m[1], item: m[2]} : null;
}

/** Một lần gọi, không theo chuyển hướng, không cookie: chỉ đọc header Location. */
export async function chuyenHuongDau(url, fetchImpl = fetch) {
 const r = await fetchImpl(url, {redirect: 'manual', headers: {'user-agent': UA}, signal: AbortSignal.timeout(12000)});
 return {status: r.status, loc: r.headers.get('location') || ''};
}

/** Món qua kiểm giá -> dạng gom-deal; không qua thì trả lý do. Giữ nguyên rawSourceUpdatedAt trước khi toDeal kẹp Math.min(upd, now). */
export function kiemMon(row, now) {
 if (!row) return {ly_do: 'KHONG_THAY_GIA'};
 if (Number(row.status_discount) === 0) return {ly_do: 'HET_KHUYEN_MAI'};
 const d = toDeal(row, SITES.shopee, now);
 if (d) {
  const item=String(row.product_id).split('_').at(-1);
  return {d: {...d,ids:[...new Set([...d.ids,'shopee:shopee:322_'+item])],rawSourceUpdatedAt: row.update_time}};
 }
 const pct = Number(row.discount);
 return {ly_do: Number.isInteger(pct) && pct < 30 ? 'GIAM_DUOI_30' : 'NGOAI_CONG_GOM_DEAL'};
}

/** 15/12 S71 (Chủ tịch: không có trong kho thì không bỏ): món AccessTrade không có -> lấy tên, giá, ảnh từ chính bài đăng.
 *  Giá phải ghi trong bài (119k, 23tr, 99.000đ); không có giá thì bỏ (luật 19g). Không giá gốc, không % giảm khi bài không ghi. */
export function giaTrongBai(dong) {
 const m = /(\d{1,3}(?:[.,]\d{3})+)\s*(?:đ|vnđ|vnd)|(\d+(?:[.,]\d+)?)\s*(tr|triệu|k|nghìn|ngàn)(?![\p{L}])/iu.exec(String(dong || ''));
 if (!m) return null;
 const v = m[1] ? Number(m[1].replace(/[.,]/g, '')) : Number(m[2].replace(',', '.')) * (/^tr|^triệu/i.test(m[3]) ? 1e6 : 1e3);
 return v >= 5000 && v <= 50000000 ? Math.round(v) : null;
}
const CHU_KHONG_PHAI_TEN = /(^|[^\p{L}])(mã|voucher|svip|shopeevip|vip|xtra|list|lên sẵn đơn|lụm|săn|canh|lưu|áp|toàn sàn|freeship|hoàn xu)(?=$|[^\p{L}])/iu;
export function monTuBai(m, now) {
 const gia = giaTrongBai(m.dong), ten = String(m.ten || '').replace(/^(deal|chốt)\s+/iu, '').trim();
 if (!(parseSourceTimeMs(m.luc) <= now) || now - Date.parse(m.luc) > TUOI_BAI_MS) return {ly_do: 'BAI_QUA_24_GIO'};
 if (!gia) return {ly_do: 'KHONG_GIA_TRONG_BAI'};
 if (ten.length < 8 || CHU_KHONG_PHAI_TEN.test(ten)) return {ly_do: 'KHONG_TEN_MON'};
 if (!m.anh) return {ly_do: 'KHONG_ANH'};
 return {d: {ids: ['shopee:shopee:' + m.item], platform: 'Shopee', domain: 'shopee.vn', name: ten.slice(0, 120), category: null, priceVnd: gia, listingPriceVnd: null, discountRate: null,
  sourceUrl: `https://shopee.vn/product/${m.shop}/${m.item}`, image: m.anh, sourceUpdatedAt: m.luc}};
}

/** S71 vòng 2: thử mọi bài nhắc món (kênh A không ghi giá thì lấy giá kênh B, bài trong 24 giờ); ảnh lấy từ bài một link bất kỳ. */
export function chonTuBai(m, now) {
 const cac = m.cac?.length ? m.cac : [m], anh = cac.map(c => c.anh).find(Boolean) || null;
 let dau = null;
 for (const c of cac) { const b = monTuBai({...m, ...c, anh: c.anh || anh}, now); if (b.d) return b; dau ??= b; }
 return dau;
}
/** Món chờ giá: có mã món, chưa có giá trong 24 giờ; vào kho kèm link JayT, không lên kệ. */
export function monChoGia(m, iso) {
 const ten = (m.cac || [m]).map(c => String(c.ten || '').replace(/^(deal|chốt)\s+/iu, '').trim()).filter(t => t.length >= 8 && !CHU_KHONG_PHAI_TEN.test(t)).sort((a, b) => b.length - a.length)[0] || null;
 return {ids: ['shopee:shopee:' + m.item], platform: 'Shopee', domain: 'shopee.vn', name: ten || 'Món Shopee ' + m.item, category: null, priceVnd: null, listingPriceVnd: null, discountRate: null,
  sourceUrl: `https://shopee.vn/product/${m.shop}/${m.item}`, image: (m.cac || [m]).map(c => c.anh).find(Boolean) || null, sourceUpdatedAt: m.luc, trang_thai: 'cho-gia', gioThay: m.luc,
  het_han: new Date(Date.parse(m.luc) + TUOI_BAI_MS).toISOString(), nguon_phu: 'kenh-san-sale', radar: {kenh: m.kenh, luc_dang: m.luc, ten_bai: m.ten}, docLuc: iso};
}

/**
 * So sánh chéo ngoại tuyến/nội bộ (0 API call thêm) bằng cách ghép thêm các mẫu đa sàn có chứng cứ từ kệ sẵn có.
 * Bảo toàn rawSourceUpdatedAt và phát hiện giá cũ priceFixedAt do merge() giữ lại.
 */
export function soSanhDaSan(radarItems, shelfItems = [], now = Date.now()) {
 const radarList = Array.isArray(radarItems) ? radarItems : [];
 const shelfList = Array.isArray(shelfItems) ? shelfItems : [];
 // NGUON-27: giữ dấu nguồn theo vị trí đầu vào do chính hàm gán (không đọc cờ từ payload, không tạo trường giả).
 const radarEligibleKeys = new Set();
 const requireSourceIndex = new Set();
 radarList.forEach((it, idx) => {
  const ev = evaluateObservation(it, now);
  if (ev.eligible && ev.normalized?.variantKey) {
   radarEligibleKeys.add(ev.normalized.variantKey);
   requireSourceIndex.add(idx);
  }
 });
 const scopedShelf = [];
 let shelfFilteredOut = 0;
 for (const s of shelfList) {
  const ev = evaluateObservation(s, now);
  const vk = ev.normalized?.variantKey;
  if (ev.eligible && vk && radarEligibleKeys.has(vk)) {
   scopedShelf.push(s);
  } else {
   shelfFilteredOut++;
  }
 }
 const res = rankCrossPlatformDeals([...radarList, ...scopedShelf], now, {requireSourceIndex});
 return {
  ...res,
  shelfFilteredOut,
  excludedNonRadarGroups: res.excludedBySourceCount || 0,
 };
}

/** Thứ tự lên kệ: nhóm ăn vặt, tiêu dùng trước, rồi món dưới 200.000đ, rồi giảm sâu. */
export function xepRadar(ds) {
 const diem = d => (nhomRieng(d) ? 2 : 0) + (d.priceVnd < 200000 ? 1 : 0);
 return [...ds].sort((a, b) => diem(b) - diem(a) || (b.discountRate || 0) - (a.discountRate || 0));
}

export async function main(deps = {}) {
 const write = deps.write !== undefined ? deps.write : !process.argv.includes('--dry-run');
 const now = deps.now !== undefined ? deps.now : Date.now();
 const clock = deps.clock ?? (deps.now===undefined?Date.now:()=>now);
 const iso = new Date(now).toISOString();
 const nghi = deps.sleep || (ms => new Promise(r => setTimeout(r, ms)));
 const fetchImpl = deps.fetchImpl || fetch;
 let query = deps.query, fetchPartnerRow = deps.fetchPartnerRow, ghiKhoaGo = deps.ghiKhoaGo, token = deps.token;
 if (!query || !fetchPartnerRow || !ghiKhoaGo) {
  const [{d1Client}, partnerMod, shopMod] = await Promise.all([
   import('./price-feed-job.mjs'),
   import('../lib/partner-price-check.mjs'),
   import('./shopee-shop-ma-deals.mjs'),
  ]);
  if (!query) {
   const db = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
   query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: db, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  }
  fetchPartnerRow ||= partnerMod.fetchPartnerRow;
  ghiKhoaGo ||= shopMod.ghiKhoaGo;
  token ??= process.env.ACCESSTRADE_API_TOKEN || '';
 }
 token ??= '';
 const quick = deps.quick ?? process.argv.includes('--recent');
 const kenh = {}, bai = [];
 for (const k of KENH) {
  try {
   const r = await fetchImpl('https://t.me/s/' + k, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(15000)});
   const ds = r.status === 200 ? docKenh(await r.text(), k) : [], moi = ds.filter(b => Date.parse(b.luc) <= now && now - Date.parse(b.luc) <= TUOI_BAI_MS);
   kenh[k] = {http: r.status, bai: ds.length, bai_24h: moi.length, moi_nhat: moi.map(b => b.luc).sort().at(-1) || null};
   bai.push(...moi);
  } catch (e) { kenh[k] = {loi: String(e?.message || e).slice(0, 60)}; }
  await nghi(1500);
 }
 // Link khác nhau, bài mới trước; giữ tên món và bài đầu tiên nhắc tới.
 const link = new Map();
 for (const b of [...bai].sort((a, b) => b.luc.localeCompare(a.luc))) for (const l of b.links) if ((!quick || now-Date.parse(b.luc)<=30*60000) && !link.has(l.url)) link.set(l.url, {...l, kenh: b.kenh, luc: b.luc});
 const dem = {link: link.size, theo_san: {}, ly_do: {}}, lyDo = k => { dem.ly_do[k] = (dem.ly_do[k] || 0) + 1; };
 const mon = new Map(), mentions = new Set(), blocked = new Set();
 const quota = quick ? 40 : TOI_DA_LINK;
 for (const l of [...link.values()].slice(0, quota)) {
  const host = new URL(l.url).hostname;
  // Only public, allowlisted shorteners, one manual hop, no cookies. Never open the merchant destination.
  const shorts = {'s.shopee.vn':'Shopee','shope.ee':'Shopee','s.lazada.vn':'Lazada','vt.tiktok.com':'TikTok','ti.ki':'Tiki','tuicheck.co':'Lazada'};
  const direct = identity(l.url), san = direct?.platform || shorts[host];
  if (!san) { lyDo('KHONG_PHAI_MON'); continue; }
  (dem.theo_san[san] ??= {link: 0, ra_mon: 0, khop_gia: 0, len_ke: 0}).link++;
  if (host === 'tuicheck.co') { lyDo('HAI_LOP_CHUYEN_HUONG'); continue; }
  let dest = l.url;
  if (!direct) {
   if (blocked.has(san)) { lyDo('TAM_DUNG_SAN'); continue; }
   let h; try { h = await chuyenHuongDau(l.url, fetchImpl); } catch { lyDo('LOI_CHUYEN_HUONG'); continue; }
   await nghi(700);
   if (h.status === 403 || h.status === 429) { lyDo('SAN_CHAN_' + h.status); blocked.add(san); continue; }
   if (![301,302,303,307,308].includes(h.status)) {lyDo('KHONG_CHUYEN_HUONG');continue;}
   dest=h.loc;
  }
  const exact=identity(dest);
  if (!exact || exact.platform!==san) {lyDo('KHONG_PHAI_MON'); continue;}
  mentions.add(exact.key);
  if (san !== 'Shopee') {dem.theo_san[san].ra_mon++; continue;}
  const id = maMon(dest);
  if (!id) { lyDo('KHONG_PHAI_MON'); continue; }
  dem.theo_san.Shopee.ra_mon++;
  // S71 vòng 2: giữ mọi bài nhắc cùng món để ghép giá chéo giữa kênh/bài trong 24 giờ.
  const mk=id.shop+':'+id.item;
  if (!mon.has(mk)) mon.set(mk, {...id, ...l, cac: []});
  mon.get(mk).cac.push(l);
 }
 const qua = [], choGia = [], feedById = new Map();
 let checks=0,postOnly=0,partial=link.size>quota;
 for (const m of mon.values()) {
  if (checks >= (quick ? 12 : 60)) { lyDo('DOI_LUOT_KE'); continue; }
  checks++;
  const r = token ? await fetchPartnerRow(`/v1/datafeeds?domain=shopee.vn&sku=${m.item}`, {token}) : {error: 'thieu_khoa'};
  if(r.error) partial=true;
  if (Number(r.error) === 403 || Number(r.error) === 429) { lyDo('LOI_NGUON_GIA_'+r.error); break; }
  if (r.row && !matchesSource(r.row,m)) {lyDo('NHAM_SHOP_HOAC_MA_MON');choGia.push(m);continue;}
  const k = r.error ? {ly_do: 'LOI_NGUON_GIA_' + r.error} : kiemMon(r.row, now);
  if (!k.d) {
   const b = chonTuBai(m, now);
   if (!b.d) { lyDo(k.ly_do + '+' + b.ly_do); if (b.ly_do !== 'BAI_QUA_24_GIO') choGia.push(m); continue; }
   dem.theo_san.Shopee.tu_bai = (dem.theo_san.Shopee.tu_bai || 0) + 1;
   // A community amount is a lead, never a replacement price on a commercial shelf.
   postOnly++;
   choGia.push(m);
   continue;
  }
  if (!Number.isFinite(parseSourceTimeMs(k.d.rawSourceUpdatedAt))) {lyDo('SAI_GIO_NGUON');choGia.push(m);continue;}
  feedById.set(k.d.ids[0],r.row);
  dem.theo_san.Shopee.khop_gia++;
  qua.push({...k.d, radar: {kenh: m.kenh, luc_dang: m.luc, ten_bai: m.ten}});
 }
 const xep = xepRadar(qua), out = [];
 const olds = new Map(), versions = new Map(), invalid = new Set(), shelfCompare = [];
 // KHO-THAT §1 (GIA3-07): 1 yêu cầu SELECT duy nhất (chỉ 3 bind params <= 90) dùng đúng schema D1 thật:
 // - Nhánh 1: tra đúng khóa gốc qua json_each(?) (PK SEARCH, không quét cả bảng)
 // - Nhánh 2: lấy tối đa 200 mẫu observed_at trong 15 phút gần nhất qua chỉ mục live_deals_multi_observed
 const xepIds = [...new Set([...xep.flatMap(d=>d.ids), ...choGia.flatMap(m=>['shopee:shopee:'+m.item,'shopee:shopee:322_'+m.item])])];
 const xepIdSet = new Set(xepIds);
 const windowStartIso = new Date(now - 15 * 60 * 1000).toISOString();
 if (xepIds.length || mentions.size) {
  const sqlRead = `SELECT id, platform, observed_at, payload, 'old' AS _src FROM live_deals_multi WHERE id IN (SELECT value FROM json_each(?)) UNION ALL SELECT id, platform, observed_at, payload, 'recent' AS _src FROM (SELECT id, platform, observed_at, payload FROM live_deals_multi WHERE observed_at >= ? AND observed_at <= ? ORDER BY observed_at DESC LIMIT 200)`;
  const rows = (await query(sqlRead, [JSON.stringify(xepIds), windowStartIso, iso])).results || [];
  const seenShelfIds = new Set();
  for (const r of rows) {
   try {
    const parsed = JSON.parse(r.payload);
    if (r._src === 'old' || (!r._src && xepIdSet.has(r.id))) {
     if(!parsed || parsed.id!==r.id || (r.platform && r.platform!==parsed.platform)){invalid.add(r.id);continue;}
     olds.set(r.id, parsed);
     versions.set(r.id,r.payload);
    } else if (!xepIdSet.has(r.id) && !seenShelfIds.has(r.id)) {
     seenShelfIds.add(r.id);
     // Không gán observed_at làm sourceUpdatedAt; chỉ giữ nguyên trường nguồn thật trong payload.
     if ((r.platform && parsed.platform && parsed.platform!==r.platform) || (parsed.id && parsed.id!==r.id))continue;
     shelfCompare.push({...parsed, id: r.id, platform: parsed.platform || r.platform});
    }
   } catch {invalid.add(r.id);}
  }
 }
 for (const d of xep) {
  if(d.ids.some(id=>invalid.has(id))){lyDo('KHO_KHONG_DOC_DUOC');continue;}
  const existing=[...new Set(d.ids)].filter(id=>olds.has(id));
  if(existing.length>1){lyDo('KHO_TRUNG_KHOA');continue;}
  const old=olds.get(existing[0]);
  const ms=parseSourceTimeMs(d.rawSourceUpdatedAt);
  if(now-ms>900000 || (old && ms>now)){lyDo('NGUON_CU_HOAC_TUONG_LAI');continue;}
  const clash=conflict(old,d);
  if(clash){lyDo(clash);continue;}
  if (old?.hidden || (old?.hiddenReason && old.hiddenReason!=='RADAR_FUTURE' && !(now - Date.parse(old.hiddenAt)>=86400000))) { lyDo('MAY_KIEM_VUA_AN'); continue; }
  const merged = await merge(d, old, iso);
  const g = currentEvidence({...merged,name:d.name,image:d.image,category:d.category,
   listingPriceVnd:d.listingPriceVnd,discountRate:d.discountRate},feedById.get(d.ids[0]));
  const priceFixedCarried = Boolean(old && Number(old.priceFixedFrom) === d.priceVnd && old.priceFixedAt && Number(g.priceVnd) === Number(old.priceVnd) && Number(old.priceVnd) !== Number(d.priceVnd));
  if(priceFixedCarried){lyDo('GIU_GIA_DA_KIEM');continue;}
  const rawTs = d.rawSourceUpdatedAt ?? d.sourceUpdatedAt;
  const rawMs = parseSourceTimeMs(rawTs);
  const isFutureSource = Number.isFinite(rawMs) && rawMs > now;
  // GIA3 (GIA2-BLK-04): KHÔNG để giá tương lai hoặc giá cũ priceFixed bị kẹp/ghi đè thành giờ nguồn mới khi lưu D1!
  const preservedSourceUpdatedAt = priceFixedCarried
   ? old.priceFixedAt
   : (isFutureSource ? new Date(rawMs).toISOString() : g.sourceUpdatedAt);
  const itemOut = {
   ...g,
   sourceUpdatedAt: preservedSourceUpdatedAt,
   ...(isFutureSource ? {hiddenReason:'RADAR_FUTURE', hiddenAt:iso} : {}),
   ...(isFutureSource ? {rawSourceUpdatedAt: rawTs} : {}),
   loai: loaiHang(g.name, g.category, null, 'Shopee'),
   nguon_phu: d.tuBai ? 'kenh-san-sale' : NGUON,
   radar: d.radar,
   docLuc: iso,
   ...(d.tuBai ? {gioThay: d.sourceUpdatedAt, het_han: new Date(Date.parse(d.sourceUpdatedAt) + TUOI_BAI_MS).toISOString(), giaTuBai: true, unverifiedDiscount: true} : {}),
  };
  // GIA3 (GIA2-BLK-03): gọi annotate SAU khi đã gắn unverifiedDiscount/tuBai để lý do khớp 100% với soSanhDaSan.
  const checkItem = {
   ...itemOut,
   rawSourceUpdatedAt: rawTs,
   ...(priceFixedCarried ? {priceFixedCarried: true, priceFixedAt: old.priceFixedAt} : {}),
  };
  const blockedReason=evaluateObservation(checkItem,now).reasons.find(reason=>!['THIEU_HOAC_SAI_BIEN_THE','CHUA_XAC_NHAN_CON_HANG','THOI_GIAN_TUONG_LAI',...(isFutureSource?['DA_AN']:[])].includes(reason));
  if(blockedReason){lyDo(blockedReason);continue;}
  const annotated = annotateRadarShelfItem(checkItem, now);
  itemOut.__radarMeta = {ranking_tier: annotated.ranking_tier, radar_check: annotated.radar_check, rawSourceUpdatedAt: rawTs, priceFixedCarried, priceFixedAt: old?.priceFixedAt};
  out.push(itemOut);
 }
 const beforeWrite=clock();
 for(let i=out.length-1;i>=0;i--){
  const row=out[i];
  const at=parseSourceTimeMs(row.sourceUpdatedAt);
  if(!row.hiddenReason && (!(at<=beforeWrite && beforeWrite-at<=900000) ||
      evaluateObservation(row,beforeWrite).reasons.some(r=>['TON_KHO_CU_HOAC_SAI_GIO','HAN_BAN_KHONG_HOP_LE'].includes(r)))){
   lyDo('QUA_HAN_TRUOC_KHI_GHI');out.splice(i,1);
  }
 }
 if (write && out.length) {
  // Another collector may have edited the row since the single indexed read.
  // Compare the original payload atomically, and never publish a route on a lost race.
  const saved=new Set();
  for(const updating of [false,true]){
   const batch=out.filter(d=>versions.has(d.id)===updating);
   for (let k = 0; k < batch.length; k += 12) {
    const part = batch.slice(k, k + 12).map(({__radarMeta, ...clean}) => clean);
    const sql=updating ?
     'WITH incoming(id, prior, payload, seen) AS (VALUES '+part.map(()=>'(?,?,?,?)').join(',')+
     ') UPDATE live_deals_multi AS d SET payload = incoming.payload, observed_at = incoming.seen FROM incoming WHERE d.id=incoming.id AND d.platform=\'Shopee\' AND d.payload=incoming.prior RETURNING id'
     : insertNewDealsSQL(part.length);
    const values=part.flatMap(d=>updating?[d.id,versions.get(d.id),JSON.stringify(d),iso]:[d.id,'Shopee',iso,JSON.stringify(d),iso]);
    const result=await query(sql,values);
    if(Array.isArray(result?.results)){for(const row of result.results)saved.add(row.id);}
    else if(result?.success===true && part.every(d=>d.hiddenReason)){lyDo('KHONG_XAC_NHAN_GHI_AN');}
    else throw Error('RADAR_WRITE_UNKNOWN');
   }
  }
  for(let i=out.length-1;i>=0;i--)if(!saved.has(out[i].id)){lyDo('KHO_DA_THAY_DOI');out.splice(i,1);}
  const routed=out.filter(d=>!d.hiddenReason);
  if(routed.length)await ghiKhoaGo(query,routed,iso);
 }
 // Món chờ giá: kho riêng jayt_kv 'radar:cho-gia' (không vào live_deals_multi vì kệ cần giá); món đã có giá ở bảng thì không chờ.
 const cg = [];
 for (const m of choGia) {
  const found=['shopee:shopee:322_'+m.item,'shopee:shopee:'+m.item]
   .map(id=>olds.get(id)).filter(o=>safeShelf(o,now) && identity(o.sourceUrl)?.key==='shopee:'+m.shop+':'+m.item);
  if(found.length) {
   if(found.length===1)shelfCompare.push(found[0]);
   lyDo(found.length===1?'CO_GIA_O_KHO':'KHO_TRUNG_KHOA'); continue;
  }
  const d = monChoGia(m, iso), g = await merge({...d, priceVnd: 0}, null, iso);
  cg.push({...d, affiliateUrl: g.affiliateUrl, goPath: g.goPath, route: g.route, id: g.id, loai: loaiHang(d.name, null, null, 'Shopee')});
 }
 const keepQueue = !quick && !partial && !dem.ly_do.LOI_CHUYEN_HUONG && !dem.ly_do.KHONG_CHUYEN_HUONG && checks===mon.size && !dem.ly_do.LOI_NGUON_GIA_429 && !dem.ly_do.LOI_NGUON_GIA_403 && !blocked.size && Object.values(kenh).every(k=>k.bai_24h>0);
 if (write && cg.length && keepQueue) {
  await ghiKhoaGo(query, cg, iso);
  await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, updated_at = excluded.updated_at',
   ['radar:cho-gia', JSON.stringify({schema: 1, at: iso, count: cg.length, items: cg}), iso, 'radar-deal-soc', iso]);
 }
 dem.cho_gia = cg.length; dem.cho_gia_link_jayt = cg.filter(d => /^\/go\//.test(d.goPath || '') && d.affiliateUrl).length;
 const visible=out.filter(d=>!d.hiddenReason);
 dem.theo_san.Shopee && (dem.theo_san.Shopee.len_ke = visible.length);
 const radarForCompare = out.map(({__radarMeta, ...clean}) => ({
  ...clean,
  rawSourceUpdatedAt: __radarMeta?.rawSourceUpdatedAt ?? clean.sourceUpdatedAt,
  priceFixedCarried: __radarMeta?.priceFixedCarried,
  priceFixedAt: __radarMeta?.priceFixedAt,
 }));
 const endMs=clock();
 const matches = scopedMentions(shelfCompare,mentions,endMs);
 const directKeys=new Set(radarForCompare.map(r=>identity(r.sourceUrl)?.key));
 const enriched = [...radarForCompare, ...matches.filter(r=>!directKeys.has(identity(r.sourceUrl).key))];
 const xepSoSanh = soSanhDaSan(enriched, shelfCompare.filter(r=>!matches.includes(r)), endMs);
 const freshness = sourceState(enriched, endMs);
 const verified=Object.values(freshness.byShop).reduce((sum,r)=>sum+r.verified,0);
 const rep = {at: iso, runId:process.env.GITHUB_RUN_ID || null, ghi: write, kenh, mode:quick?'recent':'full', partnerQueries:token?checks:0,
  matchedShelf:matches.length, postOnly, stored:write?out.length:0, storedWaiting:write&&keepQueue?cg.length:0,
  freshness, publicShelf:'NOT_CHECKED', priceState:xepSoSanh.comparedGroups.length?'COMPARED':verified?'ONE_PLATFORM':(quick&&!link.size?'NO_NEW_LINKS':'HELD'), bai_24h: bai.length, ...dem, mon_khac_nhau: mon.size, len_ke: visible.length, hidden:out.length-visible.length,
  tu_bai: out.filter(d => d.giaTuBai).length, co_link_jayt: out.filter(d => /^\/go\//.test(d.goPath || '') && d.affiliateUrl).length, duoi_200k: out.filter(d => d.priceVnd < 200000).length, nhom: out.reduce((o, d) => { const g = nhomRieng(d) || 'khac'; o[g] = (o[g] || 0) + 1; return o; }, {}),
  instant_verified: verified, candidate_count: enriched.length-verified,
  so_sanh_san: {da_so: xepSoSanh.comparedGroups.length, thieu_san: xepSoSanh.insufficientPlatformGroups.length, ung_vien: xepSoSanh.candidates.length, trung_bo: xepSoSanh.dedupedRemoved},
  compared_groups: xepSoSanh.comparedGroups,
  mau: visible.slice(0, 8).map(d => `${d.discountRate}% ${d.priceVnd} ${String(d.name || '').slice(0, 50)}`)};
 if (!deps.skipWriteReport) {
  await mkdir('state/out', {recursive: true});
  await writeFile('state/out/radar-deal-soc.json', JSON.stringify(rep, null, 1));
  console.log('RADAR_DEAL ' + JSON.stringify(rep));
 }
 // Luật 3: kênh chết (không có bài 24 giờ, bị chặn) là lỗi; đọc được món mà 0 món lên kệ cũng là lỗi.
 const chet = Object.entries(kenh).filter(([, v]) => !(v.bai_24h > 0)).map(([k, v]) => `${k} ${JSON.stringify(v)}`);
 if (!deps.skipExitCode) {
  if (chet.length) { console.log('::error::RADAR_KENH_CHET ' + chet.join(' | ')); process.exitCode = 1; }
  if (rep.priceState==='HELD') console.log('::warning::RADAR_GIA_HELD - chua co gia du bang chung, khong xep hang thap nhat');
  if (!quick && !out.length && !cg.length && !matches.length) { console.log('::error::RADAR_DEAL 0 mon vao kho: ' + JSON.stringify(dem.ly_do)); process.exitCode = 2; }
 }
 return {rep, out, xepSoSanh, shelfCompareCount: shelfCompare.length};
}

if (process.argv[1]?.endsWith('radar-deal-soc.mjs')) main().catch(e => { console.error('RADAR_DEAL_FAIL', String(e?.message || e).slice(0, 160)); process.exit(1); });
