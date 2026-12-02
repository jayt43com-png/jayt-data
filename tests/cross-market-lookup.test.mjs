import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  extractModelInfo,
  selectCpsModels,
  normalizeBrand,
  extractCapacitySpecs,
  specsCompatible,
  matchesCoreModelBoundary,
  detectAccessoryKeyword,
  evaluateCandidateAgainstGates,
  isOutputFresh,
  parseCliArgs,
  runCrossMarketLookup,
} from '../scripts/cross-market-lookup-job.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cross-market-lookup-test-'));
}

function makeResponse(status, body, headersObj = {}) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  const lowerHeaders = Object.fromEntries(
    Object.entries(headersObj).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    status,
    headers: {
      get(name) {
        return lowerHeaders[String(name).toLowerCase()] ?? null;
      },
    },
    async text() {
      return textBody;
    },
  };
}

function makeSampleCpsItem(overrides = {}) {
  return {
    cps_id: 'cps-1',
    sku: 'CPS-RS62',
    platform: 'cellphones',
    brand: 'Samsung',
    title: 'Tủ lạnh Samsung Inverter 655L (RS62R5001B4/SV)',
    raw_model: 'RS62R5001B4/SV',
    core_model: 'RS62R5001B4',
    price_vnd: 18000000,
    source_url: 'https://cellphones.com.vn/tu-lanh-samsung-rs62r5001b4-sv.html',
    go_path: '/go/cellphones/CPS-RS62',
    in_stock: true,
    ...overrides,
  };
}

// 1. Bóc mã model điện máy và cắt hậu tố vùng /SV, .PS, -VN
test('1. Bóc raw_model và core_model từ ngoặc cuối tên với hậu tố /SV, .PS, -VN', () => {
  const cases = [
    ['Tủ lạnh LG Inverter 217L (LTB21SVMD)', 'LTB21SVMD', 'LTB21SVMD'],
    ['Máy giặt LG AI DD 14kg (FV1414S3BA)', 'FV1414S3BA', 'FV1414S3BA'],
    ['Tủ lạnh Samsung Side by Side 655L (RS62R5001B4/SV)', 'RS62R5001B4/SV', 'RS62R5001B4'],
    ['Máy giặt Samsung Bespoke 14kg (WW14BB944DGHSV)', 'WW14BB944DGHSV', 'WW14BB944DGHSV'],
    ['Máy giặt Aqua 18kg (AQW-DR180UHT.PS)', 'AQW-DR180UHT.PS', 'AQW-DR180UHT'],
    ['Smart Tivi Sony 43 inch (KDL-43W660G-VN)', 'KDL-43W660G-VN', 'KDL-43W660G'],
  ];

  for (const [title, expectedRaw, expectedCore] of cases) {
    const info = extractModelInfo(title);
    assert.ok(info, `Phải bóc được model từ: ${title}`);
    assert.equal(info.raw_model, expectedRaw);
    assert.equal(info.core_model, expectedCore);
  }
});

// 2. Loại trừ năm sản xuất, dung tích và mã ngắn < 6 ký tự
test('2. Loại trừ năm (2023..2026), dung tích (217L, 14KG, 55INCH) và mã ngắn < 6 ký tự', () => {
  assert.equal(extractModelInfo('Tủ lạnh LG Inverter (2024) (217L)'), null);
  assert.equal(extractModelInfo('Máy giặt Samsung (2025) (14KG)'), null);
  assert.equal(extractModelInfo('Smart Tivi Sony (55INCH) (2026)'), null);
  assert.equal(extractModelInfo('Tủ lạnh Aqua (A12B3/SV)'), null);
  assert.equal(extractModelInfo('Máy lạnh Casper (INVERTER) (1234567)'), null);
  assert.equal(extractModelInfo('Điện thoại Xiaomi (12GB/256GB)'), null);
});

// 3. Khử trùng theo core_model, ưu tiên kệ đầu / xác minh gần nhất và giới hạn tối đa 45 model
test('3. Giới hạn tối đa 45 model CellphoneS, khử trùng core_model và ưu tiên thứ tự', () => {
  const rawDeals = [];
  // Thêm 2 bản trùng core_model RS62R5001B4 (một bản thường, một bản nổi bật)
  rawDeals.push({
    id: 'cps-dup-low',
    platform: 'cellphones',
    title: 'Tủ lạnh Samsung 655L (RS62R5001B4/SV)',
    price_vnd: 18500000,
    shelf_rank: 50,
    verified_at: '2026-12-01T00:00:00.000Z',
  });
  rawDeals.push({
    id: 'cps-dup-top',
    platform: 'cellphones',
    title: 'Tủ lạnh Samsung 655L (RS62R5001B4)',
    price_vnd: 18000000,
    featured: true,
    shelf_rank: 1,
    verified_at: '2026-12-02T05:00:00.000Z',
  });
  // Thêm 55 model khác + 3 món không phải CellphoneS
  for (let i = 1; i <= 55; i += 1) {
    rawDeals.push({
      id: `cps-m-${i}`,
      platform: 'cellphones',
      title: `Máy giặt LG 10kg (FV1410S${String(i).padStart(2, '0')}A)`,
      price_vnd: 9000000 + i * 10000,
      shelf_rank: i + 1,
    });
  }
  rawDeals.push({
    id: 'tiki-1',
    platform: 'tiki',
    title: 'Máy giặt LG 14kg (FV1414S3BA)',
    price_vnd: 12000000,
  });

  const selected = selectCpsModels({ deals: rawDeals }, 45);
  assert.equal(selected.length, 45);
  assert.equal(selected[0].cps_id, 'cps-dup-top');
  const uniqueCores = new Set(selected.map((m) => m.core_model));
  assert.equal(uniqueCores.size, 45);
});

// 4. Chốt 1a: Khớp ranh giới từ core_model nguyên khối
test('4. Chốt 1a: Khớp core_model theo ranh giới từ, chặn chuỗi con/mã mở rộng sai', () => {
  assert.equal(matchesCoreModelBoundary('Tủ lạnh Samsung RS62R5001B4/SV 655L', 'RS62R5001B4'), true);
  assert.equal(matchesCoreModelBoundary('Máy giặt Aqua AQW-DR180UHT.PS chính hãng', 'AQW-DR180UHT'), true);
  assert.equal(matchesCoreModelBoundary('Tivi Sony KDL-43W660G-VN', 'KDL-43W660G'), true);
  assert.equal(matchesCoreModelBoundary('Máy giặt LG FV1414S3BA (14kg)', 'FV1414S3BA'), true);

  // Phải chặn mã mở rộng hoặc nằm trong chuỗi khác
  assert.equal(matchesCoreModelBoundary('Máy giặt LG FV1414S3BA2 14kg', 'FV1414S3BA'), false);
  assert.equal(matchesCoreModelBoundary('Máy giặt LG XFV1414S3BA 14kg', 'FV1414S3BA'), false);
  assert.equal(matchesCoreModelBoundary('Máy giặt LG PRO-FV1414S3BA', 'FV1414S3BA'), false);
  assert.equal(matchesCoreModelBoundary('Máy giặt LG FV1414S3BA-PRO', 'FV1414S3BA'), false);
  assert.equal(matchesCoreModelBoundary('Tủ lạnh Samsung RS62R5001B4/SV2', 'RS62R5001B4'), false);
});

