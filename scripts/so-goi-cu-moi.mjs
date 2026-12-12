// so-goi-cu-moi.mjs (12/12 M1, TĐH): giữ bản cũ của gói khách đọc và so cũ/mới theo 5 sàn sau mỗi lần vòng mây ghi.
//  --truoc <snapshot-before.json> --dem <dem-truoc.json>            : chạy TRƯỚC khi ghi. Đếm gói cũ + live_deals_multi, đặt tên artifact.
//  --truoc <...> --dem <...> --sau <snapshot-after.json> --out <..> : chạy SAU khi ghi. Bảng vào báo cáo lượt (GITHUB_STEP_SUMMARY).
// D1: mỗi lượt 2 câu COUNT nhỏ (khoảng 2.100 dòng/câu), không ghi. Lazada/TikTok khách thấy từ live_deals_multi nên phải đếm cả hai nguồn.
import {readFile, writeFile, appendFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {snapshotStats} from '../lib/snapshot-write-gate.mjs';

export const SAN = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'];
// Cột khách đọc: món sống trong 6 giờ (bản production) - cùng ngưỡng _worker.js của jayt-go-live-1.
export const LIVE_SQL = 'SELECT platform, COUNT(*) AS n FROM live_deals_multi WHERE observed_at > ? GROUP BY platform';
const key = name => SAN.find(s => s.toLowerCase() === String(name ?? '').toLowerCase().replace(/^tiktokshop$/, 'tiktok'));

export function demGoi(row) {
 const out = Object.fromEntries(SAN.map(s => [s, 0]));
 for (const [k, n] of Object.entries(snapshotStats(JSON.parse(row.payload)).deals)) { const s = key(k); if (s) out[s] += n; }
 return out;
}
export function demSong(rows) {
 const out = Object.fromEntries(SAN.map(s => [s, 0]));
 for (const r of rows || []) { const s = key(r.platform); if (s) out[s] += Number(r.n) || 0; }
 return out;
}
export const tenGoi = (generatedAt, runId) => 'goi-truoc-' + String(generatedAt || 'khong-ro').replace(/[^0-9A-Za-z]+/g, '-').replace(/-+$/, '') + '-' + String(runId || '0');

export function soSanh({truoc, sau}) {
 const dong = SAN.map(san => ({san, goi_cu: truoc.goi[san], goi_moi: sau.goi[san], song_cu: truoc.song?.[san] ?? null, song_moi: sau.song?.[san] ?? null}));
 return {schema: 'jayt-so-goi-v1', cu: truoc.generated_at, moi: sau.generated_at, da_thay: truoc.generated_at !== sau.generated_at, dong,
  kem_hon: dong.filter(d => d.goi_moi < d.goi_cu || (d.song_cu !== null && d.song_moi !== null && d.song_moi < d.song_cu)).map(d => d.san)};
}
export function bang(r) {
 const o = v => v === null ? 'không đọc được' : v;
 return ['### Gói khách đọc: bản cũ và bản mới', '', `Cũ: ${r.cu} · Mới: ${r.moi}${r.da_thay ? '' : ' (chưa thay: vẫn là gói cũ)'}`, '',
  '| Sàn | Gói cũ | Gói mới | Deal sống 6 giờ, trước | Deal sống 6 giờ, sau |', '|---|---|---|---|---|',
  ...r.dong.map(d => `| ${d.san} | ${d.goi_cu} | ${d.goi_moi} | ${o(d.song_cu)} | ${o(d.song_moi)} |`), '',
  r.kem_hon.length ? `Ít hơn bản cũ: ${r.kem_hon.join(', ')}` : 'Không sàn nào ít hơn bản cũ.', ''].join('\n');
}

async function docSong(nowMs) {
 try {
  const {d1Client} = await import('./price-feed-job.mjs');
  const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  return demSong((await query(LIVE_SQL, [new Date(nowMs - 6 * 3600000).toISOString()])).results);
 } catch { return null; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
 const json = async file => JSON.parse(await readFile(file, 'utf8'));
 if (!arg('--sau')) {
  const row = await json(arg('--truoc'));
  const truoc = {generated_at: row.generated_at, goi: demGoi(row), song: await docSong(Date.now())};
  await writeFile(arg('--dem'), JSON.stringify(truoc));
  const ten = tenGoi(row.generated_at, process.env.GITHUB_RUN_ID);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `ten=${ten}\n`);
  console.log('GOI_TRUOC ' + JSON.stringify({ten, ...truoc}));
 } else {
  const row = await json(arg('--sau'));
  const r = soSanh({truoc: await json(arg('--dem')), sau: {generated_at: row.generated_at, goi: demGoi(row), song: await docSong(Date.now())}});
  await mkdir(dirname(arg('--out')), {recursive: true});
  await writeFile(arg('--out'), JSON.stringify({...r, run_id: process.env.GITHUB_RUN_ID ?? null}, null, 1));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, bang(r));
  console.log('SO_GOI ' + JSON.stringify(r));
 }
}
