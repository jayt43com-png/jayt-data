// 13/12 M1: lịch quét Lazada chạy mỗi giờ nhưng chỉ quét khi lượt đọc được gần nhất đã quá 100 phút. Lượt bị Lazada treo (hết giờ) thì giờ sau
// thử lại, thay vì chờ 2 giờ; ngày thường vẫn khoảng 12 lượt. Lượt trước đỏ (captcha) hoặc không biết kết quả lượt trước
// thì giữ nhịp cũ 2 giờ (chỉ giờ chẵn), không thử dồn.
import {appendFile, readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
// 15/12 M1 (TĐH): GitHub bỏ bớt cron nên thực tế ~1,7 giờ mới có một lượt; Lazada treo một lượt là quan sát quá 3 giờ.
// Nay cron 2 lần mỗi giờ, nghỉ 75 phút sau lượt đọc được. Lượt đỏ (captcha) vẫn nghỉ đủ 2 giờ tính từ chính lượt đỏ đó, kể cả khi giữa chừng có lượt bỏ qua màu xanh.
export const NGHI_PHUT = 75, NGHI_CAPTCHA_PHUT = 120;
export const lucDoGanNhat = (runs) => (runs || []).filter((r) => r?.conclusion === 'failure').map((r) => Date.parse(r.created_at)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0);
export function canQuet(catalog, now = Date.now(), {phut = NGHI_PHUT, luotTruoc = 'success', lucDo = 0} = {}) {
  const moi = (catalog?.records || []).map((r) => Date.parse(r.observed_at)).filter((t) => Number.isFinite(t) && t <= now).reduce((a, b) => Math.max(a, b), 0);
  const gioChan = new Date(now).getUTCHours() % 2 === 0;
  return {can: (!moi || now - moi > phut * 60000) && (luotTruoc === 'success' || gioChan) && !(lucDo && now - lucDo < NGHI_CAPTCHA_PHUT * 60000), luot_truoc: luotTruoc, moi_nhat: moi ? new Date(moi).toISOString() : null};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let c = null; try { c = JSON.parse(await readFile('state/inbox/lazada/lazada-catalog-cloud.json', 'utf8')); } catch {}
  let luotTruoc = 'khong-ro', lucDo = 0;
  try {
    const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/lazada-catalog-cloud.yml/runs?status=completed&per_page=10`, {headers: {Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json'}, signal: AbortSignal.timeout(15000)});
    if (r.ok) { const runs = (await r.json()).workflow_runs || []; luotTruoc = runs[0]?.conclusion || 'khong-ro'; lucDo = lucDoGanNhat(runs); }
  } catch {}
  const r = canQuet(c, Date.now(), {luotTruoc, lucDo}); if (process.env.EP_QUET === '1') r.can = true;
  console.log('LAZADA_CAN_QUET ' + JSON.stringify(r));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'can=' + r.can + '\n');
}
