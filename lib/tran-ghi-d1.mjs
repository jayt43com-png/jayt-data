// lib/tran-ghi-d1.mjs (16/12 M2, TĐH): trần GHI D1. Gói miễn phí cho 100.000 dòng ghi/ngày UTC cho cả tài khoản;
// 15/12 hết từ khoảng 16Z nên mọi lượt ghi lỗi 400/7500 tới 00Z. Cổng đọc (d1-budget-guard, cong-d1-phu) trước đây chỉ xem rowsRead.
//  - mọi job: dừng ở 90.000 dòng/ngày
//  - dữ liệu khách thấy (ma:, deals:, gói): được ghi tới 97.000
//  - vượt trần giờ 3.500 x (h + 1) + 6.000: hoãn lần lượt theo HOAN, mỗi BAC dòng vượt thêm một job
export const TRAN_NGAY = 90000, TRAN_KHACH = 97000, GIO = 3500, DU = 6000, BAC = 1500;
// at-full-scan đứng cuối theo lệnh TĐH; hiện nó chỉ ghi nhánh at-scan, không ghi D1.
export const HOAN = ['anh-cat', 'pdp-enrich', 'flash-multi', 'at-full-scan'];
// 17/12 TĐH gấp: job ghi D1 của M2 giữ ở 95.000 (chừa 5.000 dòng cho job khác tới 00Z = 07:00 VN, sổ ngày tự đặt lại).
export const TRAN_M2 = 95000, M2_KHACH = new Set(['radar-ma', 'kv-ma-refresh', 'coupon-shopee-hourly']);
export const KHACH = new Set(['radar-ma', 'kv-ma-refresh', 'coupon-shopee-hourly', 'kv-deals-refresh', 'cau-noi-lazada-tiktok', 'radar-deal-soc', 'vong-du-lieu-cloud']);

export const tranGio = h => GIO * (h + 1) + DU;
// Tên workflow GỌI (GITHUB_WORKFLOW_REF vẫn là workflow gọi khi chạy trong workflow dùng lại).
export const tenJob = (env = process.env) => String(env.GITHUB_WORKFLOW_REF || '').match(/\.github\/workflows\/([\w.-]+)\.ya?ml@/)?.[1] || '';

export function quyetGhi({rows, job = '', gio = new Date().getUTCHours()} = {}) {
  if (rows === null || rows === undefined || !Number.isFinite(rows) || rows < 0) return {ghi: null, ly: 'KHONG_DOC_DUOC_SO_GHI', rows: null, job};
  if (KHACH.has(job)) { const tran = M2_KHACH.has(job) ? TRAN_M2 : TRAN_KHACH; return rows >= tran ? {ghi: false, ly: 'HET_TRAN_GHI_KHACH', rows, tran, job} : {ghi: true, ly: 'OK', rows, tran, job}; }
  if (rows >= TRAN_NGAY) return {ghi: false, ly: 'HET_TRAN_GHI_NGAY', rows, tran: TRAN_NGAY, job};
  const i = HOAN.indexOf(job);
  if (i >= 0) {
    const tran = Math.min(TRAN_NGAY, tranGio(gio) + i * BAC);
    if (rows > tran) return {ghi: false, ly: 'VUOT_TRAN_GHI_GIO', rows, tran, gio, job};
    return {ghi: true, ly: 'OK', rows, tran, job};
  }
  return {ghi: true, ly: 'OK', rows, tran: TRAN_NGAY, job};
}

export function cauGhi(d) {
  if (d.ghi === true) return null;
  const ai = d.job || 'job này';
  if (d.ghi === null) return `Không đọc được số dòng D1 đã ghi hôm nay (${ai})`;
  const ly = {HET_TRAN_GHI_KHACH: 'hết trần ghi ngày của dữ liệu khách thấy', HET_TRAN_GHI_NGAY: 'hết trần ghi ngày', VUOT_TRAN_GHI_GIO: `vượt trần ghi tới ${d.gio} giờ UTC`}[d.ly];
  return `HOÃN GHI ${ai}: ${ly} (D1 hôm nay đã ghi ${d.rows}/${d.tran} dòng); lượt sau tự thử lại`;
}

// Số dòng D1 đã GHI trong ngày UTC, cả tài khoản. Không đọc được -> null.
export async function docSoGhi({fetchImpl = fetch, token, accountId, now = new Date()}) {
  if (!token || !accountId) return null;
  const day = new Date(now).toISOString().slice(0, 10);
  try {
    const r = await fetchImpl('https://api.cloudflare.com/client/v4/graphql', {method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({query: 'query($a:String!,$s:Date!,$e:Date!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:200,filter:{date_geq:$s,date_leq:$e}){sum{rowsWritten}}}}}', variables: {a: accountId, s: day, e: day}})});
    if (!r.ok) return null;
    const g = (await r.json())?.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
    return Array.isArray(g) ? g.reduce((s, x) => s + Number(x?.sum?.rowsWritten ?? 0), 0) : null;
  } catch { return null; }
}

// Dùng ngay trong script ghi. Trả về quyết định; hoãn hoặc không đọc được đều in ::warning và ghi tóm tắt lượt chạy.
export async function xetGhi({env = process.env, job = tenJob(env), token = env.CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN_V3, accountId = env.CLOUDFLARE_ACCOUNT_ID, fetchImpl = fetch, now = new Date(), write = t => console.log(t)} = {}) {
  const d = quyetGhi({rows: await docSoGhi({fetchImpl, token, accountId, now}), job, gio: new Date(now).getUTCHours()});
  write('CONG_GHI_D1 ' + JSON.stringify(d));
  const c = cauGhi(d);
  if (c) {
    write('::warning title=Trần ghi D1::' + c);
    if (env.GITHUB_STEP_SUMMARY) await (await import('node:fs/promises')).appendFile(env.GITHUB_STEP_SUMMARY, c + '\n');
  }
  return d;
}
