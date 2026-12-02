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
 buildCorroboratedCanonicalCandidate,
 formatCommunityDealItem,
 isCommunityEntryValidAt,
 isJunkAccessoryTitle,
 matchMentionToCandidates,
 normalizeSourceHost,
 parseAddLiveTagHtml,
 parseBlogGiamGiaListHtml,
 parseBlogGiamGiaListPostsHtml,
 parseBlogGiamGiaPostHtml,
 parseDealFlashSaleHtml,
 parseRssXml,
 parseTelegramPublicHtml,
 parseVnFlashSlotWindow,
 parseVndPrices,
 parseWpPostsJson,
 wrapAffiliateUrl
} from '../lib/community-deals.mjs';
import {runCommunityDealsJob} from '../scripts/community-deals-job.mjs';

const NOW = Date.parse('2026-12-02T10:00:00.000Z'); // 17:00 UTC+7

test('parseVndPrices handles Vietnamese price formats and ignores voucher caps / original prices', () => {
 assert.deepEqual(parseVndPrices('Combo 2 nước giặt Omo chỉ 389K (giá gốc 550K)'), [389000]);
 assert.deepEqual(parseVndPrices('Gôm tẩy Deli (1K - 27K) mã giảm 30% tối đa 100K đơn từ 0Đ'), [27000]);
 assert.deepEqual(parseVndPrices('Tai nghe Sony WH-CH520 giá chỉ 1.290.000đ'), [1290000]);
 assert.deepEqual(parseVndPrices('Camera Insta360 Ace Pro 3 giá 12,5 triệu'), [12500000]);
 assert.deepEqual(parseVndPrices('Mã giảm 25% tối đa 200K đơn từ 150K'), []);
});

test('parseBlogGiamGiaListHtml, PostHtml, and RSC ListPostsHtml extract fresh product mentions without author PII', () => {
 const listHtml = `<script type="application/ld+json">{"@graph":[{"@type":"ItemList","itemListElement":[
  {"url":"https://bloggiamgia.vn/deal-posts/61556"},
  {"url":"https://bloggiamgia.vn/deal-posts/61553"},
  {"url":"https://bloggiamgia.vn/deal-posts/61556"}
 ]}]}</script>`;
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

test('parseDealFlashSaleHtml, parseAddLiveTagHtml, and multi-line Telegram parser extract fresh deals and reject stale slots', () => {
 const dfsHtml = `
  <article><a href="https://shopee.vn/product/623932062/29962171460"><img alt="Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML"/></a>
   <span>Giảm 71%</span><span>29.000</span><span>99.000</span><span>19:00 | 02/12</span></article>
  <article><a href="https://shopee.vn/product/100/200"><img alt="Sản phẩm cũ tuần trước"/></a>
   <span>Giảm 80%</span><span>9.000</span><span>45.000</span><span>12:00 | 25/11</span></article>`;
 const dfsItems = parseDealFlashSaleHtml(dfsHtml, 'https://dealflashsale.com/', {now: NOW});
 assert.equal(dfsItems.length, 1);
 assert.equal(dfsItems[0].canonical_key, 'shopee:623932062_29962171460');
 assert.equal(dfsItems[0].price_vnd, 29000);
 assert.equal(dfsItems[0].original_price_vnd, 99000);
 assert.equal(dfsItems[0].discount_pct, 71);
 assert.equal(dfsItems[0].source_host, 'dealflashsale.com');

 const altHtml = `
  <a class="dsale-item" href="https://shopee.vn/product/623932062/29962171460">
   <span class="dsale-off">-71%</span><span class="dsale-slot">19:00 02-12</span>
   <div class="dsale-name">Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML</div>
   <div class="dsale-price">28.710đ</div><div class="dsale-old">99.000đ</div></a>
  <a class="dsale-item" href="https://shopee.vn/product/100/201">
   <span class="dsale-off">-80%</span><span class="dsale-slot">12:00 25-11</span>
   <div class="dsale-name">Sản phẩm cũ</div>
   <div class="dsale-price">9.000đ</div><div class="dsale-old">45.000đ</div></a>`;
 const altItems = parseAddLiveTagHtml(altHtml, 'https://addlivetag.com', {now: NOW});
 assert.equal(altItems.length, 1);
 assert.equal(altItems[0].canonical_key, 'shopee:623932062_29962171460');
 assert.equal(altItems[0].price_vnd, 28710);
 assert.equal(altItems[0].source_host, 'addlivetag.com');

 const tgCardHtml = `
  <div class="tgme_widget_message_wrap"><a href="https://t.me/sansaletiktok/42"><time datetime="2026-12-02T05:00:00+00:00"></time></a>
   <div class="tgme_widget_message_text">🔥 Húp gấp<br/>💰 chỉ từ 469.000đ<br/>📦 Flydigi DUNE FOX tay cầm chơi game Hall Effect</div></div>`;
 const tgItems = parseTelegramPublicHtml(tgCardHtml, 'https://t.me/s/sansaletiktok', {now: NOW});
 assert.equal(tgItems.length, 1);
 assert.equal(tgItems[0].price_vnd, 469000);
 assert.equal(tgItems[0].platform_hint, 'tiktokshop');
 assert.equal(tgItems[0].source_host, 't.me/sansaletiktok');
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

 const oldRss = `<rss><channel><item><title>Tai nghe Sony WH-CH520 giá 990K</title><link>https://voz.vn/t/1</link><pubDate>Tue, 01 Dec 2026 08:00:00 +0000</pubDate></item></channel></rss>`;
 assert.equal(parseRssXml(oldRss, 'https://voz.vn/forums/-/index.rss', {now: NOW}).length, 0);

 const oldWp = [{date_gmt: '2026-12-01T09:00:00', link: 'https://didongviet.vn/dchannel/a', title: {rendered: 'Tai nghe Sony WH-CH520 giá 990K'}, excerpt: {rendered: ''}, content: {rendered: ''}}];
 assert.equal(parseWpPostsJson(oldWp, 'https://didongviet.vn/dchannel/wp-json/wp/v2/posts', {now: NOW}).length, 0);
});

test('boundary + negative: aggregateCommunityMentions requires >= 2 mentions from >= 2 distinct hosts and collapses blog mirrors', () => {
 assert.equal(normalizeSourceHost('www.bloggiamgia.vn', 'https://www.bloggiamgia.vn/deal-posts/1'), 'bloggiamgia.vn');
 assert.equal(normalizeSourceHost('t.me', 'https://t.me/nghiensandeal/123'), 'bloggiamgia.vn');
 assert.equal(normalizeSourceHost('t.me', 'https://t.me/clubmuare/123'), '1review.vn');
 assert.equal(normalizeSourceHost('www.1magiamgia.com', 'https://1magiamgia.com/x'), '1review.vn');
 assert.equal(normalizeSourceHost('t.me', 'https://t.me/nhomsansale/123'), 'nhomsansale.com');
 assert.equal(normalizeSourceHost('t.me', 'https://t.me/hoisanma1/123'), 'hoisanma.vn');

 const exact24hIso = new Date(NOW - 24 * 3600000).toISOString();
 const recentIso = new Date(NOW - 3600000).toISOString();

 // Negative: 3 posts on the SAME host (bloggiamgia + its mirror nghiensandeal) MUST be rejected (< 2 distinct hosts)
 // no-source-ok: synthetic unit-test mention array for single-host rejection
 const sameHostOnly = aggregateCommunityMentions([
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 180000, source_host: 'bloggiamgia.vn', source_url: 'https://bloggiamgia.vn/deal-posts/1', observed_at: exact24hIso},
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 182000, source_host: 'www.bloggiamgia.vn', source_url: 'https://bloggiamgia.vn/deal-posts/2', observed_at: recentIso},
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 185000, source_host: 't.me', source_url: 'https://t.me/nghiensandeal/9', observed_at: recentIso}
 ], {now: NOW});
 assert.equal(sameHostOnly.length, 0);

 // Positive: 2 distinct hosts (bloggiamgia.vn + independent t.me/clubmuare -> 1review.vn), exact 24h boundary accepted, duplicate URL not double-counted
 // no-source-ok: synthetic unit-test mention array for 24h multi-host boundary verification
 const agg = aggregateCommunityMentions([
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 180000, source_host: 'bloggiamgia.vn', source_url: 'https://bloggiamgia.vn/deal-posts/1', observed_at: exact24hIso},
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 185000, source_host: 't.me', source_url: 'https://t.me/clubmuare/2', observed_at: recentIso},
  {phrase: 'Nước giặt OMO Matic', model_key: 'omo matic nuoc giat', price_vnd: 185000, source_host: 't.me', source_url: 'https://t.me/clubmuare/2', observed_at: recentIso}
 ], {now: NOW});
 assert.equal(agg.length, 1);
 assert.equal(agg[0].mentions_24h, 2);
 assert.equal(agg[0].distinct_hosts, 2);
 assert.deepEqual(agg[0].source_hosts, ['1review.vn', 'bloggiamgia.vn']);
 assert.equal(agg[0].price_vnd, 185000);
});

