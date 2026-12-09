// 09/12 TĐH (Luật 15 + 16): AccessTrade TikTok v2 trả giá bán = giá gốc (1.084/1.120 dòng), nên deal giảm sâu TikTok
// chỉ có thể đến từ lịch sử giá JayT tự ghi. Quét cũ dừng ở 2 trang/truy vấn (380 món) => lịch sử mỏng, chỉ ra 1 deal.
// Mặc định phải lật sâu (>= 15 trang/truy vấn) và đủ lượt gọi cho mọi truy vấn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DEFAULT_KEYWORDS, DEFAULT_SORT_FIELDS, TIKTOK_SCAN_DEFAULTS, collectTikTokDeepDealsFromHistory, mergePriceHistoryEntries, runTikTokDeepDealsCloud} from '../scripts/tiktok-deep-deals-cloud.mjs';

test('sổ lịch sử quá trần vẫn giữ dòng giá đỉnh của từng món (không cắt mất mốc so giảm giá)', () => {
 const now = Date.parse('2026-12-09T11:00:00Z');
 const day = 86_400_000;
 const old = [];
 // 50 món, giá đỉnh 200k cách đây 20 ngày, rồi 19 ngày giá 150k
 for (let p = 0; p < 50; p++) {
  const id = `tiktok:${1730000000000000000n + BigInt(p)}`;
  for (let d = 20; d <= 26; d++) old.push({item_id: id, platform: 'tiktok', source_kind: 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED',
   price_vnd: 200000, observed_at: new Date(now - d * day).toISOString()});
  for (let d = 1; d <= 19; d++) old.push({item_id: id, price_vnd: 150000, observed_at: new Date(now - d * day).toISOString()});
 }
 const merged = mergePriceHistoryEntries(old, [], {now, maxEntries: 300});
 assert.ok(merged.length <= 300);
 const peaks = merged.filter(r => r.price_vnd === 200000);
 assert.equal(peaks.length, 50);
 const obs = [{product_id: String(1730000000000000000n), name: 'Bình giữ nhiệt', price_vnd: 120000, observed_at: new Date(now - 60_000).toISOString(),
  image: 'https://p16-oec-sg.ibyteimg.com/x.jpeg', url: 'https://shop.tiktok.com/view/product/1730000000000000000', aff_link: 'https://go.isclix.com/x'}];
 const deals = collectTikTokDeepDealsFromHistory(obs, merged, {now});
 assert.equal(deals.length, 1);
 assert.equal(deals[0].pct, 40);
});

const prod = n => ({
 id: String(1730000000000000000n + BigInt(n)), title: `Bình giữ nhiệt số ${n}`, has_inventory: true,
 detail_link: `https://shop.tiktok.com/view/product/${1730000000000000000n + BigInt(n)}`,
 main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos/x.jpeg',
 original_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'},
 sales_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'}
});

test('mặc định quét đủ mọi truy vấn x >= 15 trang', () => {
 assert.ok(TIKTOK_SCAN_DEFAULTS.maxPagesPerQuery >= 15);
 const queries = DEFAULT_SORT_FIELDS.length + DEFAULT_KEYWORDS.length;
 assert.ok(TIKTOK_SCAN_DEFAULTS.maxApiCalls >= queries * TIKTOK_SCAN_DEFAULTS.maxPagesPerQuery);
});

test('runTikTokDeepDealsCloud mặc định lật quá 2 trang khi nguồn còn trang', async () => {
 const root = await mkdtemp(join(tmpdir(), 'tk-pages-'));
 try {
  let calls = 0;
  const fetchImpl = async url => {
   if (new URL(url).hostname === 'shop.tiktok.com') return new Response('<html></html>', {status: 200});
   const page = Number(new URL(url).searchParams.get('page_token') || 0);
   calls++;
   const products = Array.from({length: 20}, (_, i) => prod(page * 20 + i));
   return new Response(JSON.stringify({data: {products, next_page_token: page < 9 ? String(page + 1) : '', total_count: 200}}), {status: 200});
  };
  const res = await runTikTokDeepDealsCloud({
   token: 'test-token', keywords: [], sortFields: ['BEST_SELLERS'], pauseMs: 0, now: Date.parse('2026-12-09T11:00:00Z'), fetchImpl,
   outScanFile: join(root, 'tiktok.com.json'), historyFiles: [], outHistoryFile: join(root, 'h.jsonl'),
   candidatesFile: join(root, 'none.json'), communityFile: join(root, 'none2.json'), outDeepDealsFile: null, scanDir: root
  });
  assert.equal(calls, 10);
  assert.equal(res.scan?.total ?? res.total, 200);
  assert.equal(res.scan.diagnostics.v2_queries_complete, 1);
  assert.equal(res.scan.diagnostics.v2_query_rows_expected, 200);
  assert.equal(res.scan.diagnostics.v2_query_rows_fetched, 200);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('runTikTokDeepDealsCloud reports query truncated before total_count when page cap is reached', async () => {
 const root = await mkdtemp(join(tmpdir(), 'tk-total-cap-'));
 try {
  const fetchImpl = async url => {
   const page = new URL(url).searchParams.get('page_token');
   const products = Array.from({length: 20}, (_, i) => prod(i));
   return new Response(JSON.stringify({data: {products, next_page_token: page ? '' : 'next', total_count: 40}}), {status: 200});
  };
  const res = await runTikTokDeepDealsCloud({
   token: 'test-token', keywords: [], sortFields: ['BEST_SELLERS'], maxPagesPerQuery: 1, maxApiCalls: 1,
   pauseMs: 0, now: Date.parse('2026-12-09T11:00:00Z'), fetchImpl,
   outScanFile: join(root, 'tiktok.com.json'), historyFiles: [], outHistoryFile: null,
   candidatesFile: join(root, 'none.json'), communityFile: join(root, 'none2.json'), outDeepDealsFile: null,
  });
  assert.equal(res.scan.diagnostics.v2_query_rows_expected, 40);
  assert.equal(res.scan.diagnostics.v2_query_rows_fetched, 20);
  assert.equal(res.scan.diagnostics.v2_queries_truncated, 1);
  assert.equal(res.scan.diagnostics.v2_query_page_limit_reached, 1);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
