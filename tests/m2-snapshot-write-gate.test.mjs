import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotWriteGate, snapshotStats} from '../lib/snapshot-write-gate.mjs';

const deal = (platform, coupon) => ({id: platform + Math.random(), platform, ...(coupon ? {best_coupon: {code: 'X'}} : {})});
const snap = ({shopee = 3, tiki = 2, places = 3, priced = 2, coupons = 0} = {}) => ({snapshot: {shelves: [
 {id: 'deals', items: [...Array(shopee)].map((_, i) => deal('shopee', i < coupons)).concat([...Array(tiki)].map(() => deal('tiki')))},
 {id: 'danang-places', items: [...Array(places)].map((_, i) => ({id: 'q' + i, ...(i < priced ? {priceVnd: 30000} : {})}))}
]}});

test('cong chung: dat khi khong it hon va trong tran', () => {
 const g = snapshotWriteGate({next: snap({shopee: 4}), current: snap(), max: 1e6});
 assert.equal(g.ok, true); assert.deepEqual(g.why, []);
});

test('cong chung: chan khi qua tran co', () => {
 const g = snapshotWriteGate({next: snap(), current: snap(), max: 100});
 assert.equal(g.ok, false); assert.match(g.why[0], /^co \d+ > tran 100/);
});

test('cong chung: chan deal theo san, ke Da Nang, quan co gia rot', () => {
 const g = snapshotWriteGate({next: snap({tiki: 1, places: 2, priced: 0}), current: snap(), max: 1e6});
 assert.equal(g.ok, false);
 assert.ok(g.why.includes('deal tiki 1 < 2'));
 assert.ok(g.why.includes('ke danang-places 2 < 3'));
 assert.ok(g.why.includes('quan co gia 0 < 2'));
});

test('cong chung: deal co ma chi xet o duong UPDATE', () => {
 const cur = snap({coupons: 2}), next = snap({coupons: 0});
 assert.equal(snapshotWriteGate({next, current: cur, max: 1e6}).ok, true);
 assert.equal(snapshotWriteGate({next, current: cur, max: 1e6, checkCoupons: true}).ok, false);
});

test('cong chung: dong dang chay qua tran thi chi chan co, cho hut thanh canh bao', () => {
 const cur = snap(), curText = JSON.stringify(cur) + ' '.repeat(5000);
 const g = snapshotWriteGate({next: snap({tiki: 1}), current: cur, currentText: curText, max: 3000});
 assert.equal(g.ok, true); assert.deepEqual(g.warn, ['deal tiki 1 < 2']);
});

test('snapshotStats dem theo san va quan co gia', () => {
 const s = snapshotStats(snap(), '{}');
 assert.deepEqual(s.deals, {shopee: 3, tiki: 2}); assert.equal(s.dnPriced, 2); assert.equal(s.bytes, 2);
});

test('12/12 M1: snapshot-probe dealDrop so goi cuoi voi goi truoc vong theo san', async () => {
 const {dealDrop} = await import('../scripts/snapshot-probe.mjs');
 const s = (n, m) => JSON.stringify({snapshot: {shelves: [{id: 'deals', items: [...Array(n)].map(() => ({platform: 'lazada'})).concat([...Array(m)].map(() => ({platform: 'tiktokshop', added_by: 'd1-enrich'})))}]}});
 assert.deepEqual(dealDrop(s(10, 5), s(12, 5)), []);
 assert.deepEqual(dealDrop(s(10, 5), s(12, 4)), ['deal tiktokshop 4 < 5']);
});

test('20/12 TĐH: danang-events da ket thuc duoc tru khoi muc so; su kien con han rot van bi chan', () => {
 const mkEv = (events, generatedAt) => ({snapshot: {generatedAt, shelves: [{id: 'danang-events', items: events}]}});
 const cur = mkEv([
  {id: 'e1', end_date: '2026-12-19', expiresAt: '2026-12-19T16:59:00.000Z'},
  {id: 'e2', end_date: '2026-12-19', expiresAt: '2026-12-19T16:59:00.000Z'},
  {id: 'e3', end_date: '2026-12-20', expiresAt: '2026-12-20T16:59:00.000Z'},
  {id: 'e4', end_date: '2026-12-22', expiresAt: '2026-12-22T13:33:00.000Z'}
 ], '2026-12-19T14:05:00.000Z');
 const next2 = mkEv([
  {id: 'e3', end_date: '2026-12-20', expiresAt: '2026-12-20T16:59:00.000Z'},
  {id: 'e4', end_date: '2026-12-22', expiresAt: '2026-12-22T13:33:00.000Z'}
 ], '2026-12-20T09:15:00.000Z');
 const gOk = snapshotWriteGate({next: next2, current: cur, max: 1e6});
 assert.equal(gOk.ok, true);
 assert.ok(gOk.warn.some(w => /danang-events bo 2 su kien da het han/.test(w)));
 // Neu su kien con han cung rot (1 < 2) van phai chan!
 const next1 = mkEv([{id: 'e4', end_date: '2026-12-22', expiresAt: '2026-12-22T13:33:00.000Z'}], '2026-12-20T09:15:00.000Z');
 const gFail = snapshotWriteGate({next: next1, current: cur, max: 1e6});
 assert.equal(gFail.ok, false);
 assert.ok(gFail.why.includes('ke danang-events 1 < 2'));
});
