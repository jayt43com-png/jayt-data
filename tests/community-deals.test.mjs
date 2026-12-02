import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {copyGate} from '../lib/copy-gate.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {
 aggregateCommunityMentions,
 attachCommunityHot,
 buildCommunityCopyLabel,
 formatCommunityDealItem,
 matchMentionToCandidates,
 parseBlogGiamGiaListHtml,
 parseBlogGiamGiaListPostsHtml,
 parseBlogGiamGiaPostHtml,
 parseRssXml,
 parseTelegramPublicHtml,
 parseVndPrices,
 parseWpPostsJson,
 wrapAffiliateUrl
} from '../lib/community-deals.mjs';
import {runCommunityDealsJob} from '../scripts/community-deals-job.mjs';

const NOW = Date.parse('2026-12-02T10:00:00.000Z');

test('parseVndPrices handles Vietnamese price formats and ignores voucher caps / original prices', () => {
 assert.deepEqual(parseVndPrices('Combo 2 nước giặt OMO Matic chỉ 389K'), [389000]);
 assert.deepEqual(parseVndPrices('Hộp quà Hữu Nghị sale 79K, giá gốc hơn 150K'), [79000]);
 assert.deepEqual(parseVndPrices('Gôm Tẩy Deli Sạch (1K - 27K)'), [27000]);
 assert.deepEqual(parseVndPrices('Laptop Lenovo Yoga giá 12,5 triệu, mã giảm 500K đơn từ 5 triệu'), [12500000]);
 assert.deepEqual(parseVndPrices('Tai nghe Sony WH-CH520 còn 990.000đ'), [990000]);
 assert.deepEqual(parseVndPrices('Mã giảm 30% tối đa 100K đơn từ 300K'), []);
});

test('parseBlogGiamGiaListHtml and parseBlogGiamGiaPostHtml extract fresh product mentions without author PII', () => {
 const listHtml = `<script type="application/ld+json">{"@graph":[{"@type":"ItemList","itemListElement":[{"url":"https://bloggiamgia.vn/deal-posts/61556","name":"Deal Deli"},{"url":"https://bloggiamgia.vn/deal-posts/61553","name":"Deal OMO"}]}]}</script>`;
 assert.deepEqual(parseBlogGiamGiaListHtml(listHtml), [
  'https://bloggiamgia.vn/deal-posts/61556',
  'https://bloggiamgia.vn/deal-posts/61553'
 ]);

 const postHtml = `
  <meta property="article:published_time" content="2026-12-02T08:30:00.000Z"/>
  <div class="author-name">Admin Nguyen Van A</div>
  <div class="prose prose-lg max-w-none mb-6">
   <p>Gôm Tẩy Deli Sạch vẽ kỹ thuật (1K - 27K) &gt;&gt; https://shp.ee/m7845roz</p>
   <p>=&gt; Combo 2 nước giặt OMO Matic hương nước hoa chỉ 389K &gt;&gt; https://nghien.co/XEJQe0</p>
   <p>► 15H: Lưu banner mã giảm 25% tối đa 200K đơn từ 0Đ</p>
  </div>`;
 const mentions = parseBlogGiamGiaPostHtml(postHtml, 'https://bloggiamgia.vn/deal-posts/61556', {now: NOW});
 assert.equal(mentions.length, 2);
 assert.equal(mentions[0].source_host, 'bloggiamgia.vn');
 assert.equal(mentions[0].price_vnd, 27000);
 assert.equal(mentions[1].price_vnd, 389000);
 assert.equal(mentions[1].platform_hint, 'tiktokshop');
 assert.equal('author' in mentions[0], false);
 assert.equal(JSON.stringify(mentions).includes('Nguyen Van A'), false);

 // RSC inline list-page extractor (avoids per-post detail fetches and skips >24h posts)
 const freshIso = new Date(NOW - 3600000).toISOString();
 const oldIso = new Date(NOW - 30 * 3600000).toISOString();
 const frag = '<p>Bảng mắt Carslan chỉ 117K hời nè</p>';
 const payload = `2a:T${Buffer.byteLength(frag, 'utf8').toString(16)},${frag}\n0:[{"id":61560,"createdAt":"${freshIso}","content":"$2a","authorId":999},{"id":60000,"createdAt":"${oldIso}","content":"<p>Son dưỡng Torriden chỉ 134K</p>"}]`;
 const rscHtml = `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;
 const parsedList = parseBlogGiamGiaListPostsHtml(rscHtml, {now: NOW});
 assert.equal(parsedList.postsFound, 2);
 assert.equal(parsedList.allStale, false);
 assert.equal(parsedList.mentions.length, 1);
 assert.equal(parsedList.mentions[0].price_vnd, 117000);
 assert.equal(parsedList.mentions[0].source_url, 'https://bloggiamgia.vn/deal-posts/61560');
 assert.equal(/117k|hời/i.test(parsedList.mentions[0].phrase), false);
});

test('negative: rejects posts older than 24 hours across BlogGiamGia, Telegram, RSS, and WP JSON', () => {
 const oldPostHtml = `
  <meta property="article:published_time" content="2026-12-01T09:59:59.000Z"/>
  <div class="prose prose-lg"><p>Gôm Tẩy Deli Sạch (1K - 27K)</p></div>`;
 assert.equal(parseBlogGiamGiaPostHtml(oldPostHtml, 'https://bloggiamgia.vn/deal-posts/1', {now: NOW}).length, 0);

 const oldTgHtml = `
  <div class="tgme_widget_message_wrap"><a href="https://t.me/clubmuare/99"><time datetime="2026-12-01T09:00:00+00:00"></time></a>
  <div class="tgme_widget_message_text">Tai nghe Sony WH-CH520 chỉ 990K</div></div>`;
 assert.equal(parseTelegramPublicHtml(oldTgHtml, 'https://t.me/s/clubmuare', {now: NOW}).length, 0);

 const oldRss = `<rss><channel><item><title>Tai nghe Sony WH-CH520 giá 990K</title><link>https://tinhte.vn/thread/1</link><pubDate>Tue, 01 Dec 2026 08:00:00 +0000</pubDate></item></channel></rss>`;
 assert.equal(parseRssXml(oldRss, 'https://tinhte.vn/rss', {now: NOW}).length, 0);

 const oldWp = [{date_gmt: '2026-12-01T09:00:00', link: 'https://didongviet.vn/dchannel/a', title: {rendered: 'Tai nghe Sony WH-CH520 giá 990K'}, excerpt: {rendered: ''}, content: {rendered: ''}}];
 assert.equal(parseWpPostsJson(oldWp, 'https://didongviet.vn/dchannel/wp-json/wp/v2/posts', {now: NOW}).length, 0);
});

