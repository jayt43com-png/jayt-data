// radar-deal-soc.mjs (15/12 M1, TĐH S70): radar deal sốc từ kênh công khai, chạy trên GitHub mỗi giờ.
// 1) Đọc trang công khai t.me/s/<kênh> bằng GET thường; không đăng nhập, không vượt chặn (403/429/captcha thì dừng kênh đó).
// 2) Link rút gọn của người đăng: chỉ đọc ĐỊA CHỈ CHUYỂN HƯỚNG ĐẦU (redirect: manual, không cookie, không đi tiếp) để ra mã món.
//    Không mở trang sàn qua link của người khác. Link rút gọn qua 2 lớp (tuicheck -> s.lazada.vn) thì bỏ, ghi lý do.
// 3) Giá chỉ lấy từ nguồn đối tác AccessTrade (/v1/datafeeds sku); món không tra được giá thì không lên kệ.
//    Shopee không có giá gốc thật: không ghi giá gốc, chỉ % sàn khai (giống gom-deal).
// 4) Bọc link JayT (merge của gom-deal), ghi giờ đọc, gắn loai; món dưới 200.000đ và nhóm ăn vặt, tiêu dùng xếp trước.
// File config/community-sources.json và bộ bóc mã là của M2; phần deal nằm riêng ở đây để không giẫm nhau.
import {writeFile, mkdir, readFile} from 'node:fs/promises';
import {toDeal, merge, SITES} from '../src/gom-deal.js';
import {loaiHang} from '../lib/loai-hang.mjs';
import {nhomRieng} from '../lib/nhom-suat-rieng.mjs';

export const KENH = ['hoisanma1', 'magiamgiashopee'];
export const TUOI_BAI_MS = 24 * 3600000, TOI_DA_LINK = 160, NGUON = 'radar-deal';
const UA = 'Mozilla/5.0 (compatible; JayT-radar/1.0)';
const giaiMa = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');

/** Bài trong trang t.me/s/<kênh>: giờ đăng, chữ, link kèm tên món (phần chữ ngay trước link trên cùng dòng). */
export function docKenh(html, kenh) {
 const bai = [];
 for (const m of String(html).split('tgme_widget_message_wrap').slice(1)) {
  const luc = (m.match(/datetime="([^"]+)"/) || [])[1], than = (m.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1];
  if (!luc || !than) continue;
  const dong = giaiMa(than.replace(/<br\s*\/?>/g, '\n').replace(/<a [^>]*href="([^"]+)"[^>]*>[\s\S]*?<\/a>/g, ' $1 ').replace(/<[^>]+>/g, '')).split('\n');
  const links = [];
  for (const d of dong) for (const x of d.matchAll(/(?:https?:\/\/)?(s\.shopee\.vn\/[A-Za-z0-9]+|shope\.ee\/[A-Za-z0-9]+|s\.lazada\.vn\/s\.[A-Za-z0-9]+|vt\.tiktok\.com\/[A-Za-z0-9]+|ti\.ki\/[A-Za-z0-9]+|tuicheck\.co\/[A-Za-z0-9]+)/g)) {
   const ten = d.slice(0, x.index).replace(/[^\p{L}\p{N}%.,()/+\- ]/gu, ' ').replace(/\b(lưu tại|áp list( sau)?|link|mua|tại|deal|chốt)\s*$/iu, '').replace(/\s+/g, ' ').trim();
   links.push({url: 'https://' + x[1], ten: ten.slice(0, 120)});
  }
  bai.push({kenh, luc: new Date(luc).toISOString(), chu: dong.join(' ').replace(/\s+/g, ' ').trim().slice(0, 300), links});
 }
 return bai;
}

