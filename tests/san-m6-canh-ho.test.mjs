import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_M6_CONFIG,
  detectBlockedHttpResponse,
  generateAnonymousDeviceId,
  isValidDeviceId,
  matchWatchesAgainstPrices,
  normalizeLivePriceRow,
  parseWatchUrl,
  validateWatchInput
} from '../lib/san-m6-watch-core.mjs';
import { handleSanWatchRequest } from '../worker/san-watch-api.mjs';
import {
  EXIT_BLOCKED,
  EXIT_EMPTY_PRICES,
  EXIT_EMPTY_WATCHES,
  EXIT_OK,
  createCloudflareD1Client,
  runSanM6Job
} from '../scripts/san-m6-canh-ho-job.mjs';

function createMockD1Binding() {
  const rows = [];

  return {
    rows,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async first() {
              if (sql.includes('SELECT COUNT(*) AS cnt')) {
                const [deviceId] = params;
                const cnt = rows.filter((r) => r.device_id === deviceId && r.status === 'watching').length;
                return { cnt };
              }
              if (sql.includes('WHERE device_id = ? AND item_key = ? AND status = \'watching\'')) {
                const [deviceId, itemKey] = params;
                return rows.find((r) => r.device_id === deviceId && r.item_key === itemKey && r.status === 'watching') || null;
              }
              return null;
            },
            async all() {
              if (sql.includes('WHERE device_id = ? AND status IN (\'watching\', \'hit\')')) {
                const [deviceId, nowIso, limit] = params;
                const results = rows
                  .filter((r) => r.device_id === deviceId && (r.status === 'watching' || r.status === 'hit') && r.expires_at > nowIso)
                  .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
                  .slice(0, limit);
                return { results, success: true };
              }
              return { results: [], success: true };
            },
            async run() {
              if (sql.startsWith('INSERT INTO san_watch')) {
                const [id, device_id, platform, item_key, source_url, item_title, target_price, created_at, updated_at, expires_at] = params;
                rows.push({
                  id,
                  device_id,
                  platform,
                  item_key,
                  source_url,
                  item_title,
                  target_price,
                  status: 'watching',
                  matched_price: null,
                  matched_session_id: null,
                  matched_price_id: null,
                  matched_url: null,
                  matched_at: null,
                  notified_at: null,
                  created_at,
                  updated_at,
                  expires_at
                });
                return { success: true, meta: { changes: 1 } };
              }
              if (sql.startsWith('UPDATE san_watch')) {
                const [source_url, item_title, target_price, updated_at, expires_at, id, device_id] = params;
                const row = rows.find((r) => r.id === id && r.device_id === device_id && r.status === 'watching');
                if (!row) return { success: true, meta: { changes: 0 } };
                row.source_url = source_url;
                row.item_title = item_title;
                row.target_price = target_price;
                row.updated_at = updated_at;
                row.expires_at = expires_at;
                return { success: true, meta: { changes: 1 } };
              }
              if (sql.startsWith('DELETE FROM san_watch')) {
                const [id, device_id] = params;
                const idx = rows.findIndex((r) => r.id === id && r.device_id === device_id);
                if (idx === -1) return { success: true, meta: { changes: 0 } };
                rows.splice(idx, 1);
                return { success: true, meta: { changes: 1 } };
              }
              return { success: true, meta: { changes: 0 } };
            }
          };
        }
      };
    }
  };
}

