// 11/12 M1 (TĐH bổ sung 16:10, nhịp vòng mây): mỗi sàn tự ghi jayt_kv deals:<sàn> <= 60 phút, không chờ vòng 90 phút.
// Nguồn: live_deals_multi đúng như hiện tại — máy kiểm nóng deal-heat-recheck (:17, :47) đã đọc lại trang sàn, ẩn món hết hàng/tăng giá,
// sửa giá và ghi verifiedAt; vòng mây thêm món mới mỗi lượt. Job này chạy sau đó (:22, :52), dựng lại khóa từng sàn qua publishKvDeals
// (cổng không ít hơn theo sàn, gộp món cũ còn tươi khi rơi > 10%, > 1 MB thì nén mã). Một sàn lỗi không chặn sàn khác.
import {readFile} from 'node:fs/promises';
import {publishKvDeals, KV_PLATFORM, HIDDEN_AT} from './publish-live-deals-multi.mjs';
import {suaDau} from '../lib/sua-dau.mjs';
import {ganLoai} from '../lib/loai-hang.mjs';
import {sqlQuote} from './publish-snapshot-d1.mjs';
import {canBangKe} from '../lib/thu-tu-ke.mjs';
import {RUN_LICH_SU} from '../lib/lich-su-gia.mjs';
import {dungFlashSessions} from '../lib/phien-flash.mjs';
import {laTenRac} from '../lib/lam-sach-deal.mjs';
import {anhLazada} from '../lib/anh-lazada.mjs';
import {docGioDoc, ganGio} from '../lib/ghi-it-dong.mjs';

// 15/12 M1 (TĐH S27): Worker production đọc thẳng live_deals_multi nên món tên rác phải ẩn ở bảng, cùng cách máy kiểm nóng ẩn món hết hàng (không xóa dòng).
export async function anTenRac(query, rows, now = Date.now()) {
 const rac = rows.map(r => { try { const p = JSON.parse(r.payload); return laTenRac(p.name ?? p.title) ? p.id : null; } catch { return null; } }).filter(Boolean);
 for (const id of rac) await query("UPDATE live_deals_multi SET observed_at = ?, payload = json_set(payload, '$.hiddenReason', ?, '$.hiddenAt', ?, '$.hiddenBasis', ?) WHERE id = ?", [HIDDEN_AT, 'TEN_RAC', new Date(now).toISOString(), 'ten-mon', id]);
 return rac;
}

// 15/12 M1: đưa ảnh Lazada về máy chủ ảnh Worker nhận (lib/anh-lazada.mjs). Mỗi món sửa đúng một lần; giá và giờ quan sát giữ nguyên.
export async function suaAnhLazada(query, rows) {
 let sua = 0;
 for (const r of rows) {
  if (r.platform !== 'Lazada') continue;
  let p; try { p = JSON.parse(r.payload); } catch { continue; }
  const moi = anhLazada(p.image); if (!p.id || !p.image || moi === p.image) continue;
  await query("UPDATE live_deals_multi SET payload = json_set(payload, '$.image', ?) WHERE id = ? AND json_extract(payload, '$.image') = ?", [moi, p.id, p.image]);
  r.payload = JSON.stringify({...p, image: moi}); sua++;
 }
 return sua;
}

// 14/12 M1 (TĐH S4): khóa flash:shopee = phiên đang chạy + phiên kế. Hết phiên hoặc tệp cũ thì ghi rỗng, web không hiện giá flash quá hạn.
export const KHOA_FLASH = 'flash:shopee', TEP_FLASH = 'state/out/shopee-flash-deals.json';
export async function ghiFlash(query, flashSessions, now = Date.now()) {
 const at = new Date(now).toISOString();
 await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
  [KHOA_FLASH, JSON.stringify({generatedAt: at, flashSessions}), at, 'kv-deals-refresh', at]);
 return {phien: flashSessions.map(s => ({trang_thai: s.trang_thai, ends_at: s.ends_at, mon: s.items.length}))};
}