test('boundary: accepts exact 24h age and counts mentions_24h across distinct URLs', () => {
 const exact24hIso = new Date(NOW - 24 * 3600000).toISOString();
 // no-source-ok: synthetic unit-test mention array for 24h boundary verification
 const agg = aggregateCommunityMentions([
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 180000, source_host: 'bloggiamgia.vn', source_url: 'https://bloggiamgia.vn/deal-posts/1', observed_at: exact24hIso},
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 185000, source_host: 't.me', source_url: 'https://t.me/clubmuare/2', observed_at: new Date(NOW - 3600000).toISOString()},
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 185000, source_host: 't.me', source_url: 'https://t.me/clubmuare/2', observed_at: new Date(NOW - 3600000).toISOString()}
 ], {now: NOW});
 assert.equal(agg.length, 1);
 assert.equal(agg[0].mentions_24h, 2);
 assert.equal(agg[0].price_vnd, 185000);
});

test('boundary + negative: matchMentionToCandidates enforces +5% price cap, floor ratio, brand, model, accessory, stock, and affiliate guard', () => {
 const mention = {
  phrase: 'Sạc nhanh Anker Nano 30W A2147',
  model_key: 'anker a2147 sac nhanh',
  price_vnd: 100000,
  platform_hint: 'tiki',
  source_host: 'tinhte.vn',
  source_url: 'https://tinhte.vn/thread/anker.1',
  observed_at: new Date(NOW - 1800000).toISOString(),
  mentions_24h: 3
 };
 const base = {
  platform: 'tiki',
  product_id: '270000102',
  title: 'Củ Sạc Nhanh Anker Nano 30W A2147 Chính Hãng',
  product_url: 'https://tiki.vn/sac-nhanh-anker-a2147-p270000102.html',
  in_stock: true
 };

 // Exact +5% boundary PASS (105,000 <= 100,000 * 1.05)
 const passExact = matchMentionToCandidates(mention, [{...base, price_vnd: 105000}]);
 assert.ok(passExact);
 assert.equal(passExact.price_vnd, 105000);
 assert.equal(guardRecord({platform: 'tiki', product_url: base.product_url, aff_link: passExact.affiliate_url}).status, 'AVAILABLE');

 // Above +5% FAIL (105,001 > 105,000)
 assert.equal(matchMentionToCandidates(mention, [{...base, price_vnd: 105001}]), null);

 // Below floor ratio FAIL (34,000 < 35,000)
 assert.equal(matchMentionToCandidates(mention, [{...base, price_vnd: 34000}]), null);

 // Wrong model code FAIL
 assert.equal(matchMentionToCandidates(mention, [{...base, price_vnd: 99000, title: 'Củ Sạc Nhanh Anker Nano 30W A2665 Chính Hãng'}]), null);

 // Wrong generation number FAIL (e.g., Ace Pro 3 must NOT match Ace Pro 2)
 assert.equal(matchMentionToCandidates(
  {phrase: 'Insta360 Ace Pro 3', model_key: 'insta360 ace pro', price_vnd: 12000000},
  [{platform: 'tiktokshop', product_id: '173999', title: 'Camera Insta360 Ace Pro 2 Bundle', price_vnd: 11739999, product_url: 'https://shop.tiktok.com/view/product/173999', in_stock: true}]
 ), null);

 // Wrong brand FAIL
 assert.equal(matchMentionToCandidates(mention, [{...base, price_vnd: 99000, title: 'Củ Sạc Nhanh Baseus Nano 30W A2147 Chính Hãng'}]), null);

 // Accessory mismatch FAIL
 assert.equal(matchMentionToCandidates(mention, [{...base, price_vnd: 99000, title: 'Ốp lưng bảo vệ củ Sạc Nhanh Anker Nano 30W A2147'}]), null);

 // Out of stock FAIL
 assert.equal(matchMentionToCandidates(mention, [{...base, price_vnd: 99000, in_stock: false}]), null);

 // Invalid / non-https URL FAIL (cannot wrap affiliate safely)
 assert.equal(matchMentionToCandidates(mention, [{...base, price_vnd: 99000, product_url: 'http://evil.example/x'}]), null);
});