describe('parseWatchUrl và validateWatchInput', () => {
  it('tách khóa chuẩn cho Shopee, Lazada, TikTok và cắt tham số theo dõi', () => {
    const shopee = parseWatchUrl('https://shopee.vn/Noi-com-dien-Lock-i.12345.67890?sp_atk=xyz&utm_source=fb');
    assert.equal(shopee.ok, true);
    assert.equal(shopee.platform, 'shopee');
    assert.equal(shopee.item_key, 'shopee:12345:67890');
    assert.equal(shopee.source_url, 'https://shopee.vn/Noi-com-dien-Lock-i.12345.67890');
    assert.equal(shopee.is_short_link, false);

    const shopeeProduct = parseWatchUrl('https://shopee.vn/product/111/222?xptdk=1');
    assert.equal(shopeeProduct.ok, true);
    assert.equal(shopeeProduct.item_key, 'shopee:111:222');

    const shopeeLive = parseWatchUrl('https://live.shopee.vn/p/share?session=99887766&utm_medium=share');
    assert.equal(shopeeLive.ok, true);
    assert.equal(shopeeLive.item_key, 'shopee:session:99887766');
    assert.equal(shopeeLive.source_url, 'https://live.shopee.vn/p/share?session=99887766');

    const lazada = parseWatchUrl('https://www.lazada.vn/products/sua-rua-mat-i987654321-s112233.html?spm=a2o4n');
    assert.equal(lazada.ok, true);
    assert.equal(lazada.platform, 'lazada');
    assert.equal(lazada.item_key, 'lazada:987654321');
    assert.equal(lazada.source_url, 'https://www.lazada.vn/products/sua-rua-mat-i987654321-s112233.html');

    const tiktok = parseWatchUrl('https://shop.tiktok.com/view/product/1729384756102938?region=VN');
    assert.equal(tiktok.ok, true);
    assert.equal(tiktok.platform, 'tiktok');
    assert.equal(tiktok.item_key, 'tiktok:1729384756102938');

    const shortLink = parseWatchUrl('https://shp.ee/abc1234');
    assert.equal(shortLink.ok, true);
    assert.equal(shortLink.is_short_link, true);
    assert.match(shortLink.item_key, /^shopee:url:[0-9a-f]{16}$/);
  });

  it('từ chối liên kết độc hại, tên miền lạ, IP nội bộ và dữ liệu thiếu', () => {
    for (const bad of [
      null,
      undefined,
      '',
      'javascript:alert(1)',
      'https://example.com/product/1',
      'http://127.0.0.1/shopee',
      'http://localhost:3000/i.1.2',
      'https://user:pass@shopee.vn/product/1/2',
      `https://shopee.vn/${'a'.repeat(2100)}`
    ]) {
      const res = parseWatchUrl(bad);
      assert.equal(res.ok, false);
      assert.ok(!res.error.includes('!'));
      assert.ok(!res.error.toLowerCase().includes('hoa hồng'));
    }
  });

  it('kiểm tra biên giá mục tiêu và mã thiết bị ẩn danh', () => {
    const devId = generateAnonymousDeviceId();
    assert.equal(isValidDeviceId(devId), true);
    assert.equal(isValidDeviceId('user@gmail.com'), false);
    assert.equal(isValidDeviceId('ngan'), false);
    assert.equal(isValidDeviceId('a'.repeat(65)), false);

    const minOk = validateWatchInput({ url: 'https://shopee.vn/a-i.1.2', target_price: 1000 });
    assert.equal(minOk.ok, true);
    const maxOk = validateWatchInput({ url: 'https://shopee.vn/a-i.1.2', target_price: 500000000 });
    assert.equal(maxOk.ok, true);

    for (const badPrice of [0, -1000, 999, 500000001, 149999.5, '150000', Number.NaN, null]) {
      const res = validateWatchInput({ url: 'https://shopee.vn/a-i.1.2', target_price: badPrice });
      assert.equal(res.ok, false);
      assert.equal(res.status, 400);
      assert.ok(!res.error.includes('!'));
    }
  });
});