// 13/12 M1 (TĐH P0 giá gốc TikTok thật): sổ giá JayT tự ghi. Bộ ghi M2 (ghiLichSu trong vòng mây) chưa chạy lần nào vì vòng bị
// giữ ngân sách D1 bỏ bước ghi (HOURLY_ALLOWANCE): 0 dòng domain tiktok.com. Ghi ở đây, MỖI GIỜ một lần (lượt phút >= 45),
// đúng khuôn M2 (domain tiktok.com, product_id = đoạn cuối id, run_id 'm2-ls:') để readHistory/ganLichSu đọc được.
// Mỗi món đọc 1 dòng chỉ mục (dòng cuối); chỉ ghi khi giá đổi hoặc dòng cuối cũ hơn 20 giờ (biết món còn được thấy).
export const SAN_SO_GIA = new Set(['TikTok']), SO_GIA_NHIP_GIO = 20;
export function soGiaSql(rows, {observedAt, runId = RUN_LICH_SU + observedAt, heartbeatHours = SO_GIA_NHIP_GIO} = {}) {
 const cutoff = new Date(Date.parse(observedAt) - heartbeatHours * 3600e3).toISOString(), out = [], seen = new Set();
 for (const r of rows) {
  if (!SAN_SO_GIA.has(r.platform)) continue;
  let p; try { p = JSON.parse(r.payload); } catch { continue; }
  const gia = Number(p.priceVnd), pid = String(p.id || '').split(':').pop(), dom = String(p.domain || '');
  if (!(Number.isSafeInteger(gia) && gia > 0) || !pid || !dom || seen.has(dom + pid)) continue;
  seen.add(dom + pid);
  const rate = Number.isFinite(Number(p.discountRate)) && p.discountRate !== '' && p.discountRate != null ? Math.round(Number(p.discountRate)) : null;
  out.push(`INSERT INTO deal_history (domain, product_id, price_vnd, discount_rate, observed_at, run_id) SELECT ${sqlQuote(dom)}, ${sqlQuote(pid)}, ${gia}, ${rate === null ? 'NULL' : rate}, ${sqlQuote(observedAt)}, ${sqlQuote(runId)} WHERE NOT EXISTS (SELECT 1 FROM (SELECT price_vnd, observed_at FROM deal_history WHERE domain = ${sqlQuote(dom)} AND product_id = ${sqlQuote(pid)} ORDER BY id DESC LIMIT 1) last WHERE last.price_vnd = ${gia} AND last.observed_at > ${sqlQuote(cutoff)})`);
 }
 return out;
}
export async function ghiSoGia(query, rows, now = Date.now()) {
 const observedAt = new Date(now).toISOString(), cau = soGiaSql(rows, {observedAt});
 // d1Client nhận một câu mỗi lần gọi: gửi 8 câu song song.
 let ghi = 0, loi = 0, i = 0;
 const tho = async () => { while (i < cau.length) { const s = cau[i++]; try { const res = await query(s); ghi += Number(res?.meta?.changes ?? 0); } catch { loi++; } } };
 await Promise.all([...Array(8)].map(tho));
 return {mon: cau.length, ghi, loi};
}

