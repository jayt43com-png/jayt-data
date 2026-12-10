import test from 'node:test'; import assert from 'node:assert/strict'; import {goiDat, ganGoi} from '../scripts/dn-keo-d1.mjs';
const now = Date.parse('2026-12-09T00:00:00Z'), o = i => ({id: 'a' + i, name: 'Quán', val: '1+1', line: 'mua 1 tặng 1'}), g = (n = 8, luc = '2026-12-08T22:00:00Z') => ({luc, cua: {}, items: Array.from({length: n}, (_, i) => o(i))});
test('gói đủ thì nhận', () => assert.equal(goiDat(g(), now), ''));
test('ít ưu đãi, gói cũ, thiếu trường thì giữ lại', () => { assert.ok(goiDat(g(5), now)); assert.ok(goiDat(g(8, '2026-12-05T00:00:00Z'), now)); const x = g(); x.items[0].val = ''; assert.ok(goiDat(x, now)); });
test('không đè gói mới hơn, không đụng trường khác', () => { const p = {snapshot: {shelves: [1], dnKeo: g(8, '2026-12-08T23:00:00Z')}, routes: [2]}; assert.equal(ganGoi(p, g()), false); const q = {snapshot: {shelves: [1]}, routes: [2]}; assert.equal(ganGoi(q, g()), true); assert.deepEqual(q.snapshot.shelves, [1]); assert.deepEqual(q.routes, [2]); });
test('layGoi: lay goi dang co trong payload (co hoac khong boc snapshot), khong co thi null', async () => {
 const {layGoi} = await import('../scripts/dn-keo-d1.mjs');
 const g = {luc: '2026-12-10T10:00:00Z', cua: 1, items: [{id: 'a'}]};
 assert.equal(layGoi({snapshot: {dnKeo: g}}), g);
 assert.equal(layGoi({dnKeo: g}), g);
 assert.equal(layGoi({snapshot: {}}), null);
 assert.equal(layGoi({snapshot: {dnKeo: {luc: 'x'}}}), null);
});
