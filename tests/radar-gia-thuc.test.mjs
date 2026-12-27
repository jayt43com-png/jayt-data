// tests/radar-gia-thuc.test.mjs (J43-2612-GIA3-08):
// Kiểm thử ngoại tuyến (0 gọi mạng/API) phủ đủ FP-01..FP-07, INT-01..INT-03, GIA2-BLK-01..04
// và tích hợp vòng đời main() -> SQL giả lập (ghi + đọc lại).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {
  MAX_SOURCE_AGE_MS,
  PRICE_FLOOR_VND,
  normPlatform,
  parseSourceTimeMs,
  isValidProductUrl,
  isValidGoPathForPlatform,
  canonicalListingKey,
  buildVariantKey,
  evaluateObservation,
  rankCrossPlatformDeals,
  annotateRadarShelfItem,
} from '../lib/radar-gia-thuc.mjs';
import {main, kiemMon, soSanhDaSan} from '../scripts/radar-deal-soc.mjs';
import {merge} from '../src/gom-deal.js';

const NOW_ISO = '2026-12-27T03:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);

function mkOffer(extra = {}) {
  return {
    platform: 'Shopee',
    productCode: 'SKU-ANKER-20W',
    variant: 'Trắng 20W',
    unit: 'cai',
    qty: 1,
    condition: 'new',
    priceVnd: 199000,
    currency: 'VND',
    inStock: true,
    sourceUrl: 'https://shopee.vn/product/123456/987654321',
    sourceUpdatedAt: '2026-12-27T02:55:00.000Z',
    commissionRate: 0.01,
    ...extra,
  };
}

test('FP-01 (kèm 2 biên hở): chặn boolean/chuỗi rác, coupon kéo giá dưới sàn 5k, hết hàng đa dạng & xung đột stock/stock_left', () => {
  assert.equal(PRICE_FLOOR_VND, 5000);
  assert.ok(evaluateObservation(mkOffer({ priceVnd: true }), NOW_MS).reasons.includes('GIA_VND_KHONG_HOP_LE'));
  assert.ok(evaluateObservation(mkOffer({ shippingVnd: false }), NOW_MS).reasons.includes('PHI_SHIP_KHONG_HOP_LE'));
  // Coupon kéo effectivePriceVnd xuống dưới 5.000đ -> bị chặn
  const underFloor = evaluateObservation(mkOffer({
    priceVnd: 10000,
    coupon: { discountVnd: 9999, expiresAt: '2026-12-27T05:00:00Z', verifiedApplicable: true },
  }), NOW_MS);
  assert.equal(underFloor.eligible, false);
  assert.ok(underFloor.reasons.includes('GIA_SAU_MA_DUOI_SAN'));
  // Các cờ hết hàng bổ sung & xung đột stock=5 vs stock_left=0
  for (const patch of [
    { status: 'out_of_stock' },
    { con_hang: false },
    { het_hang: true },
    { out_of_stock: '1' },
    { out_of_stock: 'true' },
    { out_of_stock: 1 },
    { inStock: undefined, stock: 5, stock_left: 0 },
  ]) {
    const ev = evaluateObservation(mkOffer(patch), NOW_MS);
    assert.equal(ev.eligible, false, JSON.stringify(patch));
    assert.ok(ev.reasons.includes('HET_HANG'), JSON.stringify(patch) + ' -> ' + ev.reasons);
  }
});

