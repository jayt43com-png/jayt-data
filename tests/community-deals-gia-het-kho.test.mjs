import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {
 buildCorroboratedCanonicalCandidate,
 buildVerifiedAffiliateUrl,
 formatCommunityDealItem,
 isCandidateOutOfStock,
 matchMentionToCandidates,
 parsePositivePriceVnd,
 parseVndPrices
} from '../lib/community-deals.mjs';
import {
 loadLocalMarketplaceCatalog,
 runCommunityDealsJob
} from '../scripts/community-deals-job.mjs';

const JAYT_DEEP_LINK_RE = /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\//;
const BARE_MARKETPLACE_HOST_RE = /(?:^|\.)(?:shopee\.vn|lazada\.vn|tiki\.vn|tiktok\.com|cellphones\.com\.vn)$/i;
const BARE_MARKETPLACE_URL_RE = /^https?:\/\/(?:[^/]*\.)?(?:shopee\.vn|lazada\.vn|tiki\.vn|tiktok\.com|cellphones\.com\.vn)(?:[/?#]|$)/i;

const testConfig = {
 ...permissions,
 publisherId: permissions?.publisherId || '7056405346456083290',
 channels: {
  ...(permissions?.channels || {}),
  shopee: {campaignId: '111111', ...(permissions?.channels?.shopee || {}), campaign: 'APPROVED'},
  lazada: {campaignId: '222222', ...(permissions?.channels?.lazada || {}), campaign: 'APPROVED'}
 }
};

test('parsePositivePriceVnd: tách khoảng giá lấy số đầu và chặn trần 2 tỷ đồng', () => {
 assert.equal(parsePositivePriceVnd('199.000 - 259.000'), 199000);
 assert.equal(parsePositivePriceVnd('159.000đ - 259.000đ'), 159000);
 assert.equal(parsePositivePriceVnd('199k–259k'), 199000);
 assert.equal(parsePositivePriceVnd('199-259k'), 199000);
 assert.equal(parsePositivePriceVnd('1.5tr - 2.5tr'), 1500000);
 assert.equal(parsePositivePriceVnd('199000.00'), 199000);
 assert.equal(parsePositivePriceVnd(2000000000), 2000000000);
 assert.equal(parsePositivePriceVnd('2.000.000.000'), 2000000000);

 assert.equal(parsePositivePriceVnd(2000000001), null);
 assert.equal(parsePositivePriceVnd('2.000.000.001'), null);
 assert.equal(parsePositivePriceVnd('159000259000'), null);
 assert.equal(parsePositivePriceVnd('2.500.000.000 - 3.000.000.000'), null);
 assert.equal(parsePositivePriceVnd(0), null);
 assert.equal(parsePositivePriceVnd(-199000), null);
 assert.equal(parsePositivePriceVnd('-199.000đ'), null);
 assert.equal(parsePositivePriceVnd(null), null);
 assert.equal(parsePositivePriceVnd(undefined), null);
 assert.equal(parsePositivePriceVnd(''), null);

 assert.equal(parseVndPrices('Sạc nhanh 199k–259k')[0], 199000);
 assert.equal(parseVndPrices('Sạc nhanh 199.000 - 259.000')[0], 199000);
});

test('Lazada hết kho (stock 0 / out_of_stock / sold_out) không bị hồi sinh từ tệp cũ hoặc cộng đồng nhắc', () => {
 const now = Date.parse('2026-12-06T08:00:00.000Z');
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-laz-oos-'));
 try {
  const cloudDir = path.join(tmpDir, 'state/cloud');
  const lazDir = path.join(tmpDir, 'state/inbox/lazada-affiliate');
  fs.mkdirSync(cloudDir, {recursive: true});
  fs.mkdirSync(lazDir, {recursive: true});

  fs.writeFileSync(path.join(cloudDir, 'snapshot-input.json'), JSON.stringify({
   catalog: {
    records: [
     {
      platform: 'lazada',
      product_id: '9991',
      title: 'Củ sạc nhanh Anker 65W',
      price_vnd: 399000,
      product_url: 'https://www.lazada.vn/products/cu-sac-nhanh-anker-65w-i9991.html',
      in_stock: true
     }
    ]
   }
  }));

  fs.writeFileSync(path.join(lazDir, 'lazada-portal-offers-2026-12-05.json'), JSON.stringify({
   offers: [
    {
     id: '9991',
     title: 'Củ sạc nhanh Anker 65W',
     price: '399.000 - 459.000',
     product_url: 'https://www.lazada.vn/products/cu-sac-nhanh-anker-65w-i9991.html',
     stock: 10,
     in_stock: true
    },
    {
     id: '9992',
     title: 'Chuột Logitech G102 Lightsync',
     price: '299.000',
     product_url: 'https://www.lazada.vn/products/chuot-logitech-g102-i9992.html',
     in_stock: true
    },
    {
     id: '9993',
     title: 'Kem chống nắng Anessa 60ml',
     price: '349.000',
     product_url: 'https://www.lazada.vn/products/kem-chong-nang-anessa-60ml-i9993.html',
     in_stock: true
    }
   ]
  }));

  fs.writeFileSync(path.join(lazDir, 'lazada-portal-offers-2026-12-06.json'), JSON.stringify({
   offers: [
    {
     id: '9991',
     title: 'Củ sạc nhanh Anker 65W',
     price: '399.000',
     product_url: 'https://www.lazada.vn/products/cu-sac-nhanh-anker-65w-i9991.html',
     stock: 0
    },
    {
     id: '9992',
     title: 'Chuột Logitech G102 Lightsync',
     price: '299.000',
     product_url: 'https://www.lazada.vn/products/chuot-logitech-g102-i9992.html',
     out_of_stock: true
    },
    {
     id: '9993',
     title: 'Kem chống nắng Anessa 60ml',
     price: 0,
     product_url: 'https://www.lazada.vn/products/kem-chong-nang-anessa-60ml-i9993.html',
     sold_out: true
    },
    {
     id: '9994',
     title: 'Cáp sạc nhanh Baseus 100W',
     price: '199k–259k',
     product_url: 'https://www.lazada.vn/products/cap-sac-nhanh-baseus-100w-i9994.html',
     stock: 8
    },
    {
     id: '9995',
     title: 'Sản phẩm lỗi giá vượt trần',
     price: '2.500.000.000',
     product_url: 'https://www.lazada.vn/products/loi-gia-i9995.html',
     stock: 5
    }
   ]
  }));

  const catalog = loadLocalMarketplaceCatalog(tmpDir);
  const byId = new Map(catalog.map(c => [c.product_id, c]));

  assert.equal(isCandidateOutOfStock(byId.get('9991')), true);
  assert.equal(isCandidateOutOfStock(byId.get('9992')), true);
  assert.equal(isCandidateOutOfStock(byId.get('9993')), true);
  assert.equal(byId.get('9994')?.in_stock, true);
  assert.equal(byId.get('9994')?.price_vnd, 199000);
  assert.equal(byId.has('9995'), false);

  for (const [id, phrase, url, price] of [
   ['9991', 'Củ sạc nhanh Anker 65W', 'https://www.lazada.vn/products/cu-sac-nhanh-anker-65w-i9991.html', 399000],
   ['9992', 'Chuột Logitech G102 Lightsync', 'https://www.lazada.vn/products/chuot-logitech-g102-i9992.html', 299000],
   ['9993', 'Kem chống nắng Anessa 60ml', 'https://www.lazada.vn/products/kem-chong-nang-anessa-60ml-i9993.html', 349000]
  ]) {
   const mention = {
    phrase,
    model_key: phrase.toLowerCase(),
    canonical_platform: 'lazada',
    canonical_product_id: id,
    canonical_key: `lazada:${id}`,
    canonical_product_url: url,
    price_vnd: price,
    min_reported_price_vnd: price,
    max_reported_price_vnd: price,
    mentions_24h: 3,
    distinct_hosts: 2,
    source_hosts: ['hoisanma.vn', 'nhomsansale.com'],
    source_host: 'hoisanma.vn',
    source_url: 'https://t.me/hoisanma1/100',
    observed_at: new Date(now - 3600000).toISOString()
   };
   assert.equal(matchMentionToCandidates(mention, catalog, {config: testConfig}), null);
   assert.equal(buildCorroboratedCanonicalCandidate(mention, {config: testConfig, now, catalog}), null);
  }

  const inStockMention = {
   phrase: 'Cáp sạc nhanh Baseus 100W',
   model_key: 'baseus cap sac',
   canonical_platform: 'lazada',
   canonical_product_id: '9994',
   canonical_key: 'lazada:9994',
   canonical_product_url: 'https://www.lazada.vn/products/cap-sac-nhanh-baseus-100w-i9994.html',
   price_vnd: 199000,
   mentions_24h: 2,
   distinct_hosts: 2,
   source_hosts: ['hoisanma.vn', 'nhomsansale.com'],
   source_host: 'hoisanma.vn',
   source_url: 'https://t.me/hoisanma1/101',
   observed_at: new Date(now - 3600000).toISOString()
  };
  const matched = matchMentionToCandidates(inStockMention, catalog, {config: testConfig});
  assert.ok(matched);
  assert.equal(matched.product_id, '9994');
  assert.equal(matched.price_vnd, 199000);
 } finally {
  fs.rmSync(tmpDir, {recursive: true, force: true});
 }
});

test('formatCommunityDealItem: giữ deep link JayT đã xác minh, không rò link sàn trần và bỏ món không bọc được', () => {
 const now = Date.parse('2026-12-06T08:00:00.000Z');
 const mention = {
  phrase: 'Chuột chơi game Logitech G102 Lightsync',
  model_key: 'logitech g102',
  price_vnd: 299000,
  mentions_24h: 3,
  distinct_hosts: 2,
  source_hosts: ['voz.vn', 'tinhte.vn'],
  source_host: 'voz.vn',
  source_url: 'https://voz.vn/t/12345',
  observed_at: new Date(now - 1800000).toISOString()
 };
 const matched = matchMentionToCandidates(mention, [
  {
   platform: 'shopee',
   product_id: '111_222',
   title: 'Chuột chơi game Logitech G102 Lightsync chính hãng',
   price_vnd: 299000,
   product_url: 'https://shopee.vn/product/111/222',
   in_stock: true
  }
 ], {config: testConfig});
 assert.ok(matched);

 const item = formatCommunityDealItem(mention, matched, {now, config: testConfig});
 assert.ok(item);
 assert.match(item.affiliate_url, JAYT_DEEP_LINK_RE);
 assert.equal(new URL(item.affiliate_url).hostname, 'go.isclix.com');
 assert.equal(BARE_MARKETPLACE_HOST_RE.test(new URL(item.affiliate_url).hostname), false);
 assert.equal(BARE_MARKETPLACE_URL_RE.test(item.affiliate_url), false);
 assert.equal(item.affiliate_url.startsWith('/go/'), false);

 const presetDeepLink = 'https://go.isclix.com/deep_link/7056405346456083290/5750661229622706019?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F111%2F222';
 const presetItem = formatCommunityDealItem(
  mention,
  {platform: 'shopee', product_id: '111_222', title: matched.title, price_vnd: 299000, affiliate_url: presetDeepLink},
  {now, config: testConfig}
 );
 assert.equal(presetItem?.affiliate_url, presetDeepLink);

 const wrappedFromBare = formatCommunityDealItem(
  mention,
  {
   platform: 'shopee',
   product_id: '111_222',
   title: matched.title,
   price_vnd: 299000,
   affiliate_url: 'https://shopee.vn/product/111/222'
  },
  {now, config: testConfig}
 );
 assert.ok(wrappedFromBare);
 assert.match(wrappedFromBare.affiliate_url, JAYT_DEEP_LINK_RE);
 assert.equal(BARE_MARKETPLACE_URL_RE.test(wrappedFromBare.affiliate_url), false);

 const rewrappedFromOtherPub = formatCommunityDealItem(
  mention,
  {
   platform: 'shopee',
   product_id: '111_222',
   title: matched.title,
   price_vnd: 299000,
   product_url: 'https://shopee.vn/product/111/222',
   affiliate_url: 'https://go.isclix.com/deep_link/9999999999999999999/111111?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F111%2F222'
  },
  {now, config: testConfig}
 );
 assert.ok(rewrappedFromOtherPub);
 assert.match(rewrappedFromOtherPub.affiliate_url, JAYT_DEEP_LINK_RE);

 const blockedConfig = {
  ...testConfig,
  channels: {
   ...testConfig.channels,
   shopee: {campaignId: '111111', ...(testConfig.channels?.shopee || {}), campaign: 'BLOCKED'},
   lazada: {campaignId: '222222', ...(testConfig.channels?.lazada || {}), campaign: 'BLOCKED'},
   tiki: {campaignId: '333333', ...(testConfig.channels?.tiki || {}), campaign: 'BLOCKED'},
   tiktokshop: {campaignId: '444444', ...(testConfig.channels?.tiktokshop || {}), campaign: 'BLOCKED'},
   cellphones: {campaignId: '555555', ...(testConfig.channels?.cellphones || {}), campaign: 'BLOCKED'}
  }
 };
 for (const [platform, bareUrl] of [
  ['shopee', 'https://shopee.vn/product/111/222'],
  ['lazada', 'https://www.lazada.vn/products/chuot-logitech-g102-i888.html'],
  ['tiki', 'https://tiki.vn/chuot-logitech-g102-p888.html'],
  ['tiktokshop', 'https://shop.tiktok.com/view/product/888'],
  ['cellphones', 'https://cellphones.com.vn/chuot-logitech-g102.html']
 ]) {
  const dropped = formatCommunityDealItem(
   mention,
   {
    platform,
    product_id: '888',
    title: 'Chuột Logitech G102',
    price_vnd: 299000,
    affiliate_url: bareUrl
   },
   {now, config: blockedConfig}
  );
  assert.equal(dropped, null);
 }

 assert.equal(
  buildVerifiedAffiliateUrl(
   {
    platform: 'shopee',
    product_id: '1_2',
    affiliate_url: 'https://go.isclix.com/deep_link/9999999999999999999/111111?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F1%2F2'
   },
   {config: testConfig}
  ),
  null
 );
 assert.equal(
  buildVerifiedAffiliateUrl({platform: 'shopee', product_id: '1_2', affiliate_url: '/go/shopee/1_2'}, {config: testConfig}),
  null
 );
 assert.equal(buildVerifiedAffiliateUrl(null, {config: testConfig}), null);
});

test('matchMentionToCandidates: không ghép nhầm món khác tên gần giống và vẫn ghép đúng món thật', () => {
 const baseMention = (phrase, priceVnd) => ({
  phrase,
  model_key: phrase.toLowerCase(),
  price_vnd: priceVnd,
  mentions_24h: 2,
  distinct_hosts: 2,
  source_hosts: ['voz.vn', 'tinhte.vn']
 });

 // 1. Hãng nhiều từ nhưng khác loại sản phẩm
 assert.equal(
  matchMentionToCandidates(baseMention('Kem chống nắng La Roche-Posay 50ml', 350000), [
   {
    platform: 'shopee',
    product_id: '1_1',
    title: 'Nước tẩy trang La Roche-Posay 50ml',
    price_vnd: 340000,
    product_url: 'https://shopee.vn/product/1/1',
    in_stock: true
   }
  ], {config: testConfig}),
  null
 );

 // 2. Cáp sạc vs củ sạc cùng hãng và công suất
 assert.equal(
  matchMentionToCandidates(baseMention('Cáp sạc Baseus Type C 100W', 120000), [
   {
    platform: 'shopee',
    product_id: '1_2',
    title: 'Củ sạc Baseus Type C 100W chính hãng',
    price_vnd: 120000,
    product_url: 'https://shopee.vn/product/1/2',
    in_stock: true
   }
  ], {config: testConfig}),
  null
 );

 // 3. Lệch thông số kỹ thuật (65W vs 20W)
 assert.equal(
  matchMentionToCandidates(baseMention('Củ sạc Anker 65W', 350000), [
   {
    platform: 'shopee',
    product_id: '1_3',
    title: 'Củ sạc Anker 20W chính hãng',
    price_vnd: 340000,
    product_url: 'https://shopee.vn/product/1/3',
    in_stock: true
   }
  ], {config: testConfig}),
  null
 );

 // 4. Lệch đời máy (iPhone 15 Pro Max vs iPhone 15)
 assert.equal(
  matchMentionToCandidates(baseMention('Điện thoại iPhone 15 Pro Max', 25000000), [
   {
    platform: 'shopee',
    product_id: '1_4',
    title: 'Điện thoại iPhone 15 128GB chính hãng',
    price_vnd: 24000000,
    product_url: 'https://shopee.vn/product/1/4',
    in_stock: true
   }
  ], {config: testConfig}),
  null
 );

 // 5. Lệch mã model (G102 vs G304)
 assert.equal(
  matchMentionToCandidates(baseMention('Chuột Logitech G102', 350000), [
   {
    platform: 'shopee',
    product_id: '1_5',
    title: 'Chuột không dây Logitech G304',
    price_vnd: 350000,
    product_url: 'https://shopee.vn/product/1/5',
    in_stock: true
   }
  ], {config: testConfig}),
  null
 );

 // Ca dương: khớp đúng sản phẩm thật
 const okMatch = matchMentionToCandidates(baseMention('Cáp sạc Baseus Type C 100W', 120000), [
  {
   platform: 'shopee',
   product_id: '1_6',
   title: 'Cáp sạc nhanh Baseus Type-C 100W chính hãng',
   price_vnd: 119000,
   product_url: 'https://shopee.vn/product/1/6',
   in_stock: true
  }
 ], {config: testConfig});
 assert.ok(okMatch);
 assert.equal(okMatch.product_id, '1_6');
});

test('runCommunityDealsJob: gặp AccessTrade 403 giữ nguyên tệp cũ, đánh cảnh báo rõ và không ghi 0 món đè lên', async () => {
 const now = Date.parse('2026-12-06T08:00:00.000Z');
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-at403-'));
 const outputPath = path.join(tmpDir, 'community-deals.json');
 const previousGoodContent = `${JSON.stringify({schema: 'jayt-community-deals-v1', items: [{product_id: 'good-1'}]}, null, 2)}\n`;
 fs.writeFileSync(outputPath, previousGoodContent, 'utf8');

 const pubDate = new Date(now - 3600000).toUTCString();
 const mockRss = (host, id) => `<?xml version="1.0"?><rss><channel><item><title>Tai nghe Sony WH1000XM5 giá 5.990.000đ</title><link>https://${host}/post/${id}</link><pubDate>${pubDate}</pubDate><description>Deal tốt</description></item></channel></rss>`;

 const fetchImpl = async url => {
  if (url.startsWith('https://voz.vn/')) return {status: 200, text: async () => mockRss('voz.vn', 1)};
  if (url.startsWith('https://tinhte.vn/')) return {status: 200, text: async () => mockRss('tinhte.vn', 2)};
  if (url.includes('api.accesstrade.vn')) return {status: 403, text: async () => '{"error":"forbidden"}'};
  return {status: 404, text: async () => ''};
 };

 try {
  const res = await runCommunityDealsJob({
   now,
   outputPath,
   localCatalog: [],
   accessTradeToken: 'dummy-offline-token',
   delayMs: 0,
   bggDelayMs: 0,
   minItems: 10,
   config: testConfig,
   fetchImpl,
   sleepImpl: async () => {},
   sources: [
    {id: 'voz-rss', host: 'voz.vn', source_kind: 'forum', kind: 'rss', url: 'https://voz.vn/forums/-/index.rss'},
    {id: 'tinhte-rss', host: 'tinhte.vn', source_kind: 'forum', kind: 'rss', url: 'https://tinhte.vn/rss'}
   ]
  });

  assert.equal(res.ok, false);
  assert.equal(res.code, 'ZERO_MATCHED_ITEMS');
  assert.equal(res.items.length, 0);
  assert.equal(res.enrichmentWarnings.some(w => w.source_id === 'accesstrade-tiktok-v2' && w.status === 403 && w.reason === 'HTTP_403'), true);
  assert.equal(fs.readFileSync(outputPath, 'utf8'), previousGoodContent);
 } finally {
  fs.rmSync(tmpDir, {recursive: true, force: true});
 }
});