// 5. Chốt 1b: Trùng 100% dung tích/kích cỡ (L, kg, inch, BTU, HP) khi cả hai đều ghi
test('5. Chốt 1b: Kiểm tra trùng 100% dung tích L/kg/inch/BTU/HP khi cả hai đều có', () => {
  assert.equal(
    specsCompatible(
      extractCapacitySpecs('Tủ lạnh LG 217L LTB21SVMD'),
      extractCapacitySpecs('Tủ lạnh LG Inverter 217 lít LTB21SVMD')
    ).ok,
    true
  );
  assert.equal(
    specsCompatible(
      extractCapacitySpecs('Tủ lạnh LG 217L LTB21SVMD'),
      extractCapacitySpecs('Tủ lạnh LG Inverter LTB21SVMD')
    ).ok,
    true
  );
  assert.equal(
    specsCompatible(
      extractCapacitySpecs('Tủ lạnh LG 217L LTB21SVMD'),
      extractCapacitySpecs('Tủ lạnh LG 255L LTB21SVMD')
    ).ok,
    false
  );
  assert.equal(
    specsCompatible(
      extractCapacitySpecs('Máy giặt LG 14kg FV1414S3BA'),
      extractCapacitySpecs('Máy giặt LG 10kg FV1414S3BA')
    ).ok,
    false
  );
  assert.equal(
    specsCompatible(
      extractCapacitySpecs('Tivi Sony 55 inch KD-55X75K'),
      extractCapacitySpecs('Tivi Sony 65 inch KD-55X75K')
    ).ok,
    false
  );
  assert.equal(
    specsCompatible(
      extractCapacitySpecs('Điều hòa Daikin 9.000 BTU 1HP'),
      extractCapacitySpecs('Điều hòa Daikin 9000BTU 1.5HP')
    ).ok,
    false
  );
});

// 6. Chốt 2: Khớp hãng chuẩn hóa, chặn sai hãng hoặc thiếu hãng
test('6. Chốt 2: Chuẩn hóa hãng và chặn ứng viên khác hãng hoặc không rõ hãng', () => {
  assert.equal(normalizeBrand('LG Electronics'), 'lg');
  assert.equal(normalizeBrand('SAMSUNG'), 'samsung');
  assert.equal(normalizeBrand('No Brand', 'Máy giặt Aqua AQW-DR180UHT.PS'), 'aqua');

  const cps = makeSampleCpsItem();
  const wrongBrand = evaluateCandidateAgainstGates(
    cps,
    {
      sku: '123456',
      title: 'Tủ lạnh LG RS62R5001B4/SV 655L',
      brand: 'LG',
      price_vnd: 17500000,
      source_url: 'https://tiki.vn/tu-lanh-p123456.html',
      in_stock: true,
    },
    'tiki'
  );
  assert.equal(wrongBrand.matched, false);
  assert.equal(wrongBrand.reason, 'brand_mismatch');
});

// 7. Chốt 3: Chặn cứng 100% phụ kiện / linh kiện / đặt cọc
test('7. Chốt 3: Chặn 100% phụ kiện, linh kiện và phiếu đặt cọc dù khớp model/hãng/giá', () => {
  const cps = makeSampleCpsItem({ price_vnd: 1000000 });
  const accessoryTitles = [
    'Remote điều khiển tủ lạnh Samsung RS62R5001B4/SV',
    'Bo mạch tủ lạnh Samsung RS62R5001B4 chính hãng',
    'Ống xả nước máy Samsung RS62R5001B4',
    'Chân đế inox Samsung RS62R5001B4',
    'Túi lọc cặn Samsung RS62R5001B4',
    'Vỏ bọc bảo vệ Samsung RS62R5001B4',
    'Bạt phủ chống bụi Samsung RS62R5001B4',
    'Khay đựng đá Samsung RS62R5001B4',
    'Gioăng cửa cao su Samsung RS62R5001B4',
    'Dây cáp nguồn Samsung RS62R5001B4',
    'Linh kiện thay thế Samsung RS62R5001B4',
    'Phiếu đặt cọc Samsung RS62R5001B4/SV',
    'Cọc trước Samsung RS62R5001B4/SV',
  ];

  for (const title of accessoryTitles) {
    assert.ok(detectAccessoryKeyword(title), `Phải phát hiện từ khóa phụ kiện trong: ${title}`);
    const res = evaluateCandidateAgainstGates(
      cps,
      {
        sku: '999001',
        title,
        brand: 'Samsung',
        price_vnd: 950000,
        source_url: 'https://tiki.vn/phu-kien-p999001.html',
        in_stock: true,
      },
      'tiki'
    );
    assert.equal(res.matched, false, `Phải chặn: ${title}`);
    assert.equal(res.reason, 'accessory_blocked');
  }
});

// 8. Chốt 4: Biên độ giá 0.55 <= p_other / p_cps <= 1.65
test('8. Chốt 4: Chấp nhận biên 0.55x..1.65x và chặn lệch giá < 0.55x hoặc > 1.65x', () => {
  const cps = makeSampleCpsItem({ price_vnd: 10000000 });
  const baseCand = {
    sku: '112233',
    title: 'Tủ lạnh Samsung 655L RS62R5001B4/SV',
    brand: 'Samsung',
    source_url: 'https://tiki.vn/tu-lanh-samsung-p112233.html',
    in_stock: true,
  };

  assert.equal(
    evaluateCandidateAgainstGates(cps, { ...baseCand, price_vnd: 5500000 }, 'tiki').matched,
    true
  );
  assert.equal(
    evaluateCandidateAgainstGates(cps, { ...baseCand, price_vnd: 16500000 }, 'tiki').matched,
    true
  );

  const tooLow = evaluateCandidateAgainstGates(cps, { ...baseCand, price_vnd: 5400000 }, 'tiki');
  assert.equal(tooLow.matched, false);
  assert.equal(tooLow.reason, 'price_ratio_low');

  const tooHigh = evaluateCandidateAgainstGates(cps, { ...baseCand, price_vnd: 16600000 }, 'tiki');
  assert.equal(tooHigh.matched, false);
  assert.equal(tooHigh.reason, 'price_ratio_high');

  const zeroPrice = evaluateCandidateAgainstGates(cps, { ...baseCand, price_vnd: 0 }, 'tiki');
  assert.equal(zeroPrice.matched, false);
  assert.equal(zeroPrice.reason, 'invalid_price');
});

