import test from 'node:test';
import assert from 'node:assert/strict';
import {
 MAX_PRICE_PREMIUM,
 MAX_REDIRECT_HTML_BYTES,
 aggregateCommunityMentions,
 buildCorroboratedCanonicalCandidate,
 extractCanonicalProductFromUrl,
 extractRedirectUrlFromHtml,
 isFollowableRedirectUrl,
 isResolvableProductShortUrl,
 matchMentionToCandidates,
 parseBlogGiamGiaListPostsHtml,
 parseTelegramPublicHtml,
 resolveOneProductShortUrl as resolveOneProductShortUrlLib
} from '../lib/community-deals.mjs';
import {
 resolveOneProductShortUrl as resolveOneProductShortUrlJob
} from '../scripts/community-deals-job.mjs';

const NOW = Date.parse('2026-12-07T13:34:14.665Z');
const SHOPEE_CANONICAL_ID = '199282415_25574166322';
const SHOPEE_CANONICAL_URL = 'https://shopee.vn/product/199282415/25574166322';
const TIKTOK_CANONICAL_ID = '1738807446956180936';

function makeMockResponse({status = 200, headers = {}, text = ''} = {}) {
 const norm = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
 return {
  status,
  headers: {get: name => norm.get(String(name).toLowerCase()) || null},
  text: async () => text,
  body: {cancel: async () => {}}
 };
}

async function withMockFetch(handler, fn) {
 const originalFetch = globalThis.fetch;
 globalThis.fetch = async (input, init) => handler(typeof input === 'string' ? input : String(input?.url || input), init);
 try {
  return await fn();
 } finally {
  globalThis.fetch = originalFetch;
 }
}

