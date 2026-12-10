// 10/12 M2: gốc CLOUD_COUPON_SNAPSHOT_HELD (22 lượt) và coupon-shopee D1_REQUEST_FAILED (TRANSPORT).
import test from 'node:test';
import assert from 'node:assert/strict';
import {couponSnapshotHold} from '../scripts/cloud-feed-jobs.mjs';
import {d1Client} from '../scripts/price-feed-job.mjs';

const rows = n => Array.from({length: n}, (_, i) => ({id: 'c' + i}));
const held = (n, reason) => Array.from({length: n}, () => ({reason}));
const base = {records: rows(85), held: [...held(3, 'BENEFIT_AMBIGUOUS'), ...held(1, 'SUSPICIOUS_EXPIRY')], sourceErrors: [], fixtureOnly: false};

test('vài mã lỗi không giữ cả gói: 85 mã tốt + 4 mã lỗi -> không HELD', () => {
 assert.equal(couponSnapshotHold(base), null);
});
test('không có mã hợp lệ -> HELD COUPON_NO_VALID_CURRENT_CODES', () => {
 const out = couponSnapshotHold({...base, records: []});
 assert.equal(out.status, 'HELD'); assert.ok(out.detail.reasons.includes('COUPON_NO_VALID_CURRENT_CODES'));
});
test('lỗi nguồn -> HELD', () => {
 const out = couponSnapshotHold({...base, sourceErrors: [{reason: 'COUPON_SOURCE_HTTP_ERROR'}]});
 assert.deepEqual(out.detail.reasons, ['COUPON_SOURCE_HTTP_ERROR']);
});
test('dữ liệu mẫu -> HELD', () => {
 assert.ok(couponSnapshotHold({...base, fixtureOnly: true}).detail.reasons.includes('COUPON_FIXTURE_HELD'));
});
test('biên: số mã lỗi = số mã tốt -> vẫn nhận; lớn hơn -> HELD COUPON_BULK_HELD', () => {
 assert.equal(couponSnapshotHold({...base, records: rows(4)}), null);
 const out = couponSnapshotHold({...base, records: rows(3)});
 assert.ok(out.detail.reasons.includes('COUPON_BULK_HELD')); assert.equal(out.detail.dropped.BENEFIT_AMBIGUOUS, 3);
});

const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: 'b'.repeat(8) + '-' + 'c'.repeat(4) + '-' + 'd'.repeat(4) + '-' + 'e'.repeat(4) + '-' + 'f'.repeat(12), CLOUDFLARE_API_TOKEN_V3: 'tok'};
const ok = () => new Response(JSON.stringify({success: true, result: [{success: true, results: [], meta: {}}]}), {status: 200, headers: {'content-type': 'application/json'}});
test('d1Client: rớt kết nối (TRANSPORT) một lần thì thử lại và thành công', async () => {
 let calls = 0;
 const query = d1Client(env, async () => { if (++calls === 1) throw new TypeError('fetch failed'); return ok(); }, {sleep: async () => {}});
 await query('INSERT INTO coupon_feed_shopee (id) VALUES (?)', ['x']);
 assert.equal(calls, 2);
});
test('d1Client: TRANSPORT ba lần liên tiếp -> ném lỗi sau lần 3', async () => {
 let calls = 0; const original = console.error; console.error = () => {};
 try {
  const query = d1Client(env, async () => { calls++; throw new TypeError('fetch failed'); }, {sleep: async () => {}});
  await assert.rejects(query('SELECT 1'));
 } finally { console.error = original; }
 assert.equal(calls, 3);
});
test('d1Client: HTTP 400 vẫn không thử lại', async () => {
 let calls = 0; const original = console.error; console.error = () => {};
 try {
  const query = d1Client(env, async () => { calls++; return new Response('{}', {status: 400, headers: {'content-type': 'application/json'}}); }, {sleep: async () => {}});
  await assert.rejects(query('SELECT 1'));
 } finally { console.error = original; }
 assert.equal(calls, 1);
});
