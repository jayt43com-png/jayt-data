import test from 'node:test';
import assert from 'node:assert/strict';
import {fitSnapshotBudget, assertSnapshotSize, snapshotTooLarge} from '../lib/snapshot-size-budget.mjs';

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

test('qua tran: assert nem loi, khong ghi', () => {
 assert.throws(() => assertSnapshotSize(big(11), 10), {code: 'SNAPSHOT_PAYLOAD_TOO_LARGE'});
 assert.equal(assertSnapshotSize(big(10), 10), 10);
 assert.equal(snapshotTooLarge(big(5), 10), null);
});
