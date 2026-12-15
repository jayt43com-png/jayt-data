import {appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {readRowsToday} from './d1-budget-guard.mjs';
import {tenJob, xetGhi} from '../lib/tran-ghi-d1.mjs';

// 16/12 M2 (TĐH): job phụ có ghi D1 còn phải qua trần ghi. Các job dưới đây chỉ đọc/đo nên hết trần ghi vẫn chạy (bộ dò khách thấy không được tắt).
export const CHI_DOC = new Set(['khach-thay', 'cps-link-health', 'copy-metrics-weekly', 'do-ban-thu-tram-xa', 'deal-floor-check']);

// 13/12 M2 (TĐH): trần 5 triệu dòng D1/ngày chặn thật (09/12 đọc 7,85 triệu, D1 ngừng từ 10Z tới hết ngày).
// Job phụ (đo, quét, không ghi dữ liệu cho khách) nghỉ khi cả tài khoản đã đọc >= 4,5 triệu dòng trong ngày UTC, để phần còn lại cho khách.
// Không đọc được số: vẫn chạy kèm cảnh báo, để một lần API thống kê lỗi không làm tắt hết bộ dò.
export const TRAN_JOB_PHU = 4500000;
// 13/12 TĐH: dự báo 5,2–5,5 triệu nên mức chung hạ còn 4,0 triệu chỉ trong ngày UTC ghi ở đây; 00:00Z ngày sau tự về 4,5 triệu, không ai phải nhớ bật lại.
export const HA_TAM = {'2026-12-13': 4000000};
export const tranChung = (now = new Date()) => HA_TAM[new Date(now).toISOString().slice(0, 10)] ?? TRAN_JOB_PHU;
// Ngưỡng riêng (D1_TRAN_PHU) phải dưới 4,5 triệu; giá trị sai hoặc cao hơn thì dùng mức chung của ngày.
export const docTran = (v, now = new Date()) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n < TRAN_JOB_PHU ? n : tranChung(now); };

export function quyetDinh(rows, tran = TRAN_JOB_PHU) {
 if (!Number.isFinite(rows) || rows < 0) return {chay: true, rows: null, tran, cau: '::warning::cong D1 job phu: khong doc duoc so dong D1 hom nay, van chay'};
 if (rows >= tran) return {chay: false, rows, tran, cau: `::notice::bo qua: ngan sach D1 (hom nay ${rows}/${tran} dong)`};
 return {chay: true, rows, tran, cau: `chay: D1 hom nay ${rows}/${tran} dong`};
}

export async function chayCong({env = process.env, fetchImpl = fetch, now = new Date(), write = text => console.log(text)} = {}) {
 const rows = await readRowsToday({fetchImpl, token: env.CLOUDFLARE_API_TOKEN, accountId: env.CLOUDFLARE_ACCOUNT_ID, now});
 const d = quyetDinh(rows === null ? NaN : rows, docTran(env.D1_TRAN_PHU, now));
 const job = tenJob(env);
 if (d.chay && !CHI_DOC.has(job)) {
  const g = await xetGhi({env, job, token: env.CLOUDFLARE_API_TOKEN, fetchImpl, now, write}); // không đọc được: vẫn chạy kèm cảnh báo, như phần đọc
  if (g.ghi === false) { d.chay = false; d.cau = `::notice::bo qua: tran ghi D1 (${g.ly}, hom nay da ghi ${g.rows}/${g.tran} dong)`; }
 }
 write('CONG_D1_PHU ' + JSON.stringify({chay: d.chay, rows_today: d.rows, tran: d.tran}));
 write(d.cau);
 if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, d.cau.replace(/^::\w+::/, '') + '\n');
 if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `chay=${d.chay}\n`);
 return d;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await chayCong();