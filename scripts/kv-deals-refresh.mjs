// 11/12 M1 (TĐH bổ sung 16:10, nhịp vòng mây): mỗi sàn tự ghi jayt_kv deals:<sàn> <= 60 phút, không chờ vòng 90 phút.
// Nguồn: live_deals_multi đúng như hiện tại — máy kiểm nóng deal-heat-recheck (:17, :47) đã đọc lại trang sàn, ẩn món hết hàng/tăng giá,
// sửa giá và ghi verifiedAt; vòng mây thêm món mới mỗi lượt. Job này chạy sau đó (:22, :52), dựng lại khóa từng sàn qua publishKvDeals
// (cổng không ít hơn theo sàn, gộp món cũ còn tươi khi rơi > 10%, > 1 MB thì nén mã). Một sàn lỗi không chặn sàn khác.
import {readFile} from 'node:fs/promises';
import {publishKvDeals} from './publish-live-deals-multi.mjs';

export const FRESH_HOURS = 24;
export async function refreshKvDeals(query, {now = Date.now()} = {}) {
 const since = new Date(now - FRESH_HOURS * 3600000).toISOString();
 const rows = (await query('SELECT platform, payload, observed_at FROM live_deals_multi WHERE observed_at > ?', [since])).results || [];
 const visible = rows.filter(r => { try { return !JSON.parse(r.payload).hiddenReason; } catch { return false; } });
 const out = await publishKvDeals(query, visible, new Date(now).toISOString());
 const byPlatform = {};
 for (const r of visible) byPlatform[r.platform] = (byPlatform[r.platform] || 0) + 1;
 return {rows: rows.length, visible: visible.length, byPlatform, kv: out};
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
 } catch (e) { console.error('kv-deals-refresh FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); }
}
