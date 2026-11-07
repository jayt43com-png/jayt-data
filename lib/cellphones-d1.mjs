import {appendFile} from 'node:fs/promises';

const LOG_FILE = new URL('../FEED_JOBS.log', import.meta.url);
const MAX_STATEMENTS = 8, MAX_PARAMETERS = 100, MAX_BYTES = 48000, MAX_ATTEMPTS = 3;
class CellphonesD1Error extends Error {
 constructor(diagnostics) { super('D1_REQUEST_FAILED'); this.diagnostics = diagnostics; }
}
export function cellphonesD1Diagnostics(error) {
 return error instanceof CellphonesD1Error ? error.diagnostics : {};
}

// Opt-in writer: other feeds keep their existing D1 transport and SQL ordering.
export function cellphonesD1(env, fetchImpl, {logFile = LOG_FILE, now = Date.now,
 sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeoutMs = 30000} = {}) {
 if (!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID || '') || !/^[a-f0-9-]{36}$/i.test(env.CLOUDFLARE_DATABASE_ID || '') || !env.CLOUDFLARE_API_TOKEN_V3) throw Error('D1_CONFIG_REQUIRED');
 const endpoint = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${env.CLOUDFLARE_DATABASE_ID}/query`;
 let pending = [], statementCount = 0, batchLimit = MAX_STATEMENTS;
 async function send(batch, attempt = 1) {
  const payload = batch.map(({sql, params}) => ({sql, params}));
  // Keep the existing single-statement REST envelope for the smallest batch.
  const bodyText = JSON.stringify(payload.length === 1 ? payload[0] : payload);
  const signal = AbortSignal.timeout(timeoutMs);
  let status = null, body, failure = 'TRANSPORT';
  try {
   if (Buffer.byteLength(bodyText) > MAX_BYTES || batch.some(q => q.params.length > MAX_PARAMETERS)) { failure = 'SIZE'; throw Error('D1_ITEM_TOO_LARGE'); }
   const response = await fetchImpl(endpoint, {method: 'POST', redirect: 'manual', signal,
    headers: {Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN_V3, 'Content-Type': 'application/json'}, body: bodyText});
   status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ? response.status : null;
   failure = status === 200 ? 'RESPONSE' : 'HTTP';
   body = await response.json();
   if (status === 200) {
    failure = 'API';
    if (body?.success === true && Array.isArray(body.result) && body.result.length === batch.length && body.result.every(r => r?.success === true && Array.isArray(r.results))) return body.result;
   }
  } catch (error) {
   if (signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') failure = 'TIMEOUT';
  }
  const errors = [body?.errors, ...(Array.isArray(body?.result) ? body.result.map(r => r?.errors) : [])].flatMap(e => Array.isArray(e) ? e : []);
  const codes = [...new Set(errors.map(e => e?.code).filter(c => Number.isSafeInteger(c) && c >= 0 && c <= 4294967295))].slice(0, 5);
  // Classify provider messages; never persist free text that can echo credentials,
  // SQL, product names, URLs or parameters. Labels are short and deterministic.
  const message = errors.map(e => typeof e?.message === 'string' ? e.message.slice(0, 2048) : '').join(' ');
  const label = /quota|budget|daily.*limit|reads.*limit|writes.*limit/i.test(message) ? 'D1_QUOTA_OR_BUDGET'
   : failure === 'SIZE' || status === 413 || /too (?:large|many)|size.*limit|SQLITE_TOOBIG/i.test(message) ? 'D1_REQUEST_TOO_LARGE'
   : /no such (?:table|column)|syntax error/i.test(message) ? 'D1_SCHEMA_OR_SQL'
   : /SQLITE_BUSY|database is locked|temporarily unavailable|overload/i.test(message) ? 'D1_BUSY_OR_UNAVAILABLE'
   : /timed? ?out|time limit|duration/i.test(message) ? 'D1_TIMEOUT'
   : /unauthori[sz]ed|forbidden|permission|authentication/i.test(message) ? 'D1_PERMISSION'
   : 'D1_' + failure;
  const diagnostics = {d1_failure: failure, d1_http_status: status, d1_error_codes: codes,
   d1_message: label, d1_attempts: attempt, d1_retries: attempt - 1,
   d1_batch_size: batch.length, d1_request_bytes: Buffer.byteLength(bodyText),
   d1_parameter_count: batch.reduce((n, q) => n + q.params.length, 0),
   d1_phase: batch[0].phase, d1_statements: statementCount};
  await appendFile(logFile, JSON.stringify({at: new Date(now()).toISOString(), job: 'deal-cellphones', event: 'D1_REQUEST_FAILED', ...diagnostics}) + '\n');
  const rejectedBatch = status === 400 && codes.includes(7400) && batch.length > 1;
  const retryable = !['D1_QUOTA_OR_BUDGET', 'D1_SCHEMA_OR_SQL', 'D1_PERMISSION'].includes(label) &&
   (label !== 'D1_REQUEST_TOO_LARGE' || batch.length > 1) &&
   (rejectedBatch || failure === 'TIMEOUT' || failure === 'TRANSPORT' || ['D1_BUSY_OR_UNAVAILABLE', 'D1_TIMEOUT', 'D1_REQUEST_TOO_LARGE'].includes(label) || status === 429 || status >= 500);
  if (!retryable || attempt === MAX_ATTEMPTS) throw new CellphonesD1Error(diagnostics);
  await sleep(250 * attempt);
  if (rejectedBatch) {
   // 7400 is opaque: retry each unchanged statement in the single-query REST
   // envelope. Keep that safe size for the remainder of this CellphoneS run.
   batchLimit = 1;
   const results = [];
   for (const item of batch) results.push(...await send([item], attempt + 1));
   return results;
  }
  if (batch.length === 1) return send(batch, attempt + 1);
  const middle = Math.ceil(batch.length / 2);
  return [...await send(batch.slice(0, middle), attempt + 1), ...await send(batch.slice(middle), attempt + 1)];
 }
 async function flush() {
  if (!pending.length) return;
  const batch = pending; pending = [];
  await send(batch);
 }
 async function query(sql, params = [], phase = 'BASELINE_READ') {
  // Reads return immediately; writes also cap total binds, not just per SQL.
  if (/^SELECT\b/i.test(sql)) { await flush(); statementCount++; return (await send([{sql, params, phase}]))[0]; }
  const item = {sql, params, phase};
  const bytes = items => Buffer.byteLength(JSON.stringify(items.map(({sql, params}) => ({sql, params}))));
  const parameters = items => items.reduce((n, q) => n + q.params.length, 0);
  if (pending.length && (pending[0].phase !== phase || pending.length >= batchLimit || parameters(pending) + params.length > MAX_PARAMETERS || bytes([...pending, item]) > MAX_BYTES)) await flush();
  statementCount++;
  pending.push(item);
  if (pending.length >= batchLimit || parameters(pending) >= MAX_PARAMETERS || bytes(pending) >= MAX_BYTES) await flush();
 }
 query.flush = flush;
 return query;
}