test('shortlink HTML 200 meta-refresh and og:url resolve to Shopee with mocked globalThis.fetch', async () => {
 const routes = new Map([
  ['https://vn.shp.ee/meta200', () => new Response(
   `<html><head><meta http-equiv="refresh" content="0;url=${SHOPEE_CANONICAL_URL}"></head><body></body></html>`,
   {status: 200, headers: {'content-type': 'text/html; charset=utf-8'}}
  )],
  ['https://s.shopee.vn/og200', () => makeMockResponse({
   status: 200,
   headers: {'content-type': 'text/html; charset=utf-8'},
   text: `<html><head><meta property="og:url" content="${SHOPEE_CANONICAL_URL}"></head><body></body></html>`
  })],
  ['https://vt.tiktok.com/js200', () => makeMockResponse({
   status: 200,
   headers: {'content-type': 'text/html'},
   text: `<script>window.location.replace("https://www.tiktok.com/view/product/${TIKTOK_CANONICAL_ID}?region=VN");</script>`
  })],
  ['https://vn.shp.ee/hop1', () => makeMockResponse({
   status: 200,
   headers: {'content-type': 'text/html'},
   text: '<script>window.location.replace("https://s.shopee.vn/hop2");</script>'
  })],
  ['https://s.shopee.vn/hop2', () => makeMockResponse({
   status: 302,
   headers: {location: SHOPEE_CANONICAL_URL}
  })],
  ['https://s.shopee.vn/ssrf200', () => makeMockResponse({
   status: 200,
   headers: {'content-type': 'text/html'},
   text: '<html><head><meta http-equiv="refresh" content="0;url=http://127.0.0.1/admin"></head></html>'
  })],
  ['https://s.shopee.vn/json200', () => makeMockResponse({
   status: 200,
   headers: {'content-type': 'application/json'},
   text: `{"url":"${SHOPEE_CANONICAL_URL}"}`
  })],
  ['https://s.shopee.vn/oversize200', () => makeMockResponse({
   status: 200,
   headers: {'content-type': 'text/html'},
   text: `${' '.repeat(MAX_REDIRECT_HTML_BYTES + 128)}<meta http-equiv="refresh" content="0;url=${SHOPEE_CANONICAL_URL}">`
  })]
 ]);

 await withMockFetch(
  async url => {
   const factory = routes.get(url);
   return factory ? factory() : makeMockResponse({status: 404, text: ''});
  },
  async () => {
   const fetchViaGlobal = (...args) => globalThis.fetch(...args);

   // Ca 1: HTML 200 meta-refresh -> Shopee (cả job lẫn lib)
   const metaJob = await resolveOneProductShortUrlJob('https://vn.shp.ee/meta200', {fetchImpl: fetchViaGlobal});
   assert.equal(metaJob?.canonical_key, `shopee:${SHOPEE_CANONICAL_ID}`);
   assert.equal(metaJob?.canonical_product_url, SHOPEE_CANONICAL_URL);

   const metaLib = await resolveOneProductShortUrlLib('https://vn.shp.ee/meta200', {fetchImpl: fetchViaGlobal});
   assert.equal(metaLib?.canonical_key, `shopee:${SHOPEE_CANONICAL_ID}`);

   // Ca 2: HTML 200 og:url -> Shopee (cả 2 thứ tự thuộc tính và chặn trang chủ)
   const ogJob = await resolveOneProductShortUrlJob('https://s.shopee.vn/og200', {fetchImpl: fetchViaGlobal});
   assert.equal(ogJob?.canonical_key, `shopee:${SHOPEE_CANONICAL_ID}`);

   const ogLib = await resolveOneProductShortUrlLib('https://s.shopee.vn/og200', {fetchImpl: fetchViaGlobal});
   assert.equal(ogLib?.canonical_key, `shopee:${SHOPEE_CANONICAL_ID}`);

   assert.equal(
    extractRedirectUrlFromHtml(`<meta content="${SHOPEE_CANONICAL_URL}" property="og:url">`, 'https://s.shopee.vn/og200'),
    SHOPEE_CANONICAL_URL
   );
   assert.equal(
    extractRedirectUrlFromHtml('<meta property="og:url" content="https://shopee.vn/">', 'https://s.shopee.vn/home'),
    null
   );

   // TikTok shortlink + 2-hop shortlink chain
   const ttJob = await resolveOneProductShortUrlJob('https://vt.tiktok.com/js200', {fetchImpl: fetchViaGlobal});
   assert.equal(ttJob?.canonical_key, `tiktokshop:${TIKTOK_CANONICAL_ID}`);

   const hopJob = await resolveOneProductShortUrlJob('https://vn.shp.ee/hop1', {fetchImpl: fetchViaGlobal});
   assert.equal(hopJob?.canonical_key, `shopee:${SHOPEE_CANONICAL_ID}`);

   // Các ca âm và biên an toàn
   assert.equal(await resolveOneProductShortUrlJob('https://s.shopee.vn/ssrf200', {fetchImpl: fetchViaGlobal}), null);
   assert.equal(await resolveOneProductShortUrlJob('https://s.shopee.vn/json200', {fetchImpl: fetchViaGlobal}), null);
   assert.equal(await resolveOneProductShortUrlJob('https://s.shopee.vn/oversize200', {fetchImpl: fetchViaGlobal}), null);
   assert.equal(await resolveOneProductShortUrlJob('', {fetchImpl: fetchViaGlobal}), null);
   assert.equal(await resolveOneProductShortUrlJob(null, {fetchImpl: fetchViaGlobal}), null);
  }
 );
});

