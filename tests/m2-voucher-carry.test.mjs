// 10/12 M2: bản D1 ghi đè (máy nhà, không có bước bù mã) không được làm rơi mã 4 sàn còn hạn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {carryLiveVouchers} from '../scripts/build-snapshot.mjs';

const now = Date.parse('2026-12-10T05:00:00Z');
const go = n => '/go/snapshot-' + String(n).padStart(24, '0');
const route = (n, dest = 'https://www.lazada.vn/') => ({goPath: go(n), status: 'verified', fixtureOnly: false, platform: 'lazada',
 destination_url: dest, aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(dest)});
const v = (n, exp) => ({id: 'lz' + n, code: 'LZ' + n, goPath: go(n), expiresAt: exp});
const later = '2026-12-12T00:00:00Z', past = '2026-12-09T00:00:00Z';
const previous = () => ({snapshot: {generatedAt: '2026-12-10T04:02:10Z', shelves: [
 {id: 'vouchers-lazada', title: 'Lazada', status: 'READY', items: [v(1, later), v(2, later), v(3, past), {id: 'lz4', code: 'LZ4', goPath: go(4)}]},
 {id: 'vouchers-shopee', items: [{id: 'sp1', goPath: go(9), expiresAt: later}]}, {id: 'deals', items: [{id: 'd1'}]}]},
 routes: [route(1), route(2), route(3), route(4)]});
const body = () => ({snapshot: {generatedAt: '2026-12-10T04:10:26Z', shelves: [{id: 'vouchers-shopee', items: [{id: 'sp1', goPath: go(9)}]},
 {id: 'vouchers-lazada', status: 'EMPTY', items: []}]}, routes: [route(9, 'https://shopee.vn/')]});

test('mang mã Lazada còn hạn + route của nó; bỏ mã hết hạn và mã không có hạn', () => {
 const b = body(), out = carryLiveVouchers(b, previous(), {now, maxBytes: 8e6});
 assert.deepEqual(out.vouchers, {lazada: 2});
 const lz = b.snapshot.shelves.find(s => s.id === 'vouchers-lazada');
 assert.deepEqual(lz.items.map(x => x.id), ['lz1', 'lz2']); assert.equal(lz.status, 'READY');
 assert.deepEqual(b.routes.map(r => r.goPath).sort(), [go(1), go(2), go(9)].sort());
});
test('không nhân đôi mã đã có (Shopee sp1) và không đụng kệ deal', () => {
 const b = body(); carryLiveVouchers(b, previous(), {now, maxBytes: 8e6});
 assert.equal(b.snapshot.shelves.find(s => s.id === 'vouchers-shopee').items.length, 1);
 assert.equal(b.snapshot.shelves.some(s => s.id === 'deals'), false);
});
test('bản D1 cũ hơn 24 giờ hoặc không có -> không mang', () => {
 const old = previous(); old.snapshot.generatedAt = '2026-12-09T04:00:00Z';
 assert.equal(carryLiveVouchers(body(), old, {now, maxBytes: 8e6}), null);
 assert.equal(carryLiveVouchers(body(), null, {now, maxBytes: 8e6}), null);
});
test('mã không có route hợp lệ thì không mang (đường mua phải tới sàn)', () => {
 const p = previous(); p.routes = [];
 assert.equal(carryLiveVouchers(body(), p, {now, maxBytes: 8e6}), null);
});
test('biên trần dung lượng: vượt maxBytes thì giữ lại, không ghi', () => {
 const b = body(), out = carryLiveVouchers(b, previous(), {now, maxBytes: 10});
 assert.equal(out, null); assert.equal(b.snapshot.shelves.find(s => s.id === 'vouchers-lazada').items.length, 0);
});