describe('Worker API POST / DELETE / GET /api/san/watch', () => {
  it('tạo mục canh ẩn danh, upsert cùng món, chặn vượt hạn mức, cách ly thiết bị khi xóa', async () => {
    const db = createMockD1Binding();
    const env = { DB: db };
    const now = new Date('2026-12-09T12:00:00.000Z');

    // 1. POST không có device_id -> tự cấp mã thiết bị ngẫu nhiên, bỏ qua trường PII lạ
    const postRes = await handleSanWatchRequest(
      new Request('https://jayt.vn/api/san/watch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url: 'https://shopee.vn/Binh-giu-nhiet-i.100.200?utm_source=test',
          target_price: 149000,
          title: 'Bình giữ nhiệt',
          email: 'khach@example.com',
          phone: '0901234567'
        })
      }),
      env,
      { now }
    );
    assert.equal(postRes.status, 201);
    const postJson = await postRes.json();
    assert.equal(postJson.ok, true);
    assert.equal(postJson.device_id_created, true);
    assert.equal(isValidDeviceId(postJson.device_id), true);
    assert.equal(postJson.watch.item_key, 'shopee:100:200');
    assert.equal(postJson.watch.target_price, 149000);
    assert.ok(!postJson.message.includes('!'));
    assert.ok(!postJson.message.toLowerCase().includes('hoa hồng'));
    assert.equal(db.rows.length, 1);
    assert.equal(db.rows[0].email, undefined);
    assert.equal(db.rows[0].phone, undefined);

    const deviceA = postJson.device_id;
    const watchId = postJson.watch.id;

    // 2. POST cùng món trên cùng thiết bị -> upsert (200), không nhân bản dòng
    const upsertRes = await handleSanWatchRequest(
      new Request('https://jayt.vn/api/san/watch', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-jayt-device-id': deviceA
        },
        body: JSON.stringify({
          url: 'https://shopee.vn/product/100/200',
          target_price: 129000
        })
      }),
      env,
      { now }
    );
    assert.equal(upsertRes.status, 200);
    const upsertJson = await upsertRes.json();
    assert.equal(upsertJson.updated, true);
    assert.equal(upsertJson.watch.target_price, 129000);
    assert.equal(db.rows.length, 1);

    // 3. GET danh sách của thiết bị A
    const getRes = await handleSanWatchRequest(
      new Request('https://jayt.vn/api/san/watch', {
        method: 'GET',
        headers: { 'x-jayt-device-id': deviceA }
      }),
      env,
      { now }
    );
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.items.length, 1);
    assert.equal(getJson.items[0].target_price, 129000);

    // 4. DELETE bằng thiết bị B khác -> 404, mục canh của A vẫn còn
    const deviceB = generateAnonymousDeviceId();
    const delWrong = await handleSanWatchRequest(
      new Request(`https://jayt.vn/api/san/watch/${watchId}`, {
        method: 'DELETE',
        headers: { 'x-jayt-device-id': deviceB }
      }),
      env,
      { now }
    );
    assert.equal(delWrong.status, 404);
    assert.equal(db.rows.length, 1);

    // 5. DELETE thiếu header thiết bị -> 400
    const delNoHeader = await handleSanWatchRequest(
      new Request(`https://jayt.vn/api/san/watch/${watchId}`, { method: 'DELETE' }),
      env,
      { now }
    );
    assert.equal(delNoHeader.status, 400);

    // 6. DELETE đúng thiết bị A -> 200 và xóa sạch
    const delOk = await handleSanWatchRequest(
      new Request(`https://jayt.vn/api/san/watch/${watchId}`, {
        method: 'DELETE',
        headers: { 'x-jayt-device-id': deviceA }
      }),
      env,
      { now }
    );
    assert.equal(delOk.status, 200);
    assert.equal(db.rows.length, 0);
  });

  it('trả 429 khi vượt số mục canh tối đa trên một thiết bị và 503 khi thiếu D1', async () => {
    const db = createMockD1Binding();
    const deviceId = generateAnonymousDeviceId();
    const now = new Date('2026-12-09T12:00:00.000Z');
    const smallCfg = { ...DEFAULT_M6_CONFIG, maxWatchesPerDevice: 2 };

    for (const itemId of [1, 2]) {
      const r = await handleSanWatchRequest(
        new Request('https://jayt.vn/api/san/watch', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-jayt-device-id': deviceId },
          body: JSON.stringify({ url: `https://shopee.vn/a-i.10.${itemId}`, target_price: 50000 })
        }),
        { DB: db },
        { now, config: smallCfg }
      );
      assert.equal(r.status, 201);
    }

    const r3 = await handleSanWatchRequest(
      new Request('https://jayt.vn/api/san/watch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-jayt-device-id': deviceId },
        body: JSON.stringify({ url: 'https://shopee.vn/a-i.10.3', target_price: 50000 })
      }),
      { DB: db },
      { now, config: smallCfg }
    );
    assert.equal(r3.status, 429);

    const noDb = await handleSanWatchRequest(
      new Request('https://jayt.vn/api/san/watch', { method: 'POST', body: '{}' }),
      {},
      { now }
    );
    assert.equal(noDb.status, 503);
  });
});

