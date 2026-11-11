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

export function decideBudget({enabled, rowsToday, budget = DEFAULTS.budget, estimate = DEFAULTS.estimate, hourUtc = new Date().getUTCHours()} = {}) {
 if (enabled !== 'true') return {run_live: false, reason: 'KILL_SWITCH_OFF', detail: 'JAYT_CLOUD_FEED_ENABLED is not "true"'};
 if (!Number.isFinite(rowsToday) || rowsToday < 0) return {run_live: false, reason: 'ROWS_UNKNOWN', detail: 'could not read today\'s D1 rows read; no figure = no D1 spend'};
 if (rowsToday + estimate > budget) return {run_live: false, reason: 'DAILY_BUDGET', detail: `rows_today ${rowsToday} + estimate ${estimate} > budget ${budget}`};
 const allowed = allowedByHour(budget, hourUtc, estimate);
 if (rowsToday > allowed) return {run_live: false, reason: 'HOURLY_ALLOWANCE', detail: `rows_today ${rowsToday} > allowance ${allowed} at UTC hour ${hourUtc}`};
 return {run_live: true, reason: 'OK', detail: `rows_today ${rowsToday} + estimate ${estimate} <= budget ${budget}`};
}

// Same query as qa\d1-rows-today.ps1 (UTC day, account wide). Returns a number or null.
export async function readRowsToday({fetchImpl = fetch, token, accountId, now = new Date()}) {
 if (!token || !accountId) return null;
 const day = now.toISOString().slice(0, 10);
 try {
  const response = await fetchImpl('https://api.cloudflare.com/client/v4/graphql', {
   method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
   body: JSON.stringify({query: 'query($a:String!,$s:Date!,$e:Date!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:200,filter:{date_geq:$s,date_leq:$e}){sum{rowsRead}}}}}', variables: {a: accountId, s: day, e: day}})
  });
  if (!response.ok) return null;
  const groups = (await response.json())?.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
  if (!Array.isArray(groups)) return null;
  return groups.reduce((sum, group) => sum + Number(group?.sum?.rowsRead ?? 0), 0);
 } catch { return null; }
}

export async function runGuard({env = process.env, fetchImpl = fetch, now = new Date(), write = text => process.stdout.write(text + '\n')} = {}) {
 const budget = Number(env.D1_DAILY_BUDGET) > 0 ? Number(env.D1_DAILY_BUDGET) : DEFAULTS.budget;
 const estimate = Number(env.D1_RUN_ESTIMATE) > 0 ? Number(env.D1_RUN_ESTIMATE) : DEFAULTS.estimate;
 const enabled = env.JAYT_CLOUD_FEED_ENABLED ?? '';
 const rowsToday = enabled === 'true' ? await readRowsToday({fetchImpl, token: env.CLOUDFLARE_API_TOKEN, accountId: env.CLOUDFLARE_ACCOUNT_ID, now}) : null;
 const decision = {...decideBudget({enabled, rowsToday, budget, estimate, hourUtc: now.getUTCHours()}), rows_today: rowsToday, budget, estimate};
 write('D1_BUDGET_GUARD ' + JSON.stringify(decision));
 if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `run_live=${decision.run_live}\nreason=${decision.reason}\n`);
 return decision;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const decision = await runGuard();
 process.exitCode = 0;   // a refused run is a clean skip, never a red job: the next hour tries again
 if (!decision.run_live) console.log('Cloud feed live run skipped: ' + decision.reason);
}
