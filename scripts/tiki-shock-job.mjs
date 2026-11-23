// V2-11150: Tiki shock-deal candidates from JayT's own price history -> state/out/tiki-history-candidates.json (read by cloud-feed-jobs appendHistoryCandidates, deal-image-job and the redirect gate).
// Polite: <= 1 request / 2 s to Tiki's public product API, stops on 403/429/captcha. A job that sees history rows but gets no product data is an ERROR (exit 2), never a quiet success.
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {writeFile, rename, mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {shockCandidates, tikiShockRecord} from '../lib/tiki-shock.mjs';

const HISTORY = 'state/price-history/tiki.jsonl', OUT = 'state/out/tiki-history-candidates.json', UA = 'JayT-data-job (+https://jayt43.com)';
export async function readRecent(file, now, days = 30) {
 const rows = [];
 for await (const line of createInterface({input: createReadStream(file)})) {
  if (!line) continue;
  let row; try { row = JSON.parse(line); } catch { continue; }
  if (Date.parse(row.observed_at) >= now - days * 86400000) rows.push(row);
 }
 return rows;
}
export async function runTikiShockJob({root = '.', now = Date.now(), fetchImpl = globalThis.fetch, wait = ms => new Promise(done => setTimeout(done, ms)), limit = 80, pauseMs = 2000, rows} = {}) {
 const history = rows ?? await readRecent(`${root}/${HISTORY}`, now), {candidates, held, considered} = shockCandidates(history, {now, limit});
 const records = [], dropped = {}, drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 let blocked = null, calls = 0;
 for (const candidate of candidates) {
  if (blocked) break;
  let response;
  try { response = await fetchImpl(`https://tiki.vn/api/v2/products/${candidate.productId}?spid=${candidate.spid}`, {headers: {'user-agent': UA, accept: 'application/json'}, signal: AbortSignal.timeout(15000)}); }
  catch { drop('FETCH_ERROR'); await wait(pauseMs); continue; }
  calls++;
  if ([403, 429].includes(response.status) || (response.headers?.get?.('content-type') ?? 'application/json').includes('html')) { blocked = 'TIKI_API_' + response.status; break; }
  if (response.status !== 200) { drop('HTTP_' + response.status); await wait(pauseMs); continue; }
  let product; try { product = await response.json(); } catch { drop('BAD_JSON'); await wait(pauseMs); continue; }
  const built = tikiShockRecord(candidate, product, {observedAt: new Date(now).toISOString()});
  if (built.ok) records.push(built.record); else drop(built.reason);
  await wait(pauseMs);
 }
 await mkdir(`${root}/state/out`, {recursive: true});
 await writeFile(`${root}/${OUT}.tmp`, JSON.stringify({schema: 'jayt-tiki-history-candidates-v1', generatedAt: new Date(now).toISOString(), records}, null, 1) + '\n');
 await rename(`${root}/${OUT}.tmp`, `${root}/${OUT}`);
 return {historyRows: history.length, items: considered, candidates: candidates.length, shock70: candidates.filter(c => c.shock).length, records: records.length, calls, blocked, held, dropped};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = await runTikiShockJob(); console.log('TIKI_SHOCK ' + JSON.stringify(result));
  if (result.blocked || (result.historyRows > 0 && result.candidates > 0 && result.records === 0)) { console.error('TIKI_SHOCK_SOURCE_EMPTY ' + JSON.stringify({blocked: result.blocked, dropped: result.dropped})); process.exitCode = 2; }
 } catch (error) { console.error('TIKI_SHOCK_FAILED', error.message); process.exitCode = 1; }
}