describe('matchWatchesAgainstPrices - ca dương, âm, biên và dữ liệu thiếu', () => {
  const now = new Date('2026-12-09T12:30:00.000Z');

  it('khớp đúng biên bằng giá mục tiêu, chọn giá thấp nhất còn hàng và không dùng giá gốc giả', () => {
    assert.equal(normalizeLivePriceRow({ item_key: 'shopee:1:2', original_price: 500000, observed_at: now.toISOString() }), null);

    const watches = [
      {
        id: 'sw_exact',
        device_id: 'dev_1111111111111111',
        platform: 'shopee',
        item_key: 'shopee:10:20',
        target_price: 149000,
        status: 'watching',
        expires_at: '2026-12-20T00:00:00.000Z'
      },
      {
        id: 'sw_miss_by_1',
        device_id: 'dev_2222222222222222',
        platform: 'lazada',
        item_key: 'lazada:99999',
        target_price: 199000,
        status: 'watching',
        expires_at: '2026-12-20T00:00:00.000Z'
      },
      {
        id: 'sw_expired',
        device_id: 'dev_3333333333333333',
        platform: 'shopee',
        item_key: 'shopee:10:20',
        target_price: 500000,
        status: 'watching',
        expires_at: '2026-12-09T12:00:00.000Z'
      },
      {
        id: 'sw_session',
        device_id: 'dev_4444444444444444',
        platform: 'shopee',
        item_key: 'shopee:session:888888',
        target_price: 150000,
        status: 'watching',
        expires_at: '2026-12-20T00:00:00.000Z'
      }
    ];

    const livePrices = [
      // Hết hàng dù giá siêu rẻ -> phải bỏ qua
      {
        id: 'lp_oos',
        platform: 'shopee',
        shop_id: '10',
        item_id: '20',
        live_price: 99000,
        in_stock: 0,
        is_official: 1,
        observed_at: '2026-12-09T12:25:00.000Z'
      },
      // Quá hạn 30 phút -> phải bỏ qua
      {
        id: 'lp_stale',
        platform: 'shopee',
        shop_id: '10',
        item_id: '20',
        live_price: 100000,
        in_stock: 1,
        is_official: 1,
        observed_at: '2026-12-09T11:50:00.000Z'
      },
      // Hợp lệ đúng biên 149.000đ và gắn phiên live 888888
      {
        id: 'lp_hit',
        session_id: '888888',
        platform: 'shopee',
        shop_id: '10',
        item_id: '20',
        live_price: 169000,
        final_price: 149000,
        in_stock: 1,
        is_official: 1,
        live_url: 'https://live.shopee.vn/p/share?session=888888',
        observed_at: '2026-12-09T12:28:00.000Z'
      },
      // Cao hơn mục tiêu đúng 1đ -> không chạm giá
      {
        id: 'lp_above',
        platform: 'lazada',
        item_id: '99999',
        live_price: 199001,
        in_stock: 1,
        is_official: 1,
        observed_at: '2026-12-09T12:29:00.000Z'
      },
      null,
      { item_key: 'shopee:1:2', live_price: -5, observed_at: '2026-12-09T12:29:00.000Z' }
    ];

    const res = matchWatchesAgainstPrices(watches, livePrices, { now });
    assert.equal(res.freshPriceCount, 2);
    assert.equal(res.skippedPrices.outOfStock, 1);
    assert.equal(res.skippedPrices.stale, 1);
    assert.equal(res.expiredIds.length, 1);
    assert.equal(res.expiredIds[0], 'sw_expired');
    assert.equal(res.hits.length, 2);
    assert.deepEqual(
      res.hits.map((h) => h.watch_id).sort(),
      ['sw_exact', 'sw_session']
    );
    const exactHit = res.hits.find((h) => h.watch_id === 'sw_exact');
    assert.equal(exactHit.matched_price, 149000);
    assert.equal(exactHit.below_target_vnd, 0);
    assert.equal(exactHit.matched_session_id, '888888');
  });

  it('xử lý an toàn đầu vào null, undefined, mảng rỗng và cờ lọc gian chính hãng', () => {
    const empty = matchWatchesAgainstPrices(null, undefined, { now });
    assert.equal(empty.freshPriceCount, 0);
    assert.equal(empty.activeWatchCount, 0);
    assert.equal(empty.hits.length, 0);

    const officialOnly = matchWatchesAgainstPrices(
      [{ id: 'sw_1', item_key: 'shopee:1:2', target_price: 200000, status: 'watching' }],
      [{ id: 'lp_1', item_key: 'shopee:1:2', live_price: 100000, in_stock: 1, is_official: 0, observed_at: now.toISOString() }],
      { now, config: { requireOfficialStore: true } }
    );
    assert.equal(officialOnly.hits.length, 0);
    assert.equal(officialOnly.skippedPrices.nonOfficial, 1);
  });
});

