// 13/12 M1: lịch quét Lazada chạy mỗi giờ nhưng chỉ quét khi lượt đọc được gần nhất đã quá 100 phút. Lượt bị Lazada treo (hết giờ) thì giờ sau
// thử lại, thay vì chờ 2 giờ; ngày thường vẫn khoảng 12 lượt. Lượt trước đỏ (captcha) hoặc không biết kết quả lượt trước
// thì giữ nhịp cũ 2 giờ (chỉ giờ chẵn), không thử dồn.
import {appendFile, readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export const NGHI_PHUT = 100;
export function canQuet(catalog, now = Date.now(), {phut = NGHI_PHUT, luotTruoc = 'success'} = {}) {
  const moi = (catalog?.records || []).map((r) => Date.parse(r.observed_at)).filter((t) => Number.isFinite(t) && t <= now).reduce((a, b) => Math.max(a, b), 0);
  const gioChan = new Date(now).getUTCHours() % 2 === 0;
  return {can: (!moi || now - moi > phut * 60000) && (luotTruoc === 'success' || gioChan), luot_truoc: luotTruoc, moi_nhat: moi ? new Date(moi).toISOString() : null};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let c = null; try { c = JSON.parse(await readFile('state/inbox/lazada/lazada-catalog-cloud.json', 'utf8')); } catch {}
  let luotTruoc = 'khong-ro';
  try {
    const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/lazada-catalog-cloud.yml/runs?status=completed&per_page=1`, {headers: {Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json'}, signal: AbortSignal.timeout(15000)});
    if (r.ok) luotTruoc = (await r.json()).workflow_runs?.[0]?.conclusion || 'khong-ro';
  } catch {}
  const r = canQuet(c, Date.now(), {luotTruoc}); if (process.env.EP_QUET === '1') r.can = true;
  console.log('LAZADA_CAN_QUET ' + JSON.stringify(r));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'can=' + r.can + '\n');
}
