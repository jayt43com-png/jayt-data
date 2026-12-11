// 11/12 M2: ma:<san> refresh every 30 min — drops expired / not AVAILABLE / reported dead, gate not fewer, one platform's error does not block others.
import test from 'node:test';
import assert from 'node:assert/strict';
import {usable, refreshOne, refreshMaKv} from '../scripts/ma-kv-refresh.mjs';

const now = Date.parse('2026-12-11T10:00:00Z');
const v = (id, o = {}) => ({id, code: 'C' + id, status: 'AVAILABLE', expiresAt: '2026-12-20T00:00:00Z', goPath: '/go/' + id, ...o});

test('usable: expired, used up and reported dead are dropped', () => {
 assert.equal(usable(v('a'), now), true);
 assert.equal(usable(v('b', {expiresAt: '2026-12-11T09:00:00Z'}), now), false);
 assert.equal(usable(v('c', {status: 'USED_UP'}), now), false);
 assert.equal(usable(v('d'), now, new Set(['d'])), false);
});

test('refreshOne: union with live shelf, expired removed, gate not fewer than usable prev', () => {
 const prev = {items: [v('a'), v('b', {expiresAt: '2026-12-11T09:00:00Z'})], routes: [{goPath: '/go/a'}]};
 const r = refreshOne(prev, {items: [v('a'), v('n')]}, {now});
 assert.equal(r.write, true);
 assert.deepEqual(r.items.map(x => x.id), ['a', 'n']);
 assert.equal(r.dropped, 1);
 assert.deepEqual(r.routes.map(x => x.goPath), ['/go/a']);
 assert.equal(refreshOne({items: [v('b', {expiresAt: '2026-12-11T09:00:00Z'})]}, null, {now}).why, 'EMPTY');
 const big = {items: [...Array(10)].map((_, i) => v('x' + i, {expiresAt: i < 6 ? '2026-12-11T09:00:00Z' : '2026-12-20T00:00:00Z'}))};
 assert.equal(refreshOne(big, null, {now}).why, 'DROP_OVER_HALF');
});

test('refreshMaKv: per-platform upsert, one failing platform does not block the rest', async () => {
 const writes = [];
 const query = async (sql, params) => {
  if (/FROM jayt_kv/.test(sql)) return {results: [{key: 'ma:shopee', payload: JSON.stringify({items: [v('s1')]})}, {key: 'ma:tiki', payload: JSON.stringify({items: [v('t1')]})}]};
  if (/site_snapshot_current/.test(sql)) return {results: [{s: JSON.stringify([{id: 'vouchers-lazada', items: [v('l1')]}, {id: 'vouchers-tiktokshop', items: [v('k1')]}, {id: 'vouchers-cellphones', items: [v('c1')]}])}]};
  if (/coupon_votes/.test(sql)) return {results: []};
  if (/INSERT/.test(sql)) { if (params[0] === 'ma:tiki') throw new Error('boom'); writes.push(params[0]); return {results: []}; }
  return {results: []};
 };
 const r = await refreshMaKv({query, now});
 assert.deepEqual(writes.sort(), ['ma:cellphones', 'ma:lazada', 'ma:shopee', 'ma:tiktok']);
 assert.match(r.errors['ma:tiki'], /boom/);
 assert.equal(r.status, 'PARTIAL');
});