test('boundary + negative: matchMentionToCandidates and corroborated canonical matcher enforce +5% cap, generation, brand, accessory, and affiliate guard', () => {
 const mention = {
  phrase: 'Sạc nhanh Anker Nano 30W A2147',
  model_key: 'anker a2147 sac nhanh',
  price_vnd: 100000,
  platform_hint: 'tiki',
  source_host: 'tinhte.vn',
  source_hosts: ['tinhte.vn', 'voz.vn'],
  distinct_hosts: 2,
  mentions_24h: 2,
  source_url: 'https://tinhte.vn/thread/anker.1',
  observed_at: new Date(NOW - 1800000).toISOString()
 };

 const exactPlus5 = {platform: 'tiki', product_id: '101', title: 'Củ sạc nhanh Anker Nano 30W A2147 chính hãng', price_vnd: 105000, product_url: 'https://tiki.vn/sac-anker-a2147-p101.html', in_stock: true};
 const overPlus5 = {...exactPlus5, product_id: '102', price_vnd: 105001};
 const wrongBrand = {...exactPlus5, product_id: '103', title: 'Củ sạc nhanh Baseus Nano 30W A2147', price_vnd: 99000};
 const wrongModel = {...exactPlus5, product_id: '104', title: 'Củ sạc nhanh Anker Nano 30W A2637', price_vnd: 99000};
 const accessory = {...exactPlus5, product_id: '105', title: 'Bao da đựng củ sạc nhanh Anker Nano 30W A2147', price_vnd: 99000};
 const outOfStock = {...exactPlus5, product_id: '106', price_vnd: 99000, in_stock: false};
 const tooCheapRatio = {...exactPlus5, product_id: '107', price_vnd: 34000};
 const badAffUrl = {...exactPlus5, product_id: '108', product_url: 'https://evil.example/p/1', price_vnd: 99000};

 assert.ok(matchMentionToCandidates(mention, [exactPlus5]));
 assert.equal(matchMentionToCandidates(mention, [overPlus5]), null);
 assert.equal(matchMentionToCandidates(mention, [wrongBrand]), null);
 assert.equal(matchMentionToCandidates(mention, [wrongModel]), null);
 assert.equal(matchMentionToCandidates(mention, [accessory]), null);
 assert.equal(matchMentionToCandidates(mention, [outOfStock]), null);
 assert.equal(matchMentionToCandidates(mention, [tooCheapRatio]), null);
 assert.equal(matchMentionToCandidates(mention, [badAffUrl]), null);

 // Negative: newer generation ("Ace Pro 3") must NOT match older generation ("Ace Pro 2")
 const genMention = {
  phrase: 'Insta360 Ace Pro 3 ra mắt',
  model_key: 'insta360 pro 3',
  price_vnd: 12800000,
  source_host: 'hoanghamobile.com',
  source_url: 'https://hoanghamobile.com/tin-tuc/ace-pro-3',
  observed_at: new Date(NOW - 1800000).toISOString()
 };
 const olderGen = {platform: 'tiktokshop', product_id: '999', title: 'Camera Insta360 Ace Pro 2 Bundle Action Camera 8K', price_vnd: 11739999, product_url: 'https://shop.tiktok.com/view/product/999?region=VN', in_stock: true};
 assert.equal(matchMentionToCandidates(genMention, [olderGen]), null);

 // Corroborated canonical Shopee candidate: requires >= 2 hosts AND prices agreeing within +5%
 const canonicalOk = {
  phrase: 'Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML',
  deal_kind: 'flash_slot',
  slot_label: '19:00-21:00',
  slot_start_at: '2026-12-02T12:00:00.000Z',
  slot_end_at: '2026-12-02T14:00:00.000Z',
  expires_at: '2026-12-02T14:00:00.000Z',
  canonical_platform: 'shopee',
  canonical_product_id: '623932062_29962171460',
  canonical_product_url: 'https://shopee.vn/product/623932062/29962171460',
  price_vnd: 29000,
  min_reported_price_vnd: 28710,
  max_reported_price_vnd: 29000,
  mentions_24h: 2,
  distinct_hosts: 2,
  observed_at: new Date(NOW).toISOString()
 };
 const built = buildCorroboratedCanonicalCandidate(canonicalOk, {now: NOW});
 assert.ok(built);
 assert.match(built.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/4751584435713464237\?url=/);
 assert.equal(buildCorroboratedCanonicalCandidate({...canonicalOk, distinct_hosts: 1}, {now: NOW}), null);
 assert.equal(buildCorroboratedCanonicalCandidate({...canonicalOk, max_reported_price_vnd: 35000}, {now: NOW}), null);
 // Expired flash slot MUST be rejected even though observed_at is within 24h
 assert.equal(buildCorroboratedCanonicalCandidate(canonicalOk, {now: Date.parse('2026-12-02T14:00:00.000Z')}), null);
});

