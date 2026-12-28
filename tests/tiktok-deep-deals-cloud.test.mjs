import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  TIKTOK_ACCOUNT,
  TIKTOK_CAMPAIGN,
  buildTikTokAffLink,
  extractTikTokV2DealOrObservation,
  collectTikTokDeepDealsFromHistory,
  collectTikTokDeepDealsFromCandidates,
  collectTikTokDeepDealsFromCommunity,
  mergePriceHistoryEntries,
  runTikTokDeepDealsCloud,
} from '../scripts/tiktok-deep-deals-cloud.mjs';
import {collectAtDeepDeals, PLATFORM_CONFIGS, SCHEMA_OUT} from '../scripts/at-deep-deals-job.mjs';
import {normalizeAtDeepLiveRecords} from '../lib/at-scan-live-pool.mjs';
import {atDeepToCatalogRecords} from '../lib/at-deep-deals-catalog.mjs';

const NOW = Date.parse('2026-12-08T07:30:00.000Z');
const NOW_ISO = new Date(NOW).toISOString();
const PREV_DAY = '2026-12-04T06:00:00.000Z';

let origFetch;
test.before(() => {
  origFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    throw new Error(`OFFLINE_TEST_NETWORK_BLOCKED:${String(url)}`);
  };
});
test.after(() => {
  globalThis.fetch = origFetch;
});

function makeV2Product(over = {}) {
  return {
    id: '1733669867934156223',
    title: 'Tai nghe Bluetooth không dây chống ồn chính hãng mẫu mới',
    has_inventory: true,
    units_sold: 12500,
    detail_link: 'https://shop.tiktok.com/view/product/1733669867934156223?region=VN&local=en',
    main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img1.jpeg',
    original_price: {currency: 'VND', minimum_amount: '250000', maximum_amount: '250000'},
    sales_price: {currency: 'VND', minimum_amount: '250000', maximum_amount: '250000'},
    shop: {name: 'Audio Mall VN'},
    category_chains: [{local_name: 'Phụ kiện âm thanh'}],
    ...over,
  };
}

test('khóa mạng ngoại tuyến trong toàn bộ bộ test', async () => {
  await assert.rejects(() => globalThis.fetch('https://api.accesstrade.vn/v2/tiktokshop_product_feeds'), /OFFLINE_TEST_NETWORK_BLOCKED/);
});

test('buildTikTokAffLink tạo đúng link chiến dịch AccessTrade TikTok CPS', () => {
  const dest = 'https://shop.tiktok.com/view/product/1733669867934156223?region=VN&local=en';
  const aff = buildTikTokAffLink(dest);
  assert.equal(aff, `https://go.isclix.com/deep_link/${TIKTOK_ACCOUNT}/${TIKTOK_CAMPAIGN}?url=${encodeURIComponent(dest)}`);
  assert.equal(buildTikTokAffLink('https://evil.example.com/x'), null);
});

