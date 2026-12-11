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

test('zero rows is an error, old file kept', async () => {
 const fetchImpl = async () => ({ok: true, status: 200, json: async () => ({data: []})});
 let written = null;
 const r = await runTikiVouchersAtJob({token: 't', fetchImpl, pauseMs: 0, readPrev: async () => ({rows: [1, 2, 3]}), write: async (_p, b) => { written = b; }, outPath: 'x.json'});
 assert.equal(r.status, 'HELD');
 assert.equal(written, null);
});