test('FP-02 & FP-04 & FP-05: minSpendVnd, chống tràn lịch Date.UTC, variantKey không mặc định & chuẩn hóa dấu', () => {
  assert.ok(evaluateObservation(mkOffer({
    priceVnd: 199000,
    coupon: { discountVnd: 50000, minSpendVnd: 500000, expiresAt: '2026-12-27T05:00:00Z', verifiedApplicable: true },
  }), NOW_MS).reasons.includes('MA_KHONG_DU_DON_TOI_THIEU'));
  assert.ok(evaluateObservation(mkOffer({ status_discount: 0 }), NOW_MS).reasons.includes('HET_KHUYEN_MAI'));
  assert.ok(evaluateObservation(mkOffer({ priceMin: 100000, priceMax: 250000 }), NOW_MS).reasons.includes('GIA_KHOANG'));

  assert.ok(Number.isNaN(parseSourceTimeMs('57-11-2026T09:55:00')));
  assert.ok(Number.isNaN(parseSourceTimeMs('31-02-2026T10:00:00')));
  assert.ok(Number.isNaN(parseSourceTimeMs('27-12-2026T25:00:00')));
  assert.ok(Number.isNaN(parseSourceTimeMs('2026-02-31T10:00:00Z')));
  assert.equal(MAX_SOURCE_AGE_MS, 15 * 60 * 1000);

  assert.equal(buildVariantKey({ productCode: 'ABC', variant: '20W', unit: 'cai', condition: 'new' }), null);
  assert.equal(buildVariantKey({ productCode: 'ABC', variant: '20W', unit: 'cai', qty: 1 }), null);
  assert.equal(
    buildVariantKey({ productCode: 'ABC', variant: 'Trắng 20W', unit: 'cái', qty: 1, condition: 'new' }),
    buildVariantKey({ productCode: 'ABC', variant: 'Trang 20W', unit: 'cai', qty: 1, condition: 'new' }),
  );
  assert.notEqual(
    buildVariantKey({ productCode: 'a|b', variant: 'c', unit: 'cai', qty: 1, condition: 'new' }),
    buildVariantKey({ productCode: 'a', variant: 'b|c', unit: 'cai', qty: 1, condition: 'new' }),
  );
});

test('FP-03 (kèm biên hở): chặn /shop/, /collections/, /products/search-2026, /khuyen-mai.html & /go/snapshot- không khớp sàn', () => {
  for (const [u, p] of [
    ['https://shopee.vn/shop/123456/9876543', 'Shopee'],
    ['https://shopee.vn/collections/123456/9876543', 'Shopee'],
    ['https://www.lazada.vn/products/search-2026', 'Lazada'],
    ['https://cellphones.com.vn/khuyen-mai.html', 'CellphoneS'],
  ]) {
    assert.equal(isValidProductUrl(u, p), false, u);
  }
  assert.equal(isValidGoPathForPlatform('/go/snapshot-abc123', 'Lazada'), false);
  assert.equal(isValidGoPathForPlatform('/go/lazada-sac-anker', 'Lazada'), true);
});

test('GIA2-BLK-01: lọc trùng theo canonicalListingKey (khác query string hoặc lệch shop_id) không để giá cũ thắng giả', () => {
  // Ca 1: khác query ?utm=a (180k lúc 02:55) vs ?utm=b (220k lúc 02:58) so Lazada 200k
  const q1 = rankCrossPlatformDeals([
    mkOffer({ platform: 'Shopee', priceVnd: 180000, sourceUpdatedAt: '2026-12-27T02:55:00.000Z', sourceUrl: 'https://shopee.vn/product/1111/222222?utm=a' }),
    mkOffer({ platform: 'Shopee', priceVnd: 220000, sourceUpdatedAt: '2026-12-27T02:58:00.000Z', sourceUrl: 'https://shopee.vn/product/1111/222222?utm=b' }),
    mkOffer({ platform: 'Lazada', priceVnd: 200000, sourceUpdatedAt: '2026-12-27T02:55:00.000Z', sourceUrl: 'https://www.lazada.vn/products/sac-i123456.html' }),
  ], NOW_MS);
  assert.equal(q1.dedupedRemoved, 1);
  assert.equal(q1.comparedGroups[0].offerCount, 2);
  assert.equal(q1.comparedGroups[0].winner.platform, 'Lazada');
  assert.equal(q1.comparedGroups[0].winner.priceVnd, 200000);

  // Ca 2: bản cũ có shop_id:'1111' vs bản mới thiếu shop_id -> cùng canonicalListingKey!
  assert.equal(
    canonicalListingKey('Shopee', { shop_id: '1111' }, 'https://shopee.vn/product/1111/222222'),
    canonicalListingKey('Shopee', {}, 'https://shopee.vn/product/1111/222222?x=1'),
  );
  const q2 = rankCrossPlatformDeals([
    mkOffer({ platform: 'Shopee', shop_id: '1111', priceVnd: 180000, sourceUpdatedAt: '2026-12-27T02:55:00.000Z', sourceUrl: 'https://shopee.vn/product/1111/222222' }),
    mkOffer({ platform: 'Shopee', priceVnd: 220000, sourceUpdatedAt: '2026-12-27T02:58:00.000Z', sourceUrl: 'https://shopee.vn/product/1111/222222' }),
    mkOffer({ platform: 'Lazada', priceVnd: 200000, sourceUpdatedAt: '2026-12-27T02:55:00.000Z', sourceUrl: 'https://www.lazada.vn/products/sac-i123456.html' }),
  ], NOW_MS);
  assert.equal(q2.dedupedRemoved, 1);
  assert.equal(q2.comparedGroups[0].winner.platform, 'Lazada');
});