/** Mã món Shopee từ địa chỉ chuyển hướng đầu; trang tìm kiếm, bộ sưu tập, trang mã thì không phải món. */
export function maMon(loc) {
 const u = String(loc || '');
 const m = /^https:\/\/shopee\.vn\/(?:product\/|[^/?#]+\/)(\d{4,})\/(\d{6,})(?:[?#]|$)/.exec(u) || /^https:\/\/shopee\.vn\/[^?#]*-i\.(\d{4,})\.(\d{6,})(?:[?#]|$)/.exec(u);
 return m ? {san: 'Shopee', shop: m[1], item: m[2]} : null;
}

/** Một lần gọi, không theo chuyển hướng, không cookie: chỉ đọc header Location. */
export async function chuyenHuongDau(url, fetchImpl = fetch) {
 const r = await fetchImpl(url, {redirect: 'manual', headers: {'user-agent': UA}, signal: AbortSignal.timeout(12000)});
 return {status: r.status, loc: r.headers.get('location') || ''};
}

/** Món qua kiểm giá -> dạng gom-deal; không qua thì trả lý do. */
export function kiemMon(row, now) {
 if (!row) return {ly_do: 'KHONG_THAY_GIA'};
 if (Number(row.status_discount) === 0) return {ly_do: 'HET_KHUYEN_MAI'};
 const d = toDeal(row, SITES.shopee, now);
 if (d) return {d};
 const pct = Number(row.discount);
 return {ly_do: Number.isInteger(pct) && pct < 30 ? 'GIAM_DUOI_30' : 'NGOAI_CONG_GOM_DEAL'};
}

/** Thứ tự lên kệ: nhóm ăn vặt, tiêu dùng trước, rồi món dưới 200.000đ, rồi giảm sâu. */
export function xepRadar(ds) {
 const diem = d => (nhomRieng(d) ? 2 : 0) + (d.priceVnd < 200000 ? 1 : 0);
 return [...ds].sort((a, b) => diem(b) - diem(a) || b.discountRate - a.discountRate);
}

async function main() {
 const write = !process.argv.includes('--dry-run'), now = Date.now(), iso = new Date(now).toISOString();
 const nghi = ms => new Promise(r => setTimeout(r, ms));
 const {d1Client} = await import('./price-feed-job.mjs'), {fetchPartnerRow} = await import('../lib/partner-price-check.mjs'), {ghiKhoaGo} = await import('./shopee-shop-ma-deals.mjs');
 const db = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: db, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 const token = process.env.ACCESSTRADE_API_TOKEN || '';
 const kenh = {}, bai = [];
 for (const k of KENH) {
  try {
   const r = await fetch('https://t.me/s/' + k, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(15000)});
   const ds = r.status === 200 ? docKenh(await r.text(), k) : [], moi = ds.filter(b => now - Date.parse(b.luc) <= TUOI_BAI_MS);
   kenh[k] = {http: r.status, bai: ds.length, bai_24h: moi.length, moi_nhat: ds.at(-1)?.luc || null};
   bai.push(...moi);
  } catch (e) { kenh[k] = {loi: String(e?.message || e).slice(0, 60)}; }
  await nghi(1500);
 }
 // Link khác nhau, bài mới trước; giữ tên món và bài đầu tiên nhắc tới.
 const link = new Map();
 for (const b of [...bai].sort((a, b) => b.luc.localeCompare(a.luc))) for (const l of b.links) if (!link.has(l.url)) link.set(l.url, {...l, kenh: b.kenh, luc: b.luc});
 const dem = {link: link.size, theo_san: {}, ly_do: {}}, lyDo = k => { dem.ly_do[k] = (dem.ly_do[k] || 0) + 1; };
 const mon = new Map();
 for (const l of [...link.values()].slice(0, TOI_DA_LINK)) {
  const san = /shopee|shope\.ee/.test(l.url) ? 'Shopee' : /lazada|tuicheck/.test(l.url) ? 'Lazada' : /tiktok/.test(l.url) ? 'TikTok' : 'Tiki';
  (dem.theo_san[san] ??= {link: 0, ra_mon: 0, khop_gia: 0, len_ke: 0}).link++;
  if (san !== 'Shopee') { lyDo(/tuicheck/.test(l.url) ? 'HAI_LOP_CHUYEN_HUONG' : 'CHUA_CO_NGUON_GIA_' + san.toUpperCase()); continue; }
  let h; try { h = await chuyenHuongDau(l.url); } catch { lyDo('LOI_CHUYEN_HUONG'); continue; }
  await nghi(700);
  if (h.status === 403 || h.status === 429) { lyDo('SAN_CHAN_' + h.status); break; }
  const id = maMon(h.loc);
  if (!id) { lyDo('KHONG_PHAI_MON'); continue; }
  dem.theo_san.Shopee.ra_mon++;
  if (!mon.has(id.item)) mon.set(id.item, {...id, ...l});
 }
 const qua = [];
 for (const m of mon.values()) {
  const r = token ? await fetchPartnerRow(`/v1/datafeeds?domain=shopee.vn&sku=${m.item}`, {token}) : {error: 'thieu_khoa'};
  if (r.error) { lyDo('LOI_NGUON_GIA_' + r.error); if (r.error === 429) break; continue; }
  const k = kiemMon(r.row, now);
  if (!k.d) { lyDo(k.ly_do); continue; }
  dem.theo_san.Shopee.khop_gia++;
  qua.push({...k.d, radar: {kenh: m.kenh, luc_dang: m.luc, ten_bai: m.ten}});
 }
 const xep = xepRadar(qua), out = [];
 const olds = new Map();
 if (xep.length) for (const r of (await query(`SELECT id, payload FROM live_deals_multi WHERE id IN (${xep.map(() => '?').join(',')})`, xep.map(d => d.ids[0]))).results || []) { try { olds.set(r.id, JSON.parse(r.payload)); } catch {} }
 for (const d of xep) {
  const old = olds.get(d.ids[0]);
  if (old?.hiddenReason && now - Date.parse(old.hiddenAt) < 86400000) { lyDo('MAY_KIEM_VUA_AN'); continue; }
  const g = await merge(d, old, iso);
  out.push({...g, loai: loaiHang(g.name, g.category, null, 'Shopee'), nguon_phu: NGUON, radar: d.radar, docLuc: iso});
 }
 if (write && out.length) {
  for (let k = 0; k < out.length; k += 18) {
   const part = out.slice(k, k + 18);
   await query('INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + part.map(() => '(?, ?, ?, ?, ?)').join(', ') + ' ON CONFLICT (id) DO UPDATE SET observed_at = excluded.observed_at, payload = excluded.payload',
    part.flatMap(d => [d.id, 'Shopee', iso, JSON.stringify(d), iso]));
  }
  await ghiKhoaGo(query, out, iso);
 }
 dem.theo_san.Shopee && (dem.theo_san.Shopee.len_ke = out.length);
 const rep = {at: iso, ghi: write, kenh, bai_24h: bai.length, ...dem, mon_khac_nhau: mon.size, len_ke: out.length,
  duoi_200k: out.filter(d => d.priceVnd < 200000).length, nhom: out.reduce((o, d) => { const g = nhomRieng(d) || 'khac'; o[g] = (o[g] || 0) + 1; return o; }, {}),
  mau: out.slice(0, 8).map(d => `${d.discountRate}% ${d.priceVnd} ${d.name.slice(0, 50)}`)};
 await mkdir('state/out', {recursive: true});
 await writeFile('state/out/radar-deal-soc.json', JSON.stringify(rep, null, 1));
 console.log('RADAR_DEAL ' + JSON.stringify(rep));
 // Luật 3: kênh chết (không có bài 24 giờ, bị chặn) là lỗi; đọc được món mà 0 món lên kệ cũng là lỗi.
 const chet = Object.entries(kenh).filter(([, v]) => !(v.bai_24h > 0)).map(([k, v]) => `${k} ${JSON.stringify(v)}`);
 if (chet.length) { console.log('::error::RADAR_KENH_CHET ' + chet.join(' | ')); process.exitCode = 1; }
 if (!out.length) { console.log('::error::RADAR_DEAL 0 mon len ke: ' + JSON.stringify(dem.ly_do)); process.exitCode = 2; }
}

if (process.argv[1]?.endsWith('radar-deal-soc.mjs')) main().catch(e => { console.error('RADAR_DEAL_FAIL', String(e?.message || e).slice(0, 160)); process.exit(1); });