test('wrapAffiliateUrl wraps valid marketplace URL and passes truth-and-affiliate-guard', () => {
 const url = 'https://shop.tiktok.com/view/product/1738221231930901739?region=VN';
 const wrapped = wrapAffiliateUrl(url, 'tiktokshop');
 assert.ok(wrapped);
 assert.match(wrapped, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/6648523843406889655\?url=/);
 assert.equal(guardRecord({platform: 'tiktokshop', product_url: url, aff_link: wrapped}).status, 'AVAILABLE');
 assert.equal(wrapAffiliateUrl('https://unknown-site.vn/item/1', 'tiki'), null);
});

test('copy-bank label requires >= 2 mentions & >= 2 hosts, passes copyGate, and attachCommunityHot rejects single-host entries', () => {
 assert.equal(buildCommunityCopyLabel(1, 1), null);
 assert.equal(buildCommunityCopyLabel(3, 1), null);
 const label = buildCommunityCopyLabel(4, 2);
 assert.equal(label, 'Cộng đồng nhắc 4 lần từ 2 nguồn trong 24 giờ qua.');
 assert.equal(copyGate(label), true);
 assert.equal(/[!]|nhé|sốc|siêu/i.test(label), false);

 const deals = [
  {
   id: 'tiki:tiki.vn:62_1734499', rank: 1, title: 'Bình giữ nhiệt Lock&Lock LHC6180 800ml', platform: 'tiki',
   image: 'https://tikicdn.com/test.jpg',
   source: {label: 'Tiki', checkedAt: new Date(NOW).toISOString(), goPath: '/go/snapshot-abc'},
   expiresAt: new Date(NOW + 86400000).toISOString(), reason: 'Giá tốt', status: 'AVAILABLE', statusReason: 'Đã kiểm',
   goPath: '/go/snapshot-abc', priceVnd: 440220, terms: null, code: null
  },
  {
   id: 'tiki:tiki.vn:62_9999999', rank: 2, title: 'Sạc nhanh Anker Nano 30W A2147', platform: 'tiki',
   image: 'https://tikicdn.com/test2.jpg',
   source: {label: 'Tiki', checkedAt: new Date(NOW).toISOString(), goPath: '/go/snapshot-def'},
   expiresAt: new Date(NOW + 86400000).toISOString(), reason: 'Giá tốt', status: 'AVAILABLE', statusReason: 'Đã kiểm',
   goPath: '/go/snapshot-def', priceVnd: 289000, terms: null, code: null
  }
 ];
 const commPayload = {
  generated_at: new Date(NOW - 600000).toISOString(),
  items: [
   {
    title: 'Bình Giữ Nhiệt Lock&Lock LHC6180 800ml', platform: 'tiki', product_id: '1734499', price_vnd: 440220,
    mentions_24h: 3, distinct_hosts: 2, source_host: 'tinhte.vn', source_hosts: ['tinhte.vn', 'voz.vn'],
    source_url: 'https://tinhte.vn/thread/1', observed_at: new Date(NOW - 600000).toISOString()
   },
   // Single-host item MUST NOT receive community_hot flag
   {
    title: 'Sạc nhanh Anker Nano 30W A2147', platform: 'tiki', product_id: '9999999', price_vnd: 289000,
    mentions_24h: 2, distinct_hosts: 1, source_host: 'bloggiamgia.vn', source_hosts: ['bloggiamgia.vn'],
    source_url: 'https://bloggiamgia.vn/deal-posts/1', observed_at: new Date(NOW - 600000).toISOString()
   }
  ]
 };

 const tagged = attachCommunityHot(deals, commPayload, {now: NOW});
 assert.equal(tagged.length, 2);
 assert.equal(tagged[0].community_hot, true);
 assert.equal(tagged[0].community_hot_label, 'Cộng đồng nhắc 3 lần từ 2 nguồn trong 24 giờ qua.');
 assert.equal(tagged[1].community_hot, undefined);
 assert.equal(tagged[1].community_hot_label, undefined);

 assert.deepEqual(schemaErrors(tagged[0], schema.$defs.item, schema), []);

 // Stale community-deals (>24h) must NOT tag items
 const staleTagged = attachCommunityHot(deals, {...commPayload, generated_at: new Date(NOW - 25 * 3600000).toISOString()}, {now: NOW});
 assert.equal(staleTagged[0].community_hot, undefined);
});

