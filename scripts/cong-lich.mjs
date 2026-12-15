// 15/12 M2 (TĐH): GitHub bỏ lượt cron của workflow mới (radar-ma, radar-deal-soc: 0 lượt schedule; nhiều job giờ chỉ 1-2 lượt/3 giờ).
// Workflow được kích thêm bằng workflow_run (như kv-ma-refresh); cổng này quyết lượt có chạy thật không, để giữ đúng nhịp.
// Dùng: node scripts/cong-lich.mjs --workflow radar-ma.yml --job radar --gap 13 [--khung 0,9,12,15,18,21 --truoc 6 --sau 8]
// workflow_dispatch: luôn chạy. schedule + workflow_run (16/12: GitHub nhận lại cron sau commit, 3 lượt/7 phút): chạy khi lượt chạy thật gần nhất (job không bị bỏ) cách >= gap phút,
// hoặc đang trong cửa sổ quanh một khung giờ VN mà chưa có lượt nào chạy trong cửa sổ đó. Lỗi API -> chạy (an toàn).
import {appendFileSync} from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
export function trongCuaSo(now, khung, truoc, sau) {
 const vn = new Date(now + 7 * 3600e3);
 const phut = vn.getUTCHours() * 60 + vn.getUTCMinutes();
 for (const h of khung) {
  for (const goc of [h * 60, h * 60 + 1440]) {
   if (phut >= goc - truoc && phut <= goc + sau) return now - (phut - (goc - truoc)) * 60e3;
  }
 }
 return null;
}
export function quyet({now, event, lanCuoi, gap, cuaSo}) {
 if (event !== 'workflow_run' && event !== 'schedule') return {chay: true, ly_do: event};
 if (lanCuoi == null) return {chay: true, ly_do: 'chua_co_luot'};
 if (cuaSo != null && lanCuoi < cuaSo) return {chay: true, ly_do: 'khung_gio'};
 const cach = (now - lanCuoi) / 60e3;
 return cach >= gap ? {chay: true, ly_do: `cach_${Math.round(cach)}p`} : {chay: false, ly_do: `moi_${Math.round(cach)}p`};
}

// 15/12: lượt bị cổng bỏ cũng nằm trong danh sách -> đọc đủ 100 lượt, dừng khi đã cũ hơn gap (trước chỉ 12 lượt -> tưởng chưa chạy, deal-soc chạy 28 phút/lượt).
export async function lanChayCuoi({repo, wf, job, runId, token, gap = 60, now = Date.now(), fetch = globalThis.fetch}) {
 const h = {authorization: `Bearer ${token}`, accept: 'application/vnd.github+json'};
 const r = await (await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/runs?per_page=100`, {headers: h})).json();
 if (!Array.isArray(r.workflow_runs)) throw new Error('API_RUNS');
 for (const run of r.workflow_runs || []) {
  if (String(run.id) === String(runId)) continue;
  if (now - Date.parse(run.created_at) > (gap + 15) * 60e3) return Date.parse(run.created_at);
  if (run.event === 'workflow_dispatch') return Date.parse(run.run_started_at || run.created_at);
  const j = await (await fetch(`https://api.github.com/repos/${repo}/actions/runs/${run.id}/jobs`, {headers: h})).json();
  const k = (j.jobs || []).find(x => x.name === job);
  if (k && k.conclusion !== 'skipped' && k.started_at) return Date.parse(k.started_at);
 }
 return null;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
 const now = Date.now(), event = process.env.GITHUB_EVENT_NAME || 'workflow_dispatch';
 let lanCuoi = null, loi = null;
 if (event === 'workflow_run' || event === 'schedule') {
  try { lanCuoi = await lanChayCuoi({repo: process.env.GITHUB_REPOSITORY, wf: arg('workflow'), job: arg('job', 'radar'), runId: process.env.GITHUB_RUN_ID, token: process.env.GH_TOKEN, gap: +arg('gap', 13), now}); }
  catch (e) { loi = String(e?.message || e).slice(0, 120); }
 }
 const khung = arg('khung', '') ? arg('khung').split(',').map(Number) : [];
 const cuaSo = khung.length ? trongCuaSo(now, khung, +arg('truoc', 6), +arg('sau', 8)) : null;
 const q = loi ? {chay: true, ly_do: 'loi_api'} : quyet({now, event, lanCuoi, gap: +arg('gap', 13), cuaSo});
 console.log('CONG_LICH', JSON.stringify({event, ...q, lan_cuoi: lanCuoi && new Date(lanCuoi).toISOString(), loi}));
 if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `chay=${q.chay}\n`);
}