test('extractTikTokV2DealOrObservation: nhận deal giảm >=30% khi sales_price < original_price, KHÔNG bịa giảm từ khoảng giá biến thể', () => {
  // Ca 1: sales_price < original_price thật (250k -> 150k = -40%)
  const realSale = extractTikTokV2DealOrObservation(makeV2Product({
    original_price: {currency: 'VND', minimum_amount: '250000', maximum_amount: '250000'},
    sales_price: {currency: 'VND', minimum_amount: '150000', maximum_amount: '150000'},
  }), {observedAt: NOW_ISO});
  assert.equal(realSale.ok, true);
  assert.ok(realSale.deal);
  assert.equal(realSale.deal.pct, 40);
  assert.equal(realSale.deal.price_original, 250000);
  assert.equal(realSale.deal.price_vnd, 150000);
  assert.equal(realSale.deal.domain, 'tiktok.com');
  assert.equal(realSale.salesEqualsOriginal, false);

  // Ca 2: sales_price === original_price và có khoảng giá biến thể (168k..368k) -> TUYỆT ĐỐI KHÔNG bịa giảm 54%!
  const variantRange = extractTikTokV2DealOrObservation(makeV2Product({
    id: '1733669867934156224',
    original_price: {currency: 'VND', minimum_amount: '168000', maximum_amount: '368000'},
    sales_price: {currency: 'VND', minimum_amount: '168000', maximum_amount: '368000'},
  }), {observedAt: NOW_ISO});
  assert.equal(variantRange.ok, true);
  assert.equal(variantRange.deal, null);
  assert.equal(variantRange.observation, null, 'Khoảng giá biến thể không ghi làm điểm giá đơn');
  assert.equal(variantRange.salesEqualsOriginal, true);

  // Ca 3: giá đơn không giảm -> không phát deal, nhưng ghi observation để xây lịch sử giá
  const singleNoSale = extractTikTokV2DealOrObservation(makeV2Product({
    id: '1733669867934156225',
    original_price: {currency: 'VND', minimum_amount: '189000', maximum_amount: '189000'},
    sales_price: {currency: 'VND', minimum_amount: '189000', maximum_amount: '189000'},
  }), {observedAt: NOW_ISO});
  assert.equal(singleNoSale.ok, true);
  assert.equal(singleNoSale.deal, null);
  assert.equal(singleNoSale.observation.price_vnd, 189000);
  assert.equal(singleNoSale.salesEqualsOriginal, true);

  // Ca 4: chặn sản phẩm cấm (thực phẩm chức năng / thuốc) và ảnh ngoài CDN TikTok
  const excluded = extractTikTokV2DealOrObservation(makeV2Product({
    title: 'Viên uống thực phẩm chức năng đẹp da',
    sales_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'},
  }), {observedAt: NOW_ISO});
  assert.equal(excluded.ok, false);

  const badImg = extractTikTokV2DealOrObservation(makeV2Product({
    main_image_url: 'https://evil.example.com/a.jpg',
    sales_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'},
  }), {observedAt: NOW_ISO});
  assert.equal(badImg.ok, false);
});

test('collectTikTokDeepDealsFromHistory: phát hiện deal giảm >=30% thật so với đỉnh của 7 ngày giá tự ghi nhận', () => {
  const history = [1738026350151239584n, 1738026350151239585n, 1738026350151239586n].flatMap((id, index) =>
    Array.from({length: 7}, (_, day) => ({item_id: `tiktok:${id}`, platform: 'tiktok', source_kind: 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED',
      price_vnd: [200000, 120000, 900000][index], observed_at: new Date(NOW - (day + 1) * 86_400_000).toISOString()})));
  const obs1 = extractTikTokV2DealOrObservation(makeV2Product({
    id: '1738026350151239584',
    detail_link: 'https://shop.tiktok.com/view/product/1738026350151239584?region=VN&local=en',
    original_price: {currency: 'VND', minimum_amount: '120000', maximum_amount: '120000'},
    sales_price: {currency: 'VND', minimum_amount: '120000', maximum_amount: '120000'},
  }), {observedAt: NOW_ISO}).observation;
  const obs2 = extractTikTokV2DealOrObservation(makeV2Product({
    id: '1738026350151239585',
    detail_link: 'https://shop.tiktok.com/view/product/1738026350151239585?region=VN&local=en',
    original_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'},
    sales_price: {currency: 'VND', minimum_amount: '100000', maximum_amount: '100000'},
  }), {observedAt: NOW_ISO}).observation;
  const obs3 = extractTikTokV2DealOrObservation(makeV2Product({
    id: '1738026350151239586',
    detail_link: 'https://shop.tiktok.com/view/product/1738026350151239586?region=VN&local=en',
    original_price: {currency: 'VND', minimum_amount: '20000', maximum_amount: '20000'},
    sales_price: {currency: 'VND', minimum_amount: '20000', maximum_amount: '20000'},
  }), {observedAt: NOW_ISO}).observation;

  const deals = collectTikTokDeepDealsFromHistory([obs1, obs2, obs3], history, {now: NOW});
  assert.equal(deals.length, 1, 'Chỉ giữ 1738026350151239584 giảm 40% (loại 17% và loại 98% >90%)');
  assert.equal(deals[0].product_id, '1738026350151239584');
  assert.equal(deals[0].pct, 40);
  assert.equal(deals[0].price_original, 200000);
  assert.equal(deals[0].price_vnd, 120000);
  assert.equal(deals[0].evidence_basis, 'HISTORICAL_SELF_OBSERVED');
});

const historyRow = (productId, price, day, extra = {}) => ({
  item_id: `tiktok:${productId}`, platform: 'tiktok', source_kind: 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED',
  price_vnd: price, observed_at: new Date(NOW - day * 86_400_000).toISOString(), ...extra,
});
const historyObservation = productId => ({product_id: productId, name: 'Tai nghe Bluetooth', price_vnd: 120000,
  observed_at: NOW_ISO, image: 'https://p16-oec-sg.ibyteimg.com/x.jpeg', url: `https://shop.tiktok.com/view/product/${productId}`,
  aff_link: 'https://go.isclix.com/x'});

