import test from 'node:test';
import assert from 'node:assert/strict';
import {guardStrikeVsHistory, histKey} from '../scripts/publish-live-deals-multi.mjs';

const now = Date.parse('2026-12-09T08:00:00Z');
const row = (p) => ({id: p.id, platform: p.platform, observed_at: '2026-12-09T07:00:00Z', payload: JSON.stringify(p)});
const elmich = {id: 'tiki:tiki.vn:62_145206264', domain: 'tiki.vn', platform: 'Tiki', priceVnd: 1872000, listingPriceVnd: 4618000, discountRate: 59};

test('gia gach treo cao hon dinh lich su 30 ngay > 15%: danh dau va ha % ve muc that', () => {
  const hist = new Map([[histKey('tiki.vn', elmich.id), {mx: 2340000, n: 2, tu: '2026-11-29T00:58:36Z'}]]);
  const {rows, flagged} = guardStrikeVsHistory([row(elmich)], hist, now);
  const p = JSON.parse(rows[0].payload);
  assert.equal(flagged, 1);
  assert.equal(p.unverifiedDiscount, true);
  assert.equal(p.list_over_history, true);
  assert.equal(p.discountRate, 20);
  assert.equal(p.listedDiscountRate, 59);
});
test('gia gach trong khoang lich su: giu nguyen', () => {
  const hist = new Map([[histKey('tiki.vn', elmich.id), {mx: 4500000, n: 5, tu: '2026-11-20T00:00:00Z'}]]);
  const {flagged, rows} = guardStrikeVsHistory([row(elmich)], hist, now);
  assert.equal(flagged, 0); assert.equal(JSON.parse(rows[0].payload).discountRate, 59);
});
test('lich su moi do < 3 ngay hoac khong co: khong doan; 1 dong cu = gia dung yen thi van chan', () => {
  assert.equal(guardStrikeVsHistory([row(elmich)], new Map([[histKey('tiki.vn', elmich.id), {mx: 1872000, n: 1, tu: '2026-11-15T00:00:00Z'}]]), now).flagged, 1);
  for (const h of [{mx: 2340000, n: 3, tu: '2026-12-08T00:00:00Z'}]) {
    const {flagged} = guardStrikeVsHistory([row(elmich)], new Map([[histKey('tiki.vn', elmich.id), h]]), now);
    assert.equal(flagged, 0);
  }
  assert.equal(guardStrikeVsHistory([row(elmich)], new Map(), now).flagged, 0);
});