export const FRESH_HOURS = 24;
// 12/12 M1 (TĐH): khóa ghi đều nên generated_at trông mới dù quan sát đã đứng 14 giờ (Lazada, TikTok 11/12). Đo theo observed_at thật.
export const MAX_OBSERVED_AGE_HOURS = 3;
export function sanCu(rows, now = Date.now(), maxHours = MAX_OBSERVED_AGE_HOURS) {
 const moi = Object.fromEntries(Object.keys(KV_PLATFORM).map(p => [p, null]));
 for (const r of rows) if (r.platform in moi && Date.parse(r.observed_at) <= now && (!moi[r.platform] || r.observed_at > moi[r.platform])) moi[r.platform] = r.observed_at;
 const cu = Object.entries(moi).filter(([, at]) => !at || now - Date.parse(at) > maxHours * 3600000).map(([san, at]) => ({san, moi_nhat: at, gio: at ? Math.round((now - Date.parse(at)) / 360000) / 10 : null}));
 return {moi, cu};
}
// 13/12 M1 (TĐH, cổng khách thấy: deal cũ nhất 12,1 giờ, trần 6 giờ): món quan sát quá TUOI_KHACH giờ thì bỏ khỏi khóa khách đọc,
// nhưng sàn còn dưới SAN_TOI_THIEU món tươi thì giữ món cũ mới nhất cho đủ (luật 22, 19g). Món chỉ rời khóa, vẫn ở live_deals_multi để vòng sau đọc lại.
export const TUOI_KHACH = 5; // khóa làm mới mỗi 30 phút: lọc ở 5 giờ để món cũ nhất luôn dưới 6 giờ giữa hai lượt
export function locTuoi(rows, now = Date.now(), gio = TUOI_KHACH, toiThieu = 100) {
 const cat = now - gio * 3600000, theo = new Map();
 for (const r of rows) { if (!theo.has(r.platform)) theo.set(r.platform, []); theo.get(r.platform).push(r); }
 const ra = [], bo = {};
 for (const [p, ds] of theo) {
  const moi = ds.filter(r => Date.parse(r.observed_at) >= cat), cu = ds.filter(r => Date.parse(r.observed_at) < cat).sort((a, b) => String(b.observed_at).localeCompare(String(a.observed_at)));
  const giu = cu.slice(0, Math.max(0, toiThieu - moi.length)); ra.push(...moi, ...giu); if (cu.length - giu.length) bo[p] = cu.length - giu.length;
 }
 return {rows: ra, bo};
}
export const SAN_TOI_THIEU = 100, SAN_GIU = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'];
// Món bù: còn hiện (không hiddenReason), mới nhất trước, tối đa `thieu` món.
export function buLaiCu(rows, thieu) {
 return (rows || []).filter(r => { try { return !JSON.parse(r.payload).hiddenReason; } catch { return false; } })
  .sort((a, b) => String(b.observed_at).localeCompare(String(a.observed_at))).slice(0, Math.max(0, thieu));
}
export async function refreshKvDeals(query, {now = Date.now(), flashDoc = null} = {}) {
 const flashSessions = dungFlashSessions(flashDoc, now);
 const since = new Date(now - FRESH_HOURS * 3600000).toISOString();
 const rows = (await query('SELECT rowid AS rowid, platform, payload, observed_at FROM live_deals_multi WHERE observed_at > ?', [since])).results || [];
 // 16/12 M1 (trần ghi D1): món đọc lại mà không đổi thì bảng không ghi lại; giờ đọc thật nằm ở jayt_kv 'gio-doc:*', ghép vào đây.
 const gioGhep = ganGio(rows, await docGioDoc(query), now);
 const visible = rows.filter(r => { try { return !JSON.parse(r.payload).hiddenReason; } catch { return false; } });
 let anRac = []; try { anRac = await anTenRac(query, visible, now); } catch (e) { console.log('::warning::AN_TEN_RAC_LOI ' + String(e?.message || e).slice(0, 120)); }
 if (anRac.length) { const bo = new Set(anRac), giu = r => !bo.has(JSON.parse(r.payload).id); visible.splice(0, visible.length, ...visible.filter(giu)); rows.splice(0, rows.length, ...rows.filter(r => { try { return giu(r); } catch { return true; } })); }
 let anhSua = 0; try { anhSua = await suaAnhLazada(query, visible); } catch (e) { console.log('::warning::SUA_ANH_LAZADA_LOI ' + String(e?.message || e).slice(0, 120)); }
 // 12/12 M1 (TĐH U3, luật 19g): bỏ giá quá 24 giờ nhưng mỗi sàn giữ tối thiểu SAN_TOI_THIEU món mới nhất. Sàn thiếu thì bù món
 // cũ hơn, mới nhất trước (đọc theo sàn, LIMIT đúng số thiếu). Trước đây sàn bị chặn quá 24 giờ là khóa về 0.
 // 13/12 M1 (TĐH: kệ deal production 0 món Lazada): Worker cắt 800 dòng theo rowid. Dùng lại chính các dòng vừa đọc, không đọc thêm.
 let thuTu = null;
 try {
  thuTu = await canBangKe(query, rows.map(r => { let p = {}; try { p = JSON.parse(r.payload); } catch {} return {id: p.id, platform: r.platform, rowid: r.rowid, observed_at: r.observed_at, giam: p.discountRate}; }).filter(r => r.id), {now});
 } catch (e) { thuTu = {loi: String(e?.message || e).slice(0, 160)}; }
 const dem = {};
 for (const r of visible) dem[r.platform] = (dem[r.platform] || 0) + 1;
 for (const platform of SAN_GIU) {
  const thieu = SAN_TOI_THIEU - (dem[platform] || 0);
  if (thieu <= 0) continue;
  const cu = (await query(`SELECT platform, payload, observed_at FROM live_deals_multi WHERE platform = ? AND observed_at <= ? ORDER BY observed_at DESC LIMIT ${thieu * 2}`, [platform, since])).results || [];
  visible.push(...buLaiCu(cu, thieu));
 }
 // 12/12 M1: món ghi từ trước còn tên rơi dấu thanh thì sửa ngay ở khóa khách đọc.
 /* 12/12 M1 (M6: Worker chuyển nguyên trường, kệ deals thiếu loai/nhan): gắn loại hàng + nhãn ngay ở bước ghi deals:<sàn>. */
  for (const r of visible) { const p = JSON.parse(r.payload), ten = suaDau(p.name), q = ganLoai({...p, name: ten}, {ghiDu: true}); if (ten !== p.name || q.loai !== p.loai || JSON.stringify(q.nhan) !== JSON.stringify(p.nhan)) r.payload = JSON.stringify(q); }
 const tuoi = locTuoi(visible, now, TUOI_KHACH, SAN_TOI_THIEU);
 visible.splice(0, visible.length, ...tuoi.rows);
 const out = await publishKvDeals(query, visible, new Date(now).toISOString(), new Set(), {tuoiGop: TUOI_KHACH, flash: flashSessions});
 let flash = null; try { flash = await ghiFlash(query, flashSessions, now); } catch (e) { flash = {loi: String(e?.message || e).slice(0, 160)}; }
 const byPlatform = {};
 for (const r of visible) byPlatform[r.platform] = (byPlatform[r.platform] || 0) + 1;
 let soGia = null;
 if (new Date(now).getUTCMinutes() >= 45 || process.env.JAYT_SO_GIA === '1') { try { soGia = await ghiSoGia(query, visible, now); } catch (e) { soGia = {loi: String(e?.message || e).slice(0, 160)}; } }
 return {rows: rows.length, gio_ghep: gioGhep, visible: visible.length, bo_qua_tuoi: tuoi.bo, so_gia: soGia, thu_tu_ke: thuTu, byPlatform, quanSat: sanCu(visible, now), flash, an_ten_rac: anRac, sua_anh_lazada: anhSua, kv: out};
}

