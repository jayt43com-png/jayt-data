import {appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// FABLE_E #1/#2 (web runs by itself while the desk machine is off, on FREE tools): the first step of a live cloud feed run decides if the run may touch D1 at all.
// Free D1 plan = 5,000,000 rows read per UTC day for the WHOLE account (storefront included). Feed + pipeline budget = 3,000,000/day; the rest belongs to visitors.
//   run_live=true  only when ALL hold: kill switch ON (JAYT_CLOUD_FEED_ENABLED='true'), today's rows are KNOWN, rows_today + estimate <= budget,
//                  and the run is not borrowing from the visitors' share (hour-by-hour allowance, see allowedByHour).
//   run_live=false in every other case, including "cannot read the figure": no data = no D1 spend. The job then skips cleanly (exit 0) and says why.
// Pure decision + injected fetch so it is tested offline. Never prints a token.
export const DEFAULTS = Object.freeze({budget: 3000000, estimate: 120000, enabled: 'true'});

// Spread the budget over the day so the morning cannot eat it all: at UTC hour h (0-23) the run may use up to budget * (h + 1) / 24 + one run of slack.
export function allowedByHour(budget, hourUtc, estimate) { return Math.floor(budget * (hourUtc + 1) / 24) + estimate; }

// 11/12 M1 (TĐH P0): luật "deal <= 3 giờ" đứng trên phần rải theo giờ. Khi gói khách thấy (site_snapshot_current) đã cũ >= staleHours
// thì được chạy dù vượt phần rải theo giờ, NHƯNG trần ngày (budget) giữ nguyên, không nới. staleHours chỉ đặt ở vòng mây (STALE_OVERRIDE_HOURS).
export function decideBudget({enabled, rowsToday, budget = DEFAULTS.budget, estimate = DEFAULTS.estimate, hourUtc = new Date().getUTCHours(), snapshotAgeHours = null, staleHours = 0} = {}) {
 if (enabled !== 'true') return {run_live: false, reason: 'KILL_SWITCH_OFF', detail: 'JAYT_CLOUD_FEED_ENABLED is not "true"'};
 if (!Number.isFinite(rowsToday) || rowsToday < 0) return {run_live: false, reason: 'ROWS_UNKNOWN', detail: 'could not read today\'s D1 rows read; no figure = no D1 spend'};
 if (rowsToday + estimate > budget) return {run_live: false, reason: 'DAILY_BUDGET', detail: `rows_today ${rowsToday} + estimate ${estimate} > budget ${budget}`};
 const allowed = allowedByHour(budget, hourUtc, estimate);
 if (rowsToday > allowed && staleHours > 0 && Number.isFinite(snapshotAgeHours) && snapshotAgeHours >= staleHours) return {run_live: true, reason: 'STALE_SNAPSHOT', detail: `snapshot ${snapshotAgeHours.toFixed(1)}h >= ${staleHours}h; rows_today ${rowsToday} + estimate ${estimate} <= budget ${budget} (allowance ${allowed} vượt, trần ngày giữ)`};
 if (rowsToday > allowed) return {run_live: false, reason: 'HOURLY_ALLOWANCE', detail: `rows_today ${rowsToday} > allowance ${allowed} at UTC hour ${hourUtc}`};
 return {run_live: true, reason: 'OK', detail: `rows_today ${rowsToday} + estimate ${estimate} <= budget ${budget}`};
}

// Same query as qa\d1-rows-today.ps1 (UTC day, account wide). Returns a number or null.
export async function readRowsToday(args) { return (await readUsageToday(args))?.read ?? null; }

// 12/12 M1 (TĐH (c)): gói miễn phí D1 = 100.000 dòng GHI/ngày; vượt là D1 từ chối ghi, dữ liệu dừng.
// >= writeCap: chế độ 'core' (giữ ghi deal khách thấy + mã: gói, live_deals_multi, d1-enrich; hoãn ghi phụ deal_feed/observe-prices);
// >= writeStop: dừng ghi hẳn (DAILY_WRITES) để chừa chỗ cho Worker/mã. Không đọc được số ghi -> 'full' như cũ (không chặn vì thiếu số).
export const WRITE_DEFAULTS = Object.freeze({writeCap: 85000, writeStop: 97000});
export function decideWrites({writesToday, writeCap = WRITE_DEFAULTS.writeCap, writeStop = WRITE_DEFAULTS.writeStop} = {}) {
 if (!Number.isFinite(writesToday)) return {write_mode: 'full', write_detail: 'writes unknown'};
 if (writesToday >= writeStop) return {write_mode: 'stop', write_detail: `writes_today ${writesToday} >= stop ${writeStop}`};
 if (writesToday >= writeCap) return {write_mode: 'core', write_detail: `writes_today ${writesToday} >= cap ${writeCap}: giu ghi deal + ma, hoan ghi phu`};
 return {write_mode: 'full', write_detail: `writes_today ${writesToday} < cap ${writeCap}`};
}

export async function readUsageToday({fetchImpl = fetch, token, accountId, now = new Date()}) {
 if (!token || !accountId) return null;
 const day = now.toISOString().slice(0, 10);
 try {
  const response = await fetchImpl('https://api.cloudflare.com/client/v4/graphql', {
   method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
   body: JSON.stringify({query: 'query($a:String!,$s:Date!,$e:Date!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:200,filter:{date_geq:$s,date_leq:$e}){sum{rowsRead rowsWritten}}}}}', variables: {a: accountId, s: day, e: day}})
  });
  if (!response.ok) return null;
  const groups = (await response.json())?.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
  if (!Array.isArray(groups)) return null;
  const read = groups.reduce((sum, group) => sum + Number(group?.sum?.rowsRead ?? 0), 0);
  const known = groups.length > 0 && groups.every(g => Number.isFinite(Number(g?.sum?.rowsWritten)) && g?.sum?.rowsWritten != null);
  return {read, written: known ? groups.reduce((sum, group) => sum + Number(group.sum.rowsWritten), 0) : null};
 } catch { return null; }
}

// Tuổi gói khách thấy: 1 dòng D1 (id = 1). Không đọc được -> null (không mở ngoại lệ).
async function readSnapshotAgeHours(env, now) {
 try {
  const {readFile} = await import('node:fs/promises');
  const {d1Client} = await import('./price-feed-job.mjs');
  const config = await readFile('wrangler.toml', 'utf8');
  const query = d1Client({...env, CLOUDFLARE_DATABASE_ID: config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1], CLOUDFLARE_API_TOKEN_V3: env.CLOUDFLARE_API_TOKEN_V3 || env.CLOUDFLARE_API_TOKEN});
  const at = Date.parse((await query('SELECT generated_at FROM site_snapshot_current WHERE id = 1', [])).results?.[0]?.generated_at);
  return Number.isFinite(at) ? (now.getTime() - at) / 3600000 : null;
 } catch { return null; }
}