// 9. Chốt 4: Tồn kho thật, HTTPS hợp lệ đúng domain sàn và đường dẫn /go/
test('9. Chốt 4: Chặn hết hàng, chặn HTTP/domain giả mạo và sinh go_path hợp lệ', () => {
  const cps = makeSampleCpsItem();
  const validCand = {
    sku: '554433',
    title: 'Tủ lạnh Samsung 655L RS62R5001B4/SV',
    brand: 'Samsung',
    price_vnd: 17500000,
    source_url: 'https://tiki.vn/tu-lanh-samsung-p554433.html',
    inventory_status: 'available',
  };

  const ok = evaluateCandidateAgainstGates(cps, validCand, 'tiki');
  assert.equal(ok.matched, true);
  assert.equal(ok.entry.go_path, '/go/tiki/554433');

  const oos = evaluateCandidateAgainstGates(
    cps,
    { ...validCand, inventory_status: 'out_of_stock' },
    'tiki'
  );
  assert.equal(oos.matched, false);
  assert.equal(oos.reason, 'out_of_stock');

  const httpOnly = evaluateCandidateAgainstGates(
    cps,
    { ...validCand, source_url: 'http://tiki.vn/tu-lanh-samsung-p554433.html' },
    'tiki'
  );
  assert.equal(httpOnly.matched, false);
  assert.equal(httpOnly.reason, 'invalid_url');

  const spoofDomain = evaluateCandidateAgainstGates(
    cps,
    { ...validCand, source_url: 'https://tiki.vn.evil.example/tu-lanh-p554433.html' },
    'tiki'
  );
  assert.equal(spoofDomain.matched, false);
  assert.equal(spoofDomain.reason, 'invalid_url');
});

