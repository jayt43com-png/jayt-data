import test, {beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {get, resetRetryLedger, RETRY_AFTER_MAX_MS, CALL_WAIT_BUDGET_MS, LEDGER_MAX_RETRIES} from '../src/accesstrade.js';

beforeEach(() => resetRetryLedger());
const url = 'https://api.accesstrade.vn/v1/offers_informations/coupon?page=2';
const reply = (status, headers = {}, onCancel) => ({status, headers: {get: name => ({'content-type': 'application/json', ...headers})[name.toLowerCase()] ?? null}, body: {cancel: async () => { onCancel?.(); }}, text: async () => '{"data":[]}'});

test('429 with a short Retry-After: waits and retries, succeeds on the third try', async () => {
 let calls = 0; const slept = [];
 const out = await get(url, 't', async () => ++calls < 3 ? reply(429, {'retry-after': '1.0'}) : reply(200), () => 0, undefined, async ms => { slept.push(ms); });
 assert.equal(calls, 3); assert.deepEqual(slept, [1250, 1250]); assert.ok(out.text);
});

test('429 forever: gives up with API_RATE_LIMITED (the real reason, not API_HTTP_OR_CONTENT_TYPE); 500 is never retried', async () => {
 let calls = 0;
 await assert.rejects(get(url, 't', async () => { calls++; return reply(429); }, () => 0, undefined, async () => {}), /API_RATE_LIMITED/); assert.ok(calls <= 5 && calls >= 2, 'calls ' + calls);
 calls = 0; await assert.rejects(get(url, 't', async () => { calls++; return reply(500); }, () => 0, undefined, async () => {}), /API_HTTP_OR_CONTENT_TYPE/); assert.equal(calls, 1);
});

test('Retry-After above 5 s, an HTTP-date, NaN or negative: fail FAST (one request, no sleep, no firing into the window)', async () => {
 for (const value of ['60', '6', 'Wed, 21 Oct 2026 07:28:00 GMT', 'abc', '-3', 'Infinity']) {
  let calls = 0, slept = 0; await assert.rejects(get(url, 't', async () => { calls++; return reply(429, {'retry-after': value}); }, () => 0, undefined, async ms => { slept += ms; }), /API_RATE_LIMITED/, value);
  assert.equal(calls, 1, 'one request for Retry-After ' + value); assert.equal(slept, 0);
 }
 assert.equal(RETRY_AFTER_MAX_MS, 5000);
});

test('the total waiting of one call is capped; the 429 body is cancelled before throwing', async () => {
 let calls = 0, slept = 0, cancelled = 0;
 await assert.rejects(get(url, 't', async () => { calls++; return reply(429, {'retry-after': '5'}, () => cancelled++); }, () => 0, undefined, async ms => { slept += ms; }), /API_RATE_LIMITED/);
 assert.ok(slept <= CALL_WAIT_BUDGET_MS, 'slept ' + slept); assert.equal(cancelled, calls, 'every 429 body cancelled');
});

test('run-wide ledger: many calls in one run share a retry budget; beyond it the first 429 is final; a quiet minute resets it', async () => {
 let clock = 1000, calls = 0; const always = async () => { calls++; return reply(429, {'retry-after': '1'}); };
 for (let i = 0; i < 20; i++) await assert.rejects(get(url, 't', always, () => clock, undefined, async () => {}), /API_RATE_LIMITED/);
 assert.ok(calls <= 20 + LEDGER_MAX_RETRIES, 'total requests bounded: ' + calls);
 const before = calls; await assert.rejects(get(url, 't', always, () => clock, undefined, async () => {}), /API_RATE_LIMITED/); assert.equal(calls - before, 1, 'ledger empty: exactly one request, no retry');
 clock += 61000; const b2 = calls; await assert.rejects(get(url, 't', always, () => clock, undefined, async () => {}), /API_RATE_LIMITED/); assert.ok(calls - b2 > 1, 'new window: retries allowed again');
});

test('token never appears in errors; other hosts are rejected before any request', async () => {
 await assert.rejects(get('https://evil.example/x', 'SECRET-T', async () => { throw Error('no'); }), e => e.message === 'API_ORIGIN_REJECTED' && !e.message.includes('SECRET-T'));
});
