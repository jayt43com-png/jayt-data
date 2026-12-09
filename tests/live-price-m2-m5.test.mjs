// Bo kiem thu M2 (gia trong live) + M5 (ma live gan dung phien, gia cuoi sau ma)
// Chay ngoai tuyen bang: node --test tests/live-price-m2-m5.test.mjs (KHONG mang, KHONG goi ngoai)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  EXIT_CODES,
  toEpochMs,
  toIsoUtc,
  parseVndPrice,
  extractSessionIdFromUrl,
  normalizeLiveSessions,
  selectActiveLiveSessions,
  isForbiddenEndpoint,
  detectBlockSignal,
  normalizePriceItem,
  extractPriceFromJsonLdHtml,
  normalizeVouchers,
  matchVouchersForSession,
  computeVoucherDiscount,
  applyBestVouchersToItem,
  buildLivePriceRows,
  evaluateDropGuard,
  determineExitCode,
} from '../scripts/lib/live-price-core.mjs';

import {
  D1_MAX_PARAMS,
  buildLivePriceInsertBatches,
  buildLiveVoucherUpsertBatches,
  buildRecentPricesQuery,
  createD1LivePriceStore,
} from '../scripts/lib/d1-live-price-store.mjs';

import { runLivePriceJob, safeFetchText, parseCliArgs } from '../scripts/live-price-m2-job.mjs';