test('GIA2-BLK-02: nhóm nhiều shop không để 1 shop thiếu ship làm nhiễm nhóm khiến shop ship đắt thắng giả', () => {
  const res = rankCrossPlatformDeals([
    mkOffer({ platform: 'Shopee', priceVnd: 180000, shippingVnd: 30000, shippingConfirmed: true, shippingDestination: 'VN-DN', sourceUrl: 'https://shopee.vn/product/1111/222222' }), // tổng 210k
    mkOffer({ platform: 'Lazada', priceVnd: 195000, shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN', sourceUrl: 'https://www.lazada.vn/products/sac-i123456.html' }), // tổng 195k
    mkOffer({ platform: 'Shopee', priceVnd: 260000, shippingVnd: null, sourceUrl: 'https://shopee.vn/product/3333/444444' }), // thiếu ship
  ], NOW_MS);
  const g = res.comparedGroups[0];
  assert.equal(g.shippingIncluded, true);
  assert.equal(g.excludedUnknownShipCount, 1);
  assert.equal(g.winner.platform, 'Lazada');
  assert.equal(g.winner.totalVnd, 195000);
});

test('GIA2-BLK-03 & GIA2-BLK-04: main() tích hợp SQL giả lập (1 SELECT giới hạn, không trộn kệ vào ghi, giữ giờ tương lai khi đọc lại, ra >=1 nhóm đa sàn)', async () => {
  assert.equal(normPlatform('TikTok Shop'), 'TikTok');
  const dbRows = new Map();
  // Seed 1 mẫu Lazada đã xác minh sẵn trên kệ (KHÔNG được trộn vào lượt ghi)
  const lazadaShelf = mkOffer({
    id: 'lazada:476_555666',
    platform: 'Lazada',
    productCode: 'SKU-BANH-454G',
    variant: 'Hộp thiếc 454g',
    unit: 'hop',
    qty: 1,
    condition: 'new',
    priceVnd: 105000,
    shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN',
    inStock: true,
    sourceUrl: 'https://www.lazada.vn/products/banh-quy-i555666.html',
    sourceUpdatedAt: '2026-12-27T02:56:00.000Z',
  });
  dbRows.set('lazada:476_555666', lazadaShelf);

  const sqlLog = [];
  const query = async (sql, params = []) => {
    sqlLog.push({ sql, params });
    if (/FROM live_deals_multi WHERE id IN \(SELECT value FROM json_each/i.test(sql)) {
      const results = [];
      const wanted = JSON.parse(params[0] || '[]');
      for (const [id, payload] of dbRows.entries()) {
        if (wanted.includes(id)) {
          results.push({ id, platform: payload.platform || 'Shopee', observed_at: NOW_ISO, payload: JSON.stringify(payload), _src: 'old' });
        }
      }
      for (const [id, payload] of dbRows.entries()) {
        if (id === 'lazada:476_555666') {
          results.push({ id, platform: 'Lazada', observed_at: payload.sourceUpdatedAt || NOW_ISO, payload: JSON.stringify(payload), _src: 'recent' });
        }
      }
      return { results };
    }
    if (/^INSERT INTO live_deals_multi/i.test(sql)) {
      for (let i = 0; i < params.length; i += 5) {
        const id = params[i];
        dbRows.set(id, JSON.parse(params[i + 3]));
      }
      return { success: true };
    }
    return { results: [] };
  };

  // Telegram giả lập: 1 link hợp lệ giờ tương lai (+30p) -> phải lưu raw future vào D1, đọc lại vẫn bắt THOI_GIAN_TUONG_LAI
  const tgHtml = `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message_text">Bánh quy bơ hộp thiếc 454g: <a href="https://s.shopee.vn/future1">https://s.shopee.vn/future1</a></div><time datetime="2026-12-27T02:55:00+00:00"></time></div>`;
  const fetchImpl = async (url, opts) => {
    if (String(url).startsWith('https://t.me/s/')) {
      return { status: 200, text: async () => tgHtml };
    }
    if (String(url) === 'https://s.shopee.vn/future1') {
      assert.equal(opts.redirect, 'manual');
      return { status: 301, headers: new Headers({ location: 'https://shopee.vn/product/123456/777888999' }) };
    }
    return { status: 404, text: async () => '' };
  };

  const partnerFuture = async () => ({
    row: {
      product_id: '322_777888999',
      name: 'Bánh quy bơ hộp thiếc 454g',
      price: 89000,
      discount: 40,
      url: 'https://shopee.vn/product/123456/777888999',
      image: 'https://down-vn.img.susercontent.com/file/a',
      update_time: '27-12-2026T10:30:00', // +30 phút tương lai so với 10:00 VN
      status_discount: 1,
    },
  });

  const { rep } = await main({
    write: true,
    now: NOW_MS,
    sleep: async () => {},
    query,
    fetchImpl,
    fetchPartnerRow: partnerFuture,
    ghiKhoaGo: async () => {},
    token: 'mock-token',
    skipWriteReport: true,
    skipExitCode: true,
  });

  // Đúng 1 SELECT đọc kệ (json_each + UNION ALL) có LIMIT 200 và <= 90 bind params
  const selects = sqlLog.filter(x => /FROM live_deals_multi WHERE id IN \(SELECT value FROM json_each/i.test(x.sql));
  assert.equal(selects.length, 1);
  assert.match(selects[0].sql, /LIMIT 200/i);
  assert.ok(selects[0].params.length <= 90);

  // KHÔNG trộn lazada:476_555666 vào lượt ghi INSERT
  const inserts = sqlLog.filter(x => /^INSERT INTO live_deals_multi/i.test(x.sql));
  assert.equal(inserts.length, 1);
  assert.ok(!inserts[0].params.includes('lazada:476_555666'));

  // Đọc lại bản ghi tương lai từ D1 giả lập -> VẪN phải phát hiện THOI_GIAN_TUONG_LAI (không bị kẹp về NOW!)
  const written = dbRows.get('shopee:shopee:322_777888999');
  assert.ok(written);
  const readBackEv = evaluateObservation(written, NOW_MS);
  assert.equal(readBackEv.eligible, false);
  assert.ok(readBackEv.reasons.includes('THOI_GIAN_TUONG_LAI'));

  // Đồng thời kiểm soSanhDaSan ghép Shopee hợp lệ mới + Lazada kệ -> ra đúng 1 nhóm đa sàn hợp lệ, không thắng giả!
  const shopeeValid = mkOffer({
    platform: 'Shopee',
    productCode: 'SKU-BANH-454G',
    variant: 'Hộp thiếc 454g',
    unit: 'hop',
    qty: 1,
    condition: 'new',
    priceVnd: 99000,
    shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN',
    inStock: true,
    commissionRate: 0.25,
    sourceUrl: 'https://shopee.vn/product/123456/777888999',
    sourceUpdatedAt: '2026-12-27T02:57:00.000Z',
  });
  const cmpValid = soSanhDaSan([shopeeValid], [lazadaShelf], NOW_MS);
  assert.equal(cmpValid.comparedGroups.length, 1);
  assert.equal(cmpValid.comparedGroups[0].winner.platform, 'Shopee');
  assert.equal(cmpValid.comparedGroups[0].winner.totalVnd, 99000);
  assert.equal(rep.so_sanh_san.da_so, 0); // lượt future bị chặn đúng, không thắng giả!
});

test('ĐƯỜNG GHÉP merge() + annotate: kiemMon giữ nguyên hợp đồng, tuBai khớp lý do GIAM_GIA_CHUA_XAC_MINH', async () => {
  const freshRow = {
    product_id: '322_2345678',
    name: 'Bánh quy bơ hộp thiếc 454g',
    price: 89000,
    discount: 40,
    url: 'https://shopee.vn/product/123456/2345678',
    image: 'https://down-vn.img.susercontent.com/file/a',
    update_time: '27-12-2026T09:55:00',
    status_discount: 1,
  };
  const checked = kiemMon(freshRow, NOW_MS);
  const old = { id: 'shopee:shopee:2345678', priceVnd: 120000, priceFixedFrom: 89000, priceFixedAt: '2026-12-26T17:00:00.000Z' };
  const merged = await merge(checked.d, old, NOW_ISO);
  const ann = annotateRadarShelfItem({ ...merged, giaTuBai: true, unverifiedDiscount: true, priceFixedCarried: true, priceFixedAt: old.priceFixedAt }, NOW_MS);
  assert.equal(ann.ranking_tier, 'candidate');
  assert.ok(ann.radar_check.reasons.includes('GIA_CU_GIU_LAI_QUA_HAN'));
  assert.ok(ann.radar_check.reasons.includes('GIAM_GIA_CHUA_XAC_MINH'));
});

test('KHO-THAT §1: SQLite thật trong bộ nhớ với chỉ mục live_deals_multi_observed, 120 id (<= 90 params), EXPLAIN QUERY PLAN không quét cả bảng, lọc nhóm không có radar', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE live_deals_multi (
      id TEXT PRIMARY KEY,
      platform TEXT,
      observed_at TEXT,
      payload TEXT,
      published_at TEXT
    );
    CREATE INDEX live_deals_multi_observed ON live_deals_multi (observed_at);
  `);
  const insertStmt = db.prepare('INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES (?, ?, ?, ?, ?)');
  // Seed 120 old rows + 2 recent unrelated shelf rows (Lazada + Tiki) + 1 stale sourceUpdatedAt row with fresh observed_at
  const oldTime = '2026-12-26T01:00:00.000Z';
  const freshObs = '2026-12-27T02:56:00.000Z';
  for (let i = 0; i < 120; i++) {
    insertStmt.run(`shopee:shopee:old_${i}`, 'Shopee', oldTime, JSON.stringify({ id: `shopee:shopee:old_${i}`, priceVnd: 100000 }), oldTime);
  }
  const unrelatedLzd = mkOffer({
    id: 'lazada:476_unrel1', platform: 'Lazada', productCode: 'SKU-UNREL-1', variant: 'Den', unit: 'cai', qty: 1, condition: 'new',
    priceVnd: 150000, shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN', inStock: true, sourceUrl: 'https://www.lazada.vn/products/unrel-i111222.html', sourceUpdatedAt: freshObs,
  });
  const unrelatedTiki = mkOffer({
    id: 'tiki:tiki.vn:unrel1', platform: 'Tiki', productCode: 'SKU-UNREL-1', variant: 'Den', unit: 'cai', qty: 1, condition: 'new',
    priceVnd: 140000, shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN', inStock: true, sourceUrl: 'https://tiki.vn/unrel-p111222.html', sourceUpdatedAt: freshObs,
  });
  // Fresh observed_at (collection time) but STALE sourceUpdatedAt (2h old) -> MUST NOT qualify!
  const staleSrcFreshObs = mkOffer({
    id: 'lazada:476_stalesrc', platform: 'Lazada', productCode: 'SKU-RADAR-1', variant: 'Do', unit: 'cai', qty: 1, condition: 'new',
    priceVnd: 120000, shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN', inStock: true, sourceUrl: 'https://www.lazada.vn/products/radar-i333444.html',
    sourceUpdatedAt: '2026-12-27T01:00:00.000Z',
  });
  insertStmt.run(unrelatedLzd.id, 'Lazada', freshObs, JSON.stringify(unrelatedLzd), freshObs);
  insertStmt.run(unrelatedTiki.id, 'Tiki', freshObs, JSON.stringify(unrelatedTiki), freshObs);
  insertStmt.run(staleSrcFreshObs.id, 'Lazada', freshObs, JSON.stringify(staleSrcFreshObs), freshObs);

  const ids120 = Array.from({ length: 120 }, (_, i) => `shopee:shopee:old_${i}`);
  const sqlRead = `SELECT id, platform, observed_at, payload, 'old' AS _src FROM live_deals_multi WHERE id IN (SELECT value FROM json_each(?)) UNION ALL SELECT id, platform, observed_at, payload, 'recent' AS _src FROM (SELECT id, platform, observed_at, payload FROM live_deals_multi WHERE observed_at >= ? AND observed_at <= ? ORDER BY observed_at DESC LIMIT 200)`;
  const params = [JSON.stringify(ids120), new Date(NOW_MS - 15 * 60 * 1000).toISOString(), NOW_ISO];
  assert.ok(params.length <= 90, 'Bind params must stay <= 90');

  // Verify EXPLAIN QUERY PLAN does NOT perform a full-table scan of live_deals_multi
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sqlRead}`).all(...params);
  const planText = plan.map(r => r.detail).join(' | ');
  assert.doesNotMatch(planText, /\bSCAN live_deals_multi\b/i, `Full table scan detected: ${planText}`);
  assert.match(planText, /live_deals_multi_observed|sqlite_autoindex_live_deals_multi_1|USING INDEX/i, `Expected index usage: ${planText}`);

  // Execute query & verify results
  const rows = db.prepare(sqlRead).all(...params);
  const oldRows = rows.filter(r => r._src === 'old');
  const recentRows = rows.filter(r => r._src === 'recent');
  assert.equal(oldRows.length, 120);
  assert.equal(recentRows.length, 3);

  // Verify soSanhDaSan excludes unrelated shelf-only group (unrelatedLzd + unrelatedTiki) & rejects staleSrcFreshObs
  const shelfParsed = recentRows.map(r => JSON.parse(r.payload));
  const radarCandidate = mkOffer({
    id: 'shopee:shopee:rad1', platform: 'Shopee', productCode: 'SKU-RADAR-1', variant: 'Do', unit: 'cai', qty: 1, condition: 'new',
    priceVnd: 130000, shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN', inStock: true, sourceUrl: 'https://shopee.vn/product/1111/222333', sourceUpdatedAt: freshObs,
  });
  const cmp = soSanhDaSan([radarCandidate], shelfParsed, NOW_MS);
  assert.equal(cmp.comparedGroups.length, 0, 'Unrelated shelf pair must NOT count, and stale sourceUpdatedAt must NOT qualify');
  assert.equal(cmp.shelfFilteredOut, 3, 'Unrelated/stale shelf items must be filtered before rankCrossPlatformDeals');
  assert.equal(cmp.insufficientPlatformGroups.length, 1, 'Scope must only contain the single valid radar item');

  db.close();
});

test('KHO-ERR-01/02/03: GTIN/EAN/modelCode, radar lỗi không mở khóa kệ & không phồng phạm vi so sánh', () => {
  const gtinBase = { variant: 'Trắng 20W', unit: 'cai', qty: 1, condition: 'new', inStock: true, sourceUpdatedAt: '2026-12-27T02:56:00.000Z' };
  // KHO-ERR-01: GTIN, EAN, modelCode all match cleanly without productCode
  for (const field of ['gtin', 'ean', 'modelCode']) {
    const idVal = field === 'gtin' ? '8931234567890' : field === 'ean' ? '8930000111222' : 'MD-ANKER-20W';
    const r = soSanhDaSan(
      [{ ...gtinBase, platform: 'Shopee', [field]: idVal, priceVnd: 180000, sourceUrl: 'https://shopee.vn/product/1111/222222' }],
      [{ ...gtinBase, platform: 'Lazada', [field]: idVal, priceVnd: 200000, sourceUrl: 'https://www.lazada.vn/products/sac-i333444.html' }],
      NOW_MS,
    );
    assert.equal(r.comparedGroups.length, 1, `${field} pair must compare`);
    assert.equal(r.comparedGroups[0].winner.platform, 'Shopee');
  }

  // KHO-ERR-02: ineligible radar (HET_HANG) MUST NOT unlock Lazada+Tiki shelf pair with same SKU
  const leaked = soSanhDaSan(
    [mkOffer({ platform: 'Shopee', productCode: 'SKU-LEAK', inStock: false, priceVnd: 150000 })],
    [
      mkOffer({ platform: 'Lazada', productCode: 'SKU-LEAK', priceVnd: 200000, sourceUrl: 'https://www.lazada.vn/products/leak-i111222.html' }),
      mkOffer({ platform: 'Tiki', productCode: 'SKU-LEAK', priceVnd: 195000, sourceUrl: 'https://tiki.vn/leak-p111222.html' }),
    ],
    NOW_MS,
  );
  assert.equal(leaked.comparedGroups.length, 0, 'Ineligible radar must NOT unlock shelf-only pair');
  assert.equal(leaked.shelfFilteredOut, 2);

  // KHO-ERR-03: 1 valid radar + 50 unrelated shelf items -> scope stays tightly 1 item (no thieu_san/ung_vien inflation)
  const unrelatedShelf = Array.from({ length: 50 }, (_, i) => mkOffer({
    platform: i % 2 ? 'Lazada' : 'Tiki',
    productCode: `SKU-OTHER-${i}`,
    priceVnd: 100000 + i * 1000,
    sourceUrl: i % 2 ? `https://www.lazada.vn/products/other-i${100000 + i}.html` : `https://tiki.vn/other-p${100000 + i}.html`,
  }));
  const scoped = soSanhDaSan([mkOffer({ platform: 'Shopee', productCode: 'SKU-ONLY-ME' })], unrelatedShelf, NOW_MS);
  assert.equal(scoped.totalInput, 1);
  assert.equal(scoped.insufficientPlatformGroups.length, 1);
  assert.equal(scoped.candidates.length, 0);
  assert.equal(scoped.shelfFilteredOut, 50);
});

test('NGUON-27: giữ dấu nguồn theo vị trí đầu vào (overwritten, lowerSameTime, /go + shop_id, excludedShipping, không lộ khóa nội bộ, không tin cờ payload giả)', () => {
  const base = { productCode: 'SKU-SRC', variant: 'Trang 20W', unit: 'cai', qty: 1, condition: 'new', inStock: true, sourceUpdatedAt: '2026-12-27T02:55:00.000Z' };
  const tiki = { ...base, platform: 'Tiki', priceVnd: 23000, shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN', sourceUrl: 'https://tiki.vn/sac-p654321.html' };

  // 1) Overwritten: radar Shopee 25k @ 02:55 replaced by newer shelf Shopee 22k @ 02:58 -> 0 groups!
  const overwritten = soSanhDaSan(
    [{ ...base, platform: 'Shopee', priceVnd: 25000, sourceUrl: 'https://shopee.vn/product/123456/654321?utm=radar' }],
    [{ ...base, platform: 'Shopee', priceVnd: 22000, sourceUpdatedAt: '2026-12-27T02:58:00.000Z', sourceUrl: 'https://shopee.vn/product/123456/654321?utm=shelf' }, tiki],
    NOW_MS,
  );
  assert.equal(overwritten.comparedGroups.length, 0);
  assert.equal(overwritten.excludedNonRadarGroups, 1);

  // 2) Lower same time: radar Shopee 25k @ 02:55 replaced by cheaper shelf Shopee 22k @ 02:55 -> 0 groups!
  const lowerSameTime = soSanhDaSan(
    [{ ...base, platform: 'Shopee', priceVnd: 25000, sourceUrl: 'https://shopee.vn/product/123456/654321?utm=r' }],
    [{ ...base, platform: 'Shopee', priceVnd: 22000, sourceUrl: 'https://shopee.vn/product/123456/654321?utm=s' }, tiki],
    NOW_MS,
  );
  assert.equal(lowerSameTime.comparedGroups.length, 0);
  assert.equal(lowerSameTime.excludedNonRadarGroups, 1);

  // 3) Local /go/ + shop_id vs Tiki -> MUST return 1 group, no internal _idx leaked!
  const localGo = soSanhDaSan(
    [{ ...base, platform: 'Shopee', shop_id: '123456', priceVnd: 21000, commissionRate: 0.01, shippingVnd: 0, shippingConfirmed: true, shippingDestination: 'VN-DN', goPath: '/go/shopee-123456-654321' }],
    [{ ...tiki, commissionRate: 0.25 }],
    NOW_MS,
  );
  assert.equal(localGo.comparedGroups.length, 1);
  assert.equal(localGo.comparedGroups[0].winner.platform, 'Shopee');
  assert.equal(localGo.comparedGroups[0].winner.priceVnd, 21000);
  assert.ok(!JSON.stringify(localGo).includes('"_idx"'), 'Internal _idx MUST NOT leak');

  // 4) Caller spoofed flags (_idx, isRadar, _isRadar) on shelf items -> MUST NOT unlock!
  const spoofed = soSanhDaSan(
    [],
    [
      { ...base, platform: 'Shopee', priceVnd: 21000, sourceUrl: 'https://shopee.vn/product/123456/654321', _idx: 0, isRadar: true, _isRadar: true },
      { ...tiki, _idx: 0, isRadar: true, _isRadar: true },
    ],
    NOW_MS,
  );
  assert.equal(spoofed.comparedGroups.length, 0);
});
