import test from 'node:test';import assert from 'node:assert/strict';
import {hoanDealCoMa} from '../lib/d1-enrich-from-bundle.mjs';
const mon = (p, i, d, coMa = false) => ({id: `${p}:${i}${coMa ? 'm' : ''}`, platform: p, discountRate: d, pad: 'x'.repeat(100)});
const ke = () => ({items: [...Array.from({length: 5}, (_, i) => mon('shopee', i, 40)), ...Array.from({length: 6}, (_, i) => mon('lazada', i, 10 + i, true)), ...Array.from({length: 3}, (_, i) => mon('tiktokshop', i, 50, true))]});
const ids = s => s.items.filter(x => /m$/.test(x.id)).map(x => x.id);
const tran = (s, max) => () => JSON.stringify(s).length <= max;
test('vua tran san: khong hoan mon nao', () => { const s = ke(), r = hoanDealCoMa(s, ids(s), {lazada: 4}, tran(s, 1e9)); assert.equal(r.hoan, 0); assert.equal(s.items.length, 14); });
test('vuot tran: giu du moc tung san truoc, chi hoan phan du, mon giam it nhat di truoc', () => {
 const s = ke(), max = JSON.stringify(s).length - 2 * JSON.stringify(s.items[5]).length + 5, r = hoanDealCoMa(s, ids(s), {lazada: 4, tiktokshop: 3}, tran(s, max));
 assert.equal(r.vua, true); assert.deepEqual(r.can, {lazada: 4, tiktokshop: 3});
 const lz = s.items.filter(x => x.platform === 'lazada').map(x => x.discountRate);
 assert.ok(lz.length >= 4); assert.ok(!lz.includes(10)); // món giảm 10% (thấp nhất) bị hoãn trước
 assert.equal(s.items.filter(x => x.platform === 'shopee').length, 5); // món có sẵn không bị đụng
 assert.equal(r.giu + r.hoan, 9);
});
test('giu du moc ma van qua tran: bao vua=false, khong cat mon can cho moc', () => {
 const s = ke(), r = hoanDealCoMa(s, ids(s), {lazada: 6, tiktokshop: 3}, tran(s, 10));
 assert.equal(r.vua, false); assert.equal(s.items.filter(x => x.platform === 'lazada').length, 6);
});