import test, {beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {couponSurvivalFetch, SURVIVAL_WRITE, resetSurvivalLimits, IP_LIMIT, WRITE_CAP} from '../src/coupon-survival.js';
import worker from '../src/index.js';

beforeEach(() => resetSurvivalLimits());
const NOW = Date.parse('2026-11-11T10:00:00Z');
const url = 'https://jayt43.com/studio-api/coupon-survival';
const snapshot = ({fixtureOnly = false, expiresAt = '2026-11-12T00:00:00Z', status = 'AVAILABLE'} = {}) => ({
 snapshot: {fixtureOnly, shelves: [{id: 'vouchers-shopee', items: [
  {id: 'shopee:AAA', status, expiresAt}, {id: 'shopee:BBB', status: 'AVAILABLE', expiresAt}]}]}});
const event = (over = {}) => ({type: 'rapid_recopy_bounce', platform: 'shopee', coupon_id: 'AAA', next_coupon_id: 'BBB', elapsed_ms: 20000, ...over});
const post = (body, headers = {}) => new Request(url, {method: 'POST', headers: {'Content-Type': 'application/json', ...headers},
 body: typeof body === 'string' ? body : JSON.stringify(body)});

function fakeDb(snap = snapshot(), {failBatch = false, missingTable = false} = {}) {
 const writes = [];
 return {writes, prepare(sql) {
  return {sql, args: [], bind(...a) { this.args = a; return this; },
   async first() { if (missingTable) throw Error('no such table'); return {payload: JSON.stringify(snap)}; }};
 }, async batch(stmts) { if (failBatch || missingTable) throw Error('no such table'); writes.push(...stmts); }};
}

test('valid recopy of offered codes -> 204 and one aggregate write with only platform, code, time (30-minute window)', async () => {
 const db = fakeDb();
 const res = await couponSurvivalFetch(post(event()), {db, now: NOW});
 assert.equal(res.status, 204);
 assert.equal(db.writes.length, 2);
 assert.equal(db.writes[0].sql, SURVIVAL_WRITE);
 assert.deepEqual(db.writes[0].args, ['shopee', 'AAA', NOW]);
 assert.match(db.writes[1].sql, /DELETE FROM coupon_survival_rollup/);
});

test('personal data: extra fields are never bound; schema has no IP/device/session column', async () => {
 const db = fakeDb();
 const res = await couponSurvivalFetch(post({...event(), ip: '1.2.3.4', visitor_id: 'v', ua: 'x'}, {'CF-Connecting-IP': '1.2.3.4', Cookie: 'a=b'}), {db, now: NOW});
 assert.equal(res.status, 204);
 assert.ok(!JSON.stringify(db.writes.map(w => w.args)).match(/1\.2\.3\.4|visitor|"x"/));
 const sql = await readFile(new URL('../migrations/v2-298-coupon-survival.sql', import.meta.url), 'utf8');
 assert.ok(!/\b(ip|device|visitor|session|cookie|user_agent)\b/i.test(sql.replace(/--.*$/gm, '')));
});

test('rejections: method, origin, size, malformed, invalid event, unoffered/expired/fixture codes -> no writes', async () => {
 const cases = [
  [new Request(url, {method: 'GET'}), 405],
  [post(event(), {Origin: 'https://evil.example'}), 403],
  [post('x'.repeat(3000)), 413],
  [post('{nope'), 400],
  [post(event({elapsed_ms: 5000})), 400],
  [post(event({next_coupon_id: 'AAA'})), 400],
  [post(event({coupon_id: 'ZZZ'})), 400]
 ];
 for (const [req, status] of cases) { const db = fakeDb(); assert.equal((await couponSurvivalFetch(req, {db, now: NOW})).status, status); assert.equal(db.writes.length, 0); }
 for (const snap of [snapshot({fixtureOnly: true}), snapshot({expiresAt: '2026-11-10T00:00:00Z'}), snapshot({status: 'EXPIRED'})]) {
  const db = fakeDb(snap); assert.equal((await couponSurvivalFetch(post(event()), {db, now: NOW})).status, 400); assert.equal(db.writes.length, 0);
 }
});

test('missing table or database failure -> silent 503, no throw, no invented counts', async () => {
 assert.equal((await couponSurvivalFetch(post(event()), {db: fakeDb(snapshot(), {missingTable: true}), now: NOW})).status, 503);
 assert.equal((await couponSurvivalFetch(post(event()), {db: fakeDb(snapshot(), {failBatch: true}), now: NOW})).status, 503);
 assert.equal((await couponSurvivalFetch(post(event()), {db: undefined, now: NOW})).status, 503);
});

test('other paths are ignored; worker routes the endpoint', async () => {
 assert.equal(await couponSurvivalFetch(new Request('https://jayt43.com/other', {method: 'POST'}), {db: fakeDb()}), null);
 const res = await worker.fetch(post(event()), {JAYT_DATA_DB: fakeDb()}, {waitUntil() {}});
 assert.ok([204, 400].includes(res.status), 'routed (not the 404 fallback): ' + res.status);
});

test('per-IP limit: 20 requests/minute pass, the 21st gets 429 with no D1 access; other IPs and the next minute are unaffected', async () => {
 const db = fakeDb(); let reads = 0; const prepare = db.prepare.bind(db); db.prepare = sql => { reads++; return prepare(sql); };
 const ask = (ip, t) => couponSurvivalFetch(post(event(), {'CF-Connecting-IP': ip}), {db, now: t});
 for (let i = 0; i < IP_LIMIT; i++) assert.equal((await ask('9.9.9.9', NOW + i)).status, 204);
 const before = reads;
 assert.equal((await ask('9.9.9.9', NOW + 100)).status, 429);
 assert.equal(reads, before, 'limited request must not read or write D1');
 assert.equal((await ask('8.8.8.8', NOW + 100)).status, 204);
 assert.equal((await ask('9.9.9.9', NOW + 61000)).status, 204);
 assert.ok(!JSON.stringify(db.writes.map(w => w.args)).includes('9.9.9.9'), 'IP never reaches D1');
});

test('global write cap: after 300 writes in 5 minutes -> 204 without writing; window reopens afterwards', async () => {
 const db = fakeDb();
 for (let i = 0; i < WRITE_CAP; i++) assert.equal((await couponSurvivalFetch(post(event(), {'CF-Connecting-IP': '10.0.' + (i >> 8) + '.' + (i & 255)}), {db, now: NOW + i})).status, 204);
 assert.equal(db.writes.length, WRITE_CAP * 2);
 assert.equal((await couponSurvivalFetch(post(event(), {'CF-Connecting-IP': '10.1.0.1'}), {db, now: NOW + 1000})).status, 204);
 assert.equal(db.writes.length, WRITE_CAP * 2, 'over the cap nothing is written');
 assert.equal((await couponSurvivalFetch(post(event(), {'CF-Connecting-IP': '10.1.0.2'}), {db, now: NOW + 300001})).status, 204);
 assert.equal(db.writes.length, WRITE_CAP * 2 + 2, 'next window writes again');
});