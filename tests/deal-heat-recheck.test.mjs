// 10/12 M3: kiem lai deal dang hien theo do nong (lop b).
import test from 'node:test';
import assert from 'node:assert/strict';
import {pickBatch, planUpdates, runHeatRecheck, HOT_COUNT, ROTATE_SLICES} from '../scripts/deal-heat-recheck.mjs';

const mk = (i, platform = 'Tiki', discountRate = i) => ({id: 'd' + String(i).padStart(3, '0'), deal: {platform, discountRate, priceVnd: 100000, listingPriceVnd: 200000, sourceUrl: `https://tiki.vn/a-p${i + 1}.html?spid=${i + 1}`}});

test('pickBatch: mon nong moi luot, mon con lai moi mon duoc soat dung 1 lan sau ROTATE_SLICES luot', () => {
  const rows = Array.from({length: 300}, (_, i) => mk(i)).concat([mk(999, 'Shopee', 99)]);
  const seen = new Map();
  for (let k = 0; k < ROTATE_SLICES; k++) {
    const b = pickBatch(rows, k * 30 * 60000);
    assert.equal(b.hot.length, HOT_COUNT);
    assert.ok(b.hot.every((r) => r.deal.discountRate >= 240), 'nong = giam sau nhat');
    for (const r of b.slice) seen.set(r.id, (seen.get(r.id) || 0) + 1);
  }
  assert.equal(seen.size, 300 - HOT_COUNT);
  assert.ok([...seen.values()].every((n) => n === 1));
  assert.ok(!pickBatch(rows, 0).hot.some((r) => r.deal.platform === 'Shopee'), 'san chua soat duoc trang khong vao luot');
});

test('planUpdates: an het hang/gia tang kem ly do, ghi so luong co gio doc, san bi chan khong an', () => {
  const now = '2026-12-10T06:00:00.000Z';
  const r = planUpdates([
    {id: 'a', platform: 'Tiki', url: 'u-a', j: {verdict: 'het-hang'}},
    {id: 'b', platform: 'Tiki', url: 'u-b', j: {verdict: 'gia-tang', pagePrice: 150000}},
    {id: 'c', platform: 'Tiki', url: 'u-c', j: {verdict: 'dung', stockLeft: 7, sold: 120}},
    {id: 'd', platform: 'Lazada', url: 'u-d', j: {verdict: 'het-hang'}},
    {id: 'e', platform: 'Lazada', url: 'u-e', j: {verdict: 'khong-soat-duoc'}},
    {id: 'f', platform: 'Lazada', url: 'u-f', j: {verdict: 'khong-soat-duoc'}},
  ], now);
  assert.deepEqual(r.hide, [{id: 'a', reason: 'het-hang'}, {id: 'b', reason: 'gia-tang'}]);
  assert.deepEqual(r.stock, [{id: 'c', verifiedAt: now, stock_left: 7, stock_read_at: now, stock_source: 'u-c', sold: 120, sold_read_at: now}]);
  assert.equal(r.report.Lazada.sanBiChan, true);
  assert.equal(r.report.Lazada.an, 0);
});

