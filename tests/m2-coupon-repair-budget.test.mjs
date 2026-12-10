import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fetchCouponPagesComplete} from '../scripts/coupon-job.mjs';

// 11/12 M2: coupon-shopee trên mây HELD JOB_TIME_BUDGET 10 lượt liền (vòng 48590116280: 16:33 -> ghi D1 16:58-17:03).
// Gốc: lượt đầu ~100 trang tuần tự (~5 s/trang trên runner), rồi tới 3 lượt vá đọc lại TOÀN BỘ trang khi thiếu dù 1 id,
// kể cả khi đã >= 98% (ngưỡng được đăng). Luật mới: < 98% vẫn vá (không vá thì không đăng được); >= 98% chỉ vá khi còn giờ (repairUntil).
globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const row = i => ({...sample.accessTrade.data[0], id: 'row-' + i});
const reply = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});
const TOTAL = 230;
// gapFirst: lượt đầu thiếu đúng các id trong gap (trang nhảy offset), các lượt sau đủ.
const provider = gap => { let calls = 0, pass = 0, lastPage = 0;
 return {get calls() { return calls; }, fetchImpl: async url => {
  const p = Number(new URL(url).searchParams.get('page')); if (p <= lastPage) pass++; lastPage = p; calls++;
  const rows = Array.from({length: 50}, (_v, i) => (p - 1) * 50 + i).filter(i => i < TOTAL && !(pass === 0 && gap.has(i))).map(row);
  return reply({count: TOTAL, data: rows.length < 50 && p * 50 < TOTAL ? [...rows, ...Array.from({length: 50 - rows.length}, (_v, k) => row(Math.max(0, (p - 1) * 50 - 1 - k)))].slice(0, 50) : rows});
 }};
};
const run = async (prov, extra = {}) => { const progress = {}; let t = 1_000_000;
 const out = await fetchCouponPagesComplete('t', {merchantId: '1', fetchImpl: prov.fetchImpl, now: () => Date.now(), clock: () => (t += 1000), waitImpl: async ms => { t += ms; }, progress, ...extra});
 return out; };

test('>= 98% sau lượt đầu và đã hết giờ vá: không đọc lại toàn bộ trang, vẫn đủ ngưỡng đăng', async () => {
 const prov = provider(new Set([7, 77])); // 2/230 thiếu = 99,1%
 const out = await run(prov, {repairUntil: 0});
 assert.equal(out.repair_passes, 0);
 assert.equal(out.repair_skipped, 'BUDGET');
 assert.equal(prov.calls, 5, 'chỉ một lượt 5 trang');
 assert.ok(out.unique_rows * 100 >= TOTAL * 98);
});

test('>= 98% nhưng còn giờ: vẫn vá cho đủ 100%', async () => {
 const prov = provider(new Set([7, 77]));
 const out = await run(prov, {repairUntil: Number.MAX_SAFE_INTEGER});
 assert.ok(out.repair_passes >= 1);
 assert.equal(out.repair_skipped, undefined);
});

test('< 98%: vá dù đã hết giờ, vì không vá thì cổng 98% chặn cả mã', async () => {
 const prov = provider(new Set(Array.from({length: 20}, (_v, i) => i * 11))); // 20/230 thiếu = 91%
 const out = await run(prov, {repairUntil: 0});
 assert.ok(out.repair_passes >= 1, 'repairs ' + out.repair_passes);
});

test('ghi số đo thời gian lượt đầu để soi vòng mây', async () => {
 const out = await run(provider(new Set()), {repairUntil: 0});
 assert.ok(Number.isFinite(out.first_pass_ms) && out.first_pass_ms > 0);
 assert.equal(out.repair_passes, 0);
});