test('lịch sử 30 ngày: đủ 7 ngày giá cùng nguồn -> xác nhận giảm sâu', () => {
  const id = '1738888888888888881';
  const rows = Array.from({length: 7}, (_, i) => historyRow(id, 200000, i + 1));
  const deals = collectTikTokDeepDealsFromHistory([historyObservation(id)], rows, {now: NOW});
  assert.equal(deals.length, 1);
  assert.equal(deals[0].price_original, 200000);
  assert.equal(deals[0].pct, 40);
});

test('lịch sử 30 ngày: chỉ có 6 ngày giá -> chưa đủ bằng chứng', () => {
  const id = '1738888888888888882';
  const rows = Array.from({length: 6}, (_, i) => historyRow(id, 200000, i + 1));
  assert.deepEqual(collectTikTokDeepDealsFromHistory([historyObservation(id)], rows, {now: NOW}), []);
});

test('lịch sử 30 ngày: nhiều điểm cùng ngày và điểm ngoài cửa sổ không thay cho 7 ngày', () => {
  const id = '1738888888888888883';
  const rows = [1, 1, 2, 3, 4, 5].map(day => historyRow(id, 200000, day));
  rows.push(historyRow(id, 200000, 31));
  assert.deepEqual(collectTikTokDeepDealsFromHistory([historyObservation(id)], rows, {now: NOW}), []);
});

test('lịch sử 30 ngày: thiếu nguồn hoặc trộn nguồn không tạo bằng chứng cùng nguồn', () => {
  const id = '1738888888888888884';
  const rows = Array.from({length: 7}, (_, i) => historyRow(id, 200000, i + 1,
    {source_kind: i === 6 ? 'OTHER_SOURCE' : undefined}));
  assert.deepEqual(collectTikTokDeepDealsFromHistory([historyObservation(id)], rows, {now: NOW}), []);
});

test('collectTikTokDeepDealsFromCandidates & FromCommunity: nhận dòng đủ chuẩn >=30% và chặn dòng cũ/thiếu ảnh', () => {
  const candDoc = {
    schema: 'jayt-tiktok-history-deals-v1',
    generatedAt: NOW_ISO,
    records: [
      {
        product_id: '1738026350151239584',
        name: 'Khay đựng kính áp tròng gọn nhẹ',
        price_vnd: 50000,
        listing_price_vnd: 95000,
        discount_rate: 47,
        product_url: 'https://shop.tiktok.com/view/product/1738026350151239584?region=VN&local=en',
        image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/1.webp',
        affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/6648523843406889655?url=https%3A%2F%2Fshop.tiktok.com%2Fview%2Fproduct%2F1738026350151239584%3Fregion%3DVN%26local%3Den',
        observed_at: NOW_ISO,
        history_points: Array.from({length: 7}, (_, day) => ({
          item_id: 'tiktok:1738026350151239584', platform: 'tiktok', source_kind: 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED',
          price_vnd: 200000, observed_at: new Date(NOW - (day + 1) * 86_400_000).toISOString(),
        })),
      },
      {
        product_id: '1738549262093879120',
        name: 'Bộ lì xì giảm 96% vượt trần 90%',
        price_vnd: 20000,
        listing_price_vnd: 520000,
        discount_rate: 96,
        product_url: 'https://shop.tiktok.com/view/product/1738549262093879120?region=VN&local=en',
        image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/2.webp',
        observed_at: NOW_ISO,
      },
      {
        product_id: '1738000000000000001',
        name: 'Món cũ quá 72 giờ',
        price_vnd: 50000,
        listing_price_vnd: 100000,
        discount_rate: 50,
        product_url: 'https://shop.tiktok.com/view/product/1738000000000000001?region=VN&local=en',
        image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/3.webp',
        observed_at: '2026-12-01T00:00:00.000Z',
      },
      {
        product_id: '1738026350151239587', name: 'Giá gạch không có lịch sử', price_vnd: 50000, listing_price_vnd: 95000,
        product_url: 'https://shop.tiktok.com/view/product/1738026350151239587?region=VN',
        image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/4.webp', observed_at: NOW_ISO,
      },
    ],
  };
  const fromCand = collectTikTokDeepDealsFromCandidates(candDoc, {now: NOW});
  assert.equal(fromCand.length, 1);
  assert.equal(fromCand[0].product_id, '1738026350151239584');
  assert.equal(fromCand[0].price_original, 200000, 'Giá gốc lấy từ lịch sử 7 ngày, không lấy listing_price_vnd');
  assert.equal(fromCand[0].pct, 75);

  const commDoc = {
    generated_at: NOW_ISO,
    deals: [
      {
        platform: 'tiktok',
        title: 'Sạc nhanh 30W chính hãng TikTok Shop',
        price_vnd: 120000,
        original_price_vnd: 240000,
        discount_pct: 50,
        target_url: 'https://shop.tiktok.com/view/product/1739999999999999999?region=VN',
        image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/comm.webp',
        fetched_at: NOW_ISO,
      },
      {
        platform: 'tiktok',
        title: 'Deal thiếu ảnh bị chặn',
        price_vnd: 120000,
        original_price_vnd: 240000,
        discount_pct: 50,
        target_url: 'https://shop.tiktok.com/view/product/1739999999999999998?region=VN',
        fetched_at: NOW_ISO,
      },
    ],
  };
  const fromComm = collectTikTokDeepDealsFromCommunity(commDoc, {now: NOW});
  assert.equal(fromComm.length, 1);
  assert.equal(fromComm[0].product_id, '1739999999999999999');
  assert.equal(fromComm[0].pct, 50);
});