describe('runSanM6Job và xử lý chặn IP / 0 dòng', () => {
  it('chạy job đánh dấu chạm giá lũy đẳng, ẩn mã thiết bị trong báo cáo, hỗ trợ dryRun', async () => {
    const now = new Date('2026-12-09T12:30:00.000Z');
    const watchStore = [
      {
        id: 'sw_hit_1',
        device_id: 'dev_secret1234567890abcd',
        platform: 'shopee',
        item_key: 'shopee:55:66',
        source_url: 'https://shopee.vn/a-i.55.66',
        target_price: 200000,
        status: 'watching',
        expires_at: '2026-12-30T00:00:00.000Z'
      }
    ];
    const priceStore = [
      {
        id: 'lp_55',
        session_id: '777777',
        platform: 'shopee',
        item_key: 'shopee:55:66',
        live_price: 149000,
        in_stock: 1,
        is_official: 1,
        live_url: 'https://live.shopee.vn/p/share?session=777777',
        observed_at: '2026-12-09T12:25:00.000Z'
      }
    ];

    const d1Client = {
      async query(sql, params) {
        if (sql.includes('FROM live_price')) {
          return { results: priceStore, meta: { changes: 0 } };
        }
        if (sql.includes('FROM san_watch')) {
          return { results: watchStore.filter((w) => w.status === 'watching'), meta: { changes: 0 } };
        }
        if (sql.includes("SET status = 'hit'")) {
          const watchId = params[6];
          const w = watchStore.find((x) => x.id === watchId && x.status === 'watching');
          if (!w) return { results: [], meta: { changes: 0 } };
          w.status = 'hit';
          w.matched_price = params[0];
          return { results: [], meta: { changes: 1 } };
        }
        return { results: [], meta: { changes: 0 } };
      }
    };

    const tmpOut = path.join(os.tmpdir(), `san-m6-test-${Date.now()}.json`);
    const silentLogger = { log() {}, error() {} };

    try {
      // Dry run: không đổi trạng thái D1
      const dryRes = await runSanM6Job({
        d1Client,
        now,
        dryRun: true,
        outFile: tmpOut,
        logger: silentLogger
      });
      assert.equal(dryRes.exitCode, EXIT_OK);
      assert.equal(dryRes.summary.counts.hits_detected, 1);
      assert.equal(dryRes.summary.counts.hits_marked, 0);
      assert.equal(watchStore[0].status, 'watching');

      // Chạy thật lần 1: đánh dấu chạm giá
      const run1 = await runSanM6Job({
        d1Client,
        now,
        dryRun: false,
        outFile: tmpOut,
        logger: silentLogger
      });
      assert.equal(run1.exitCode, EXIT_OK);
      assert.equal(run1.summary.counts.hits_marked, 1);
      assert.equal(watchStore[0].status, 'hit');

      // Kiểm tra báo cáo ghi ra không lộ nguyên văn device_id
      const saved = fs.readFileSync(tmpOut, 'utf8');
      assert.ok(!saved.includes('dev_secret1234567890abcd'));
      assert.ok(saved.includes('dev_se...abcd'));

      // Chạy thật lần 2: lũy đẳng, 0 mục đánh dấu trùng
      const run2 = await runSanM6Job({
        d1Client,
        now,
        dryRun: false,
        outFile: tmpOut,
        logger: silentLogger
      });
      assert.equal(run2.exitCode, EXIT_OK);
      assert.equal(run2.summary.counts.hits_marked, 0);
    } finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  });

  it('thoát mã khác 0 khi 0 dòng live_price hoặc khi bật cờ failOnEmptyWatch', async () => {
    const silentLogger = { log() {}, error() {} };
    const now = new Date('2026-12-09T12:30:00.000Z');

    const emptyPriceRes = await runSanM6Job({
      d1Client: {
        async query() {
          return { results: [], meta: { changes: 0 } };
        }
      },
      now,
      logger: silentLogger
    });
    assert.equal(emptyPriceRes.exitCode, EXIT_EMPTY_PRICES);

    const emptyWatchRes = await runSanM6Job({
      d1Client: {
        async query(sql) {
          if (sql.includes('FROM live_price')) {
            return {
              results: [{ id: 'lp1', item_key: 'shopee:1:2', live_price: 100000, in_stock: 1, observed_at: now.toISOString() }],
              meta: { changes: 0 }
            };
          }
          return { results: [], meta: { changes: 0 } };
        }
      },
      now,
      failOnEmptyWatch: true,
      logger: silentLogger
    });
    assert.equal(emptyWatchRes.exitCode, EXIT_EMPTY_WATCHES);
  });

  it('phát hiện nguồn bị chặn IP/captcha (HTTP 403/429) và dừng sạch với mã thoát 2', async () => {
    assert.equal(detectBlockedHttpResponse(403, 'Forbidden').blocked, true);
    assert.equal(detectBlockedHttpResponse(429, 'Too Many Requests').blocked, true);
    assert.equal(detectBlockedHttpResponse(200, '<html>Please verify you are human (captcha)</html>').blocked, true);
    assert.equal(detectBlockedHttpResponse(200, '{"success":true,"result":[]}').blocked, false);

    const blockedD1 = createCloudflareD1Client({
      accountId: 'acc',
      databaseId: 'db',
      apiToken: 'tok',
      fetchImpl: async () => new Response('<html>cf-challenge</html>', {
        status: 403,
        headers: { 'cf-mitigated': 'challenge' }
      })
    });

    const res = await runSanM6Job({
      d1Client: blockedD1,
      logger: { log() {}, error() {} }
    });
    assert.equal(res.exitCode, EXIT_BLOCKED);
    assert.equal(res.status, 'blocked');
  });
});
