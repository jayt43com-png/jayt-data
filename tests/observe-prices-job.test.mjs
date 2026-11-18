import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {shopeeObservations, lazadaObservations, runObservePrices} from '../scripts/observe-prices-job.mjs';

const at = '2026-11-16T03:00:00.000Z';
const aff = id => 'https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent('https://shopee.vn/product/1/' + id);
const shopee = (id, price, extra = {}) => ({product_id: '322_' + id, sku: String(id), price, discount: 0, aff_link: aff(id), ...extra});

test('shopee: observes the current price (never the discount field), drops junk', () => {
 const {records, dropped} = shopeeObservations([shopee(1883188797, 200000), shopee(1883188798, 0), shopee(1883188799, -5), shopee(1883188800, 31000000), shopee(1883188797, 190000), shopee('ab', 5000), {product_id: '322_1883188801', price: 5000, aff_link: 'https://go.isclix.com/x?url=' + encodeURIComponent('http://shopee.vn/p')}], {observedAt: at});
 assert.deepEqual(records.map(r => [r.id, r.price_vnd]), [['shopee:1883188797', 200000]]);
 assert.equal(records[0].source_kind, 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED');
 assert.equal(records[0].source_url, 'https://shopee.vn/product/1/1883188797');
 assert.deepEqual(dropped, {PRICE_INVALID: 2, PRICE_ABOVE_CEILING: 1, DUPLICATE: 1, PRODUCT_ID: 1, SOURCE_URL: 1});
});

test('lazada: sale price of in-stock products outside the hotel category and under the ceiling', () => {
 const offer = (id, price, extra = {}) => ({product_id: String(id), sale_price: price, category_l1: '1', out_of_stock: false, product_url: `https://www.lazada.vn/products/pdp-i${id}.html`, ...extra});
 const {records, dropped} = lazadaObservations([offer(111, 45000), offer(222, 58081710000), offer(333, 9000, {category_l1: '2959'}), offer(444, 9000, {out_of_stock: true}), offer(555, 8000, {product_url: 'https://evil.example/x'}), offer(111, 44000), offer('x', 1000)], {observedAt: at});
 assert.deepEqual(records.map(r => [r.id, r.price_vnd, r.source_kind]), [['lazada:111', 45000, 'LAZADA_OPEN_API_PRICE_OBSERVED']]);
 assert.deepEqual(dropped, {PRICE_ABOVE_CEILING: 1, CATEGORY_BLOCKED: 1, OUT_OF_STOCK: 1, SOURCE_URL: 1, DUPLICATE: 1, PRODUCT_ID: 1});
});

test('run: writes one point per product to shopee.jsonl (no fixture file), nothing without a token', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-'));
 try {
  let calls = 0;
  const fetchImpl = async () => ({status: 200, json: async () => ({data: ++calls === 1 ? [shopee(1883188797, 200000), shopee(1883188798, 87700)] : []})});
  const now = Date.parse(at);
  const none = await runObservePrices({root: dir, now, env: {}, historyDir: dir, refreshLazada: false});
  assert.equal(none.shopee, null);
  const result = await runObservePrices({root: dir, now, env: {ACCESSTRADE_API_TOKEN: 't'}, fetchImpl, historyDir: dir, pages: 2, refreshLazada: false});
  assert.equal(result.shopee.accepted, 2);
  const lines = (await readFile(join(dir, 'shopee.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map(l => [l.item_id, l.price_vnd]).sort(), [['shopee:1883188797', 200000], ['shopee:1883188798', 87700]]);
 } finally { await rm(dir, {recursive: true, force: true}); }
});