export async function runGuard({env = process.env, fetchImpl = fetch, now = new Date(), write = text => process.stdout.write(text + '\n')} = {}) {
 const budget = Number(env.D1_DAILY_BUDGET) > 0 ? Number(env.D1_DAILY_BUDGET) : DEFAULTS.budget;
 const estimate = Number(env.D1_RUN_ESTIMATE) > 0 ? Number(env.D1_RUN_ESTIMATE) : DEFAULTS.estimate;
 const enabled = env.JAYT_CLOUD_FEED_ENABLED ?? '';
 const usage = enabled === 'true' ? await readUsageToday({fetchImpl, token: env.CLOUDFLARE_API_TOKEN, accountId: env.CLOUDFLARE_ACCOUNT_ID, now}) : null;
 const rowsToday = usage?.read ?? null, writesToday = usage?.written ?? null;
 const staleHours = Number(env.STALE_OVERRIDE_HOURS) > 0 ? Number(env.STALE_OVERRIDE_HOURS) : 0;
 const snapshotAgeHours = staleHours && Number.isFinite(rowsToday) ? await readSnapshotAgeHours(env, now) : null;
 const writeCap = Number(env.D1_WRITE_CAP) > 0 ? Number(env.D1_WRITE_CAP) : WRITE_DEFAULTS.writeCap;
 const writeStop = Number(env.D1_WRITE_STOP) > 0 ? Number(env.D1_WRITE_STOP) : WRITE_DEFAULTS.writeStop;
 const w = decideWrites({writesToday, writeCap, writeStop});
 let decision = {...decideBudget({enabled, rowsToday, budget, estimate, hourUtc: now.getUTCHours(), snapshotAgeHours, staleHours}), rows_today: rowsToday, budget, estimate, snapshot_age_h: snapshotAgeHours, writes_today: writesToday, ...w};
 if (decision.run_live && w.write_mode === 'stop') decision = {...decision, run_live: false, reason: 'DAILY_WRITES', detail: w.write_detail};
 write('D1_BUDGET_GUARD ' + JSON.stringify(decision));
 if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `run_live=${decision.run_live}\nreason=${decision.reason}\nwrite_mode=${decision.write_mode}\n`);
 return decision;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const decision = await runGuard();
 process.exitCode = 0;   // a refused run is a clean skip, never a red job: the next hour tries again
 if (!decision.run_live) console.log('Cloud feed live run skipped: ' + decision.reason);
}
