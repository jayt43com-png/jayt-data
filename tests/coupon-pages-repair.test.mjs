import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fetchCouponPagesComplete} from '../scripts/coupon-job.mjs';

// 12/11: Shopee feed pages by offset while it changes; concurrent waves overlap, the last page is legitimately short, ~7% of ids never arrive.
globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const row = i => ({...sample.accessTrade.data[0], id: 'row-' + i});
const reply = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});
const TOTAL = 230;
// drifting(n): the first n requests are served from a window shifted by 12 rows per page (gaps; the stable feed is the truth), everything after is a stable feed.
const provider = (driftRequests, alwaysDrift = false) => {
 let calls = 0;
 return {get calls() { return calls; }, fetchImpl: async url => {
  const p = Number(new URL(url).searchParams.get('page')); const drift = alwaysDrift || calls < driftRequests; calls++;
  const start = (p - 1) * 50 - (drift && p > 1 ? -12 * (p - 1) : 0);
  const rows = Array.from({length: 50}, (_v, i) => start + i).filter(i => i >= 0 && i < TOTAL).map(row);
  return reply({count: TOTAL, data: rows});
 }};
};
const run = async prov => { const waits = []; const progress = {};
 const out = await fetchCouponPagesComplete('t', {merchantId: '1', fetchImpl: prov.fetchImpl, now: () => Date.now(), waitImpl: async ms => { waits.push(ms); }, progress});
 return {out, waits}; };

test('a drifting first pass is repaired page by page with growing waits and ends complete after dedupe', async () => {
 const prov = provider(5);
 const {out, waits} = await run(prov);
 assert.equal(out.stop, 'SHORT_PAGE');
 assert.equal(out.unique_rows, TOTAL, 'every id arrived exactly once after the repair pass');
 assert.ok(out.repair_passes >= 1);
 const all = out.pages.flatMap(p => p.rows.map(r => r.id)); assert.equal(new Set(all).size, all.length, 'no duplicates after the merge');
 assert.ok(waits.some(w => w >= 5000), 'a pause precedes the repair pass: ' + waits);
});

test('a clean first pass needs no repair and no extra requests', async () => {
 const prov = provider(0);
 const {out} = await run(prov);
 assert.equal(out.unique_rows, TOTAL); assert.equal(out.repair_passes, 0); assert.equal(prov.calls, 5);
});

test('a feed that never settles stays incomplete after the repair passes (the completeness gate still rejects it)', async () => {
 const prov = provider(0, true);
 const {out, waits} = await run(prov);
 assert.ok(out.unique_rows < TOTAL, 'unique ' + out.unique_rows);
 assert.ok(out.unique_rows * 100 < TOTAL * 98, 'below the 98% gate: ' + out.unique_rows);
 assert.ok(out.repair_passes <= 3 && waits.length <= 3 + 40, 'bounded repairs');
});

