import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {shopeeObservations, lazadaObservations, runObservePrices} from '../scripts/observe-prices-job.mjs';
import {writeFile} from 'node:fs/promises';
import {observePricesExitCode} from '../scripts/observe-prices-job.mjs';

const at = '2026-11-16T03:00:00.000Z';
const aff = id => 'https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent('https://shopee.vn/product/1/' + id);
const shopee = (id, price, extra = {}) => ({product_id: '322_' + id, sku: String(id), price, discount: 0, aff_link: aff(id), ...extra});

test('shopee: observes the current price (never the discount field), drops junk', () => {
 // no-source-ok: synthetic regression input for existing shopeeObservations unit test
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

const tiktokItem = (id, amount, shopId = '1') => ({
 id: String(id),
 title: 'Binh giu nhiet inox ' + id,
 detail_link: 'https://shop.tiktok.com/view/product/' + id,
 has_inventory: true,
 units_sold: 45,
 original_price: {currency: 'VND', minimum_amount: String(amount), maximum_amount: String(amount)},
 main_image_url: 'https://p16-oec-va.ibyteimg.com/tos-maliva/img-' + id + '.jpg',
 shop: {id: shopId, name: 'Shop ' + shopId}
});
const offsetToken = n => Buffer.from('offset=' + n).toString('base64');

test('Shopee startPage=121 gặp 403 vượt trần: thử lại ngắn tối đa 1 lần rồi wrap về page=1 lấy đủ cửa sổ và lưu con trỏ (V2-11365)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-wrap-sp-'));
 try {
  const candidatesFile = join(dir, 'shopee-history-candidates.json');
  const cursorFile = join(dir, 'observe-prices-cursor.json');
  await writeFile(cursorFile, JSON.stringify({shopeeNextPage: 121, tiktokNextOffset: 0}) + '\n');
  const seenPages = [], waits = [];
  const fetchImpl = async url => {
   const u = new URL(String(url));
   if (u.pathname.includes('datafeeds')) {
    const p = Number(u.searchParams.get('page'));
    seenPages.push(p);
    if (p >= 121) return {status: 403, text: async () => 'ceiling'};
    const base = 3000000 + p * 10;
    return {status: 200, text: async () => JSON.stringify({data: [shopee(base + 1, 120000), shopee(base + 2, 130000)]})};
   }
   return {status: 200, json: async () => ({data: {products: []}})};
  };
  const out = await runObservePrices({
   root: dir, now: Date.parse('2026-11-24T08:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'},
   fetchImpl, historyDir: dir, pages: 2, candidatesFile, wait: async ms => { waits.push(ms); }
  });
  assert.equal(out.shopee.startPage, 121);
  assert.equal(out.shopee.wrapped, true);
  assert.equal(out.shopee.rows, 4);
  assert.equal(out.shopee.accepted, 4);
  assert.equal(out.shopee.nextPage, 3);
  assert.equal(seenPages.filter(p => p === 121).length, 2);
  assert.deepEqual(seenPages.filter(p => p !== 121), [1, 2]);
  assert.ok(waits.every(ms => ms < 10000), 'không được ngủ dài 45s/945s trên page > 1');
  const saved = JSON.parse(await readFile(cursorFile, 'utf8'));
  assert.equal(saved.shopeeNextPage, 3);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('TikTok startOffset=8400 gặp 403 vượt trần: thử lại ngắn tối đa 1 lần rồi wrap về offset=0 và xuất tiktok-watch.json (V2-11365)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-wrap-tt-'));
 try {
  const candidatesFile = join(dir, 'shopee-history-candidates.json');
  const cursorFile = join(dir, 'observe-prices-cursor.json');
  await writeFile(cursorFile, JSON.stringify({shopeeNextPage: 1, tiktokNextOffset: 8400}) + '\n');
  const seenTokens = [], waits = [];
  const fetchImpl = async url => {
   const u = new URL(String(url));
   if (u.pathname.includes('datafeeds')) {
    return {status: 200, text: async () => JSON.stringify({data: [shopee(4000001, 150000)]})};
   }
   const tok = u.searchParams.get('page_token') ?? '';
   seenTokens.push(tok);
   if (tok === offsetToken(8400)) return {status: 403, text: async () => 'ceiling', json: async () => ({})};
   if (!tok) return {status: 200, json: async () => ({data: {products: [tiktokItem(9000001, 120000, 's1'), tiktokItem(9000002, 140000, 's2')], next_page_token: offsetToken(20)}})};
   if (tok === offsetToken(20)) return {status: 200, json: async () => ({data: {products: [tiktokItem(9000003, 160000, 's3')], next_page_token: ''}})};
   return {status: 200, json: async () => ({data: {products: []}})};
  };
  const out = await runObservePrices({
   root: dir, now: Date.parse('2026-11-24T08:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'},
   fetchImpl, historyDir: dir, pages: 1, candidatesFile, wait: async ms => { waits.push(ms); }
  });
  assert.equal(out.tiktok.startOffset, 8400);
  assert.equal(out.tiktok.wrapped, true);
  assert.equal(out.tiktok.fetched, 3);
  assert.equal(out.tiktok.accepted, 3);
  assert.equal(out.tiktok.watch, 3);
  assert.equal(seenTokens.filter(t => t === offsetToken(8400)).length, 2);
  assert.deepEqual(seenTokens.filter(t => t !== offsetToken(8400)), ['', offsetToken(20)]);
  assert.ok(waits.every(ms => ms < 10000), 'không được ngủ dài 45s/675s trên offset > 0');
  const watchFile = JSON.parse(await readFile(join(dir, 'tiktok-watch.json'), 'utf8'));
  assert.equal(watchFile.records.length, 3);
  const saved = JSON.parse(await readFile(cursorFile, 'utf8'));
  assert.equal(saved.tiktokNextOffset, 0);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('con trỏ lưu/đọc giữa các lượt và tự động wrap khi gặp trang rỗng hoặc hết next_page_token (V2-11365)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-cursor-'));
 try {
  const candidatesFile = join(dir, 'shopee-history-candidates.json');
  const cursorFile = join(dir, 'observe-prices-cursor.json');
  const shopeeCalls = [], tiktokCalls = [];
  const fetchImpl = async url => {
   const u = new URL(String(url));
   if (u.pathname.includes('datafeeds')) {
    const p = Number(u.searchParams.get('page'));
    shopeeCalls.push(p);
    if (p > 3) return {status: 200, text: async () => JSON.stringify({data: []})};
    return {status: 200, text: async () => JSON.stringify({data: [shopee(5000000 + p, 110000 + p * 1000)]})};
   }
   const tok = u.searchParams.get('page_token') ?? '';
   tiktokCalls.push(tok);
   if (!tok) return {status: 200, json: async () => ({data: {products: [tiktokItem(8000001, 90000, 'a')], next_page_token: offsetToken(20)}})};
   if (tok === offsetToken(20)) return {status: 200, json: async () => ({data: {products: [tiktokItem(8000002, 95000, 'b')], next_page_token: offsetToken(40)}})};
   if (tok === offsetToken(40)) return {status: 200, json: async () => ({data: {products: [tiktokItem(8000003, 99000, 'c')], next_page_token: null}})};
   return {status: 200, json: async () => ({data: {products: []}})};
  };
  const run1 = await runObservePrices({
   root: dir, now: Date.parse('2026-11-24T04:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'},
   fetchImpl, historyDir: dir, pages: 2, tiktokPages: 2, candidatesFile, wait: async () => {}
  });
  assert.equal(run1.shopee.startPage, 1);
  assert.equal(run1.shopee.nextPage, 3);
  assert.equal(run1.shopee.wrapped, undefined);
  assert.equal(run1.tiktok.startOffset, 0);
  assert.equal(run1.tiktok.nextOffset, 40);
  assert.equal(run1.tiktok.wrapped, undefined);
  const cursor1 = JSON.parse(await readFile(cursorFile, 'utf8'));
  assert.deepEqual({shopeeNextPage: cursor1.shopeeNextPage, tiktokNextOffset: cursor1.tiktokNextOffset}, {shopeeNextPage: 3, tiktokNextOffset: 40});

  shopeeCalls.length = 0; tiktokCalls.length = 0;
  const run2 = await runObservePrices({
   root: dir, now: Date.parse('2026-11-24T08:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'},
   fetchImpl, historyDir: dir, pages: 2, tiktokPages: 2, candidatesFile, wait: async () => {}
  });
  assert.equal(run2.shopee.startPage, 3);
  assert.equal(run2.shopee.wrapped, true);
  assert.equal(run2.shopee.rows, 2);
  assert.equal(run2.shopee.nextPage, 2);
  assert.deepEqual(shopeeCalls, [3, 4, 1]);
  assert.equal(run2.tiktok.startOffset, 40);
  assert.equal(run2.tiktok.wrapped, true);
  assert.equal(run2.tiktok.fetched, 2);
  assert.equal(run2.tiktok.nextOffset, 20);
  assert.deepEqual(tiktokCalls, [offsetToken(40), '']);
  const cursor2 = JSON.parse(await readFile(cursorFile, 'utf8'));
  assert.deepEqual({shopeeNextPage: cursor2.shopeeNextPage, tiktokNextOffset: cursor2.tiktokNextOffset}, {shopeeNextPage: 2, tiktokNextOffset: 20});
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('Shopee page=1 trả 403 liên tục: không wrap, giữ thử lại dài, báo lỗi trung thực lastStatus=403 và exitCode=2 (V2-11365)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-p1-403-'));
 try {
  const candidatesFile = join(dir, 'shopee-history-candidates.json');
  const cursorFile = join(dir, 'observe-prices-cursor.json');
  const waits = [];
  let shopeeAttempts = 0;
  const fetchImpl = async url => {
   if (String(url).includes('datafeeds')) {
    shopeeAttempts++;
    return {status: 403, text: async () => 'Invalid token'};
   }
   return {status: 403, text: async () => 'Invalid token', json: async () => ({})};
  };
  const out = await runObservePrices({
   root: dir, now: Date.parse('2026-11-24T08:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'},
   fetchImpl, historyDir: dir, pages: 2, candidatesFile, wait: async ms => { waits.push(ms); }
  });
  assert.equal(out.shopee.startPage, 1);
  assert.equal(out.shopee.rows, 0);
  assert.equal(out.shopee.lastStatus, 403);
  assert.equal(out.shopee.wrapped, undefined);
  assert.equal(shopeeAttempts, 6);
  assert.deepEqual(waits.slice(0, 2), [45000, 90000]);
  assert.equal(observePricesExitCode(out, 't'), 2);
  assert.equal(out.tiktok.startOffset, 0);
  assert.equal(out.tiktok.fetched, 0);
  assert.equal(out.tiktok.lastStatus, 403);
  assert.equal(out.tiktok.wrapped, undefined);
  const saved = JSON.parse(await readFile(cursorFile, 'utf8'));
  assert.equal(saved.shopeeNextPage, 1);
  assert.equal(saved.tiktokNextOffset, 0);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('Shopee startPage=121 wrap về page=1 nhưng page=1 cũng 403: chỉ wrap đúng 1 lần, báo lastStatus=403, exitCode=2 và đặt con trỏ về 1 (V2-11365)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-wrap-fail-'));
 try {
  const candidatesFile = join(dir, 'shopee-history-candidates.json');
  const cursorFile = join(dir, 'observe-prices-cursor.json');
  await writeFile(cursorFile, JSON.stringify({shopeeNextPage: 121, tiktokNextOffset: 0}) + '\n');
  const seenPages = [];
  const fetchImpl = async url => {
   const u = new URL(String(url));
   if (u.pathname.includes('datafeeds')) {
    seenPages.push(Number(u.searchParams.get('page')));
    return {status: 403, text: async () => 'forbidden'};
   }
   return {status: 200, json: async () => ({data: {products: []}})};
  };
  const out = await runObservePrices({
   root: dir, now: Date.parse('2026-11-24T08:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'},
   fetchImpl, historyDir: dir, pages: 2, candidatesFile, wait: async () => {}
  });
  assert.equal(out.shopee.rows, 0);
  assert.equal(out.shopee.lastStatus, 403);
  assert.equal(out.shopee.wrapped, true);
  assert.equal(seenPages.filter(p => p === 121).length, 2);
  assert.equal(seenPages.filter(p => p === 1).length, 6);
  assert.equal(observePricesExitCode(out, 't'), 2);
  const saved = JSON.parse(await readFile(cursorFile, 'utf8'));
  assert.equal(saved.shopeeNextPage, 1);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('403 của datafeed AccessTrade được thử lại với chờ dài (không bỏ cả lượt ở trang đầu); hết lượt thử vẫn 403 thì rows=0 và lastStatus 403 để job báo lỗi (V2-11170)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'obs-403-')), waits = [];
 let calls = 0;
 const ok = {status: 200, text: async () => '{"data":[{"sku":"2000001","product_id":"322_2000001","price":99000,"discount":0,"url":"https://shopee.vn/product/1/2000001","aff_link":"https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/1/2000001') + '"}]}'};
 const fetchImpl = async url => { if (!String(url).includes('datafeeds?domain=shopee.vn')) return {status: 404, text: async () => ''}; calls++; return calls <= 2 ? {status: 403, text: async () => 'forbidden'} : ok; };
 const out = await runObservePrices({root: dir, now: Date.parse('2026-11-23T03:00:00Z'), env: {ACCESSTRADE_API_TOKEN: 't'}, fetchImpl, historyDir: dir, pages: 1, candidatesFile: join(dir, 'c.json'), wait: async ms => { waits.push(ms); }});
 assert.equal(out.shopee.rows, 1); assert.equal(calls, 3); assert.deepEqual(waits.slice(0, 2), [45000, 90000]);
});