// 09/12 TĐH (Luật 15): % giảm TikTok đọc từ trang sản phẩm công khai shop.tiktok.com/vn/pdp/<id>.
// Chỉ lấy tỉ lệ giảm sàn khai trên cùng SKU cùng lần đọc; giá bán lấy từ feed VN AccessTrade; không bịa giá gốc.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {extractPdpDiscount, originalFromDeclaredPct} from '../lib/tiktok-pdp-discount.mjs';
import {runTikTokDeepDealsCloud} from '../scripts/tiktok-deep-deals-cloud.mjs';

const sku = (sale, orig, extra = {}) => ({status: 1, stock: 10, sku_id: '1', price: {sale_price_decimal: String(sale), origin_price_decimal: String(orig), currency_name: 'VND'}, ...extra});
const page = (skus, headPct) => `<html><script>{"price":{"is_interval_price":false,"discount":"-${headPct}%"},"skus":${JSON.stringify(skus)},"x":1}</script></html>`;

test('extractPdpDiscount đọc % giảm từ SKU còn hàng, khớp ô discount chung', () => {
 const r = extractPdpDiscount(page([sku(50000, 100000)], 50));
 assert.equal(r.ok, true);
 assert.equal(r.pct, 50);
});

test('extractPdpDiscount đọc được dữ liệu nằm trong chuỗi JSON lồng (trang chuyển hướng theo slug)', () => {
 const inner = JSON.stringify({a: page([sku(60000, 100000)], 40)});
 const r = extractPdpDiscount(inner);
 assert.equal(r.ok, true);
 assert.equal(r.pct, 40);
});

test('extractPdpDiscount từ chối: biến thể lệch %, hết hàng, captcha, ô discount không khớp, tiền khác VND', () => {
 assert.equal(extractPdpDiscount(page([sku(50000, 100000), sku(90000, 100000, {sku_id: '2'})], 50)).reason, 'SKU_DISCOUNT_MIXED');
 assert.equal(extractPdpDiscount(page([sku(50000, 100000, {stock: 0})], 50)).reason, 'OUT_OF_STOCK');
 assert.equal(extractPdpDiscount('<html>captcha verify</html>').reason, 'BLOCKED');
 assert.equal(extractPdpDiscount(page([sku(50000, 100000)], 20)).reason, 'DISCOUNT_MISMATCH');
 assert.equal(extractPdpDiscount(page([sku(50000, 100000, {price: {sale_price_decimal: '5', origin_price_decimal: '10', currency_name: 'MYR'}})], 50)).reason, 'CURRENCY_NOT_VND');
});

test('SKU hết hàng không làm lệch % của SKU còn hàng', () => {
 const r = extractPdpDiscount(page([sku(50000, 100000), sku(99000, 100000, {sku_id: '2', stock: 0})], 50));
 assert.equal(r.pct, 50);
});

test('originalFromDeclaredPct: giá gốc suy từ % sàn khai, làm tròn nghìn như giao diện; % vô lý thì null', () => {
 assert.equal(originalFromDeclaredPct(26900, 34), 41000);
 assert.equal(originalFromDeclaredPct(26900, 0), null);
 assert.equal(originalFromDeclaredPct(26900, 96), null);
 assert.equal(originalFromDeclaredPct(0, 30), null);
});

