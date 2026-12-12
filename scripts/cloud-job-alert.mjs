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

// 12/12 TĐH: Worker production chỉ hiện deal <= 6 giờ; gói cũ hơn 6 giờ là Lazada/TikTok về 0 -> P0 dù job không hỏng.
export const SNAPSHOT_MAX_H = 6;
export function snapshotAlert(generatedAt, now = Date.now(), maxH = SNAPSHOT_MAX_H) {
 const t = Date.parse(generatedAt ?? '');
 if (!Number.isFinite(t)) return null;
 const ageH = Math.round((now - t) / 360000) / 10;
 return ageH > maxH ? {job: 'goi-production', ageH, generatedAt: new Date(t).toISOString()} : null;
}

export function alertBody(alerts, {runId = '', checkedAt = ''} = {}) {
 return ['P0 nguồn vòng mây (luật 19, chủ M1): job hỏng >= ' + ALERT_MIN + ' lượt liền hoặc gói production cũ hơn ' + SNAPSHOT_MAX_H + ' giờ.', '',
  ...alerts.map(a => a.job === 'goi-production' ? `- Gói production cũ ${a.ageH} giờ (lúc ${a.generatedAt}): Worker chỉ hiện deal <= 6 giờ, Lazada/TikTok sẽ về 0.`
   : `- ${a.job}: ${a.consecutiveFailures} lượt liền, trạng thái ${a.status}`), '',
  `Lượt ${runId}, status.json lúc ${checkedAt}. Xem state/cloud/results/<job>.json trong artifact (http_status, page). Không nới cổng never-worse.`].join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const file = process.argv[2] || 'state/cloud/status.json';
 let status = null;
 try { status = JSON.parse(await readFile(file, 'utf8')); } catch {}
 const alerts = status ? p0Alerts(status) : [];
 // Tuổi gói production: đọc 1 cột generated_at (1 dòng D1). Không đọc được thì không bịa, chỉ ghi snapshot_known=false.
 let generatedAt = process.env.SNAPSHOT_GENERATED_AT || null;
 if (!generatedAt && (process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN)) {
  try {
   const {d1Client} = await import('./price-feed-job.mjs');
   const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
   const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
   generatedAt = ((await query('SELECT generated_at FROM site_snapshot_current WHERE id = 1')).results || [])[0]?.generated_at ?? null;
  } catch { generatedAt = null; }
 }
 const snap = snapshotAlert(generatedAt);
 if (snap) alerts.push(snap);
 console.log('CLOUD_JOB_ALERT ' + JSON.stringify({file, found: Boolean(status), snapshot_generated_at: generatedAt, snapshot_known: Boolean(generatedAt), alerts}));
 if (process.env.GITHUB_OUTPUT) {
  const bodyFile = (process.env.RUNNER_TEMP || '.') + '/cloud-job-alert.md';
  if (alerts.length) await writeFile(bodyFile, alertBody(alerts, {runId: process.env.GITHUB_RUN_ID || '', checkedAt: status?.checked_at || ''}));
  await appendFile(process.env.GITHUB_OUTPUT, `alert=${alerts.length ? 'true' : 'false'}\nknown=${status || generatedAt ? 'true' : 'false'}\nbody_file=${bodyFile}\n`);
 }
}
