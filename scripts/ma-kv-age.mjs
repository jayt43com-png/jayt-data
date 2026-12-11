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

if (process.argv[1] && process.argv[1].endsWith('ma-kv-age.mjs')) {
 const i = process.argv.indexOf('--min-minutes');
 const min = i > 0 ? Number(process.argv[i + 1]) : 25;
 let last = null;
 try {
  const {d1Client} = await import('./price-feed-job.mjs');
  const config = await readFile('wrangler.toml', 'utf8');
  const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  // 12/12 M2 (TĐH ngân sách D1): LIKE 'ma:%' quét cả bảng (~920 dòng/lần, ~64 lần/3 giờ do workflow_run). Đọc thẳng 5 khóa chính = 5 dòng.
  last = ((await query("SELECT MAX(updated_at) AS u FROM jayt_kv WHERE key IN ('ma:shopee', 'ma:lazada', 'ma:tiktok', 'ma:tiki', 'ma:cellphones')")).results || [])[0]?.u ?? null;
 } catch (e) { console.log('MA_KV_AGE read error ' + String(e?.message || e).slice(0, 100)); }
 const d = decideSkip(last, Date.now(), min);
 console.log('MA_KV_AGE ' + JSON.stringify({last, ...d, min_minutes: min}));
 if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `skip=${d.skip}\n`);
}