// 10. Luồng tra chéo Tiki AT Datafeeds + Tiki PDP verify
test('10. Tra chéo Tiki AT Datafeeds kết hợp xác minh Tiki PDP và xuất >= 2 sàn', async () => {
  const tmpDir = makeTempDir();
  try {
    const calledUrls = [];
    const fetchImpl = async (url) => {
      calledUrls.push(url);
      if (url.includes('domain=tiki.vn')) {
        return makeResponse(200, {
          data: [
            {
              product_id: '778899',
              name: 'Tủ lạnh Samsung Inverter 655L RS62R5001B4/SV',
              brand: 'Samsung',
              price: 17900000,
              url: 'https://tiki.vn/tu-lanh-samsung-p778899.html',
            },
          ],
        });
      }
      if (url.includes('tiki.vn/api/v2/products/778899')) {
        return makeResponse(200, {
          id: 778899,
          sku: '778899',
          name: 'Tủ lạnh Samsung Inverter 655L RS62R5001B4/SV',
          brand: { name: 'Samsung' },
          price: 17490000,
          inventory_status: 'available',
          stock_item: { qty: 12 },
          short_url: 'https://tiki.vn/product-p778899.html',
        });
      }
      return makeResponse(200, { data: [] });
    };

    const res = await runCrossMarketLookup({
      cpsItems: [makeSampleCpsItem()],
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'cross-market-lookup.json'),
      accessTradeToken: 'test-token',
      fetchImpl,
      sleepImpl: async () => {},
    });

    assert.equal(res.exitCode, 0);
    assert.equal(res.wroteFile, true);
    assert.equal(res.output.matched_pairs, 1);
    assert.equal(res.output.requests_used.at_tiki, 1);
    assert.equal(res.output.requests_used.tiki_pdp, 1);
    assert.equal(res.output.items.length, 1);
    assert.equal(res.output.items[0].price_by_platform.length, 2);
    assert.equal(res.output.items[0].price_by_platform[1].platform, 'tiki');
    // Giá lấy từ PDP đã xác minh, không dùng giá cũ từ AT
    assert.equal(res.output.items[0].price_by_platform[1].price_vnd, 17490000);
    assert.ok(calledUrls.some((u) => u.includes('tiki.vn/api/v2/products/778899')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 11. Tiki PDP báo hết hàng phải loại ứng viên, không dùng lại giá cũ từ AT
test('11. Tiki PDP xác minh hết hàng sẽ loại ứng viên thay vì rơi về dữ liệu cũ', async () => {
  const tmpDir = makeTempDir();
  try {
    const fetchImpl = async (url) => {
      if (url.includes('domain=tiki.vn')) {
        return makeResponse(200, {
          data: [
            {
              product_id: '880011',
              name: 'Tủ lạnh Samsung 655L RS62R5001B4/SV',
              brand: 'Samsung',
              price: 17500000,
              url: 'https://tiki.vn/tu-lanh-p880011.html',
            },
          ],
        });
      }
      if (url.includes('tiki.vn/api/v2/products/880011')) {
        return makeResponse(200, {
          id: 880011,
          name: 'Tủ lạnh Samsung 655L RS62R5001B4/SV',
          brand: { name: 'Samsung' },
          price: 17500000,
          inventory_status: 'out_of_stock',
          stock_item: { qty: 0 },
          short_url: 'https://tiki.vn/tu-lanh-p880011.html',
        });
      }
      return makeResponse(200, { data: [] });
    };

    const res = await runCrossMarketLookup({
      cpsItems: [makeSampleCpsItem()],
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'cross-market-lookup.json'),
      accessTradeToken: 'test-token',
      fetchImpl,
      sleepImpl: async () => {},
    });

    assert.equal(res.output.matched_pairs, 0);
    assert.equal(res.output.rejected_reasons.out_of_stock, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 12. Quét inbox Lazada cục bộ (0 req mạng) và bỏ qua AT Lazada khi đã khớp
test('12. Quét inbox Lazada cục bộ tốn 0 req mạng và tiết kiệm req AT Lazada', async () => {
  const tmpDir = makeTempDir();
  try {
    const inboxDir = path.join(tmpDir, 'lazada-affiliate');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(
      path.join(inboxDir, 'lazada-portal-offers-20261202.json'),
      JSON.stringify({
        offers: [
          {
            itemId: 'lz-901',
            title: 'Tủ lạnh Samsung Side by Side 655L RS62R5001B4/SV',
            brand: 'Samsung',
            salePrice: 17200000,
            productUrl: 'https://www.lazada.vn/products/samsung-rs62r5001b4-i901.html',
            in_stock: true,
          },
        ],
      }),
      'utf8'
    );

    let fetchCalls = 0;
    const res = await runCrossMarketLookup({
      cpsItems: [makeSampleCpsItem()],
      lazadaInboxDir: inboxDir,
      outputPath: path.join(tmpDir, 'cross-market-lookup.json'),
      accessTradeToken: '',
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeResponse(200, { data: [] });
      },
      sleepImpl: async () => {},
    });

    assert.equal(fetchCalls, 0);
    assert.equal(res.output.requests_used.total, 0);
    assert.equal(res.output.matched_pairs, 1);
    assert.equal(res.output.items[0].price_by_platform[1].platform, 'lazada');
    assert.equal(res.output.items[0].price_by_platform[1].go_path, '/go/lazada/lz-901');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 13. Tuân thủ nghiêm ngặt trần request (AT Tiki <= 45, Tiki PDP <= 20, AT Lazada <= 45, --budget-tiki=60, tổng <= 110)
test('13. Tuân thủ trần request cho 45 model (AT Tiki <= 45, PDP <= 20, Lazada <= 45, budget-tiki=60)', async () => {
  const tmpDir = makeTempDir();
  try {
    const cpsItems = Array.from({ length: 45 }, (_, idx) => {
      const code = `FV1410S${String(idx + 1).padStart(2, '0')}A`;
      return makeSampleCpsItem({
        cps_id: `cps-${idx + 1}`,
        sku: `CPS-${idx + 1}`,
        brand: 'LG',
        title: `Máy giặt LG 10kg (${code})`,
        raw_model: code,
        core_model: code,
        price_vnd: 10000000,
      });
    });

    const fetchImpl = async (url) => {
      if (url.includes('domain=tiki.vn')) {
        const kw = new URL(url).searchParams.get('keyword');
        const idNum = 100000 + Number(kw.slice(7, 9));
        return makeResponse(200, {
          data: [
            {
              product_id: String(idNum),
              name: `Máy giặt LG 10kg ${kw}`,
              brand: 'LG',
              price: 9800000,
              url: `https://tiki.vn/may-giat-lg-p${idNum}.html`,
            },
          ],
        });
      }
      if (url.includes('tiki.vn/api/v2/products/')) {
        const idNum = url.split('/').pop();
        const idx = Number(idNum) - 100000;
        const kw = `FV1410S${String(idx).padStart(2, '0')}A`;
        return makeResponse(200, {
          id: Number(idNum),
          sku: idNum,
          name: `Máy giặt LG 10kg ${kw}`,
          brand: { name: 'LG' },
          price: 9700000,
          inventory_status: 'available',
          stock_item: { qty: 5 },
          short_url: `https://tiki.vn/may-giat-lg-p${idNum}.html`,
        });
      }
      return makeResponse(200, { data: [] });
    };

    const resDefault = await runCrossMarketLookup({
      cpsItems,
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'out-default.json'),
      accessTradeToken: 'test-token',
      fetchImpl,
      sleepImpl: async () => {},
    });

    assert.equal(resDefault.output.models_scanned, 45);
    assert.ok(resDefault.output.requests_used.at_tiki <= 45);
    assert.ok(resDefault.output.requests_used.tiki_pdp <= 20);
    assert.equal(resDefault.output.requests_used.tiki_pdp, 20);
    assert.ok(resDefault.output.requests_used.at_lazada <= 45);
    assert.ok(resDefault.output.requests_used.total <= 110);

    const parsedCli = parseCliArgs(['--max-models=45', '--budget-tiki=60', '--budget-lazada=45']);
    const resBudget60 = await runCrossMarketLookup({
      ...parsedCli,
      cpsItems,
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'out-60.json'),
      accessTradeToken: 'test-token',
      fetchImpl,
      sleepImpl: async () => {},
    });

    assert.ok(
      resBudget60.output.requests_used.at_tiki + resBudget60.output.requests_used.tiki_pdp <= 60
    );
    assert.ok(resBudget60.output.requests_used.at_tiki <= 45);
    assert.ok(resBudget60.output.requests_used.tiki_pdp <= 20);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 14. Giãn cách >= 1.2 giây giữa các lượt gọi mạng liên tiếp
test('14. Đảm bảo giãn cách >= 1200ms giữa mọi lượt gọi mạng liên tiếp', async () => {
  const tmpDir = makeTempDir();
  try {
    let virtualClock = 100000;
    const recordedDelays = [];
    const cpsItems = [
      makeSampleCpsItem({ cps_id: 'c1', title: 'Máy giặt LG 14kg (FV1414S3BA)', brand: 'LG', price_vnd: 12000000 }),
      makeSampleCpsItem({ cps_id: 'c2', title: 'Tủ lạnh LG 217L (LTB21SVMD)', brand: 'LG', price_vnd: 6500000 }),
    ];

    const res = await runCrossMarketLookup({
      cpsItems,
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'out.json'),
      accessTradeToken: 'test-token',
      minDelayMs: 500, // Cố tình truyền nhỏ hơn 1200 để kiểm tra chốt sàn >= 1200ms
      nowImpl: () => virtualClock,
      sleepImpl: async (ms) => {
        recordedDelays.push(ms);
        virtualClock += ms;
      },
      fetchImpl: async () => makeResponse(200, { data: [] }),
    });

    assert.equal(res.output.requests_used.total, 4);
    assert.equal(recordedDelays.length, 3);
    for (const delay of recordedDelays) {
      assert.ok(delay >= 1200, `Độ trễ phải >= 1200ms, nhận được ${delay}ms`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 15. Cầu dao dừng sớm nhánh sàn sau 3 lỗi 429/403 liên tiếp và giữ kết quả đã gom
test('15. Dừng sớm nhánh Tiki sau 3 lỗi 429 liên tiếp, giữ cặp đã khớp và vẫn chạy nhánh Lazada', async () => {
  const tmpDir = makeTempDir();
  try {
    const cpsItems = Array.from({ length: 6 }, (_, i) =>
      makeSampleCpsItem({
        cps_id: `cps-${i + 1}`,
        brand: 'LG',
        title: `Máy giặt LG 10kg (FV1410S0${i + 1}A)`,
        price_vnd: 10000000,
      })
    );

    let tikiCallCount = 0;
    const fetchImpl = async (url) => {
      if (url.includes('domain=tiki.vn')) {
        tikiCallCount += 1;
        if (tikiCallCount === 1) {
          return makeResponse(200, {
            data: [
              {
                product_id: '500001',
                name: 'Máy giặt LG 10kg FV1410S01A',
                brand: 'LG',
                price: 9600000,
                url: 'https://tiki.vn/may-giat-p500001.html',
              },
            ],
          });
        }
        return makeResponse(429, { error: 'too many requests' });
      }
      if (url.includes('tiki.vn/api/v2/products/500001')) {
        return makeResponse(200, {
          id: 500001,
          sku: '500001',
          name: 'Máy giặt LG 10kg FV1410S01A',
          brand: { name: 'LG' },
          price: 9500000,
          inventory_status: 'available',
          stock_item: { qty: 4 },
          short_url: 'https://tiki.vn/may-giat-p500001.html',
        });
      }
      if (url.includes('domain=lazada.vn')) {
        return makeResponse(200, { data: [] });
      }
      return makeResponse(200, { data: [] });
    };

    const res = await runCrossMarketLookup({
      cpsItems,
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'out.json'),
      accessTradeToken: 'test-token',
      fetchImpl,
      sleepImpl: async () => {},
    });

    // 1 lần 200 + 3 lần 429 = 4 lần AT Tiki (không chạy tiếp model 5 và 6)
    assert.equal(res.output.requests_used.at_tiki, 4);
    assert.equal(res.output.stopped_early, '429');
    assert.equal(res.output.stopped_early_by_branch.tiki, '429');
    assert.equal(res.output.stopped_early_by_branch.lazada, null);
    // Giữ nguyên cặp đã gom ở model đầu
    assert.equal(res.output.matched_pairs, 1);
    assert.equal(res.output.requests_used.at_lazada, 6);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 16. Dừng sớm ngay lập tức khi phát hiện SentinelBlock ở nhánh Lazada
test('16. Phát hiện SentinelBlock dừng sớm ngay ở lượt gọi đầu tiên của nhánh Lazada', async () => {
  const tmpDir = makeTempDir();
  try {
    const cpsItems = Array.from({ length: 5 }, (_, i) =>
      makeSampleCpsItem({
        cps_id: `cps-${i + 1}`,
        brand: 'LG',
        title: `Tủ lạnh LG 217L (LTB21SVM${i + 1})`,
        price_vnd: 6500000,
      })
    );

    const fetchImpl = async (url) => {
      if (url.includes('domain=tiki.vn')) {
        return makeResponse(200, { data: [] });
      }
      if (url.includes('domain=lazada.vn')) {
        return makeResponse(200, '<html><body>SentinelBlock access denied</body></html>');
      }
      return makeResponse(200, { data: [] });
    };

    const res = await runCrossMarketLookup({
      cpsItems,
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'out.json'),
      accessTradeToken: 'test-token',
      fetchImpl,
      sleepImpl: async () => {},
    });

    assert.equal(res.output.requests_used.at_lazada, 1);
    assert.equal(res.output.stopped_early_by_branch.lazada, 'sentinel_block');
    assert.equal(res.output.stopped_early, 'sentinel_block');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 17. Chốt không tệ hơn: không ghi đè tệp cũ còn hạn 72h khi 0 cặp/lỗi và trả exitCode != 0
test('17. Giữ nguyên tệp cũ còn hạn <= 72h khi lỗi/0 cặp khớp, cho ghi đè khi tệp cũ đã hết hạn', async () => {
  const tmpDir = makeTempDir();
  try {
    const outPath = path.join(tmpDir, 'cross-market-lookup.json');
    const nowMs = Date.parse('2026-12-02T05:15:00.000Z');
    const freshPayload = {
      schema_version: 1,
      generated_at: '2026-12-01T17:15:00.000Z',
      expires_at: '2026-12-04T17:15:00.000Z',
      ttl_hours: 72,
      matched_pairs: 3,
      items: [{ cps_id: 'cps-old', price_by_platform: [{ platform: 'cellphones' }, { platform: 'tiki' }] }],
    };
    fs.writeFileSync(outPath, JSON.stringify(freshPayload, null, 2), 'utf8');
    assert.equal(isOutputFresh(freshPayload, nowMs, 72), true);

    const resPreserved = await runCrossMarketLookup({
      cpsItems: [makeSampleCpsItem()],
      lazadaLocalOffers: [],
      outputPath: outPath,
      accessTradeToken: 'test-token',
      nowImpl: () => nowMs,
      fetchImpl: async () => makeResponse(429, { error: 'rate limit' }),
      sleepImpl: async () => {},
    });

    assert.equal(resPreserved.preservedExisting, true);
    assert.equal(resPreserved.wroteFile, false);
    assert.notEqual(resPreserved.exitCode, 0);
    assert.ok(resPreserved.warning);
    const afterDisk = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(afterDisk.matched_pairs, 3);
    assert.equal(afterDisk.items[0].cps_id, 'cps-old');

    // Khi tệp cũ đã quá hạn > 72h và lượt mới không có lỗi mạng -> cho phép ghi mới
    const expiredPayload = {
      ...freshPayload,
      generated_at: '2026-11-25T00:00:00.000Z',
      expires_at: '2026-11-28T00:00:00.000Z',
    };
    fs.writeFileSync(outPath, JSON.stringify(expiredPayload, null, 2), 'utf8');
    assert.equal(isOutputFresh(expiredPayload, nowMs, 72), false);

    const resOverwrite = await runCrossMarketLookup({
      cpsItems: [makeSampleCpsItem()],
      lazadaLocalOffers: [],
      outputPath: outPath,
      accessTradeToken: 'test-token',
      nowImpl: () => nowMs,
      fetchImpl: async () => makeResponse(200, { data: [] }),
      sleepImpl: async () => {},
    });
    assert.equal(resOverwrite.preservedExisting, false);
    assert.equal(resOverwrite.wroteFile, true);
    assert.equal(resOverwrite.exitCode, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 18. Chế độ --dry-run không ghi tệp và xử lý an toàn khi dữ liệu null/undefined/rỗng
test('18. Chế độ --dry-run không ghi tệp và chạy an toàn khi đầu vào null/rỗng', async () => {
  const tmpDir = makeTempDir();
  try {
    const outPath = path.join(tmpDir, 'dry-run-out.json');
    const dryRes = await runCrossMarketLookup({
      ...parseCliArgs(['--dry-run']),
      cpsItems: [makeSampleCpsItem()],
      lazadaLocalOffers: [
        {
          itemId: 'lz-dry-1',
          title: 'Tủ lạnh Samsung 655L RS62R5001B4/SV',
          brand: 'Samsung',
          salePrice: 17500000,
          productUrl: 'https://www.lazada.vn/products/samsung-rs62-i1.html',
          in_stock: true,
        },
      ],
      outputPath: outPath,
      accessTradeToken: '',
      sleepImpl: async () => {},
    });

    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.wroteFile, false);
    assert.equal(dryRes.output.matched_pairs, 1);
    assert.equal(fs.existsSync(outPath), false);

    // Dữ liệu null / undefined / mảng rỗng không được ném ngoại lệ
    const nullRes = await runCrossMarketLookup({
      dryRun: true,
      cpsItems: null,
      lazadaLocalOffers: null,
      outputPath: outPath,
      accessTradeToken: '',
      sleepImpl: async () => {},
    });
    assert.equal(nullRes.output.models_scanned, 0);
    assert.equal(nullRes.output.matched_pairs, 0);
    assert.equal(nullRes.exitCode, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 19. Đọc đúng cấu trúc site-snapshot-bundle.json thật (liveDealsMulti + snapshot.shelves[].items)
test('19. Bóc model CellphoneS từ cấu trúc lồng site-snapshot-bundle.json thật', () => {
  const realShape = {
    liveDealsMulti: [
      {
        id: 'cellphones:cellphones.com.vn:3049_999',
        platform: 'CellphoneS',
        name: 'Tủ lạnh LG 217L 2024 (LTB21SVMD)',
        priceVnd: 4990000,
        affiliateUrl: 'https://go.isclix.com/deep_link/7056405346456083290?url=https%3A%2F%2Fcellphones.com.vn%2Ftu-lanh-lg-ltb21svmd.html',
      },
    ],
    snapshot: {
      shelves: [
        {
          id: 'deals',
          items: [
            {
              id: 'cellphones:cellphones.com.vn:3049_999',
              rank: 2,
              title: 'Tủ lạnh LG 217L 2024 (LTB21SVMD)',
              platform: 'cellphones',
              priceVnd: 4990000,
              goPath: '/go/snapshot-fca93bf97f598900c9df5639',
              source: { label: 'cellphones.com.vn', checkedAt: '2026-12-02T06:58:18.533Z', goPath: '/go/snapshot-fca93bf97f598900c9df5639' },
            },
          ],
        },
      ],
    },
  };
  const selected = selectCpsModels(realShape, 45);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].core_model, 'LTB21SVMD');
  assert.equal(selected[0].brand, 'lg');
  assert.equal(selected[0].price_vnd, 4990000);
  assert.equal(selected[0].go_path, '/go/snapshot-fca93bf97f598900c9df5639');
  assert.equal(selected[0].source_url, 'https://cellphones.com.vn/tu-lanh-lg-ltb21svmd.html');
});

// 20. Dừng sớm khi AccessTrade datafeeds bỏ qua tham số keyword (trả trùng 1 dòng sách cho 2 model khác nhau)
test('20. Dừng sớm at_keyword_unsupported khi API trả trùng dòng không khớp qua 2 model khác nhau', async () => {
  const tmpDir = makeTempDir();
  try {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return makeResponse(200, {
        data: [
          {
            sku: '118954',
            name: 'Sách IELTS Success Formula Academic Kèm CD',
            price: 298000,
            url: 'https://tiki.vn/sach-ielts-p415822.html',
          },
        ],
      });
    };
    const res = await runCrossMarketLookup({
      cpsItems: [
        makeSampleCpsItem({ cps_id: 'c1', title: 'Tủ lạnh LG 217L (LTB21SVMD)', brand: 'LG', core_model: 'LTB21SVMD' }),
        makeSampleCpsItem({ cps_id: 'c2', title: 'Máy giặt LG 14kg (FV1414S3BA)', brand: 'LG', core_model: 'FV1414S3BA' }),
        makeSampleCpsItem({ cps_id: 'c3', title: 'Tủ lạnh Samsung 655L (RS62R5001B4/SV)', brand: 'Samsung', core_model: 'RS62R5001B4' }),
      ],
      lazadaLocalOffers: [],
      outputPath: path.join(tmpDir, 'out.json'),
      accessTradeToken: 'test-token',
      fetchImpl,
      sleepImpl: async () => {},
      dryRun: true,
    });
    assert.equal(res.output.stopped_early_by_branch.tiki, 'at_keyword_unsupported');
    assert.equal(res.output.stopped_early_by_branch.lazada, 'at_keyword_unsupported');
    assert.equal(calls, 4); // chỉ 2 req Tiki + 2 req Lazada thay vì 6 req lãng phí
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 21. Hoàng Hà Mobile (merchant AccessTrade đã duyệt): ghép đúng cùng mã model + dung tích, sinh aff_link & /go/snapshot-<24hex>
test('21. Hoàng Hà Mobile: ghép đúng cùng mã model + dung tích, sinh aff_link chuẩn và /go/snapshot-<24hex>', async () => {
  const tmpDir = makeTempDir();
  const outputPath = path.join(tmpDir, 'cross-market-lookup.json');
  const cpsItem = makeSampleCpsItem({
    cps_id: 'cellphones:cellphones.com.vn:3049_111',
    title: 'Tủ lạnh Samsung Side By Side 655 lít 2019 (RS62R5001B4/SV)',
    raw_model: 'RS62R5001B4/SV',
    core_model: 'RS62R5001B4',
    price_vnd: 13990000,
    go_path: '/go/snapshot-111111111111111111111111',
  });
  const res = await runCrossMarketLookup({
    cwd: tmpDir,
    outputPath,
    cpsItems: [cpsItem],
    enableHoangHa: true,
    hoanghaCandidates: [
      {
        sku: '44981',
        name: 'Samsung Inverter 655 lít Side by Side RS62R5001B4/SV',
        price: 15890000,
        discount: 15890000,
        url: 'https://hoanghamobile.com/dien-may/tu-lanh-samsung-rs62r5001b4-sv',
      },
    ],
    budgetAtTiki: 0,
    budgetLazada: 0,
    lazadaLocalOffers: [],
  });
  assert.equal(res.exitCode, 0);
  assert.equal(res.output.matched_pairs, 1);
  assert.equal(res.output.items.length, 1);
  const rows = res.output.items[0].price_by_platform;
  assert.equal(rows.length, 2);
  const hhRow = rows.find((r) => r.platform === 'hoanghamobile');
  assert.ok(hhRow, 'Phải có dòng hoanghamobile');
  assert.equal(hhRow.price_vnd, 15890000);
  assert.equal(hhRow.source_url, 'https://hoanghamobile.com/dien-may/tu-lanh-samsung-rs62r5001b4-sv');
  assert.match(
    hhRow.aff_link,
    /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/5229340396064683522\?url=https%3A%2F%2Fhoanghamobile\.com/
  );
  assert.match(hhRow.go_path, /^\/go\/snapshot-[0-9a-f]{24}$/);
});

// 22. Cấm ghép mờ khác dung lượng bộ nhớ (128GB vs 256GB, 512GB vs 1TB) hoặc thiếu dung lượng 1 bên
test('22. Cấm ghép khi khác dung lượng bộ nhớ (128GB vs 256GB, 512GB vs 1TB, 42mm vs 46mm)', () => {
  const cps128 = makeSampleCpsItem({
    brand: 'Samsung',
    title: 'Điện thoại Samsung Galaxy S25 Ultra 12GB 256GB (SM-S938B)',
    raw_model: 'SM-S938B',
    core_model: 'SM-S938B',
    price_vnd: 28990000,
    specs: extractCapacitySpecs('Điện thoại Samsung Galaxy S25 Ultra 12GB 256GB (SM-S938B)'),
  });
  const cand512 = {
    sku: '9001',
    name: 'Điện thoại Samsung Galaxy S25 Ultra 12GB 512GB SM-S938B',
    price: 31990000,
    url: 'https://hoanghamobile.com/dien-thoai/samsung-s25-ultra-512gb',
  };
  const candMissingStorage = {
    sku: '9002',
    name: 'Điện thoại Samsung Galaxy S25 Ultra Chính hãng SM-S938B',
    price: 28990000,
    url: 'https://hoanghamobile.com/dien-thoai/samsung-s25-ultra',
  };
  const candSame256 = {
    sku: '9003',
    name: 'Samsung Galaxy S25 Ultra 256GB Chính hãng SM-S938B',
    price: 28490000,
    url: 'https://hoanghamobile.com/dien-thoai/samsung-s25-ultra-256gb',
  };
  assert.equal(evaluateCandidateAgainstGates(cps128, cand512, 'hoanghamobile').reason, 'spec_mismatch');
  assert.equal(evaluateCandidateAgainstGates(cps128, candMissingStorage, 'hoanghamobile').reason, 'spec_mismatch');
  assert.equal(evaluateCandidateAgainstGates(cps128, candSame256, 'hoanghamobile').matched, true);

  // Kiểm tra biên 1TB = 1024GB vs 512GB và 42mm vs 46mm
  assert.equal(specsCompatible(extractCapacitySpecs('iPhone 16 Pro 1TB'), extractCapacitySpecs('iPhone 16 Pro 512GB')).ok, false);
  assert.equal(specsCompatible(extractCapacitySpecs('Apple Watch 42mm'), extractCapacitySpecs('Apple Watch 46mm')).ok, false);
});

// 23. Cấm ghép hàng cũ / đã kích hoạt / trưng bày ở cả CellphoneS lẫn đối thủ
test('23. Cấm ghép hàng cũ, đã kích hoạt, like new, trưng bày (used_item_blocked)', () => {
  const cpsNew = makeSampleCpsItem({
    brand: 'LG',
    title: 'Tủ lạnh LG Side By Side 519 lít 2023 (GR-B256BL)',
    raw_model: 'GR-B256BL',
    core_model: 'GR-B256BL',
    price_vnd: 12190000,
    specs: extractCapacitySpecs('Tủ lạnh LG Side By Side 519 lít 2023 (GR-B256BL)'),
  });
  const candUsed = {
    sku: '9101',
    name: 'Tủ lạnh LG Inverter 519 lít GR-B256BL - Hàng Trưng Bày Like New',
    price: 9990000,
    url: 'https://hoanghamobile.com/dien-may/tu-lanh-lg-gr-b256bl-cu',
  };
  const cpsActivated = makeSampleCpsItem({
    brand: 'LG',
    title: 'Tủ lạnh LG Side By Side 519 lít 2023 (GR-B256BL) - Đã Kích Hoạt',
    raw_model: 'GR-B256BL',
    core_model: 'GR-B256BL',
    price_vnd: 11190000,
    specs: extractCapacitySpecs('Tủ lạnh LG Side By Side 519 lít 2023 (GR-B256BL)'),
  });
  const candNew = {
    sku: '9102',
    name: 'LG Inverter 519 lít Side By Side GR-B256BL',
    price: 11990000,
    url: 'https://hoanghamobile.com/dien-may/tu-lanh-lg-gr-b256bl',
  };
  assert.equal(evaluateCandidateAgainstGates(cpsNew, candUsed, 'hoanghamobile').reason, 'used_item_blocked');
  assert.equal(evaluateCandidateAgainstGates(cpsActivated, candNew, 'hoanghamobile').reason, 'used_item_blocked');
});

// 24. Biên: khác dung tích (519L vs 635L) hoặc lệch giá ngoài [0.55, 1.65] đều bị loại
test('24. Biên Hoàng Hà Mobile: khác dung tích hoặc giá ngoài biên [0.55, 1.65] bị loại', () => {
  const cps = makeSampleCpsItem({
    brand: 'LG',
    title: 'Tủ lạnh LG Side By Side 519 lít 2023 (GR-B256BL)',
    raw_model: 'GR-B256BL',
    core_model: 'GR-B256BL',
    price_vnd: 12190000,
    specs: extractCapacitySpecs('Tủ lạnh LG Side By Side 519 lít 2023 (GR-B256BL)'),
  });
  const wrongLit = {
    sku: '9201',
    name: 'LG Inverter 635 lít Side By Side GR-B256BL',
    price: 12500000,
    url: 'https://hoanghamobile.com/dien-may/lg-635l',
  };
  const tooCheap = {
    sku: '9202',
    name: 'LG Inverter 519 lít Side By Side GR-B256BL',
    price: 5000000,
    url: 'https://hoanghamobile.com/dien-may/lg-519l-cheap',
  };
  assert.equal(evaluateCandidateAgainstGates(cps, wrongLit, 'hoanghamobile').reason, 'spec_mismatch');
  assert.equal(evaluateCandidateAgainstGates(cps, tooCheap, 'hoanghamobile').reason, 'price_ratio_low');
});

// 25. Tích hợp export-studio-bundle: makeVerifiedRoute + enrichProductDetails giữ đủ 2 sàn (CellphoneS + Hoàng Hà Mobile)
test('25. Tích hợp export-studio-bundle: makeVerifiedRoute và enrichProductDetails xuất đủ 2 sàn (CellphoneS + Hoàng Hà Mobile)', async () => {
  const {
    isValidSnapshotDestUrl,
    isValidSnapshotAffLink,
    makeVerifiedRoute,
    isValidRouteEntry,
    enrichProductDetails,
  } = await import('../scripts/export-studio-bundle.mjs');
  const {
    buildHoangHaAffLink,
    buildSnapshotGoPathFromAffLink,
  } = await import('../scripts/cross-market-lookup-job.mjs');

  const hhUrl = 'https://hoanghamobile.com/dien-may/lg-inverter-519-lit-gr-b256bl';
  const hhAff = buildHoangHaAffLink(hhUrl);
  assert.equal(isValidSnapshotDestUrl(hhUrl), true);
  assert.equal(isValidSnapshotAffLink(hhAff), true);

  const hhRoute = makeVerifiedRoute(hhAff, hhUrl, 'hoanghamobile');
  assert.ok(hhRoute, 'makeVerifiedRoute phải chấp nhận hoanghamobile.com');
  assert.equal(isValidRouteEntry(hhRoute), true);
  assert.equal(hhRoute.goPath, buildSnapshotGoPathFromAffLink(hhAff));

  const cpsUrl = 'https://cellphones.com.vn/tu-lanh-lg-gr-b256bl.html';
  const cpsAff = `https://go.isclix.com/deep_link/7056405346456083290/6259155740535091857?url=${encodeURIComponent(cpsUrl)}`;
  const cpsRoute = makeVerifiedRoute(cpsAff, cpsUrl, 'cellphones');
  assert.ok(cpsRoute);

  const now = Date.parse('2026-12-02T11:00:00Z');
  const checkedAt = '2026-12-02T09:00:00Z';
  const expiresAt = '2026-12-05T09:00:00Z';

  // Đóng gói mock link có redirect_report cho CPS để hasActionProof(cpsRoute.goPath) = true, còn hhRoute dùng hasVerifiedCrossRoute
  const cpsLink = {
    ...cpsRoute,
    affiliateEvidence: {
      schema: 'jayt-affiliate-evidence-v1',
      owner: 'jayt',
      publisher_id: '7056405346456083290',
      campaign_id: '6259155740535091857',
      observed_at: checkedAt,
      expires_at: expiresAt,
    },
    redirect_report: {
      schema: 'jayt-redirect-evidence-v1',
      channel: 'cellphones',
      mode: 'HOST',
      fixtureOnly: false,
      checked_at: checkedAt,
      results: [
        {
          source_url: cpsUrl,
          start_url: cpsAff,
          final_url: cpsUrl + '?utm_source=accesstrade&aff_sid=abc',
          status: 200,
          ok: true,
        },
      ],
    },
  };

  const snap = {
    fixtureOnly: true,
    shelves: [
      {
        id: 'deals',
        items: [
          {
            id: 'cellphones:cellphones.com.vn:3049_1',
            platform: 'cellphones',
            title: 'Tủ lạnh LG Side By Side 519 lít 2023 (GR-B256BL)',
            status: 'AVAILABLE',
            priceVnd: 12190000,
            price_original: 15990000,
            saving_vnd: 3800000,
            goPath: cpsRoute.goPath,
            canonical_group_key: 'model:GR-B256BL',
            source: { label: 'cellphones.com.vn', checkedAt, goPath: cpsRoute.goPath },
            expiresAt,
            price_by_platform: [
              {
                itemId: 'cellphones:cellphones.com.vn:3049_1',
                platform: 'cellphones',
                canonical_group_key: 'model:GR-B256BL',
                price_vnd: 12190000,
                goPath: cpsRoute.goPath,
                observed_at: checkedAt,
                expiresAt,
              },
              {
                itemId: 'hoanghamobile:33101',
                platform: 'hoanghamobile',
                canonical_group_key: 'model:GR-B256BL',
                price_vnd: 11990000,
                goPath: hhRoute.goPath,
                observed_at: checkedAt,
                expiresAt,
              },
            ],
          },
        ],
      },
    ],
  };

  // Kiểm tra trực tiếp với links = [cpsLink, hhRoute]
  const details = enrichProductDetails(snap, { links: [cpsLink, hhRoute], now });
  assert.equal(details.length, 1);
  const plats = details[0].platform_prices.map((r) => r.platform);
  assert.ok(plats.includes('hoanghamobile'), `platform_prices phải chứa hoanghamobile, nhận: ${JSON.stringify(plats)}`);
  const hhPriceRow = details[0].platform_prices.find((r) => r.platform === 'hoanghamobile');
  assert.equal(hhPriceRow.price_vnd, 11990000);
  assert.equal(hhPriceRow.goPath, hhRoute.goPath);
});

// 26. Luật Hiến pháp bọc affiliate: mọi dòng CPS & Hoàng Hà Mobile đều phải bọc qua deeplink AccessTrade đã duyệt + /go/snapshot-<24hex>, 0 link trần
test('26. Export bọc mọi link so sánh sàn (CPS + Hoàng Hà) qua deeplink AccessTrade đã duyệt và /go/snapshot-<24hex>', async () => {
  const {
    wrapCrossMarketAffiliateUrl,
    resolveVerifiedCrossMarketRows,
    isValidSnapshotAffLink,
    isValidRouteEntry,
  } = await import('../scripts/export-studio-bundle.mjs');

  const routeMap = new Map();
  const rawRec = {
    cps_id: 'cellphones:cellphones.com.vn:3049_100',
    core_model: 'GR-B256BL',
    price_by_platform: [
      {
        platform: 'cellphones',
        sku: '3049_100',
        price_vnd: 12190000,
        source_url: 'https://cellphones.com.vn/tu-lanh-lg-gr-b256bl.html',
      },
      {
        platform: 'hoanghamobile',
        sku: '44901',
        price_vnd: 11990000,
        source_url: 'https://hoanghamobile.com/dien-may/lg-gr-b256bl',
      },
    ],
  };

  const resolved = resolveVerifiedCrossMarketRows(rawRec, routeMap);
  assert.ok(resolved, 'Cặp hợp lệ phải được giữ lại và bọc affiliate');
  assert.equal(resolved.rows.length, 2);
  assert.equal(routeMap.size, 2, 'Cả 2 sàn đều phải được đăng ký vào routeMap');
  for (const row of resolved.rows) {
    assert.match(row.go_path, /^\/go\/snapshot-[0-9a-f]{24}$/);
    assert.equal(isValidSnapshotAffLink(row.affiliate_url), true);
    assert.ok(row.affiliate_url.startsWith('https://go.isclix.com/deep_link/7056405346456083290/'));
    const hash = row.go_path.slice('/go/snapshot-'.length);
    const route = routeMap.get(hash);
    assert.ok(route && isValidRouteEntry(route), `Route ${row.go_path} phải tồn tại và hợp lệ trong routeMap`);
  }

  // Kiểm tra wrapCrossMarketAffiliateUrl từ chối URL không hợp lệ
  assert.equal(wrapCrossMarketAffiliateUrl('http://hoanghamobile.com/a', 'hoanghamobile'), null);
  assert.equal(wrapCrossMarketAffiliateUrl('https://evil.example/a', 'hoanghamobile'), null);
  assert.equal(wrapCrossMarketAffiliateUrl('https://fptshop.com.vn/a', 'fptshop'), null);
  assert.equal(wrapCrossMarketAffiliateUrl('https://cellphones.com.vn/a', 'hoanghamobile'), null);
});

// 27. Ca âm bắt buộc (TĐH): link không bọc được affiliate thì BỎ HẲN CẶP khỏi bundle, không đăng ký route, không rò link trần
test('27. Ca âm: link không bọc được (URL trần không thuộc allowlist/thiếu chiến dịch/HTTP) -> bỏ cặp khỏi bundle', async () => {
  const { resolveVerifiedCrossMarketRows } = await import('../scripts/export-studio-bundle.mjs');

  const cases = [
    // Hoàng Hà dùng HTTP không bảo mật
    {
      cps_id: 'cps-neg-1',
      core_model: 'GR-B256BL',
      price_by_platform: [
        { platform: 'cellphones', sku: '1', price_vnd: 12000000, source_url: 'https://cellphones.com.vn/a.html' },
        { platform: 'hoanghamobile', sku: '2', price_vnd: 11900000, source_url: 'http://hoanghamobile.com/a' },
      ],
    },
    // Sàn lạ không có chiến dịch AccessTrade đã duyệt
    {
      cps_id: 'cps-neg-2',
      core_model: 'GR-B256BL',
      price_by_platform: [
        { platform: 'cellphones', sku: '1', price_vnd: 12000000, source_url: 'https://cellphones.com.vn/a.html' },
        { platform: 'unknownshop', sku: '2', price_vnd: 11900000, source_url: 'https://unknownshop.vn/a' },
      ],
    },
    // Thiếu URL hoàn toàn ở 1 sàn
    {
      cps_id: 'cps-neg-3',
      core_model: 'GR-B256BL',
      price_by_platform: [
        { platform: 'cellphones', sku: '1', price_vnd: 12000000, source_url: 'https://cellphones.com.vn/a.html' },
        { platform: 'hoanghamobile', sku: '2', price_vnd: 11900000, source_url: '' },
      ],
    },
    // Sai domain: ghi platform=hoanghamobile nhưng trỏ sang domain khác
    {
      cps_id: 'cps-neg-4',
      core_model: 'GR-B256BL',
      price_by_platform: [
        { platform: 'cellphones', sku: '1', price_vnd: 12000000, source_url: 'https://cellphones.com.vn/a.html' },
        { platform: 'hoanghamobile', sku: '2', price_vnd: 11900000, source_url: 'https://tiki.vn/fake-p1.html' },
      ],
    },
  ];

  for (const badRec of cases) {
    const routeMap = new Map();
    const res = resolveVerifiedCrossMarketRows(badRec, routeMap);
    assert.equal(res, null, `Phải bỏ hẳn cặp ${badRec.cps_id} khi không bọc được đủ 2 sàn`);
    assert.equal(routeMap.size, 0, `Không được đăng ký route rác cho cặp bị loại ${badRec.cps_id}`);
  }
});

// 28. Ca âm lệch giá > 40% (soát 2 cặp WA14CG5745BVSV 40.1% và RS70F65Q3TSV 50.0%): bị loại ở cả lookup và export
test('28. Ca âm: cặp lệch giá > 40% bị loại ở cả evaluateCandidateAgainstGates và resolveVerifiedCrossMarketRows', async () => {
  const { resolveVerifiedCrossMarketRows } = await import('../scripts/export-studio-bundle.mjs');

  const cps = makeSampleCpsItem({
    brand: 'Samsung',
    title: 'Tủ lạnh Samsung Side By Side 655L 2025 (RS70F65Q3TSV)',
    raw_model: 'RS70F65Q3TSV',
    core_model: 'RS70F65Q3TSV',
    price_vnd: 22480000,
    specs: extractCapacitySpecs('Tủ lạnh Samsung Side By Side 655L 2025 (RS70F65Q3TSV)'),
  });
  const hh50pct = {
    sku: '9911',
    name: 'Tủ lạnh Samsung Inverter 655 lít Side By Side RS70F65Q3TSV',
    price: 14990000,
    url: 'https://hoanghamobile.com/tu-lanh/samsung-rs70f65q3tsv',
  };
  assert.equal(evaluateCandidateAgainstGates(cps, hh50pct, 'hoanghamobile').reason, 'price_spread_over_40pct');

  const routeMap = new Map();
  const exportRes = resolveVerifiedCrossMarketRows(
    {
      cps_id: 'cps-outlier-50',
      core_model: 'RS70F65Q3TSV',
      price_by_platform: [
        { platform: 'cellphones', sku: '1', price_vnd: 22480000, source_url: 'https://cellphones.com.vn/rs70.html' },
        { platform: 'hoanghamobile', sku: '2', price_vnd: 14990000, source_url: 'https://hoanghamobile.com/tu-lanh/rs70' },
      ],
    },
    routeMap
  );
  assert.equal(exportRes, null, 'Export phải loại cặp lệch giá > 40%');
  assert.equal(routeMap.size, 0);
});