async function d1() {
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 return d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
}

if (process.argv[1]?.endsWith('kv-deals-refresh.mjs')) {
 try {
  const flashDoc = await readFile(TEP_FLASH, 'utf8').then(JSON.parse).catch(e => { console.log('::warning::FLASH_TEP_LOI ' + String(e?.message || e).slice(0, 120)); return null; });
  const res = await refreshKvDeals(await d1(), {flashDoc});
  console.log('KV_DEALS_REFRESH ' + JSON.stringify(res));
  const bad = Object.entries(res.kv).filter(([, v]) => v.status !== 'WRITTEN' && v.status !== 'HELD');
  if (bad.length) console.log(`::warning::KV_DEALS_NOT_WRITTEN ${bad.map(([k, v]) => k + ':' + v.status).join(',')}`);
  // Khóa deals đã ghi xong; thứ tự kệ lỗi thì lượt phải đỏ, không nuốt (sàn bị cắt sẽ về 0 mà không ai biết).
  if (res.flash?.loi) { console.log('::error::FLASH_GHI_LOI ' + res.flash.loi); process.exitCode = 3; }
  if (res.thu_tu_ke?.loi) { console.log('::error::THU_TU_KE_LOI ' + res.thu_tu_ke.loi); process.exitCode = 3; }
  // Ghi xong mới báo: khách vẫn có dữ liệu, nhưng lượt phải đỏ khi nguồn một sàn đứng.
  if (res.quanSat.cu.length) { console.log('::error::QUAN_SAT_CU_HON_3_GIO ' + res.quanSat.cu.map(x => x.san + ':' + (x.gio === null ? 'khong con mon nao' : x.gio + ' gio (' + x.moi_nhat + ')')).join(', ')); process.exitCode = 3; }
 } catch (e) { console.error('kv-deals-refresh FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); }
}
