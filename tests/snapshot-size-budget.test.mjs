import test from 'node:test';
import assert from 'node:assert/strict';
import {fitSnapshotBudget, assertSnapshotSize, snapshotTooLarge, balanceDeals} from '../lib/snapshot-size-budget.mjs';

const big = n => 'x'.repeat(n);
const body = () => ({
 snapshot: {shelves: [{id: 'deals', items: [{id: 'a'}, {id: 'b'}]}],
  productDetails: Array.from({length: 300}, (_, i) => ({id: i === 0 ? 'a' : 'p' + i, price_series: Array.from({length: 29}, (_, k) => k), similar: big(200)}))},
 routes: [{goPath: '/go/a'}],
 resolver: {links: [{goPath: '/go/a', pad: big(5000)}, {goPath: '/go/z'}], catalog: Array.from({length: 1500}, (_, i) => ({id: 'c' + i, pad: big(300)}))},
});

test('goi nho: khong cat gi', () => {
 const b = {snapshot: {shelves: []}, routes: []};
 const r = fitSnapshotBudget(b, {max: 1e6});
 assert.equal(r.fits, true); assert.deepEqual(r.steps, []);
});

test('goi lon: cat theo bac toi khi vua tran, giu mon tren ke', () => {
 const b = body();
 const r = fitSnapshotBudget(b, {max: 200000});
 assert.equal(r.fits, true);
 assert.ok(r.after <= 200000 && r.before > 200000);
 assert.equal(b.snapshot.productDetails[0].id, 'a', 'mon tren ke giu dau');
 assert.ok(b.snapshot.productDetails[0].price_series.length <= 12);
 assert.deepEqual(b.resolver.links.map(l => l.goPath), ['/go/z'], 'link trung routes bi bo');
});

test('deals-250: chia deu theo san, giu deal co ma, giu thu tu', () => {
 const items = [...Array.from({length: 300}, (_, i) => ({id: 't' + i, platform: 'tiki'})), ...Array.from({length: 40}, (_, i) => ({id: 'c' + i, platform: 'cellphones', best_coupon: i < 5 ? {voucher_id: 'v'} : undefined}))];
 const out = balanceDeals(items, 250);
 assert.equal(out.length, 250);
 assert.equal(out.filter(x => x.platform === 'cellphones').length, 40);
 assert.equal(out.filter(x => x.best_coupon).length, 5);
 assert.equal(out[0].id, 't0');
});

test('qua tran: assert nem loi, khong ghi', () => {
 assert.throws(() => assertSnapshotSize(big(11), 10), {code: 'SNAPSHOT_PAYLOAD_TOO_LARGE'});
 assert.equal(assertSnapshotSize(big(10), 10), 10);
 assert.equal(snapshotTooLarge(big(5), 10), null);
});

test('luat 22: khong bac nao cat ke deals du gói qua tran', () => {
 const b = body(); b.snapshot.shelves[0].items = Array.from({length: 600}, (_, i) => ({id: 'd' + i, platform: i % 2 ? 'tiki' : 'lazada', best_coupon: {voucher_id: 'v'}}));
 const r = fitSnapshotBudget(b, {max: 1000});
 assert.equal(b.snapshot.shelves[0].items.length, 600);
 assert.equal(b.snapshot.shelves[0].items.filter(x => x.best_coupon).length, 600);
 assert.equal(r.steps.includes('deals-250'), false);
});