test('shortlink hosts, URL formats, and Ca 5 regression (universal-link/product follows 2 hops)', async () => {
 assert.equal(isResolvableProductShortUrl('https://vn.shp.ee/abc123'), true);
 assert.equal(isResolvableProductShortUrl('https://vt.tiktok.com/ZS2abc123/'), true);
 assert.equal(isResolvableProductShortUrl('https://vm.tiktok.com/ZM2xyz987/'), true);
 assert.equal(isResolvableProductShortUrl(null), false);

 assert.equal(
  extractCanonicalProductFromUrl('https://m.shopee.vn/product/199282415/25574166322')?.canonical_key,
  `shopee:${SHOPEE_CANONICAL_ID}`
 );
 assert.equal(
  extractCanonicalProductFromUrl(`https://shopee.vn/universal-link?redir=${encodeURIComponent(SHOPEE_CANONICAL_URL)}`)?.canonical_key,
  `shopee:${SHOPEE_CANONICAL_ID}`
 );
 assert.equal(
  extractCanonicalProductFromUrl('https://m.lazada.vn/products/i987654321-s123456.html')?.canonical_key,
  'lazada:987654321'
 );
 assert.equal(
  extractCanonicalProductFromUrl(`https://www.tiktok.com/shop/pdp/kem-che-khuyet-diem/${TIKTOK_CANONICAL_ID}`)?.canonical_key,
  `tiktokshop:${TIKTOK_CANONICAL_ID}`
 );
 assert.equal(
  extractCanonicalProductFromUrl(`https://shop-vn.tiktok.com/view/product/${TIKTOK_CANONICAL_ID}`)?.canonical_key,
  `tiktokshop:${TIKTOK_CANONICAL_ID}`
 );

 // Hồi quy Ca 5: universal-link/product/1/2 KHÔNG cắt sớm ở extractCanonicalProductFromUrl mà đi đủ 2 bước
 assert.equal(extractCanonicalProductFromUrl('https://shopee.vn/universal-link/product/1/2'), null);
 assert.equal(isFollowableRedirectUrl('https://shopee.vn/universal-link/product/1/2'), true);

 const calls = [];
 await withMockFetch(
  async url => {
   calls.push(url);
   if (url === 'https://nghien.co/abc') {
    return makeMockResponse({
     status: 200,
     headers: {'content-type': 'text/html; charset=utf-8'},
     text: '<html><head><link rel="canonical" href="https://nghien.co/"><script>window.location.replace(\'https://shopee.vn/universal-link/product/1/2\')</script></head><body></body></html>'
    });
   }
   if (url === 'https://shopee.vn/universal-link/product/1/2') {
    return makeMockResponse({status: 302, headers: {location: 'https://shopee.vn/product/1/2'}});
   }
   return makeMockResponse({status: 404, text: ''});
  },
  async () => {
   const resolved = await resolveOneProductShortUrlLib('https://nghien.co/abc', {
    fetchImpl: (...args) => globalThis.fetch(...args)
   });
   assert.equal(resolved?.canonical_key, 'shopee:1_2');
   assert.equal(calls.length, 2);
  }
 );
});

