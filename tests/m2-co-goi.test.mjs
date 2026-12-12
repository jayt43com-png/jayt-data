import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {packPayload, unpackPayload} from '../lib/payload-compact.mjs';
import {doCoGoi} from '../lib/snapshot-size-budget.mjs';
import {ghiLichSu} from '../scripts/publish-live-deals-multi.mjs';
import {d1LyDo} from '../scripts/price-feed-job.mjs';

const body = () => ({snapshot: {shelves: [{id: 'deals', items: [{id: 'a'}]}, {id: 'vouchers-tiki', items: []}]}, routes: [{goPath: '/go/a', redirect_report: {x: 'y'.repeat(200)}}, {goPath: '/go/b'}], input: {books: ['sách', 1]}});

test('nén brotli rồi mở lại y nguyên; gói gzip cũ vẫn đọc được và được nén lại', () => {
 const goc = body(), p = packPayload(goc);
 assert.match(p.packed, /^br:/); assert.deepEqual(unpackPayload(p), goc); assert.equal(packPayload(p), p);
 const cu = {...p, packed: gzipSync(JSON.stringify({input: goc.input, reports: {'/go/a': goc.routes[0].redirect_report}})).toString('base64')};
 assert.deepEqual(unpackPayload(cu), goc);
 const lai = packPayload(cu); assert.match(lai.packed, /^br:/); assert.deepEqual(unpackPayload(lai), goc);
});
test('bộ đo cỡ: báo động đúng từ 85% trần', () => {
 const b = body(), n = Buffer.byteLength(JSON.stringify(b));
 assert.equal(doCoGoi(b, {max: n}).tong, n);
 assert.match(doCoGoi(b, {max: Math.floor(n / 0.85)}).dong, /::warning::GOI_CO_85/);
 assert.doesNotMatch(doCoGoi(b, {max: Math.ceil(n / 0.84)}).dong, /::warning::/);
});
test('ghi lịch sử giá: mỗi câu không quá 100 tham số, đủ mọi dòng', async () => {
 const rows = Array.from({length: 50}, (_, i) => ({platform: 'Lazada', observed_at: '2026-12-12T00:00:00.000Z', payload: JSON.stringify({id: 'lazada:' + i, domain: 'lazada.vn', priceVnd: 1000 + i, discountRate: 30})}));
 const c = []; const n = await ghiLichSu(async (sql, p) => { c.push(p.length); assert.equal((sql.match(/\?/g) || []).length, p.length); }, rows, new Map(), '2026-12-12T00:00:00.000Z');
 assert.equal(n, 50); assert.ok(Math.max(...c) <= 100); assert.equal(c.reduce((a, b) => a + b), 300);
});
test('lý do lỗi D1: chỉ mã và tên cột, không có giá trị', () => {
 assert.equal(d1LyDo([{message: 'FEED_OUT_OF_ORDER: SQLITE_CONSTRAINT'}]), 'FEED_OUT_OF_ORDER');
 assert.equal(d1LyDo([{message: 'UNIQUE constraint failed: prices.spid: SQLITE_CONSTRAINT'}]), 'UNIQUE constraint failed: prices.spid');
 assert.equal(d1LyDo([{message: 'bi mat abc'}]), null); assert.equal(d1LyDo(undefined), null);
});