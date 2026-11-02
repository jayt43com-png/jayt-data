import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {d1Client, d1Diagnostics} from '../scripts/price-feed-job.mjs';
import {runShopItemsJob} from '../scripts/shopee-shop-items-job.mjs';

export async function testD1Client() {
 const token = randomUUID(), sql = 'SELECT private_statement_fixture', params = ['private_parameter_fixture'];
 const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: randomUUID(), CLOUDFLARE_API_TOKEN_V3: token};
 const ok = {success: true, result: [{success: true, results: []}]};
 const response = (status, body = {success: false, errors: [{code: 7500, message: token + sql}]}) => ({status, async json() { return body; }});
 const safe = error => {
  const serialized = JSON.stringify({message: error.message, ...d1Diagnostics(error)});
  for (const secret of [token, sql, ...params]) assert.ok(!serialized.includes(secret), 'diagnostics never echo credentials, SQL or parameters');
  assert.equal(error.message, 'D1_REQUEST_FAILED');
  return true;
 };
 const failure = async (transport, expected, waits = []) => {
  const delays = []; let calls = 0;
  const query = d1Client(env, async (...args) => { calls++; return transport(...args); }, {sleep: async ms => delays.push(ms)});
  await assert.rejects(query(sql, params), error => {
   safe(error); assert.deepEqual(d1Diagnostics(error), expected); return true;
  });
  assert.equal(calls, expected.d1_attempts); assert.deepEqual(delays, waits);
 };
 for (const status of [302, 400, 401, 403, 404]) {
  await failure(async () => response(status), {d1_failure: 'HTTP', d1_http_status: status, d1_error_codes: [7500], d1_attempts: 1});
 }
 for (const status of [429, 500, 502, 503, 599]) {
  await failure(async () => response(status), {d1_failure: 'HTTP', d1_http_status: status, d1_error_codes: [7500], d1_attempts: 3}, [250, 500]);
 }
 for (const name of ['TimeoutError', 'AbortError']) {
  await failure(async () => { throw Object.assign(Error(token + sql), {name}); },
   {d1_failure: 'TIMEOUT', d1_http_status: null, d1_error_codes: [], d1_attempts: 3}, [250, 500]);
 }
 await failure(async () => { throw Error(token + sql); },
  {d1_failure: 'TRANSPORT', d1_http_status: null, d1_error_codes: [], d1_attempts: 1});
 await failure(async () => ({status: 200, async json() { throw Error(token + sql); }}),
  {d1_failure: 'RESPONSE', d1_http_status: 200, d1_error_codes: [], d1_attempts: 1});
 await failure(async () => ({status: 503, async json() { throw Error(token); }}),
  {d1_failure: 'HTTP', d1_http_status: 503, d1_error_codes: [], d1_attempts: 3}, [250, 500]);
 await failure(async () => ({status: 200, async json() { throw Object.assign(Error(token), {name: 'TimeoutError'}); }}),
  {d1_failure: 'TIMEOUT', d1_http_status: 200, d1_error_codes: [], d1_attempts: 3}, [250, 500]);
 for (const body of [null, {success: false}, {success: true, result: []}, {success: true, result: [{success: false}]}]) {
  await failure(async () => response(200, body), {d1_failure: 'API', d1_http_status: 200, d1_error_codes: [], d1_attempts: 1});
 }
 await failure(async () => response(200, {success: false, errors: [{code: 7500}, {code: token}, {code: -1}, {code: 2.5}],
  result: [{success: false, errors: [{code: 7500}, {code: 10000, message: sql}]}]}),
 {d1_failure: 'API', d1_http_status: 200, d1_error_codes: [7500, 10000], d1_attempts: 1});
 for (const transient of [429, 503, 'timeout']) {
  const requests = [], waits = [];
  const query = d1Client(env, async (url, request) => {
   requests.push(request);
   assert.equal(request.redirect, 'manual'); assert.equal(request.headers.Authorization, 'Bearer ' + token);
   assert.ok(request.signal instanceof AbortSignal);
   if (requests.length === 3) return response(200, ok);
   if (transient === 'timeout') throw Object.assign(Error(token), {name: 'TimeoutError'});
   return response(transient);
  }, {sleep: async ms => waits.push(ms)});
  assert.deepEqual(await query(sql, params), ok.result[0]);
  assert.equal(requests.length, 3); assert.deepEqual(waits, [250, 500]);
  assert.equal(new Set(requests.map(r => r.body)).size, 1, 'retry the exact same request');
  assert.notEqual(requests[0].signal, requests[1].signal, 'each attempt gets a fresh deadline');
 }
 // Exercise an actual deadline, including response-body reads, without a network.
 let timeouts = 0;
 const timed = d1Client(env, async (url, request) => ({status: 200, json: () => new Promise((resolve, reject) => {
  const keeper = setTimeout(() => reject(Error('DEADLINE_DID_NOT_FIRE')), 1000);
  request.signal.addEventListener('abort', () => { clearTimeout(keeper); timeouts++; reject(request.signal.reason); }, {once: true});
 })}), {timeoutMs: 5, sleep: async () => {}});
 await assert.rejects(timed(sql), error => { safe(error); assert.equal(d1Diagnostics(error).d1_failure, 'TIMEOUT'); return true; });
 assert.equal(timeouts, 3);
 // The job's JSON result keeps only diagnostics created by the D1 client.
 const held = await runShopItemsJob({}, {env, fetchImpl: async () => response(403)});
 assert.equal(held.status, 'HELD'); assert.equal(held.reason, 'D1_REQUEST_FAILED');
 assert.equal(held.d1_http_status, 403); assert.deepEqual(held.d1_error_codes, [7500]);
 assert.equal(held.d1_failure, 'HTTP'); assert.equal(held.d1_attempts, 1);
 assert.ok(!JSON.stringify(held).includes(token));
 assert.deepEqual(d1Diagnostics({diagnostics: {d1_error_codes: [token]}}), {}, 'arbitrary errors cannot forge diagnostics');
 console.log('PASS: D1 HTTP/API/JSON/transport/deadline diagnostics, bounded retries with backoff, fresh deadlines and secret redaction; no network.');
}