function makeMockResponse({ status = 200, body = '', headers = {}, url = 'https://example.test/' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: new Headers(headers),
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

describe('M1 liveSchedule chuan hoa va loc phien dang live', () => {
  const nowMs = Date.parse('2026-12-09T13:00:00Z');

  it('ca duong: chon dung phien dang live va tach session_id tu deep_link JayT', () => {
    const raw = {
      liveSchedule: [
        {
          shop_id: '1001',
          shop_name: 'Lock&Lock Official',
          status: 'LIVE',
          starts_at: '2026-12-09T12:30:00Z',
          expires_at: '2026-12-09T14:30:00Z',
          deep_link:
            'https://go.jayt.vn/r?url=https%3A%2F%2Flive.shopee.vn%2Fp%2Fshare%3Fsession%3D998877',
          is_mall: true,
        },
        {
          session_id: 'plan-1',
          shop_id: '1002',
          shop_name: 'Apple Flagship Store',
          status: 'planned',
          starts_at: '2026-12-09T15:00:00Z',
          expires_at: '2026-12-09T17:00:00Z',
          url: 'https://shopee.vn/apple_flagship_store',
        },
        {
          session_id: 'expired-1',
          shop_id: '1003',
          shop_name: 'Shopee VN',
          is_live: true,
          starts_at: '2026-12-09T10:00:00Z',
          expires_at: '2026-12-09T13:00:00Z', // bien: nowMs === expires_at -> het han
          url: 'https://live.shopee.vn/p/share?session=expired-1',
        },
      ],
    };

    const active = selectActiveLiveSessions(raw, nowMs);
    assert.equal(active.length, 1);
    assert.equal(active[0].sessionId, '998877');
    assert.equal(active[0].shop, '1001');
    assert.equal(active[0].platform, 'shopee');
    assert.equal(active[0].isOfficial, true);
  });

  it('ca bien: chiu duoc null, undefined, mang rong va ban ghi thieu truong', () => {
    assert.deepEqual(normalizeLiveSessions(null), []);
    assert.deepEqual(normalizeLiveSessions(undefined), []);
    assert.deepEqual(normalizeLiveSessions({ liveSchedule: [null, {}, { session_id: 'x' }] }), []);
    assert.equal(extractSessionIdFromUrl('khong-phai-url'), null);
    assert.equal(toEpochMs(null), null);
    assert.equal(toIsoUtc('invalid'), null);
  });
});

describe('M2 phan tich gia, khong gia goc gia va doc JSON-LD', () => {
  const session = {
    sessionId: 'sess-1',
    platform: 'shopee',
    shop: '1001',
    shopId: '1001',
    shopName: 'Lock&Lock Official',
  };

  it('ca duong & bien: parseVndPrice xu ly so nguyen va chuoi VND, tu choi khoang gia/so am/0', () => {
    assert.equal(parseVndPrice(149000), 149000);
    assert.equal(parseVndPrice('149.000đ'), 149000);
    assert.equal(parseVndPrice('1,290,000 VNĐ'), 1290000);
    assert.equal(parseVndPrice('149000.00'), 149000);
    assert.equal(parseVndPrice(0), null);
    assert.equal(parseVndPrice(-50000), null);
    assert.equal(parseVndPrice('100.000 - 200.000đ'), null);
    assert.equal(parseVndPrice('miễn phí'), null);
    assert.equal(parseVndPrice(null), null);
  });

  it('ca am: TUYET DOI khong lay gia gach (original_price/strike_price) va khong lay mon gian khac', () => {
    const onlyStrikePrice = normalizePriceItem(
      {
        shop_id: '1001',
        item_id: 'item-a',
        original_price: 599000,
        price_before_discount: 499000,
        strike_price: 399000,
      },
      { session, source: 'accesstrade_feed', at: '2026-12-09T13:00:00Z' }
    );
    assert.equal(onlyStrikePrice, null);

    const wrongShop = normalizePriceItem(
      { shop_id: '9999', item_id: 'item-b', live_price: 149000 },
      { session, source: 'accesstrade_feed', at: '2026-12-09T13:00:00Z' }
    );
    assert.equal(wrongShop, null);
  });

  it('ca duong & am: doc gia Schema.org JSON-LD trang mon, bo qua khoang gia AggregateOffer', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {
            "@type": "Product",
            "sku": "SKU-01",
            "name": "Binh giu nhiet 500ml",
            "offers": {
              "@type": "Offer",
              "priceCurrency": "VND",
              "price": "199000",
              "availability": "https://schema.org/InStock"
            }
          }
        </script>
        <script type="application/ld+json">
          {
            "@type": "Product",
            "sku": "SKU-RANGE",
            "offers": {
              "@type": "AggregateOffer",
              "priceCurrency": "VND",
              "lowPrice": "100000",
              "highPrice": "300000"
            }
          }
        </script>
      </head></html>
    `;
    const items = extractPriceFromJsonLdHtml(html, {
      session,
      source: 'item_page',
      at: '2026-12-09T13:00:00Z',
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].item, 'SKU-01');
    assert.equal(items[0].price, 199000);
    assert.equal(items[0].in_stock, 1);
  });
});

describe('Chong chan IP/captcha va cam /lptab/item', () => {
  it('cam cung /lptab/item va phat hien du cac dau hieu chan IP/captcha', async () => {
    assert.equal(isForbiddenEndpoint('https://live.shopee.vn/api/v1/lptab/item?session=1'), true);
    assert.equal(isForbiddenEndpoint('https://live.shopee.vn/api/v1/homepage/live'), false);

    let called = false;
    const forbiddenRes = await safeFetchText('https://live.shopee.vn/api/v1/lptab/item?session=1', {
      fetchImpl: async () => {
        called = true;
        return makeMockResponse({ status: 200, body: '{}' });
      },
    });
    assert.equal(called, false);
    assert.equal(forbiddenRes.blocked, true);

    assert.equal(detectBlockSignal({ status: 403 }).blocked, true);
    assert.equal(detectBlockSignal({ status: 429 }).blocked, true);
    assert.equal(
      detectBlockSignal({ status: 200, headers: { 'cf-mitigated': 'challenge' } }).blocked,
      true
    );
    assert.equal(
      detectBlockSignal({ status: 200, body: '<div class="g-recaptcha"></div>' }).blocked,
      true
    );
    assert.equal(
      detectBlockSignal({ status: 200, body: JSON.stringify({ error: 90309999 }) }).blocked,
      true
    );
    assert.equal(
      detectBlockSignal({
        status: 200,
        finalUrl: 'https://shopee.vn/verify/captcha?next=/live',
      }).blocked,
      true
    );
    assert.equal(detectBlockSignal({ status: 200, body: JSON.stringify({ items: [] }) }).blocked, false);
  });
});

describe('M5 ma live gan dung phien va tinh gia cuoi sau ma', () => {
  const nowMs = Date.parse('2026-12-09T13:00:00Z');
  const session = {
    sessionId: 'sess-live-1',
    platform: 'shopee',
    shop: '1001',
    shopId: '1001',
    shopName: 'Lock&Lock Official',
  };

  it('ca duong: gan dung ma phien, ma gian, ma live co tran giam va ghep than trong khi stackable=true', () => {
    const vouchers = normalizeVouchers([
      {
        code: 'LOCK50K',
        platform: 'shopee',
        scope: 'shop',
        shop_id: '1001',
        discount_type: 'fixed',
        discount_value: 50000,
        min_spend: 300000,
        stackable: true,
        starts_at: '2026-12-09T12:00:00Z',
        expires_at: '2026-12-09T15:00:00Z',
      },
      {
        code: 'LIVE20',
        platform: 'shopee',
        scope: 'live_only',
        session_id: 'sess-live-1',
        discount_type: 'percent',
        discount_percent: 20,
        max_discount: 100000,
        min_spend: 400000,
        stackable: true,
        expires_at: '2026-12-09T14:00:00Z',
      },
      {
        code: 'OTHER_SESSION',
        platform: 'shopee',
        scope: 'live_only',
        session_id: 'sess-other',
        discount_value: 200000,
      },
    ]);

    const matched = matchVouchersForSession(vouchers, session, nowMs);
    assert.equal(matched.length, 2);

    // 500.000 - 50.000 (LOCK50K) = 450.000 >= 400.000 -> LIVE20 giam 20% cua 450.000 = 90.000 -> tong 140.000 -> cuoi 360.000
    const res = applyBestVouchersToItem(500000, 'item-1', matched, nowMs);
    assert.equal(res.voucher_code, 'LOCK50K+LIVE20');
    assert.equal(res.voucher_discount, 140000);
    assert.equal(res.final_price, 360000);
    assert.equal(res.voucher_scope, 'shop+live_only');
  });

  it('ca am & bien: loai ma het han, het luot, sai gian, chua du min_spend, khong ghep neu khong stackable, chan am gia', () => {
    const vouchers = normalizeVouchers([
      {
        code: 'EXPIRED_EXACT',
        platform: 'shopee',
        scope: 'live_only',
        session_id: 'sess-live-1',
        discount_value: 50000,
        expires_at: '2026-12-09T13:00:00Z', // bien het han
      },
      {
        code: 'ZERO_LEFT',
        platform: 'shopee',
        scope: 'live_only',
        session_id: 'sess-live-1',
        discount_value: 50000,
        remaining: 0,
      },
      {
        code: 'WRONG_PLATFORM',
        platform: 'lazada',
        scope: 'live_only',
        discount_value: 50000,
      },
      {
        code: 'EXACT_MIN',
        platform: 'shopee',
        scope: 'shop',
        shop_id: '1001',
        discount_value: 30000,
        min_spend: 200000,
        stackable: false,
      },
      {
        code: 'HUGE_CAP',
        platform: 'shopee',
        scope: 'live_only',
        session_id: 'sess-live-1',
        discount_value: 500000,
        min_spend: 0,
        item_ids: ['item-special'],
      },
    ]);

    const matched = matchVouchersForSession(vouchers, session, nowMs);
    assert.deepEqual(
      matched.map((v) => v.code).sort(),
      ['EXACT_MIN', 'HUGE_CAP']
    );

    // Bien duoi min_spend - 1 -> khong ap dung
    const belowMin = applyBestVouchersToItem(199999, 'item-normal', matched, nowMs);
    assert.equal(belowMin.voucher_discount, 0);
    assert.equal(belowMin.final_price, 199999);

    // Bien dung bang min_spend -> ap dung
    const atMin = applyBestVouchersToItem(200000, 'item-normal', matched, nowMs);
    assert.equal(atMin.voucher_code, 'EXACT_MIN');
    assert.equal(atMin.final_price, 170000);

    // Bien giam lon hon gia mon -> khoa final_price = 0, khong am
    const clamped = applyBestVouchersToItem(150000, 'item-special', matched, nowMs);
    assert.equal(clamped.voucher_code, 'HUGE_CAP');
    assert.equal(clamped.voucher_discount, 150000);
    assert.equal(clamped.final_price, 0);
    assert.equal(computeVoucherDiscount(150000, matched[1], 'other-item', nowMs), 0);
  });
});

describe('Bac gia 199k->149k, khong ghi trung lap va gioi han D1', () => {
  const session = {
    sessionId: 'sess-1',
    platform: 'shopee',
    shop: '1001',
    shopName: 'Lock&Lock Official',
  };

  it('ghi nhan bac gia 199k->149k, bo qua dong khong doi trong cua so heartbeat va ghi lai khi qua 120 phut', () => {
    const nowMs = Date.parse('2026-12-09T13:00:00Z');
    const previousMap = new Map([
      [
        'sess-1::1001::item-drop',
        { price: 199000, final_price: 199000, voucher_code: null, in_stock: 1, at: '2026-12-09T12:50:00Z' },
      ],
      [
        'sess-1::1001::item-same',
        { price: 250000, final_price: 250000, voucher_code: null, in_stock: 1, at: '2026-12-09T12:50:00Z' },
      ],
      [
        'sess-1::1001::item-heartbeat',
        { price: 300000, final_price: 300000, voucher_code: null, in_stock: 1, at: '2026-12-09T10:55:00Z' },
      ],
    ]);

    const items = [
      { item: 'item-drop', item_name: 'Noi chien', price: 149000, in_stock: 1, source: 'accesstrade_feed', at: '2026-12-09T13:00:00Z' },
      { item: 'item-same', item_name: 'Binh nuoc', price: 250000, in_stock: 1, source: 'accesstrade_feed', at: '2026-12-09T13:00:00Z' },
      { item: 'item-heartbeat', item_name: 'Hop com', price: 300000, in_stock: 1, source: 'accesstrade_feed', at: '2026-12-09T13:00:00Z' },
    ];

    const built = buildLivePriceRows({
      items,
      session,
      sessionVouchers: [],
      previousMap,
      nowMs,
      heartbeatMinutes: 120,
      maxItemsPerShop: 40,
    });

    assert.equal(built.allRows.length, 3);
    assert.equal(built.rowsToWrite.length, 2); // item-drop + item-heartbeat
    assert.equal(built.skippedUnchangedCount, 1); // item-same
    assert.equal(built.stepChanges.length, 1);
    assert.deepEqual(built.stepChanges[0], {
      session_id: 'sess-1',
      shop: '1001',
      item: 'item-drop',
      from_price: 199000,
      to_price: 149000,
      delta: -50000,
    });
  });

  it('D1 batch SQL luon giu so tham so <= 100 va bao loi ro khi D1 that bai', async () => {
    const rows = Array.from({ length: 13 }, (_, idx) => ({
      session_id: 'sess-1',
      platform: 'shopee',
      shop: '1001',
      shop_name: 'Shop',
      item: `item-${idx}`,
      item_name: `Mon ${idx}`,
      price: 100000 + idx * 1000,
      voucher_code: null,
      voucher_discount: 0,
      final_price: 100000 + idx * 1000,
      voucher_scope: null,
      prev_price: null,
      in_stock: 1,
      source: 'accesstrade_feed',
      at: '2026-12-09T13:00:00Z',
    }));

    const priceBatches = buildLivePriceInsertBatches(rows, 20);
    assert.equal(priceBatches.length, 3); // 6 + 6 + 1
    for (const b of priceBatches) {
      assert.ok(b.params.length <= D1_MAX_PARAMS);
    }

    const voucherBatches = buildLiveVoucherUpsertBatches(
      Array.from({ length: 9 }, (_, idx) => ({
        session_id: 'sess-1',
        code: `CODE${idx}`,
        platform: 'shopee',
        shop: '1001',
        scope: 'live_only',
        discount_type: 'fixed',
        discount_value: 20000,
        max_discount: null,
        min_spend: 100000,
        stackable: false,
        source: 'voucher_pool',
      })),
      '2026-12-09T13:00:00Z'
    );
    assert.equal(voucherBatches.length, 2);
    for (const b of voucherBatches) {
      assert.ok(b.params.length <= D1_MAX_PARAMS);
    }

    const recentQueries = buildRecentPricesQuery(
      Array.from({ length: 105 }, (_, i) => `s-${i}`),
      '2026-12-09T11:00:00Z'
    );
    assert.equal(recentQueries.length, 2);
    for (const q of recentQueries) {
      assert.ok(q.params.length <= D1_MAX_PARAMS);
    }

    const failingStore = createD1LivePriceStore({
      accountId: 'acc',
      databaseId: 'db',
      apiToken: 'tok',
      fetchImpl: async () =>
        makeMockResponse({
          status: 500,
          body: { success: false, errors: [{ message: 'D1 unavailable' }] },
        }),
    });
    await assert.rejects(() => failingStore.writeLivePrices([rows[0]]), /D1 unavailable/);
  });

  it('cong bao ve roi >50% va bang ma thoat', () => {
    assert.equal(
      evaluateDropGuard({ previousGoodCount: 10, currentRowCount: 4, hadSourceErrorsOrBlocks: true })
        .keepPrevious,
      true
    );
    assert.equal(
      evaluateDropGuard({ previousGoodCount: 10, currentRowCount: 4, hadSourceErrorsOrBlocks: false })
        .keepPrevious,
      false
    );
    assert.equal(determineExitCode({ activeSessionCount: 1, totalRowsObserved: 0, blockedSourcesCount: 1 }), EXIT_CODES.BLOCKED_IP_OR_CAPTCHA);
    assert.equal(determineExitCode({ activeSessionCount: 1, totalRowsObserved: 0, blockedSourcesCount: 0 }), EXIT_CODES.ERROR_OR_EMPTY);
    assert.equal(determineExitCode({ activeSessionCount: 0, strictNonEmpty: false }), EXIT_CODES.OK);
    assert.equal(determineExitCode({ activeSessionCount: 0, strictNonEmpty: true }), EXIT_CODES.ERROR_OR_EMPTY);
    assert.equal(determineExitCode({ dropGuardTriggered: true }), EXIT_CODES.DROP_GUARD_HELD);
    assert.deepEqual(parseCliArgs(['--dry-run', '--strict-non-empty', '--now=2026-12-09T13:00:00Z']), {
      dryRun: true,
      strictNonEmpty: true,
      now: '2026-12-09T13:00:00Z',
    });
  });
});

describe('Tich hop runLivePriceJob (ngoai tuyen, mo phong fetch va D1)', () => {
  async function withTempDir(fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jayt-m2-test-'));
    try {
      await fn(dir);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  it('ca duong: doc M1, quet gia M2, gan ma M5, ghi D1 va luu snapshot thanh cong (exit 0)', async () => {
    await withTempDir(async (dir) => {
      const schedulePath = path.join(dir, 'live-schedule.json');
      const vouchersPath = path.join(dir, 'vouchers.json');
      const outPath = path.join(dir, 'live-price-latest.json');
      const reportPath = path.join(dir, 'live-price-run-report.json');

      await fs.writeFile(
        schedulePath,
        JSON.stringify({
          liveSchedule: [
            {
              session_id: 'sess-100',
              shop_id: '555',
              shop_name: 'Lock&Lock Official',
              status: 'LIVE',
              platform: 'shopee',
              starts_at: '2026-12-09T12:00:00Z',
              expires_at: '2026-12-09T15:00:00Z',
            },
          ],
        })
      );
      await fs.writeFile(
        vouchersPath,
        JSON.stringify({
          vouchers: [
            {
              code: 'LIVE30K',
              platform: 'shopee',
              scope: 'live_only',
              session_id: 'sess-100',
              discount_value: 30000,
              min_spend: 100000,
              expires_at: '2026-12-09T15:00:00Z',
            },
          ],
        })
      );

      const writtenPrices = [];
      const writtenVouchers = [];
      const mockD1 = {
        async fetchRecentLatestMap() {
          return {
            map: new Map([
              [
                'sess-100::555::sku-1',
                { price: 199000, final_price: 199000, voucher_code: null, in_stock: 1, at: '2026-12-09T12:50:00Z' },
              ],
            ]),
            rowsRead: 1,
          };
        },
        async writeLivePrices(rows) {
          writtenPrices.push(...rows);
          return { rowsWritten: rows.length, statements: 1 };
        },
        async writeLiveVouchers(vouchers) {
          writtenVouchers.push(...vouchers);
          return { rowsWritten: vouchers.length, statements: 1 };
        },
      };

      const fetchImpl = async () =>
        makeMockResponse({
          status: 200,
          body: {
            items: [
              { shop_id: '555', item_id: 'sku-1', item_name: 'Binh giu nhiet', live_price: 149000, in_stock: true },
            ],
          },
        });

      const result = await runLivePriceJob({
        now: '2026-12-09T13:00:00Z',
        schedulePath,
        vouchersPath,
        atFeedUrl: 'https://feed.example.test/products.json',
        outPath,
        reportPath,
        fetchImpl,
        d1Store: mockD1,
        logger: { log() {}, error() {} },
      });

      assert.equal(result.exitCode, EXIT_CODES.OK);
      assert.equal(result.report.status, 'ok');
      assert.equal(writtenPrices.length, 1);
      assert.equal(writtenPrices[0].price, 149000);
      assert.equal(writtenPrices[0].prev_price, 199000);
      assert.equal(writtenPrices[0].voucher_code, 'LIVE30K');
      assert.equal(writtenPrices[0].final_price, 119000);
      assert.equal(writtenVouchers.length, 1);
    });
  });

  it('ca am: bi chan IP 403/captcha -> ngat mach host, giu ban tot truoc do, exit 2', async () => {
    await withTempDir(async (dir) => {
      const schedulePath = path.join(dir, 'live-schedule.json');
      const outPath = path.join(dir, 'live-price-latest.json');
      const reportPath = path.join(dir, 'live-price-run-report.json');

      await fs.writeFile(
        schedulePath,
        JSON.stringify({
          liveSchedule: [
            { session_id: 's1', shop_id: '101', status: 'LIVE', platform: 'shopee', expires_at: '2026-12-09T15:00:00Z' },
            { session_id: 's2', shop_id: '102', status: 'LIVE', platform: 'shopee', expires_at: '2026-12-09T15:00:00Z' },
          ],
        })
      );
      const previousGood = { generated_at: '2026-12-09T12:50:00Z', rows: [{ session_id: 's1', shop: '101', item: 'i1', price: 199000, final_price: 199000, at: '2026-12-09T12:50:00Z' }] };
      await fs.writeFile(outPath, JSON.stringify(previousGood));

      let fetchCalls = 0;
      const fetchImpl = async () => {
        fetchCalls += 1;
        return makeMockResponse({ status: 403, body: 'Access Denied - Captcha Required' });
      };

      const result = await runLivePriceJob({
        now: '2026-12-09T13:00:00Z',
        schedulePath,
        atFeedUrl: 'https://blocked.example.test/feed?shop={shop_id}',
        outPath,
        reportPath,
        fetchImpl,
        logger: { log() {}, error() {} },
      });

      assert.equal(result.exitCode, EXIT_CODES.BLOCKED_IP_OR_CAPTCHA);
      assert.equal(result.report.status, 'blocked');
      assert.equal(fetchCalls, 1); // Ngat mach ngay sau phien dau bi 403, khong bam tiep phien 2
      assert.ok(result.report.blocked_sources.length >= 1);

      // Ban tot cu van duoc giu nguyen
      const kept = JSON.parse(await fs.readFile(outPath, 'utf8'));
      assert.equal(kept.rows.length, 1);
      assert.equal(kept.rows[0].price, 199000);
    });
  });

  it('ca am: roi >50% so dong khi co nguon loi -> giu ban tot, khong ghi D1, exit 3', async () => {
    await withTempDir(async (dir) => {
      const schedulePath = path.join(dir, 'live-schedule.json');
      const outPath = path.join(dir, 'live-price-latest.json');
      const reportPath = path.join(dir, 'live-price-run-report.json');

      await fs.writeFile(
        schedulePath,
        JSON.stringify({
          liveSchedule: [
            { session_id: 's1', shop_id: '101', status: 'LIVE', platform: 'shopee', expires_at: '2026-12-09T15:00:00Z' },
            { session_id: 's2', shop_id: '102', status: 'LIVE', platform: 'shopee', expires_at: '2026-12-09T15:00:00Z' },
          ],
        })
      );
      await fs.writeFile(
        outPath,
        JSON.stringify({
          generated_at: '2026-12-09T12:50:00Z',
          rows: [
            { session_id: 's1', shop: '101', item: 'a', price: 100000, final_price: 100000, at: '2026-12-09T12:50:00Z' },
            { session_id: 's2', shop: '102', item: 'b', price: 100000, final_price: 100000, at: '2026-12-09T12:50:00Z' },
            { session_id: 's2', shop: '102', item: 'c', price: 100000, final_price: 100000, at: '2026-12-09T12:50:00Z' },
            { session_id: 's2', shop: '102', item: 'd', price: 100000, final_price: 100000, at: '2026-12-09T12:50:00Z' },
          ],
        })
      );

      let d1WriteCalled = false;
      const mockD1 = {
        async fetchRecentLatestMap() {
          return { map: new Map(), rowsRead: 0 };
        },
        async writeLivePrices() {
          d1WriteCalled = true;
          return { rowsWritten: 0, statements: 0 };
        },
        async writeLiveVouchers() {
          d1WriteCalled = true;
          return { rowsWritten: 0, statements: 0 };
        },
      };

      const fetchImpl = async (url) => {
        if (url.includes('shop=101')) {
          return makeMockResponse({ status: 200, body: { items: [{ item_id: 'a', price: 100000 }] } });
        }
        return makeMockResponse({ status: 429, body: 'Too Many Requests' });
      };

      const result = await runLivePriceJob({
        now: '2026-12-09T13:00:00Z',
        schedulePath,
        atFeedUrl: 'https://feed.example.test/by-shop?shop={shop_id}',
        outPath,
        reportPath,
        fetchImpl,
        d1Store: mockD1,
        logger: { log() {}, error() {} },
      });

      assert.equal(result.exitCode, EXIT_CODES.DROP_GUARD_HELD);
      assert.equal(result.report.status, 'drop_guard_held');
      assert.equal(d1WriteCalled, false);
    });
  });

  it('ca bien: khong co phien dang live -> 0 luot goi mang, exit 0 (va exit 1 khi strictNonEmpty=true)', async () => {
    await withTempDir(async (dir) => {
      const schedulePath = path.join(dir, 'live-schedule.json');
      const outPath = path.join(dir, 'live-price-latest.json');
      const reportPath = path.join(dir, 'live-price-run-report.json');

      await fs.writeFile(
        schedulePath,
        JSON.stringify({
          liveSchedule: [
            { session_id: 'future', shop_id: '101', status: 'planned', starts_at: '2026-12-09T18:00:00Z' },
          ],
        })
      );

      let networkCalled = false;
      const fetchImpl = async () => {
        networkCalled = true;
        return makeMockResponse({ status: 200, body: '{}' });
      };

      const idleRes = await runLivePriceJob({
        now: '2026-12-09T13:00:00Z',
        schedulePath,
        atFeedUrl: 'https://feed.example.test/products.json',
        outPath,
        reportPath,
        fetchImpl,
        logger: { log() {}, error() {} },
      });
      assert.equal(networkCalled, false);
      assert.equal(idleRes.exitCode, EXIT_CODES.OK);
      assert.equal(idleRes.report.status, 'idle_no_active_live');

      const strictRes = await runLivePriceJob({
        now: '2026-12-09T13:00:00Z',
        schedulePath,
        atFeedUrl: 'https://feed.example.test/products.json',
        outPath,
        reportPath,
        strictNonEmpty: true,
        fetchImpl,
        logger: { log() {}, error() {} },
      });
      assert.equal(strictRes.exitCode, EXIT_CODES.ERROR_OR_EMPTY);
    });
  });
});