test('mergePriceHistoryEntries giữ 1 điểm thấp nhất mỗi ngày VN và loại bản ghi cũ >35 ngày', () => {
  const merged = mergePriceHistoryEntries(
    [
      {item_id: 'tiktok:1738001', price_vnd: 150000, observed_at: '2026-10-01T00:00:00.000Z'},
      {item_id: 'tiktok:1738001', price_vnd: 140000, observed_at: '2026-12-08T02:00:00.000Z'},
    ],
    [
      {product_id: '1738001', price_vnd: 120000, observed_at: NOW_ISO, url: 'https://shop.tiktok.com/view/product/1738001'},
    ],
    {now: NOW},
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].price_vnd, 120000);
});

test('tích hợp E2E: runTikTokDeepDealsCloud -> at-deep-deals-job -> normalizeAtDeepLiveRecords (e32bf774) & atDeepToCatalogRecords', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jayt-tt-deep-'));
  try {
    const scanDir = join(root, 'state', 'at-scan');
    const outDeep = join(root, 'state', 'out', 'at-deep-deals.json');
    const histFile = join(scanDir, 'tiktok-price-history.jsonl');
    await mkdir(scanDir, {recursive: true});
    await writeFile(histFile, Array.from({length: 7}, (_, day) => JSON.stringify({
      item_id: 'tiktok:1738026350151239584', platform: 'tiktok', source_kind: 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED',
      price_vnd: 250000, observed_at: new Date(NOW - (day + 1) * 86_400_000).toISOString(),
    })).join('\n') + '\n', 'utf8');

    const mockFetch = async url => {
      const u = new URL(url);
      if (u.pathname === '/v2/tiktokshop_product_feeds') {
        const kw = u.searchParams.get('title_keywords') || '';
        const products = kw === 'tai nghe'
          ? [
              // 1. Có sales_price < original_price thật (300k -> 180k = -40%)
              makeV2Product({
                id: '1738111111111111111',
                title: 'Tai nghe chống ồn chủ động chính hãng',
                detail_link: 'https://shop.tiktok.com/view/product/1738111111111111111?region=VN&local=en',
                original_price: {currency: 'VND', minimum_amount: '300000', maximum_amount: '300000'},
                sales_price: {currency: 'VND', minimum_amount: '180000', maximum_amount: '180000'},
              }),
              // 2. Giá hôm nay giảm 44% so với lịch sử tự ghi nhận ngày 04/12 (250k -> 140k)
              makeV2Product({
                id: '1738026350151239584',
                title: 'Loa Bluetooth mini chống nước',
                detail_link: 'https://shop.tiktok.com/view/product/1738026350151239584?region=VN&local=en',
                original_price: {currency: 'VND', minimum_amount: '140000', maximum_amount: '140000'},
                sales_price: {currency: 'VND', minimum_amount: '140000', maximum_amount: '140000'},
              }),
              // 3. Không giảm giá (chỉ ghi vào lịch sử, KHÔNG được vào deep deals)
              makeV2Product({
                id: '1738222222222222222',
                title: 'Cáp sạc USB-C 100W',
                detail_link: 'https://shop.tiktok.com/view/product/1738222222222222222?region=VN&local=en',
                original_price: {currency: 'VND', minimum_amount: '89000', maximum_amount: '89000'},
                sales_price: {currency: 'VND', minimum_amount: '89000', maximum_amount: '89000'},
              }),
            ]
          : [];
        return {
          status: 200,
          ok: true,
          text: async () => JSON.stringify({code: '0', status: true, data: {products, next_page_token: '', total_count: products.length}}),
        };
      }
      return {status: 404, ok: false, text: async () => '{}'};
    };

    const scanRes = await runTikTokDeepDealsCloud({
      token: 'test-token',
      keywords: ['tai nghe'],
      sortFields: ['BEST_SELLERS'],
      maxPagesPerQuery: 1,
      pauseMs: 0,
      now: NOW,
      fetchImpl: mockFetch,
      outScanFile: join(scanDir, 'tiktok.com.json'),
      historyFiles: [histFile],
      outHistoryFile: histFile,
      candidatesFile: join(root, 'none-cand.json'),
      communityFile: join(root, 'none-comm.json'),
      outDeepDealsFile: outDeep,
      scanDir,
    });

    assert.equal(scanRes.scan.schema, 'jayt-at-scan-v1');
    assert.equal(scanRes.scan.domain, 'tiktok.com');
    assert.equal(scanRes.scan.deep30, 2);
    assert.ok(Array.isArray(scanRes.scan.identities));
    for (const pair of scanRes.scan.identities) {
      assert.equal(pair.length, 2);
      assert.ok(!scanRes.scan.items.some(row => row.product_id === pair[0]));
      assert.doesNotMatch(pair[1], /https?:|@/i);
    }

    // Kiểm tra PLATFORM_CONFIGS đã có tiktokshop
    assert.ok(PLATFORM_CONFIGS.some(c => c.platform === 'tiktokshop' && c.domain === 'tiktok.com'));

    // Kiểm tra state/out/at-deep-deals.json chuẩn schema và platform = tiktokshop
    const deepDoc = JSON.parse(await readFile(outDeep, 'utf8'));
    assert.equal(deepDoc.schema, SCHEMA_OUT);
    assert.equal(deepDoc.counts.by_platform.tiktokshop, 2);
    assert.ok(deepDoc.records.every(r => r.platform === 'tiktokshop' && r.sale_pct_declared >= 30));

    // Kiểm tra tương thích trực tiếp với export-studio-bundle (e32bf774) qua normalizeAtDeepLiveRecords & atDeepToCatalogRecords
    const livePool = normalizeAtDeepLiveRecords(deepDoc, {platforms: ['tiktokshop'], now: NOW});
    assert.equal(livePool.records.length, 2);
    assert.deepEqual(livePool.dropped, {});

    const catalogOut = atDeepToCatalogRecords(deepDoc, {now: NOW});
    assert.equal(catalogOut.records.length, 2);
    assert.ok(catalogOut.records.every(r => r.platform === 'tiktokshop' && r.listing_price_vnd > r.price_vnd));
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('collectAtDeepDeals chấp nhận tiktok.com.json độc lập và xuất platform tiktokshop', () => {
  const out = collectAtDeepDeals(
    {
      'tiktok.com.json': {
        schema: 'jayt-at-scan-v1',
        at: NOW_ISO,
        domain: 'tiktok.com',
        items: [
          {
            domain: 'tiktok.com',
            product_id: '1738999999999999999',
            name: 'Bình giữ nhiệt inox TikTok Shop',
            price_original: 200000,
            price_vnd: 110000,
            pct: 45,
            image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/binh.jpeg',
            url: 'https://shop.tiktok.com/view/product/1738999999999999999?region=VN&local=en',
            aff_link: buildTikTokAffLink('https://shop.tiktok.com/view/product/1738999999999999999?region=VN&local=en'),
          },
        ],
      },
    },
    {now: NOW},
  );
  assert.equal(out.counts.by_platform.tiktokshop, 1);
  assert.equal(out.records[0].platform, 'tiktokshop');
  assert.equal(out.records[0].sale_pct_declared, 45);
});
