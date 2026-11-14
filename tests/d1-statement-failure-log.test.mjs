import test from 'node:test';
import assert from 'node:assert/strict';
import {d1Client, d1StatementFailure} from '../scripts/price-feed-job.mjs';

const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: 'b'.repeat(8) + '-' + 'c'.repeat(4) + '-' + 'd'.repeat(4) + '-' + 'e'.repeat(4) + '-' + 'f'.repeat(12), CLOUDFLARE_API_TOKEN_V3: 'tok'};
test('d1StatementFailure: đầu câu SQL, độ dài, số bind, byte bind, mã lỗi; không chứa giá trị', () => {
 const out = d1StatementFailure('INSERT INTO deal_feed_runs\n  (run_id, domain) VALUES (?, ?)', ['SECRET-RUN', 'tiki.vn'], 'HTTP', 400, [7500], 1);
 assert.equal(out.sql, 'INSERT INTO deal_feed_runs (run_id, domain) VALUES (?, ?)'); assert.equal(out.binds, 2); assert.deepEqual(out.codes, [7500]);
 assert.ok(out.bind_bytes > 10); assert.equal(JSON.stringify(out).includes('SECRET-RUN'), false);
});
test('d1Client: câu lệnh hỏng (HTTP 400, mã 7500) in D1_STATEMENT_FAILED mà không lộ dữ liệu hay token, rồi ném lỗi', async () => {
 const lines = []; const original = console.error; console.error = line => lines.push(String(line));
 try {
  const query = d1Client(env, async () => new Response(JSON.stringify({success: false, errors: [{code: 7500, message: 'too big'}]}), {status: 400, headers: {'content-type': 'application/json'}}), {sleep: async () => {}});
  await assert.rejects(query('INSERT INTO deal_feed_runs (run_id) VALUES (?)', ['SECRET-VALUE']), error => error.diagnostics?.d1_error_codes?.[0] === 7500 || /D1_REQUEST_FAILED/.test(error.message));
 } finally { console.error = original; }
 const line = lines.find(row => row.startsWith('D1_STATEMENT_FAILED '));
 assert.ok(line); assert.ok(line.includes('deal_feed_runs')); assert.ok(line.includes('7500')); assert.equal(line.includes('SECRET-VALUE'), false); assert.equal(line.includes('tok'), false);
});
test('d1Client: 429/5xx thử lại, chỉ in sau lần cuối', async () => {
 const lines = []; const original = console.error; console.error = line => lines.push(String(line)); let calls = 0;
 try {
  const query = d1Client(env, async () => { calls++; return new Response('{}', {status: 503, headers: {'content-type': 'application/json'}}); }, {sleep: async () => {}});
  await assert.rejects(query('SELECT 1'));
 } finally { console.error = original; }
 assert.equal(calls, 3); assert.equal(lines.filter(row => row.startsWith('D1_STATEMENT_FAILED ')).length, 1);
});