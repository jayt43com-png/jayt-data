// cloud-job-alert.mjs (12/12 M1, TĐH luật 19): coupon-shopee của vòng mây hỏng 3 lượt liền (502) mà không ai được báo.
// Đọc state/cloud/status.json (lib/cloud-job-runtime.mjs ghi consecutiveFailures); job P0 hỏng >= 2 lượt liền -> P0 (Issue nhãn nguon-p0).
// Chỉ đọc tệp, không gọi mạng. Usage: node scripts/cloud-job-alert.mjs [status.json]  -> dòng CLOUD_JOB_ALERT + GITHUB_OUTPUT alert/body_file.
import {readFile, writeFile, appendFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

export const P0_JOBS = Object.freeze(['coupon-shopee', 'coupon-snapshot', 'deal-selector']);
export const ALERT_MIN = 2;

export function p0Alerts(status, {jobs = P0_JOBS, min = ALERT_MIN} = {}) {
 const out = [];
 for (const job of jobs) {
  const j = status?.jobs?.[job];
  const n = Number(j?.consecutiveFailures);
  if (Number.isFinite(n) && n >= min) out.push({job, consecutiveFailures: n, status: j.status ?? null});
 }
 return out;
}

export function alertBody(alerts, {runId = '', checkedAt = ''} = {}) {
 return ['P0 nguồn vòng mây: job hỏng >= ' + ALERT_MIN + ' lượt liền (luật 19, chủ M1).', '',
  ...alerts.map(a => `- ${a.job}: ${a.consecutiveFailures} lượt liền, trạng thái ${a.status}`), '',
  `Lượt ${runId}, status.json lúc ${checkedAt}. Xem state/cloud/results/<job>.json trong artifact (http_status, page). Không nới cổng never-worse.`].join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const file = process.argv[2] || 'state/cloud/status.json';
 let status = null;
 try { status = JSON.parse(await readFile(file, 'utf8')); } catch {}
 const alerts = status ? p0Alerts(status) : [];
 console.log('CLOUD_JOB_ALERT ' + JSON.stringify({file, found: Boolean(status), alerts}));
 if (process.env.GITHUB_OUTPUT) {
  const bodyFile = (process.env.RUNNER_TEMP || '.') + '/cloud-job-alert.md';
  if (alerts.length) await writeFile(bodyFile, alertBody(alerts, {runId: process.env.GITHUB_RUN_ID || '', checkedAt: status?.checked_at || ''}));
  await appendFile(process.env.GITHUB_OUTPUT, `alert=${alerts.length ? 'true' : 'false'}\nknown=${status ? 'true' : 'false'}\nbody_file=${bodyFile}\n`);
 }
}