test('Telegram multi-line post (line 1 name, line 2 price, line 3 link) and BlogGiamGia multi-line extraction', () => {
 const tgHtml = `
  <div class="tgme_widget_message_wrap">
   <div class="tgme_widget_message" data-post="hoisanma1/300001">
    <a class="tgme_widget_message_reply">
     <div class="tgme_widget_message_text js-message_reply_text">Trích dẫn cũ không liên quan 999k</div>
    </a>
    <div class="tgme_widget_message_text js-message_text">
     Sạc nhanh Anker Nano 30W A2147 chính hãng<br/>
     Giá chỉ còn 299.000đ<br/>
     Link mua ngay: <a href="https://vn.shp.ee/meta200">https://vn.shp.ee/meta200</a><br/>
     Lưu ý: áp mã live giảm 20% max 50k
    </div>
    <a class="tgme_widget_message_date" href="https://t.me/hoisanma1/300001"><time datetime="2026-12-07T10:00:00+00:00"></time></a>
    <span class="tgme_widget_message_views">420</span>
   </div>
  </div>
  <div class="tgme_widget_message_wrap">
   <div class="tgme_widget_message" data-post="hoisanma1/300002">
    <div class="tgme_widget_message_text js-message_text">
     Tai nghe Baseus Bowie E16 chính hãng<br/>
     Giá chỉ còn 250k<br/>
     <a href="${SHOPEE_CANONICAL_URL}">${SHOPEE_CANONICAL_URL}</a>
    </div>
    <a class="tgme_widget_message_date" href="https://t.me/hoisanma1/300002"><time datetime="2026-12-07T10:05:00+00:00"></time></a>
   </div>
  </div>
  <div class="tgme_widget_message_wrap">
   <div class="tgme_widget_message" data-post="hoisanma1/300003">
    <div class="tgme_widget_message_text js-message_text">
     Sữa rửa mặt Cerave 236ml chính hãng<br/>
     Nước tẩy trang Bioderma 500ml chỉ 289k https://vn.shp.ee/meta200
    </div>
    <a class="tgme_widget_message_date" href="https://t.me/hoisanma1/300003"><time datetime="2026-12-07T10:10:00+00:00"></time></a>
   </div>
  </div>
 `;

 const mentions = parseTelegramPublicHtml(tgHtml, 'https://t.me/s/hoisanma1', {now: NOW});

 const post1 = mentions.filter(m => m.source_url === 'https://t.me/hoisanma1/300001');
 assert.equal(post1.length, 1);
 assert.match(post1[0].phrase, /Anker Nano 30W A2147/i);
 assert.equal(post1[0].price_vnd, 299000);
 assert.equal(post1[0].raw_product_url, 'https://vn.shp.ee/meta200');
 assert.equal(post1[0].views_24h, 420);
 assert.equal(post1[0].phrase.includes('Trích dẫn cũ'), false);

 const post2 = mentions.filter(m => m.source_url === 'https://t.me/hoisanma1/300002');
 assert.equal(post2.length, 1);
 assert.equal(post2[0].price_vnd, 250000);
 assert.equal(post2[0].canonical_key, `shopee:${SHOPEE_CANONICAL_ID}`);
 assert.equal(post2[0].platform_hint, 'shopee');

 // Không lấy nhầm giá của sản phẩm ở dòng kế tiếp
 const post3 = mentions.filter(m => m.source_url === 'https://t.me/hoisanma1/300003');
 const cerave = post3.find(m => /cerave/i.test(m.phrase));
 const bioderma = post3.find(m => /bioderma/i.test(m.phrase));
 assert.ok(cerave && bioderma);
 assert.equal(cerave.price_vnd, null);
 assert.equal(bioderma.price_vnd, 289000);

 // BlogGiamGia nhiều dòng
 const rscContent = '<p>Kem chống nắng Anessa 60ml chính hãng</p><p>Giá chỉ còn 299k</p><p><a href="https://vn.shp.ee/meta200">Mua ngay</a></p>';
 const payload = JSON.stringify({id: 9001, createdAt: '2026-12-07T06:00:00.000Z', content: rscContent});
 const bggHtml = `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;
 const bggRes = parseBlogGiamGiaListPostsHtml(bggHtml, {now: NOW});
 assert.equal(bggRes.postsFound, 1);
 assert.equal(bggRes.mentions.length, 1);
 assert.equal(bggRes.mentions[0].price_vnd, 299000);
 assert.equal(bggRes.mentions[0].raw_product_url, 'https://vn.shp.ee/meta200');

 // Dữ liệu thiếu
 assert.deepEqual(parseTelegramPublicHtml(null, 'https://t.me/s/hoisanma1', {now: NOW}), []);
 assert.deepEqual(parseBlogGiamGiaListPostsHtml(undefined, {now: NOW}), {postsFound: 0, allStale: false, mentions: []});
});

test('price cap strictly enforces exact +5% boundary and rejects +10% across matcher, corroborated canonical, and aggregation', () => {
 assert.equal(MAX_PRICE_PREMIUM, 1.05);
 const obs = new Date(NOW - 1800000).toISOString();

 // 1. matchMentionToCandidates (text match): biên đúng 5% ghép, lệch 10% không ghép
 const mentionTiki = {
  phrase: 'Sạc nhanh Anker Nano 30W A2147',
  model_key: 'anker a2147 sac nhanh',
  price_vnd: 200000,
  platform_hint: 'tiki',
  source_host: 'tinhte.vn',
  source_hosts: ['tinhte.vn', 'voz.vn'],
  distinct_hosts: 2,
  mentions_24h: 2,
  source_url: 'https://tinhte.vn/thread/anker.1',
  observed_at: obs
 };
 const baseTikiCand = {
  platform: 'tiki',
  product_id: '201',
  title: 'Củ sạc nhanh Anker Nano 30W A2147 chính hãng',
  product_url: 'https://tiki.vn/sac-anker-a2147-p201.html',
  in_stock: true
 };
 assert.ok(matchMentionToCandidates(mentionTiki, [{...baseTikiCand, price_vnd: 210000}]));
 assert.equal(matchMentionToCandidates(mentionTiki, [{...baseTikiCand, price_vnd: 210001}]), null);
 assert.equal(matchMentionToCandidates(mentionTiki, [{...baseTikiCand, price_vnd: 220000}]), null);

 // 2. matchMentionToCandidates (exactCanonical qua candUrlCanonical): biên đúng 5% ghép, lệch 10% không ghép, OOS vẫn chặn
 const mentionShopee = {
  phrase: 'Sổ tay ghi chép phong cách vintage',
  model_key: 'so tay ghi chep',
  canonical_platform: 'shopee',
  canonical_product_id: SHOPEE_CANONICAL_ID,
  canonical_product_url: SHOPEE_CANONICAL_URL,
  price_vnd: 200000,
  min_reported_price_vnd: 200000,
  max_reported_price_vnd: 200000,
  mentions_24h: 2,
  distinct_hosts: 2,
  observed_at: obs
 };
 const shopeeCatalogItem = {
  platform: 'shopee',
  product_id: '322_25574166322',
  title: 'Bộ sổ ghi chép văn phòng phẩm bìa cứng',
  product_url: SHOPEE_CANONICAL_URL,
  in_stock: true
 };
 const matchedAt5 = matchMentionToCandidates(mentionShopee, [{...shopeeCatalogItem, price_vnd: 210000}]);
 assert.ok(matchedAt5);
 assert.equal(matchedAt5.product_id, '322_25574166322');
 assert.equal(matchMentionToCandidates(mentionShopee, [{...shopeeCatalogItem, price_vnd: 220000}]), null);
 assert.equal(
  matchMentionToCandidates(mentionShopee, [
   {...shopeeCatalogItem, price_vnd: 200000},
   {platform: 'shopee', product_id: 'other_oos', product_url: SHOPEE_CANONICAL_URL, in_stock: false}
  ]),
  null
 );

 // 3. buildCorroboratedCanonicalCandidate: biên đúng 5% ghép, lệch 10% (và ca 28710 vs 35000) không ghép
 const baseCanon = {
  phrase: 'Hộp Trữ Đông Thủy Tinh Bear Mommy 180ML',
  canonical_platform: 'shopee',
  canonical_product_id: '623932062_29962171460',
  canonical_product_url: 'https://shopee.vn/product/623932062/29962171460',
  price_vnd: 200000,
  min_reported_price_vnd: 200000,
  max_reported_price_vnd: 210000,
  mentions_24h: 2,
  distinct_hosts: 2,
  observed_at: obs
 };
 const builtAt5 = buildCorroboratedCanonicalCandidate(baseCanon, {now: NOW});
 assert.ok(builtAt5);
 assert.equal(builtAt5.price_vnd, 200000);
 assert.equal(buildCorroboratedCanonicalCandidate({...baseCanon, max_reported_price_vnd: 210001}, {now: NOW}), null);
 assert.equal(buildCorroboratedCanonicalCandidate({...baseCanon, max_reported_price_vnd: 220000}, {now: NOW}), null);
 assert.equal(
  buildCorroboratedCanonicalCandidate(
   {...baseCanon, price_vnd: 29000, min_reported_price_vnd: 28710, max_reported_price_vnd: 35000},
   {now: NOW}
  ),
  null
 );

 // 4. aggregateCommunityMentions: gộp cụm thiếu link vào cụm canonical trong biên đúng 5%, từ chối khi lệch 10%
 const linkedMention = {
  phrase: 'Sạc nhanh Anker Nano 30W A2147',
  model_key: 'anker a2147 sac nhanh',
  canonical_key: `shopee:${SHOPEE_CANONICAL_ID}`,
  canonical_platform: 'shopee',
  canonical_product_id: SHOPEE_CANONICAL_ID,
  canonical_product_url: SHOPEE_CANONICAL_URL,
  deal_kind: 'community_mention',
  source_kind: 'community_board',
  price_vnd: 200000,
  platform_hint: 'shopee',
  source_host: 'bloggiamgia.vn',
  source_url: 'https://bloggiamgia.vn/deal-posts/501',
  observed_at: obs
 };
 const unlinkedBase = {
  phrase: 'Sạc nhanh Anker Nano 30W A2147',
  model_key: 'anker a2147 sac nhanh',
  deal_kind: 'community_mention',
  source_kind: 'telegram',
  platform_hint: 'shopee',
  source_host: 'hoisanma.vn',
  source_url: 'https://t.me/hoisanma1/501',
  observed_at: obs
 };

 const mergedAt5 = aggregateCommunityMentions([linkedMention, {...unlinkedBase, price_vnd: 210000}], {now: NOW, minMentions: 2, minHosts: 2});
 assert.equal(mergedAt5.length, 1);
 assert.equal(mergedAt5[0].distinct_hosts, 2);
 assert.equal(mergedAt5[0].canonical_key, `shopee:${SHOPEE_CANONICAL_ID}`);

 const rejectedAt10 = aggregateCommunityMentions([linkedMention, {...unlinkedBase, price_vnd: 220000}], {now: NOW, minMentions: 2, minHosts: 2});
 assert.equal(rejectedAt10.length, 0);
 assert.deepEqual(aggregateCommunityMentions(null, {now: NOW}), []);
});