test('runHeatRecheck: an mon tren D1 va doi moc phien ban; khong co so thi khong ghi truong so luong', async () => {
  const sqls = [];
  const rows = [mk(1), mk(2)];
  const query = async (sql, params) => { sqls.push([sql, params]); return sql.startsWith('SELECT') ? {results: rows.map((r) => ({id: r.id, payload: JSON.stringify(r.deal)}))} : {results: []}; };
  const fetcher = async (url) => url.includes('/products/2?') ? {state: 'read', price: 100000, inStock: false} : {state: 'read', price: 100000, inStock: true};
  const r = await runHeatRecheck({query, fetcher, now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(r.hidden, 1);
  assert.equal(r.stockUpdated, 0);
  assert.ok(sqls.some(([s, p]) => s.includes('SET observed_at') && p[1] === 'het-hang' && p[3] === 'd001'));
  assert.ok(sqls.some(([s]) => s.includes('SET published_at')));
  assert.ok(!sqls.some(([s, p]) => s.includes('json_set') && p.includes('$.stock_left')));
});

test('runHeatRecheck: 404 chap chon (lan 2 doc duoc) khong an mon', async () => {
  const rows = [mk(1, 'Lazada')];
  const query = async (sql) => sql.startsWith('SELECT') ? {results: rows.map((r) => ({id: r.id, payload: JSON.stringify(r.deal)}))} : {results: []};
  let n = 0;
  const fetcher = async () => (++n === 1 ? {state: 'gone'} : {state: 'read', price: null, inStock: true});
  const r = await runHeatRecheck({query, fetcher, now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(r.hidden, 0);
  assert.equal(n, 2);
});

test('tu sua gia: san re hon > 0,5% => gia the = gia san, bo gia sau ma cu, doi moc phien ban', async () => {
  const rows = [{id: 'c1', deal: {platform: 'CellphoneS', discountRate: 40, priceVnd: 3490000, listingPriceVnd: 5000000, sourceUrl: 'https://cellphones.com.vn/a.html'}}];
  const sqls = [];
  const query = async (sql, params) => { sqls.push([sql, params]); return sql.startsWith('SELECT') ? {results: rows.map((r) => ({id: r.id, payload: JSON.stringify(r.deal)}))} : {results: []}; };
  const r = await runHeatRecheck({query, fetcher: async () => ({state: 'read', price: 2990000, inStock: true}), now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(r.priceFixed, 1);
  const upd = sqls.find(([s]) => s.includes('json_remove'));
  assert.ok(upd && upd[0].includes('$.final_price_view') && upd[1][0] === 2990000 && upd[1][2] === 3490000 && upd[1][4] === 40);
  assert.ok(sqls.some(([s]) => s.includes('SET published_at')));
  const same = await runHeatRecheck({query, fetcher: async () => ({state: 'read', price: 3495000, inStock: true}), now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(same.priceFixed, 0, 'lech <= 0,5% giu nguyen');
});

import {keepHeatVerdict} from '../scripts/publish-live-deals-multi.mjs';
test('vong 2 gio khong dua lai mon may kiem vua an, giu gia da sua khi nguon con gia cu', () => {
  const now = Date.UTC(2026, 11, 10, 8), h = ms => new Date(now - ms).toISOString();
  const row = (id, price) => ({id, platform: 'CellphoneS', observed_at: h(0), payload: JSON.stringify({id, priceVnd: price, discountRate: 50, final_price_view: {x: 1}})});
  const olds = new Map([
    ['an', {hiddenReason: 'het-hang', hiddenAt: h(3600e3)}],
    ['an-cu', {hiddenReason: 'het-hang', hiddenAt: h(25 * 3600e3)}],
    ['sua', {priceVnd: 375000, verifiedPriceVnd: 375000, priceFixedFrom: 390000, priceFixedAt: h(3600e3), discountRate: 53}],
    ['sua-nguon-moi', {priceVnd: 375000, priceFixedFrom: 390000, priceFixedAt: h(3600e3)}]
  ]);
  const {rows, kept} = keepHeatVerdict([row('an', 1), row('an-cu', 1), row('sua', 390000), row('sua-nguon-moi', 360000), row('moi', 5)], olds, now);
  assert.deepEqual(rows.map(r => r.id), ['an-cu', 'sua', 'sua-nguon-moi', 'moi']);
  assert.deepEqual(kept, {hidden: 1, fixed: 1});
  const s = JSON.parse(rows[1].payload);
  assert.equal(s.priceVnd, 375000); assert.equal(s.discountRate, 53); assert.equal(s.final_price_view, undefined);
  assert.equal(JSON.parse(rows[2].payload).priceVnd, 360000);
});
