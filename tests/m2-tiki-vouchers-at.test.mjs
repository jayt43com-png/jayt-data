// 11/12 M2: Tiki voucher shelf fell 22 -> 2 on the cloud loop because state/raw-feed-samples/vouchers-tikivn.json
// existed only on the home machine. The job below rebuilds it on the runner from AccessTrade (GET only).
import test from 'node:test';
import assert from 'node:assert/strict';
import {pickTikiRows, decideWrite, runTikiVouchersAtJob} from '../scripts/tiki-vouchers-at-job.mjs';

const row = (merchant, code, extra = {}) => ({merchant, campaign_id: '4348614231480407268', coupons: [{coupon_code: code, coupon_desc: 'Giảm 45K cho đơn hàng từ 699K'}], end_time: '2099-01-01', aff_link: 'https://go.isclix.com/x', link: 'https://tiki.vn/x', ...extra});

test('only Tiki rows with a code are kept', () => {
 const out = pickTikiRows([row('tikivn', 'KAN45'), row('shopee', 'SP1'), row('tikivn', ''), row('Tiki', 'TK2'), row('lazada', 'LZ')]);
 assert.deepEqual(out.map(r => r.coupons[0].coupon_code), ['KAN45', 'TK2']);
});

test('never overwrite a good file with a much worse one', () => {
 assert.equal(decideWrite(22, 0).write, false);
 assert.equal(decideWrite(22, 10).write, false);
 assert.equal(decideWrite(22, 11).write, true);
 assert.equal(decideWrite(0, 5).write, true);
 assert.equal(decideWrite(0, 0).write, false);
});

test('scan reads every page until a short page and writes the export shape', async () => {
 const pages = {1: [...Array(50)].map((_, i) => row(i % 2 ? 'tikivn' : 'shopee', 'C' + i)), 2: [row('tikivn', 'LAST')]};
 const calls = [];
 const fetchImpl = async url => { calls.push(url); const p = Number(new URL(url).searchParams.get('page')); return {ok: true, status: 200, json: async () => ({data: pages[p] || []})}; };
 let written = null;
 const r = await runTikiVouchersAtJob({token: 't', fetchImpl, pauseMs: 0, readPrev: async () => null, write: async (_p, body) => { written = body; }, outPath: 'x.json'});
 assert.equal(calls.length, 2);
 assert.equal(r.status, 'OK');
 assert.equal(r.rows, 26);
 assert.ok(Array.isArray(written.rows) && written.rows.length === 26);
 assert.match(written.query.note, /token redacted/);
 assert.ok(!JSON.stringify(written).includes('token t'));
});

test('luat 16: deadline saves a page cursor, next run resumes there and merges, lap wraps to page 1', async () => {
 const pages = {1: [...Array(50)].map((_, i) => row('tikivn', 'A' + i)), 2: [...Array(50)].map((_, i) => row('tikivn', 'B' + i)), 3: [row('tikivn', 'END')]};
 const fetchImpl = async url => { const p = Number(new URL(url).searchParams.get('page')); return {ok: true, status: 200, json: async () => ({data: pages[p] || [], total: 101})}; };
 let t = 0; const clock = () => t;
 let state = null, written = null;
 const io = {readState: async () => state, writeState: async s => { state = s; }, readPrev: async () => written, write: async (_p, b) => { written = b; }};
 const slowFetch = async (url, o) => { t += 200000; return fetchImpl(url, o); };
 const r1 = await runTikiVouchersAtJob({token: 't', fetchImpl: slowFetch, pauseMs: 0, clock, deadlineMs: 291000, outPath: 'x.json', ...io});
 assert.equal(r1.pages, 2);
 assert.equal(r1.next_page, 3);
 assert.equal(r1.lap_done, false);
 assert.equal(written.rows.length, 100);
 const r2 = await runTikiVouchersAtJob({token: 't', fetchImpl: slowFetch, pauseMs: 0, clock, deadlineMs: 291000, outPath: 'x.json', ...io});
 assert.equal(r2.start_page, 3);
 assert.equal(r2.lap_done, true);
 assert.equal(r2.next_page, 1);
 assert.equal(r2.total, 101);
 assert.equal(written.rows.length, 101);
});

test('a page that keeps failing keeps the cursor on that page (no skipping)', async () => {
 const fetchImpl = async url => { const p = Number(new URL(url).searchParams.get('page')); if (p === 2) return {ok: false, status: 429, json: async () => ({})}; return {ok: true, status: 200, json: async () => ({data: [...Array(50)].map((_, i) => row('tikivn', 'P' + p + '_' + i))})}; };
 let state = null;
 const r = await runTikiVouchersAtJob({token: 't', fetchImpl, pauseMs: 0, outPath: 'x.json', readState: async () => state, writeState: async s => { state = s; }, readPrev: async () => null, write: async () => {}});
 assert.equal(r.stop, 'ERROR');
 assert.equal(r.next_page, 2);
 assert.equal(state.next_page, 2);
});

test('zero rows is an error, old file kept', async () => {
 const fetchImpl = async () => ({ok: true, status: 200, json: async () => ({data: []})});
 let written = null;
 const r = await runTikiVouchersAtJob({token: 't', fetchImpl, pauseMs: 0, readPrev: async () => ({rows: [1, 2, 3]}), write: async (_p, b) => { written = b; }, outPath: 'x.json'});
 assert.equal(r.status, 'HELD');
 assert.equal(written, null);
});

test('11/12 M2: merchant filter used only when the API really filters (every row Tiki); seen_at fresh for every code, cursor untouched', async () => {
 const fetchImpl = async url => { const u = new URL(url); const m = u.searchParams.get('merchant'); const data = m === 'tikivn' ? [row('tikivn', 'TKA'), row('tikivn', 'TKB')] : [row('shopee', 'SP1')]; return {ok: true, status: 200, json: async () => ({data})}; };
 let state = {next_page: 7, rows_by_code: {OLD: {row: row('tikivn', 'OLD'), seen_at: new Date(Date.now() - 3600e3).toISOString()}}};
 let written = null;
 const r = await runTikiVouchersAtJob({token: 't', fetchImpl, pauseMs: 0, tryMerchantFilter: true, outPath: 'x.json', readState: async () => state, writeState: async s => { state = s; }, readPrev: async () => null, write: async (_p, b) => { written = b; }});
 assert.equal(r.fast.used, 'tikivn');
 assert.equal(state.next_page, 7);
 const codes = written.rows.map(x => x.coupons[0].coupon_code).sort();
 assert.deepEqual(codes, ['OLD', 'TKA', 'TKB']);
 assert.ok(Date.now() - Date.parse(written.rows.find(x => x.coupons[0].coupon_code === 'TKA').seen_at) < 60000);
});

test('11/12 M2: API ignores merchant (mixed rows) -> falls back to the page scan', async () => {
 const pages = {1: [row('tikivn', 'TK1'), row('shopee', 'S1')]};
 const fetchImpl = async url => { const p = Number(new URL(url).searchParams.get('page')); return {ok: true, status: 200, json: async () => ({data: pages[p] || []})}; };
 let written = null;
 const r = await runTikiVouchersAtJob({token: 't', fetchImpl, pauseMs: 0, tryMerchantFilter: true, outPath: 'x.json', readPrev: async () => null, write: async (_p, b) => { written = b; }});
 assert.equal(r.fast.used, false);
 assert.equal(r.fast.why, 'NOT_FILTERED');
 assert.deepEqual(written.rows.map(x => x.coupons[0].coupon_code), ['TK1']);
});
