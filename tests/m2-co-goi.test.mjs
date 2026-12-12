import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {packPayload, unpackPayload} from '../lib/payload-compact.mjs';
import {doCoGoi} from '../lib/snapshot-size-budget.mjs';
import {ghiLichSu} from '../scripts/publish-live-deals-multi.mjs';
import {appendCouponDeals, conHan, hoanDealCoMa} from '../lib/d1-enrich-from-bundle.mjs';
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

test('món thêm vào gói phải qua được bộ lọc của Worker: giờ kiểm thật + hạn 24 giờ; không có giờ thật thì không bịa', () => {
 const now = Date.parse('2026-12-12T16:00:00Z'), gio = '2026-12-12T15:00:00.000Z';
 const mon = (id, extra) => ({id, platform: 'Lazada', name: 'Loa ' + id, domain: 'lazada.vn', priceVnd: 100000, price_after_coupon: 90000, image: 'https://x.vn/a.jpg', goPath: '/go/' + id, affiliateUrl: 'https://go.isclix.com/x', sourceUrl: 'https://www.lazada.vn/' + id, best_coupon: {expires_at: '2026-12-31T00:00:00Z'}, ...extra});
 const snap = {shelves: [{id: 'deals', items: []}]};
 appendCouponDeals(snap, {shelves: []}, {now, liveDealsMulti: [mon('a', {sourceUpdatedAt: gio}), mon('b', {observedAt: gio})]});
 const [a, b] = snap.shelves[0].items;
 assert.equal(a.title, 'Loa a'); assert.equal(a.source.checkedAt, gio); assert.equal(a.expiresAt, '2026-12-13T15:00:00.000Z'); assert.equal(conHan(a, now), true);
 assert.equal('affiliateUrl' in a || 'name' in a || 'url' in a.source, false);
 assert.equal(b.source, undefined); assert.equal(conHan(b, now), false);
 const r = hoanDealCoMa(snap.shelves[0], ['b', 'a'], {}, () => snap.shelves[0].items.length <= 1, now);
 assert.equal(r.giu, 1); assert.deepEqual(snap.shelves[0].items.map(x => x.id), ['a']);
});