test('runTikTokDeepDealsCloud: món feed giá đơn + trang sàn khai giảm >= 30% thành deal, giá bán theo feed, ghi sổ đệm', async () => {
 const root = await mkdtemp(join(tmpdir(), 'tk-pdp-'));
 try {
  const ids = ['1730000000000000001', '1730000000000000002', '1730000000000000003'];
  const prods = ids.map((id, i) => ({
   id, title: `Bình giữ nhiệt ${i}`, has_inventory: true,
   detail_link: `https://shop.tiktok.com/view/product/${id}`,
   main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos/x.jpeg',
   original_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'},
   sales_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'}
  }));
  const pdp = {[ids[0]]: page([sku(50000, 100000)], 50), [ids[1]]: page([sku(90000, 100000)], 10), [ids[2]]: '<html>captcha</html>'};
  const fetchImpl = async url => {
   const u = new URL(url);
   if (u.hostname === 'shop.tiktok.com') return new Response(pdp[u.pathname.split('/').pop()], {status: 200});
   return new Response(JSON.stringify({data: {products: prods, next_page_token: ''}}), {status: 200});
  };
  const cacheFile = join(root, 'tiktok-pdp-cache.json');
  const res = await runTikTokDeepDealsCloud({
   token: 't', keywords: [], sortFields: ['BEST_SELLERS'], pauseMs: 0, now: Date.parse('2026-12-09T12:00:00Z'), fetchImpl,
   outScanFile: join(root, 'tiktok.com.json'), historyFiles: [], outHistoryFile: join(root, 'h.jsonl'),
   candidatesFile: join(root, 'n1.json'), communityFile: join(root, 'n2.json'), outDeepDealsFile: null, scanDir: root,
   pdpCacheFile: cacheFile
  });
  const deals = res.scan.items;
  assert.equal(deals.length, 1);
  assert.equal(deals[0].product_id, ids[0]);
  assert.equal(deals[0].price_vnd, 100000);
  assert.equal(deals[0].price_original, 200000);
  assert.equal(deals[0].pct, 50);
  assert.equal(deals[0].evidence_basis, 'TIKTOK_PDP_DECLARED_SALE');
  assert.equal(res.scan.diagnostics.pdp_deep30, 1);
  assert.equal(res.scan.diagnostics.pdp_blocked, 1);
  const cache = JSON.parse(await readFile(cacheFile, 'utf8'));
  assert.equal(cache.entries[ids[0]].pct, 50);
  assert.equal(cache.entries[ids[1]].pct, 10);
  assert.equal(cache.entries[ids[2]], undefined);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('collectTikTokPdpDeals dừng sớm khi 10 món liền bị chặn và khi hết trần thời gian (run 48304683871 quá 20 phút)', async () => {
 const {collectTikTokPdpDeals} = await import('../scripts/tiktok-deep-deals-cloud.mjs');
 const obs = Array.from({length: 50}, (_, i) => ({product_id: String(1730000000000000100n + BigInt(i)), name: 'x', price_vnd: 100000}));
 let calls = 0;
 const blocked = async () => { calls++; return new Response('<html>captcha</html>', {status: 200}); };
 const r1 = await collectTikTokPdpDeals(obs, {max: 50, pauseMs: 0, fetchImpl: blocked});
 assert.equal(r1.diagnostics.pdp_fetched, 10);
 assert.equal(r1.diagnostics.pdp_stopped, 'BLOCKED_STREAK');
 calls = 0;
 let clock = 0;
 const slow = async () => { clock += 1000; return new Response(page([sku(1, 2)], 50), {status: 200}); };
 const r2 = await collectTikTokPdpDeals(obs, {max: 50, pauseMs: 0, fetchImpl: slow, deadlineMs: 5000, clock: () => clock});
 assert.equal(r2.diagnostics.pdp_fetched, 5);
 assert.equal(r2.diagnostics.pdp_stopped, 'DEADLINE');
});

test('sổ đệm còn hạn (<24 giờ) thì không đọc lại trang; quá hạn thì bỏ', async () => {
 const root = await mkdtemp(join(tmpdir(), 'tk-pdp2-'));
 try {
  const id = '1730000000000000009';
  const prods = [{id, title: 'Nồi chiên', has_inventory: true, detail_link: `https://shop.tiktok.com/view/product/${id}`,
   main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos/x.jpeg',
   original_price: {currency: 'VND', minimum_amount: '300000', maximum_amount: '300000'},
   sales_price: {currency: 'VND', minimum_amount: '300000', maximum_amount: '300000'}}];
  let pdpCalls = 0;
  const fetchImpl = async url => {
   if (new URL(url).hostname === 'shop.tiktok.com') { pdpCalls++; return new Response(page([sku(1, 2)], 50), {status: 200}); }
   return new Response(JSON.stringify({data: {products: prods, next_page_token: ''}}), {status: 200});
  };
  const now = Date.parse('2026-12-09T12:00:00Z');
  const {writeFile} = await import('node:fs/promises');
  const cacheFile = join(root, 'c.json');
  await writeFile(cacheFile, JSON.stringify({schema: 'jayt-tiktok-pdp-cache-v1', entries: {[id]: {pct: 40, at: new Date(now - 3 * 3600000).toISOString()}}}));
  const base = {token: 't', keywords: [], sortFields: ['BEST_SELLERS'], pauseMs: 0, fetchImpl, historyFiles: [], outHistoryFile: join(root, 'h.jsonl'),
   candidatesFile: join(root, 'n1.json'), communityFile: join(root, 'n2.json'), outDeepDealsFile: null, scanDir: root, outScanFile: join(root, 's.json'), pdpCacheFile: cacheFile};
  const r1 = await runTikTokDeepDealsCloud({...base, now});
  assert.equal(pdpCalls, 0);
  assert.equal(r1.scan.items[0].pct, 40);
  assert.equal(r1.scan.items[0].price_original, 500000);
  await runTikTokDeepDealsCloud({...base, now: now + 22 * 3600000});
  assert.equal(pdpCalls, 1);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
