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
test('trang datafeed có NaN không phải JSON: đọc được, trang hỏng hẳn thì bỏ qua, các trang khác vẫn vào (V2-11111)', async () => {
 const {runObservePrices} = await import('../scripts/observe-prices-job.mjs');
 const dir = await mkdtemp(join(tmpdir(), 'obs-nan-'));
 const page = n => ({status: 200, text: async () => '{"data":[{"sku":"' + (1000000 + n) + '","product_id":"322_' + (1000000 + n) + '","price":99000,"discount":0,"desc": NaN,"url":"https://shopee.vn/product/1/' + (1000000 + n) + '","aff_link":"https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/1/' + (1000000 + n)) + '"}]}'});
 let calls = 0;
 const fetchImpl = async url => { if (!String(url).includes('datafeeds?domain=shopee.vn')) return {status: 404, json: async () => ({}), text: async () => ''}; calls++; return calls === 2 ? {status: 200, text: async () => '{broken'} : page(calls); };
 const out = await runObservePrices({root: dir, now: Date.parse('2026-11-23T03:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'}, fetchImpl, historyDir: dir, pages: 3, candidatesFile: join(dir, 'c.json')});
 assert.equal(out.shopee.rows, 2); assert.equal(out.shopee.accepted, 2);
});

test('403 của datafeed AccessTrade được thử lại với chờ dài (không bỏ cả lượt ở trang đầu); hết lượt thử vẫn 403 thì rows=0 và lastStatus 403 để job báo lỗi (V2-11170)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-403-')), waits = [];
 let calls = 0;
 const ok = {status: 200, text: async () => '{"data":[{"sku":"2000001","product_id":"322_2000001","price":99000,"discount":0,"url":"https://shopee.vn/product/1/2000001","aff_link":"https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/1/2000001') + '"}]}'};
 const fetchImpl = async url => { if (!String(url).includes('datafeeds?domain=shopee.vn')) return {status: 404, text: async () => ''}; calls++; return calls <= 2 ? {status: 403, text: async () => 'forbidden'} : ok; };
 const out = await runObservePrices({root: dir, now: Date.parse('2026-11-23T03:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'}, fetchImpl, historyDir: dir, pages: 1, candidatesFile: join(dir, 'c.json'), wait: async ms => { waits.push(ms); }});
 assert.equal(out.shopee.rows, 1); assert.equal(calls, 3); assert.deepEqual(waits.slice(0, 2), [45000, 90000]);
});