import test from 'node:test';
import assert from 'node:assert/strict';
import {appendCouponDeals} from '../lib/d1-enrich-from-bundle.mjs';

const NOW = Date.parse('2026-12-11T03:00:00Z');
const cp = {voucher_id: 'v', expires_at: '2026-12-12T00:00:00Z'};
const item = (id, p, extra = {}) => ({id, platform: p, priceVnd: 100000, price_after_coupon: 80000, best_coupon: cp, image: 'https://img/x.jpg', goPath: '/go/' + id, ...extra});

test('appendCouponDeals: them deal co ma con han vao cuoi ke, khong thay mon dang co', () => {
 const snap = {shelves: [{id: 'deals', items: [{id: 'a', platform: 'Tiki'}]}]};
 const bundle = {shelves: [{id: 'deals', items: [item('a', 'Tiki'), item('l1', 'Lazada'), item('l2', 'Lazada')]}, {id: 'other', items: [item('c1', 'CellphoneS'), item('l1', 'Lazada')]},
  {id: 'vouchers-lazada', items: [item('v1', 'Lazada')]}]};
 const r = appendCouponDeals(snap, bundle, {now: NOW});
 assert.deepEqual(snap.shelves[0].items.map(x => x.id), ['a', 'l1', 'l2', 'c1']);
 assert.deepEqual(r.byPlatform, {Lazada: 2, CellphoneS: 1});
});

test('appendCouponDeals: bo ma het han, gia sau ma khong nho hon, anh khong https, khong /go', () => {
 const snap = {shelves: [{id: 'deals', items: []}]};
 const bundle = {shelves: [{id: 'deals', items: [
  item('x1', 'Lazada', {best_coupon: {...cp, expires_at: '2026-12-10T00:00:00Z'}}),
  item('x2', 'Lazada', {price_after_coupon: 100000}),
  item('x3', 'Lazada', {image: '/assets/a.webp'}),
  item('x4', 'Lazada', {goPath: ''}),
 ]}]};
 assert.equal(appendCouponDeals(snap, bundle, {now: NOW}).added, 0);
});
