// 12/12 M1 (TĐH go-live-3): nguồn món Shopee theo shop_id các gian có lịch live; khóa riêng, không đè deals:shopee.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {watchShops, pickShopItems, mergeStore, scan, aliasRows, KEY, KEEP_MS} from '../scripts/shopee-live-shop-items-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const nowMs = Date.parse('2026-12-12T04:00:00Z'), nowIso = new Date(nowMs).toISOString();
// 12/12 (goc 9e4af96e): datafeed Shopee price = gia ban, discount = % san khai.
const row = (shop, item, price, pct, extra = {}) => ({name: 'Mon ' + item, image: 'https://cf.shopee.vn/a.jpg', aff_link: 'https://go.isclix.com/deep_link/x?url=' + item,
 url: `https://shopee.vn/product/${shop}/${item}`, price, discount: pct, shop_id: '', ...extra});

test('duong: lay mon cua gian co lich, gia that tu nguon, shop lay tu link', () => {
 const shops = watchShops({sessions: [{shop_id: '1754914', is_live: true}, {shop_id: '88201679'}, {shop_id: ''}, {shop_id: 'abc'}]});
 assert.deepEqual(shops, ['1754914', '88201679']);
 const it = pickShopItems([row('1754914', '111', 150000, 25), row('999', '222', 100000, 50)], shops, nowIso);
 assert.equal(it.length, 1);
 assert.deepEqual([it[0].priceVnd, it[0].listingPrice, it[0].discountRate, it[0].goPath], [150000, null, 25, '/go/at-shopee-111']);
 assert.equal(it[0].route.aff_link.startsWith('https://go.isclix.com/'), true);
});

test('am: khong anh https, khong aff_link, gia ban < 1.000d hoac discount khong phai %, link khac shop thi bo (khong tao so gia)', () => {
 const s = ['1'];
 assert.equal(pickShopItems([row('1', '1', 100000, 50, {image: 'http://x'})], s, nowIso).length, 0);
 assert.equal(pickShopItems([row('1', '2', 100000, 50, {aff_link: ''})], s, nowIso).length, 0);
 assert.equal(pickShopItems([row('1', '3', 100000, 150)], s, nowIso).length, 0);
 assert.equal(pickShopItems([row('1', '4', 100000, 50, {shop_id: '1', url: 'https://shopee.vn/product/2/4'})], s, nowIso).length, 0);
 assert.equal(pickShopItems([row('1', '5', 100000, 0)], s, nowIso)[0].discountRate, 0);
 assert.equal(pickShopItems([row('1', '6', 45, 30)], s, nowIso).length, 0); // dang loi cu: gia ban vai chuc dong
 assert.equal(pickShopItems([row('1', '7', 150000, 120000)], s, nowIso).length, 0); // discount la tien, khong phai %
});

test('bien: kho giu mon <= 24 gio, bo gian het lich, mon moi thay mon cu cung goPath', () => {
 const old = {items: [{goPath: '/go/at-shopee-1', shop_id: '1', discountRate: 10, priceVnd: 9, observed_at: new Date(nowMs - KEEP_MS + 1000).toISOString()},
  {goPath: '/go/at-shopee-2', shop_id: '1', discountRate: 10, priceVnd: 9, observed_at: new Date(nowMs - KEEP_MS - 1000).toISOString()},
  {goPath: '/go/at-shopee-3', shop_id: '9', discountRate: 10, priceVnd: 9, observed_at: nowIso}]};
 const fresh = [{goPath: '/go/at-shopee-1', shop_id: '1', discountRate: 30, priceVnd: 7, observed_at: nowIso}];
 const m = mergeStore(old, fresh, ['1'], nowMs);
 assert.deepEqual(m.items.map(i => [i.goPath, i.discountRate]), [['/go/at-shopee-1', 30]]);
});

test('scan: lat het trang toi trang ngan; 502 thu lai; 403/429 dung BLOCKED', async () => {
 const page = n => Array.from({length: n}, (_, i) => row('1', String(i), 10, 5));
 let bad = 0;
 const ok = await scan({token: 't', wait: async () => {}, fetchImpl: async url => { const p = Number(new URL(url).searchParams.get('page'));
  if (p === 2 && bad++ < 1) return new Response('x', {status: 502});
  return new Response(JSON.stringify({total: 120, data: page(p < 3 ? 50 : 20)}), {headers: {'content-type': 'application/json'}}); }});
 assert.deepEqual([ok.pages, ok.stop, ok.lap_done, ok.next_page, ok.rows.length], [3, 'END', true, 1, 120]);
 for (const code of [403, 429]) {
  let hits = 0;
  const b = await scan({token: 't', startPage: 7, wait: async () => {}, fetchImpl: async () => { hits++; return new Response('x', {status: code}); }});
  assert.deepEqual([b.stop, b.http_status, b.next_page, hits], ['BLOCKED', code, 7, 1]);
 }
});

test('alias /go: chi ghi khi link moi hoac doi; khoa rieng khong phai deals:shopee', () => {
 const items = [{goPath: '/go/at-shopee-1', name: 'a', priceVnd: 1, route: {aff_link: 'https://a', url: 'https://shopee.vn/product/1/1'}}];
 const a = aliasRows(items, {}, nowMs);
 assert.equal(a.rows.length, 1); assert.equal(a.rows[0][0], 'go:/go/at-shopee-1');
 assert.equal(aliasRows(items, a.aliased, nowMs).rows.length, 0);
 assert.equal(KEY, 'live-shop-items:shopee'); assert.notEqual(KEY, 'deals:shopee');
});

test('noi day: workflow chay job tren GitHub Actions co cron va cache con tro', async () => {
 const wf = await readFile(new URL('../.github/workflows/san-live-shop-items.yml', import.meta.url), 'utf8');
 assert.match(wf, /cron:/);
 // Khong chung nhom concurrency voi vong may (luot moi se huy luot vong may dang cho); tu bo luot khi vong may chay/cho.
 assert.doesNotMatch(wf, /group: jayt-vong-du-lieu-cloud/);
 assert.match(wf, /gh run list --workflow vong-du-lieu-cloud\.yml/);
 assert.equal((wf.match(/steps\.busy\.outputs\.skip != 'true'/g) || []).length, 4); assert.match(wf, /node scripts\/shopee-live-shop-items-job\.mjs/); assert.match(wf, /state\/live-shop-items/);
 const allow = JSON.parse(await readFile(new URL('../config/workflow-allow.json', import.meta.url), 'utf8'));
 assert.match(JSON.stringify(allow), /san-live-shop-items\.yml/);
});
