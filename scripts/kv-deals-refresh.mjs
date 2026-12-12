// 11/12 M1 (TĐH bổ sung 16:10, nhịp vòng mây): mỗi sàn tự ghi jayt_kv deals:<sàn> <= 60 phút, không chờ vòng 90 phút.
// Nguồn: live_deals_multi đúng như hiện tại — máy kiểm nóng deal-heat-recheck (:17, :47) đã đọc lại trang sàn, ẩn món hết hàng/tăng giá,
// sửa giá và ghi verifiedAt; vòng mây thêm món mới mỗi lượt. Job này chạy sau đó (:22, :52), dựng lại khóa từng sàn qua publishKvDeals
// (cổng không ít hơn theo sàn, gộp món cũ còn tươi khi rơi > 10%, > 1 MB thì nén mã). Một sàn lỗi không chặn sàn khác.
import {readFile} from 'node:fs/promises';
import {publishKvDeals, KV_PLATFORM} from './publish-live-deals-multi.mjs';
import {suaDau} from '../lib/sua-dau.mjs';
import {ganLoai} from '../lib/loai-hang.mjs';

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
export async function refreshKvDeals(query, {now = Date.now()} = {}) {
 const since = new Date(now - FRESH_HOURS * 3600000).toISOString();
 const rows = (await query('SELECT platform, payload, observed_at FROM live_deals_multi WHERE observed_at > ?', [since])).results || [];
 const visible = rows.filter(r => { try { return !JSON.parse(r.payload).hiddenReason; } catch { return false; } });
 // 12/12 M1 (TĐH U3, luật 19g): bỏ giá quá 24 giờ nhưng mỗi sàn giữ tối thiểu SAN_TOI_THIEU món mới nhất. Sàn thiếu thì bù món
 // cũ hơn, mới nhất trước (đọc theo sàn, LIMIT đúng số thiếu). Trước đây sàn bị chặn quá 24 giờ là khóa về 0.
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
  for (const r of visible) { const p = JSON.parse(r.payload), ten = suaDau(p.name), q = ganLoai({...p, name: ten}); if (ten !== p.name || q.loai !== p.loai || JSON.stringify(q.nhan) !== JSON.stringify(p.nhan)) r.payload = JSON.stringify(q); }
 const tuoi = locTuoi(visible, now, TUOI_KHACH, SAN_TOI_THIEU);
 visible.splice(0, visible.length, ...tuoi.rows);
 const out = await publishKvDeals(query, visible, new Date(now).toISOString(), new Set(), {tuoiGop: TUOI_KHACH});
 const byPlatform = {};
 for (const r of visible) byPlatform[r.platform] = (byPlatform[r.platform] || 0) + 1;
 return {rows: rows.length, visible: visible.length, bo_qua_tuoi: tuoi.bo, byPlatform, quanSat: sanCu(visible, now), kv: out};
}

async function d1() {
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 return d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
}

if (process.argv[1]?.endsWith('kv-deals-refresh.mjs')) {
 try {
  const res = await refreshKvDeals(await d1());
  console.log('KV_DEALS_REFRESH ' + JSON.stringify(res));
  const bad = Object.entries(res.kv).filter(([, v]) => v.status !== 'WRITTEN' && v.status !== 'HELD');
  if (bad.length) console.log(`::warning::KV_DEALS_NOT_WRITTEN ${bad.map(([k, v]) => k + ':' + v.status).join(',')}`);
  // Ghi xong mới báo: khách vẫn có dữ liệu, nhưng lượt phải đỏ khi nguồn một sàn đứng.
  if (res.quanSat.cu.length) { console.log('::error::QUAN_SAT_CU_HON_3_GIO ' + res.quanSat.cu.map(x => x.san + ':' + (x.gio === null ? 'khong con mon nao' : x.gio + ' gio (' + x.moi_nhat + ')')).join(', ')); process.exitCode = 3; }
 } catch (e) { console.error('kv-deals-refresh FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); }
}