test('runCommunityDealsJob --fixture produces >= 10 forum/telegram community_mention items and keeps flash_items separate', async () => {
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-comm-fixture-'));
 const outPath = path.join(tmpDir, 'community-deals.json');
 try {
  const res = await runCommunityDealsJob({fixture: true, cwd: process.cwd(), outputPath: outPath, now: NOW});
  assert.equal(res.ok, true);
  assert.equal(res.code, 'OK');
  assert.ok(res.items.length >= 10, `expected >= 10 community_mention items, got ${res.items.length}`);
  assert.equal(res.flashItems.length, 1, 'flash_slot item must be separated into flash_items');
  assert.equal(fs.existsSync(outPath), true);
  const disk = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  assert.equal(disk.items.length, res.items.length);
  assert.equal(disk.flash_items.length, 1);
  assert.equal(disk.generated_at, new Date(NOW).toISOString());
  for (const item of disk.items) {
   assert.equal(item.deal_kind, 'community_mention');
   assert.equal(item.source_tier, 'community');
   assert.ok(item.source_kinds.some(k => k === 'forum' || k === 'telegram'));
   assert.ok(item.title && item.platform && item.product_id);
   assert.ok(item.price_vnd >= 10000 && item.price_vnd <= Math.round(item.community_price_vnd * 1.05));
   assert.equal(isJunkAccessoryTitle(item.title), false);
   assert.ok(item.mentions_24h >= 2);
   assert.ok(item.distinct_hosts >= 2);
   assert.ok(Array.isArray(item.source_hosts) && item.source_hosts.length >= 2);
   assert.ok(item.source_host && item.source_url && item.observed_at);
   assert.match(item.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\//);
   assert.ok(item.copy_label && copyGate(item.copy_label));
  }
 } finally {
  fs.rmSync(tmpDir, {recursive: true, force: true});
 }
});

test('negative: runCommunityDealsJob returns error on 0 matched items, < 10 multi-host items, and HTTP 403/429 without overwriting existing output', async () => {
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-comm-neg-'));
 const outPath = path.join(tmpDir, 'community-deals.json');
 const sentinel = {schema: 'jayt-community-deals-v1', generated_at: '2026-12-02T09:00:00.000Z', items: [{title: 'existing'}]};
 fs.writeFileSync(outPath, JSON.stringify(sentinel), 'utf8');

 try {
  const zeroRes = await runCommunityDealsJob({
   cwd: process.cwd(),
   outputPath: outPath,
   now: NOW,
   sources: [{id: 'rss-empty', host: 'voz.vn', kind: 'rss', url: 'https://voz.vn/forums/-/index.rss'}],
   localCatalog: [],
   accessTradeToken: '',
   fetchImpl: async () => ({status: 200, text: async () => '<rss><channel></channel></rss>'}),
   sleepImpl: async () => {}
  });
  assert.equal(zeroRes.ok, false);
  assert.equal(zeroRes.code, 'ZERO_MATCHED_ITEMS');
  assert.deepEqual(JSON.parse(fs.readFileSync(outPath, 'utf8')), sentinel);

  const blockedRes = await runCommunityDealsJob({
   cwd: process.cwd(),
   outputPath: outPath,
   now: NOW,
   sources: [
    {id: 'blocked-403', host: 'voz.vn', kind: 'rss', url: 'https://voz.vn/f/93/index.rss'},
    {id: 'rate-429', host: 't.me', kind: 'telegram', url: 'https://t.me/s/clubmuare'}
   ],
   localCatalog: [],
   accessTradeToken: '',
   fetchImpl: async url => ({status: url.includes('voz.vn') ? 403 : 429, text: async () => ''}),
   sleepImpl: async () => {}
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.code, 'HTTP_403_OR_429');
  assert.equal(blockedRes.blockedSources.length, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(outPath, 'utf8')), sentinel);
 } finally {
  fs.rmSync(tmpDir, {recursive: true, force: true});
 }
});

test('formatCommunityDealItem contains exact required fields for state/out/community-deals.json', () => {
 const item = formatCommunityDealItem(
  {
   price_vnd: 250000, original_price_vnd: 400000, mentions_24h: 3, distinct_hosts: 2,
   source_host: 'voz.vn', source_hosts: ['t.me', 'voz.vn'],
   source_url: 'https://voz.vn/t/1', observed_at: new Date(NOW).toISOString()
  },
  {title: 'Sản phẩm test', platform: 'tiki', product_id: '999', price_vnd: 245000, affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=https%3A%2F%2Ftiki.vn%2Fp999.html'},
  {now: NOW}
 );
 for (const k of ['title', 'platform', 'product_id', 'price_vnd', 'mentions_24h', 'distinct_hosts', 'source', 'source_host', 'source_hosts', 'source_url', 'observed_at']) {
  assert.ok(k in item, `missing field ${k}`);
 }
 assert.equal(item.discount_pct, 39);
 assert.equal(item.copy_label, 'Cộng đồng nhắc 3 lần từ 2 nguồn trong 24 giờ qua.');
});

test('flash slot expiry (khung hết hạn) and honest flash-board labels reject ended slots without 24h fallback', () => {
 // Slot 19:00-21:00 UTC+7 on 02/12 = 12:00Z .. 14:00Z
 const at1659 = Date.parse('2026-12-02T09:59:59.000Z'); // > 2h before start -> reject
 const at1815 = Date.parse('2026-12-02T11:15:00.000Z'); // 45m before start -> upcoming
 const at1930 = Date.parse('2026-12-02T12:30:00.000Z'); // during slot -> active
 const at2059 = Date.parse('2026-12-02T13:59:59.999Z'); // 1ms before end -> still active
 const at2100 = Date.parse('2026-12-02T14:00:00.000Z'); // exact slot_end -> EXPIRED

 assert.equal(parseVnFlashSlotWindow('19:00 | 02/12', {now: at1659}), null);
 const up = parseVnFlashSlotWindow('19:00 | 02/12', {now: at1815});
 assert.ok(up);
 assert.equal(up.slot_status, 'upcoming');
 assert.equal(up.slot_label, '19:00-21:00');
 assert.equal(up.expires_at, '2026-12-02T14:00:00.000Z');

 const act = parseVnFlashSlotWindow('19:00 02-12', {now: at1930});
 assert.ok(act);
 assert.equal(act.slot_status, 'active');

 assert.ok(parseVnFlashSlotWindow('19:00 | 02/12', {now: at2059}));
 assert.equal(parseVnFlashSlotWindow('19:00 | 02/12', {now: at2100}), null);

 // Ended flash slot (17:00-19:00 checked at 19:30, only 2.5h old << 24h) MUST be dropped by parsers
 const endedDfs = `<article><a href="https://shopee.vn/product/111/222"><img alt="Món flash 1K đã hết khung"/></a><span>Giảm 95%</span><span>1.000</span><span>20.000</span><span>17:00 | 02/12</span></article>`;
 const endedAlt = `<a class="dsale-item" href="https://shopee.vn/product/111/222"><span class="dsale-off">-95%</span><span class="dsale-slot">17:00 02-12</span><div class="dsale-name">Món flash 1K đã hết khung</div><div class="dsale-price">1.000đ</div><div class="dsale-old">20.000đ</div></a>`;
 assert.equal(parseDealFlashSaleHtml(endedDfs, 'https://dealflashsale.com/', {now: at1930}).length, 0);
 assert.equal(parseAddLiveTagHtml(endedAlt, 'https://addlivetag.com', {now: at1930}).length, 0);

 // Honest flash-board labels pass copyGate and clearly identify flash boards (not forums)
 const upLabel = buildCommunityCopyLabel(2, 2, {dealKind: 'flash_slot', slotLabel: '19:00-21:00', slotStatus: 'upcoming'});
 const actLabel = buildCommunityCopyLabel(2, 2, {dealKind: 'flash_slot', slotLabel: '19:00-21:00', slotStatus: 'active'});
 assert.equal(upLabel, 'Bảng flash đối chiếu 2 nguồn, giá áp dụng đợt 19:00-21:00.');
 assert.equal(actLabel, 'Bảng flash đối chiếu 2 nguồn, đợt 19:00-21:00 đang mở.');
 assert.equal(copyGate(upLabel), true);
 assert.equal(copyGate(actLabel), true);

 // attachCommunityHot transitions upcoming -> active, and drops immediately at slot_end_at even when JSON generated_at is < 24h old
 const deals = [{
  id: 'shopee:shopee.vn:623932062_29962171460', rank: 1, title: 'Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML', platform: 'shopee',
  priceVnd: 28710
 }];
 const flashPayload = {
  generated_at: new Date(at1815).toISOString(),
  items: [{
   title: 'Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML',
   platform: 'shopee',
   product_id: '623932062_29962171460',
   deal_kind: 'flash_slot',
   source_tier: 'flash_board_only',
   source_kinds: ['flash_board'],
   price_vnd: 28710,
   mentions_24h: 2,
   distinct_hosts: 2,
   source_host: 'addlivetag.com',
   source_hosts: ['addlivetag.com', 'dealflashsale.com'],
   source_url: 'https://addlivetag.com#623932062_29962171460',
   slot_label: '19:00-21:00',
   slot_start_at: '2026-12-02T12:00:00.000Z',
   slot_end_at: '2026-12-02T14:00:00.000Z',
   expires_at: '2026-12-02T14:00:00.000Z',
   slot_status: 'upcoming',
   observed_at: new Date(at1815).toISOString()
  }]
 };

 assert.equal(isCommunityEntryValidAt(flashPayload.items[0], {now: at2059}), true);
 assert.equal(isCommunityEntryValidAt(flashPayload.items[0], {now: at2100}), false);

 // Round 4: flash_slot items MUST NOT be tagged as community_hot on the deals shelf (kept separate in flash_items)
 assert.equal(attachCommunityHot(deals, flashPayload, {now: at1815})[0].community_hot, undefined);
 assert.equal(attachCommunityHot(deals, flashPayload, {now: at1930})[0].community_hot, undefined);
 assert.equal(attachCommunityHot(deals, flashPayload, {now: at2100})[0].community_hot, undefined);
});

test('round 4 gates: flash_slot never counts toward >=10 threshold, rejects <10.000đ & junk accessories, and supports Telegram corroboration', async () => {
 // 1. Price < 10.000đ and junk accessories rejected from matching and community_hot
 assert.equal(isJunkAccessoryTitle('Hoa Chấm Bi Băng Đô Quấn Tóc'), true);
 assert.equal(isJunkAccessoryTitle('Set 60 Kẹp Tăm Màu Đen'), true);
 assert.equal(isJunkAccessoryTitle('Combo 10 móc treo đồ inox dán tường'), true);
 assert.equal(isJunkAccessoryTitle('Vòng cổ cho chó mèo chuông bấm'), true);
 assert.equal(isJunkAccessoryTitle('Bảng phấn mắt Carslan 4 ô'), false);
 assert.equal(isJunkAccessoryTitle('Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML'), false);

 const cheapFlash = {
  phrase: 'Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML',
  canonical_platform: 'shopee',
  canonical_product_id: '623932062_1',
  canonical_product_url: 'https://shopee.vn/product/623932062/1',
  price_vnd: 9000,
  min_reported_price_vnd: 9000,
  max_reported_price_vnd: 9000,
  mentions_24h: 2,
  distinct_hosts: 2,
  observed_at: new Date(NOW).toISOString()
 };
 assert.equal(buildCorroboratedCanonicalCandidate(cheapFlash, {now: NOW}), null);
 assert.equal(buildCorroboratedCanonicalCandidate({...cheapFlash, phrase: 'Băng đô quấn tóc cao cấp', price_vnd: 25000, min_reported_price_vnd: 25000, max_reported_price_vnd: 25000}, {now: NOW}), null);

 const junkDeals = [
  {id: 'shopee:1', rank: 1, title: 'Băng đô quấn tóc', platform: 'shopee', priceVnd: 25000},
  {id: 'shopee:2', rank: 2, title: 'Nước giặt OMO Matic', platform: 'shopee', priceVnd: 9500}
 ];
 const commWithJunk = {
  generated_at: new Date(NOW).toISOString(),
  items: [
   {title: 'Băng đô quấn tóc', platform: 'shopee', product_id: '1', deal_kind: 'community_mention', source_kinds: ['forum', 'telegram'], price_vnd: 25000, mentions_24h: 3, distinct_hosts: 2, source_hosts: ['t.me', 'voz.vn'], observed_at: new Date(NOW).toISOString()},
   {title: 'Nước giặt OMO Matic', platform: 'shopee', product_id: '2', deal_kind: 'community_mention', source_kinds: ['forum', 'telegram'], price_vnd: 9500, mentions_24h: 3, distinct_hosts: 2, source_hosts: ['t.me', 'voz.vn'], observed_at: new Date(NOW).toISOString()}
  ]
 };
 const checkedDeals = attachCommunityHot(junkDeals, commWithJunk, {now: NOW});
 assert.equal(checkedDeals[0].community_hot, undefined);
 assert.equal(checkedDeals[1].community_hot, undefined);

 // 2. Telegram price-optional corroboration + priced BlogGiamGia merges into 1 forum/telegram-backed community_mention
 const tgHtml = `<div class="tgme_widget_message_wrap"><a href="https://t.me/hoisanma1/999"><time datetime="2026-12-02T09:00:00+00:00"></time></a>
  <div class="tgme_widget_message_text">🔥 Rẻ bảng phấn mắt Carslan 4 ô: https://s.shopee.vn/abc</div></div>`;
 const bggHtml = `<meta property="article:published_time" content="2026-12-02T09:05:00.000Z"/>
  <div class="prose"><p>Bảng phấn mắt Carslan 4 ô chỉ 117K hời nè</p></div>`;
 const tgM = parseTelegramPublicHtml(tgHtml, 'https://t.me/s/hoisanma1', {now: NOW});
 const bggM = parseBlogGiamGiaPostHtml(bggHtml, 'https://bloggiamgia.vn/deal-posts/61560', {now: NOW});
 const merged = aggregateCommunityMentions([...tgM, ...bggM], {now: NOW, requireForumOrTelegram: true});
 assert.equal(merged.length, 1);
 assert.equal(merged[0].price_vnd, 117000);
 assert.equal(merged[0].mentions_24h, 2);
 assert.equal(merged[0].distinct_hosts, 2);
 assert.equal(merged[0].has_forum_or_telegram, true);
 assert.deepEqual(merged[0].source_hosts, ['bloggiamgia.vn', 'hoisanma.vn']);

 // 3. Even 12 valid >=10k flash_slot items MUST NOT pass the >=10 community_mention threshold (ok=false, ZERO_MATCHED_ITEMS)
 const flashArticles = Array.from({length: 12}, (_, i) =>
  `<article><a href="https://shopee.vn/product/623932062/${29962171460 + i}"><img alt="Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML Mẫu ${i + 1}"/></a><span>Giảm 71%</span><span>29.000</span><span>99.000</span><span>19:00 | 02/12</span></article>`
 ).join('');
 const altCards = Array.from({length: 12}, (_, i) =>
  `<a class="dsale-item" href="https://shopee.vn/product/623932062/${29962171460 + i}"><span class="dsale-off">-71%</span><span class="dsale-slot">19:00 02-12</span><div class="dsale-name">Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML Mẫu ${i + 1}</div><div class="dsale-price">28.710đ</div><div class="dsale-old">99.000đ</div></a>`
 ).join('');
 const flashOnlyRes = await runCommunityDealsJob({
  cwd: process.cwd(),
  write: false,
  now: Date.parse('2026-12-02T11:15:00.000Z'),
  sources: [
   {id: 'dfs', host: 'dealflashsale.com', source_kind: 'flash_board', kind: 'dealflashsale', urls: ['https://dealflashsale.com/']},
   {id: 'alt', host: 'addlivetag.com', source_kind: 'flash_board', kind: 'addlivetag', url: 'https://addlivetag.com'}
  ],
  localCatalog: [],
  accessTradeToken: '',
  fetchImpl: async url => ({status: 200, text: async () => url.includes('dealflashsale') ? flashArticles : altCards}),
  sleepImpl: async () => {}
 });
 assert.equal(flashOnlyRes.ok, false);
 assert.equal(flashOnlyRes.code, 'ZERO_MATCHED_ITEMS');
 assert.equal(flashOnlyRes.items.length, 0);
 assert.equal(flashOnlyRes.flashItems.length, 12);
});

test('round 5 gates: isolates accesstrade-tiktok-v2 HTTP 403/429, parses Telegram engagement, resolves canonical shortlinks, and blocks category mismatches', async () => {
 // 1. Telegram engagement counts + product shortlink extraction + mirror collapse
 const tgEngHtml = `
  <div class="tgme_widget_message_wrap"><a href="https://t.me/hoisanma1/501"><time datetime="2026-12-02T09:00:00+00:00"></time></a>
   <div class="tgme_widget_message_forwarded_from">Forwarded</div>
   <div class="tgme_widget_message_text">TIPONO LM35 [Tặng Charm Ngẫu Nhiên] Dép Sục Nữ EVA Đế Cao <a href="https://s.shopee.vn/abc123">https://s.shopee.vn/abc123</a></div>
   <span class="tgme_widget_message_views">1.2K</span></div>`;
 const parsedTg = parseTelegramPublicHtml(tgEngHtml, 'https://t.me/s/hoisanma1', {now: NOW});
 assert.equal(parsedTg.length, 1);
 assert.equal(parsedTg[0].source_host, 'hoisanma.vn');
 assert.equal(parsedTg[0].views_24h, 1200);
 assert.equal(parsedTg[0].forwards_24h, 1);
 assert.equal(parsedTg[0].raw_product_url, 'https://s.shopee.vn/abc123');
 assert.equal(isJunkAccessoryTitle(parsedTg[0].phrase), false);

 // Mirror collapse: nhomsansale.com + t.me/nhomsansale = 1 host (must NOT self-corroborate)
 // no-source-ok: synthetic unit-test mirror collapse check
 const mirrorOnly = aggregateCommunityMentions([
  {phrase: 'Dép sục nữ TIPONO LM35', canonical_key: 'shopee:1_2', canonical_platform: 'shopee', canonical_product_id: '1_2', price_vnd: 185000, source_host: 'nhomsansale.com', source_url: 'https://nhomsansale.com/p1', observed_at: new Date(NOW).toISOString()},
  {phrase: 'Dép sục nữ TIPONO LM35', canonical_key: 'shopee:1_2', canonical_platform: 'shopee', canonical_product_id: '1_2', price_vnd: 185000, source_host: 't.me', source_url: 'https://t.me/nhomsansale/10', observed_at: new Date(NOW).toISOString()}
 ], {now: NOW});
 assert.equal(mirrorOnly.length, 0);

 // 2. Category guards block false matches (bike gear != kitchen shelf; t-shirt != dress shirt; battery grip != flashlight)
 const shelfMention = {
  phrase: 'Kệ Để Đồ Nhà Bếp Có Bánh Xe', canonical_platform: 'shopee', canonical_product_id: '1_99',
  price_vnd: null, distinct_hosts: 2, mentions_24h: 3, observed_at: new Date(NOW).toISOString()
 };
 const bikeGear = {platform: 'shopee', product_id: '322_1', title: 'Bánh Răng Líp Rời Xe Đạp 11T Dễ Lắp', price_vnd: 67300, product_url: 'https://shopee.vn/product/1/2', in_stock: true};
 const realShelf = {platform: 'tiktokshop', product_id: '991', title: 'Kệ Đựng Đồ Nhà Bếp Nhiều Tầng Có Bánh Xe Di Chuyển', price_vnd: 93128, product_url: 'https://shop.tiktok.com/view/product/991?region=VN', in_stock: true};
 assert.equal(matchMentionToCandidates(shelfMention, [bikeGear]), null);
 assert.equal(matchMentionToCandidates(shelfMention, [bikeGear, realShelf])?.product_id, '991');

 const shirtMention = {
  phrase: 'Áo Sơ Mi Thô Cotton Kẻ Nâu', canonical_platform: 'shopee', canonical_product_id: '2_99',
  price_vnd: null, distinct_hosts: 2, mentions_24h: 2, observed_at: new Date(NOW).toISOString()
 };
 const wrongTee = {platform: 'shopee', product_id: '322_2', title: 'Áo Thun Họa Tiết Mèo Cotton Unisex', price_vnd: 89000, product_url: 'https://shopee.vn/product/1/3', in_stock: true};
 const realShirt = {platform: 'tiktokshop', product_id: '992', title: 'Áo Sơ Mi Kẻ Sọc Dài Tay Vải Cotton Cao Cấp', price_vnd: 191505, product_url: 'https://shop.tiktok.com/view/product/992?region=VN', in_stock: true};
 assert.equal(matchMentionToCandidates(shirtMention, [wrongTee]), null);
 assert.equal(matchMentionToCandidates(shirtMention, [wrongTee, realShirt])?.product_id, '992');

 // 3. Auxiliary accesstrade-tiktok-v2 HTTP 403 MUST NOT turn job red when primary sources + localCatalog succeed
 const tgA = `
  <div class="tgme_widget_message_wrap"><a href="https://t.me/hoisanma1/701"><time datetime="2026-12-02T09:00:00+00:00"></time></a>
   <div class="tgme_widget_message_text">Nước Giặt TM CLEAN Hương Nắng Mai <a href="https://s.shopee.vn/shortA">https://s.shopee.vn/shortA</a></div>
   <span class="tgme_widget_message_views">80</span></div>
  <div class="tgme_widget_message_wrap"><a href="https://t.me/hoisanma1/702"><time datetime="2026-12-02T09:01:00+00:00"></time></a>
   <div class="tgme_widget_message_text">Đèn Pin Sạc USB Cắm Trại ONR <a href="https://s.shopee.vn/shortMiss">https://s.shopee.vn/shortMiss</a></div>
   <span class="tgme_widget_message_views">50</span></div>`;
 const tgB = `
  <div class="tgme_widget_message_wrap"><a href="https://t.me/nhomsansale/801"><time datetime="2026-12-02T09:05:00+00:00"></time></a>
   <div class="tgme_widget_message_text">Nước Giặt TM CLEAN Hương Nắng Mai <a href="https://s.shopee.vn/shortB">https://s.shopee.vn/shortB</a></div>
   <span class="tgme_widget_message_views">60</span></div>
  <div class="tgme_widget_message_wrap"><a href="https://t.me/nhomsansale/802"><time datetime="2026-12-02T09:06:00+00:00"></time></a>
   <div class="tgme_widget_message_text">Đèn Pin Sạc USB Cắm Trại ONR <a href="https://s.shopee.vn/shortMiss2">https://s.shopee.vn/shortMiss2</a></div>
   <span class="tgme_widget_message_views">40</span></div>`;
 const isolatedRes = await runCommunityDealsJob({
  cwd: process.cwd(),
  write: false,
  now: NOW,
  minItems: 1,
  sources: [
   {id: 'tg-a', host: 'hoisanma.vn', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/hoisanma1', maxPages: 1},
   {id: 'tg-b', host: 'nhomsansale.com', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/nhomsansale', maxPages: 1}
  ],
  localCatalog: [
   {platform: 'shopee', product_id: '1708356516_51115654657', title: 'Nước Giặt TM CLEAN Hương Nắng Mai 1.8kg', price_vnd: 139000, product_url: 'https://shopee.vn/product/1708356516/51115654657', in_stock: true}
  ],
  accessTradeToken: 'invalid-placeholder-token',
  fetchImpl: async url => {
   if (url.includes('api.accesstrade.vn')) return {status: 403, text: async () => '{"error":"forbidden"}'};
   if (url.includes('t.me/s/hoisanma1')) return {status: 200, text: async () => tgA};
   if (url.includes('t.me/s/nhomsansale')) return {status: 200, text: async () => tgB};
   if (url.includes('shortA') || url.includes('shortB')) {
    return {status: 301, headers: {get: k => k.toLowerCase() === 'location' ? 'https://shopee.vn/opaanlp/1708356516/51115654657' : null}, text: async () => ''};
   }
   if (url.includes('shortMiss')) {
    return {status: 301, headers: {get: k => k.toLowerCase() === 'location' ? 'https://shopee.vn/opaanlp/1207315771/43927838062' : null}, text: async () => ''};
   }
   return {status: 404, text: async () => ''};
  },
  sleepImpl: async () => {}
 });
 assert.equal(isolatedRes.ok, true);
 assert.equal(isolatedRes.code, 'OK');
 assert.equal(isolatedRes.blockedSources.length, 0);
 assert.equal(isolatedRes.enrichmentWarnings.length, 1);
 assert.equal(isolatedRes.enrichmentWarnings[0].source_id, 'accesstrade-tiktok-v2');
 assert.equal(isolatedRes.enrichmentWarnings[0].status, 403);
 assert.equal(isolatedRes.items.length, 1);
 assert.equal(isolatedRes.items[0].views_24h, 140);
 assert.equal(isolatedRes.items[0].price_source, 'marketplace_catalog');
});