test('wrapAffiliateUrl wraps valid marketplace URL and passes truth-and-affiliate-guard', () => {
 const url = 'https://shop.tiktok.com/view/product/1730000000001?region=VN';
 const wrapped = wrapAffiliateUrl(url, 'tiktokshop');
 assert.ok(wrapped);
 assert.match(wrapped, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/6648523843406889655\?url=/);
 assert.equal(guardRecord({platform: 'tiktokshop', product_url: url, aff_link: wrapped}).status, 'AVAILABLE');
 assert.equal(wrapAffiliateUrl('https://unknown-site.vn/item/1', 'tiki'), null);
});

test('copy-bank label passes copyGate and attachCommunityHot tags deals shelf without adding shelves or breaking schema', () => {
 const label = buildCommunityCopyLabel(4);
 assert.equal(label, 'Cộng đồng nhắc 4 lần trong 24 giờ qua.');
 assert.equal(copyGate(label), true);
 assert.equal(/[!]|nhé|sốc|siêu/i.test(label), false);

 const deals = [{
  id: 'tiki:tiki.vn:62_1734499', rank: 1, title: 'Bình giữ nhiệt Lock&Lock LHC6180 800ml', platform: 'tiki',
  image: 'https://tikicdn.com/test.jpg',
  source: {label: 'Tiki', checkedAt: new Date(NOW).toISOString(), goPath: '/go/snapshot-abc'},
  expiresAt: new Date(NOW + 86400000).toISOString(), reason: 'Giá tốt', status: 'AVAILABLE', statusReason: 'Đã kiểm',
  goPath: '/go/snapshot-abc', priceVnd: 440220, terms: null, code: null
 }];
 const commPayload = {
  generated_at: new Date(NOW - 600000).toISOString(),
  items: [{
   title: 'Bình giữ nhiệt Lock&Lock LHC6180 800ml', platform: 'tiki', product_id: '1734499',
   price_vnd: 440220, mentions_24h: 4, source_host: 'tinhte.vn',
   source_url: 'https://tinhte.vn/thread/1', observed_at: new Date(NOW - 600000).toISOString()
  }]
 };
 const tagged = attachCommunityHot(deals, commPayload, {now: NOW});
 assert.equal(tagged.length, 1);
 assert.equal(tagged[0].community_hot, true);
 assert.equal(tagged[0].community_hot_label, 'Cộng đồng nhắc 4 lần trong 24 giờ qua.');
 assert.deepEqual(schemaErrors(tagged[0], schema.$defs.item, schema), []);

 // Stale community-deals (>24h) must NOT tag items
 const staleTagged = attachCommunityHot(deals, {...commPayload, generated_at: new Date(NOW - 25 * 3600000).toISOString()}, {now: NOW});
 assert.equal(staleTagged[0].community_hot, undefined);
});

