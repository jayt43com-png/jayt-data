// ma-kv-age.mjs (11/12 M2): chặn theo tuổi cho kv-ma-refresh khi được gọi bằng workflow_run (sự kiện dày ~10 phút).
// Đọc 1 dòng: lần ghi gần nhất của ma:* trong jayt_kv. Trẻ hơn --min-minutes (mặc định 25) thì in skip=true.
// Lỗi đọc D1 -> skip=false (chạy làm mới, an toàn hơn bỏ lượt). Không in khóa.
import {readFile, appendFile} from 'node:fs/promises';

export function decideSkip(lastIso, now, minMinutes = 25) {
 const t = Date.parse(lastIso || '');
 if (!Number.isFinite(t)) return {skip: false, age_min: null};
 const age = (now - t) / 60000;
 return {skip: age < minMinutes, age_min: Math.round(age * 10) / 10};
}

// 16/12 M2 (TĐH): xét tuổi TỪNG khóa. Trước đây lấy lần ghi mới nhất của cả 5 khóa; radar-ma ghi ma:shopee mỗi 15 phút nên 4 khóa kia bị bỏ đói.
// Chỉ xét 4 khóa job này ghi (ma:shopee do coupon-shopee-hourly + radar-ma). Bỏ lượt khi job vừa kiểm xong (khóa nhịp) hoặc cả 4 khóa đều còn mới.
export const KHOA = ['ma:lazada', 'ma:tiktok', 'ma:tiki', 'ma:cellphones'], NHIP = 'nhip:kv-ma-refresh';
export function xetTungKhoa(rows, now, minMinutes = 25) {
 const m = new Map((rows || []).map(r => [r.key, r.updated_at])), tuoi = {};
 for (const k of [...KHOA, NHIP]) tuoi[k] = decideSkip(m.get(k), now, minMinutes).age_min;
 const moi = k => tuoi[k] !== null && tuoi[k] < minMinutes;
 return {skip: moi(NHIP) || KHOA.every(moi), tuoi, khoa_cu: KHOA.filter(k => !moi(k))};
}

if (process.argv[1] && process.argv[1].endsWith('ma-kv-age.mjs')) {
 const i = process.argv.indexOf('--min-minutes');
 const min = i > 0 ? Number(process.argv[i + 1]) : 25;
 let rows = [];
 try {
  const {d1Client} = await import('./price-feed-job.mjs');
  const config = await readFile('wrangler.toml', 'utf8');
  const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  // 12/12 M2 (TĐH ngân sách D1): LIKE 'ma:%' quét cả bảng (~920 dòng/lần, ~64 lần/3 giờ do workflow_run). Đọc thẳng theo khóa = 5 dòng.
  rows = (await query(`SELECT key, updated_at FROM jayt_kv WHERE key IN (${[...KHOA, NHIP].map(() => '?').join(',')})`, [...KHOA, NHIP])).results || [];
 } catch (e) { console.log('MA_KV_AGE read error ' + String(e?.message || e).slice(0, 100)); }
 const d = xetTungKhoa(rows, Date.now(), min);
 console.log('MA_KV_AGE ' + JSON.stringify({...d, min_minutes: min}));
 if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `skip=${d.skip}\n`);
}
