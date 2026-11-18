import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {ENDPOINT} from '../lib/at-transactions.mjs';
import {buildTransactionsReport, transactionDay} from './at-transactions-job.mjs';
import {epcDashboard} from '../lib/epc-report.mjs';

// V2-274 daily report. The /v1/transactions contract is still ASSUMED (see
// state/V2-258.report.md): numbers are labelled estimates, never "money received".
const TIMEOUT_MS = 10000;

// Authenticated transport for collectTransactions. The token only goes into the
// Authorization header of the AccessTrade origin; bodies are never logged.
export function makeRequest(token, fetchImpl = (...args) => globalThis.fetch(...args)) {
 return async ({endpoint, since, until, page, limit, timeout_ms}) => {
  if (endpoint !== ENDPOINT) throw Error('ENDPOINT_FORBIDDEN');
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries({since, until, page, limit})) url.searchParams.set(key, String(value));
  const response = await fetchImpl(url, {method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeout_ms ?? TIMEOUT_MS),
   headers: {Authorization: 'token ' + token, Accept: 'application/json'}});
  const type = response.headers.get('content-type') ?? '';
  return {page, status: response.status, headers: {'content-type': type}, body: response.status === 200 ? await response.text() : ''};
 };
}

export async function buildDailyReport({bundle = {}, day, request, now = Date.now(), fixtureOnly = false} = {}) {
 const base = {schema: 'jayt-daily-report-v1', generatedAt: new Date(now).toISOString(), fixtureOnly, contract: 'ASSUMED'};
 try {
  const report = await buildTransactionsReport({schema: 'jayt-at-transactions-input-v1', day, fixtureOnly, articles: [], click_events: null, ...bundle},
   {day, now, request});
  const complete = report.source?.complete === true;
  const clicksKnown = Array.isArray(bundle.click_events);
  let epc;
  try { epc = epcDashboard({conversions: bundle.conversions, clicks: bundle.clicks}); }
  catch { epc = {status: 'INVALID_INPUT', totals: null, byBlock: null, byPlatform: null}; }
  return {...base, day: report.day, status: complete ? 'OK' : 'NEEDS_DATA', totals: report.totals, source: report.source,
   epcDashboard: epc,
   go: {clicks: clicksKnown ? bundle.click_events.length : null,
    needs_data: clicksKnown ? null : 'V2-239: chưa có bản xuất /go (aff_sid); chưa tính phễu bấm → đơn'},
   reconciliation: report.reconciliation ?? null, note: 'Hoa hồng là ước tính theo trạng thái lúc thu, chưa phải tiền đã nhận.'};
 } catch (error) {
  // Fixed code only: provider text and exceptions may carry private details.
  return {...base, day, status: 'ERROR', error: /^[A-Z][A-Z0-9_]{2,59}$/.test(error?.message || '') ? error.message : 'DAILY_REPORT_FAILED'};
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const mode = process.argv[2], out = process.argv[3] ?? 'state/daily-report.json';
 let result;
 if (mode === '--fixtures') {
  const bundle = JSON.parse((await readFile('fixtures/at-transactions.sample.json', 'utf8')).replace(/^﻿/, ''));
  result = await buildDailyReport({bundle, day: bundle.day, fixtureOnly: true});
 } else if (mode === '--live') {
  const token = process.env.ACCESSTRADE_API_TOKEN;
  result = token ? await buildDailyReport({day: transactionDay(Date.now()), request: makeRequest(token)})
   : {schema: 'jayt-daily-report-v1', generatedAt: new Date().toISOString(), fixtureOnly: false, status: 'ERROR', error: 'TOKEN_MISSING'};
 } else { console.error('Usage: daily-report.mjs --fixtures|--live [out]'); process.exit(2); }
 await mkdir(out.replace(/[\\/][^\\/]*$/, '') || '.', {recursive: true});
 await writeFile(out, JSON.stringify(result, null, 1) + '\n');
 console.log('Daily report', result.status, result.day ?? '', result.error ?? '');
 process.exitCode = result.status === 'ERROR' ? 1 : 0;
}