test('runCommunityDealsJob --fixture produces >= 10 valid affiliate-wrapped items', async () => {
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-comm-fx-'));
 const outPath = path.join(tmpDir, 'community-deals.json');
 const res = await runCommunityDealsJob({fixture: true, outputPath: outPath, now: NOW});
 assert.equal(res.ok, true);
 assert.equal(res.code, 'OK');
 assert.ok(res.items.length >= 10);
 const written = JSON.parse(fs.readFileSync(outPath, 'utf8'));
 assert.equal(written.items.length, res.items.length);
 for (const it of written.items) {
  assert.ok(it.title && it.platform && it.product_id && it.price_vnd > 0);
  assert.ok(it.mentions_24h >= 1 && it.source_host && it.source_url && it.observed_at);
  assert.match(it.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\//);
  assert.equal(copyGate(it.copy_label), true);
 }
 fs.rmSync(tmpDir, {recursive: true, force: true});
});

test('negative: runCommunityDealsJob returns error on 0 matched items and on HTTP 403/429 without overwriting existing output', async () => {
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-comm-err-'));
 const outPath = path.join(tmpDir, 'community-deals.json');
 fs.writeFileSync(outPath, JSON.stringify({sentinel: 'keep-existing'}), 'utf8');

 // Case 1: 403 from source 1 -> failover tries source 2, still marks HTTP_403_OR_429 error and preserves previous file
 const seenUrls = [];
 const res403 = await runCommunityDealsJob({
  now: NOW,
  outputPath: outPath,
  localCatalog: [],
  accessTradeToken: '',
  sources: [
   {id: 'src1', host: 'blocked.example', kind: 'rss', url: 'https://blocked.example/rss'},
   {id: 'src2', host: 'ok.example', kind: 'rss', url: 'https://ok.example/rss'}
  ],
  fetchImpl: async (u) => {
   seenUrls.push(u);
   if (u.includes('blocked.example')) return {status: 403, text: async () => 'Forbidden'};
   return {status: 200, text: async () => '<rss><channel></channel></rss>'};
  }
 });
 assert.equal(res403.ok, false);
 assert.equal(res403.code, 'HTTP_403_OR_429');
 assert.equal(seenUrls.length, 2, 'must failover to next source after 403');
 assert.equal(JSON.parse(fs.readFileSync(outPath, 'utf8')).sentinel, 'keep-existing');

 // Case 2: HTTP 429 rate-limit -> error
 const res429 = await runCommunityDealsJob({
  now: NOW,
  outputPath: outPath,
  localCatalog: [],
  accessTradeToken: '',
  sources: [{id: 'src429', host: 'rl.example', kind: 'rss', url: 'https://rl.example/rss'}],
  fetchImpl: async () => ({status: 429, text: async () => 'Too Many Requests'})
 });
 assert.equal(res429.ok, false);
 assert.equal(res429.code, 'HTTP_403_OR_429');

 // Case 3: 200 OK but 0 matched items -> ZERO_MATCHED_ITEMS error
 const resZero = await runCommunityDealsJob({
  now: NOW,
  outputPath: outPath,
  localCatalog: [],
  accessTradeToken: '',
  sources: [{id: 'srcEmpty', host: 'empty.example', kind: 'rss', url: 'https://empty.example/rss'}],
  fetchImpl: async () => ({status: 200, text: async () => '<rss><channel></channel></rss>'})
 });
 assert.equal(resZero.ok, false);
 assert.equal(resZero.code, 'ZERO_MATCHED_ITEMS');
 assert.equal(JSON.parse(fs.readFileSync(outPath, 'utf8')).sentinel, 'keep-existing');

 fs.rmSync(tmpDir, {recursive: true, force: true});
});

test('formatCommunityDealItem contains exact required fields for state/out/community-deals.json', () => {
 const item = formatCommunityDealItem(
  {phrase: 'Gôm tẩy Deli', price_vnd: 27000, mentions_24h: 2, source_host: 'bloggiamgia.vn', source_url: 'https://bloggiamgia.vn/deal-posts/61556', observed_at: new Date(NOW).toISOString()},
  {title: 'Gôm Tẩy Deli Sạch', platform: 'tiktokshop', product_id: '1730000000001', price_vnd: 25000, affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/6648523843406889655?url=https%3A%2F%2Fshop.tiktok.com%2Fview%2Fproduct%2F1730000000001'},
  {now: NOW}
 );
 for (const k of ['title', 'platform', 'product_id', 'price_vnd', 'mentions_24h', 'source_host', 'source_url', 'observed_at', 'affiliate_url']) {
  assert.ok(item[k] !== undefined && item[k] !== null && item[k] !== '', `missing field ${k}`);
 }
});
