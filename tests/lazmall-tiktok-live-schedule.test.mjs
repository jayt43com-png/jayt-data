import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  EXIT_CODES,
  SOURCE_STATUS,
  buildLiveSchedule,
  classifyHttpResponse,
  isAllowedPlatformUrl,
  parseVietnamDateTime,
  wrapJaytDeepLink,
} from '../scripts/lib/live-schedule-common.mjs';
import {
  parseLazMallHtml,
  parsePublicJsonFeed,
  parseTelegramPublicHtml,
  parseTikTokPublicHtml,
} from '../scripts/lib/live-source-parsers.mjs';
import { runJob } from '../scripts/lazmall-tiktok-live-schedule-job.mjs';

const OFFICIAL_REGISTRY = [
  {
    platform: 'lazada',
    brand: 'Lock&Lock Official',
    aliases: ['Lock&Lock', 'LocknLock'],
    handles: ['locknlock-flagship-store', 'locknlock'],
    shopIds: ['laz-lock-01'],
  },
  {
    platform: 'tiktok',
    brand: 'Lock&Lock Official',
    aliases: ['Lock&Lock', 'LocknLock'],
    handles: ['locknlock_vn'],
    shopIds: ['tt-lock-01'],
  },
  {
    platform: 'lazada',
    brand: 'Apple Flagship Store',
    aliases: ['Apple Flagship Store'],
    handles: ['apple-flagship-store'],
    shopIds: ['laz-apple-01'],
  },
];

const LINK_CONFIG = {
  lazadaBaseUrl: 'https://go.isclix.com/deep_link/11111/22222',
  tiktokTemplate: 'https://go.jayt.vn/r?p={platform}&u={url}',
  utmSource: 'jayt',
  utmMedium: 'live_schedule',
  utmCampaign: 'm1_test',
};

test('wrapJaytDeepLink: ca duong boc link Lazada va TikTok dung chuan', () => {
  const laz = wrapJaytDeepLink(
    'https://www.lazada.vn/shop/locknlock?tab=live&id=42',
    'lazada',
    LINK_CONFIG
  );
  assert.equal(laz.ok, true);
  const parsedLaz = new URL(laz.url);
  assert.equal(parsedLaz.origin + parsedLaz.pathname, 'https://go.isclix.com/deep_link/11111/22222');
  assert.equal(parsedLaz.searchParams.get('url'), 'https://www.lazada.vn/shop/locknlock?tab=live&id=42');
  assert.equal(parsedLaz.searchParams.get('utm_source'), 'jayt');

  const tt = wrapJaytDeepLink('https://www.tiktok.com/@locknlock_vn/live', 'tiktok', LINK_CONFIG);
  assert.equal(tt.ok, true);
  const parsedTt = new URL(tt.url);
  assert.equal(parsedTt.searchParams.get('p'), 'tiktok');
  assert.equal(parsedTt.searchParams.get('u'), 'https://www.tiktok.com/@locknlock_vn/live');
});

test('wrapJaytDeepLink: ca am tu choi mien gia mao, http thuong va thieu cau hinh JayT', () => {
  assert.equal(isAllowedPlatformUrl('https://evil-lazada.vn/live', 'lazada'), false);
  assert.equal(isAllowedPlatformUrl('https://lazada.vn.attacker.com/live', 'lazada'), false);
  assert.equal(isAllowedPlatformUrl('http://www.lazada.vn/lazmall/', 'lazada'), false);
  assert.equal(isAllowedPlatformUrl('https://user:pass@www.tiktok.com/@locknlock_vn/live', 'tiktok'), false);

  const badDomain = wrapJaytDeepLink('https://fake-tiktok.com/@locknlock_vn/live', 'tiktok', LINK_CONFIG);
  assert.equal(badDomain.ok, false);

  const missingCfg = wrapJaytDeepLink('https://www.lazada.vn/shop/locknlock', 'lazada', {});
  assert.equal(missingCfg.ok, false);
  assert.equal(missingCfg.url, null);
});

test('classifyHttpResponse: phan biet chan IP, captcha, rong va OK', () => {
  const blocked403 = classifyHttpResponse({ status: 403, body: 'Forbidden' });
  assert.equal(blocked403.status, SOURCE_STATUS.BLOCKED_IP);

  const blocked429 = classifyHttpResponse({ status: 429, body: 'Too Many Requests' });
  assert.equal(blocked429.status, SOURCE_STATUS.BLOCKED_IP);

  const lazCaptcha = classifyHttpResponse({
    status: 200,
    finalUrl: 'https://www.lazada.vn/_____tmd_____/punish?x5secdata=abc',
    body: '<script>window.x5secdata="abc"</script>',
  });
  assert.equal(lazCaptcha.status, SOURCE_STATUS.CAPTCHA);

  const ttCaptcha = classifyHttpResponse({
    status: 200,
    body: '<div class="secsdk-captcha-drag-wrapper">Please verify you are human</div>',
  });
  assert.equal(ttCaptcha.status, SOURCE_STATUS.CAPTCHA);

  const cfChallenge = classifyHttpResponse({
    status: 403,
    headers: { 'cf-mitigated': 'challenge' },
    body: 'Checking browser',
  });
  assert.equal(cfChallenge.status, SOURCE_STATUS.CAPTCHA);

  const emptyResp = classifyHttpResponse({ status: 200, body: '   ' });
  assert.equal(emptyResp.status, SOURCE_STATUS.EMPTY);

  const okResp = classifyHttpResponse({
    status: 200,
    body: '<html><body><h1>LazMall Live</h1><p>Lịch phát sóng chính hãng</p></body></html>',
  });
  assert.equal(okResp.status, SOURCE_STATUS.OK);
});

test('parseVietnamDateTime: ca duong, ca bien doi nam va ca am', () => {
  const refDec9 = Date.parse('2026-12-09T07:00:00.000Z'); // 14:00 giờ VN ngày 09/12/2026
  assert.equal(
    parseVietnamDateTime('2026-12-10T20:00:00+07:00', refDec9),
    Date.parse('2026-12-10T13:00:00.000Z')
  );
  assert.equal(
    parseVietnamDateTime('Tối nay 20h30 săn deal', refDec9),
    Date.parse('2026-12-09T13:30:00.000Z')
  );
  assert.equal(
    parseVietnamDateTime('8h tối nay mở phiên', refDec9),
    Date.parse('2026-12-09T13:00:00.000Z')
  );
  assert.equal(
    parseVietnamDateTime('12/12 0h00 nửa đêm', refDec9),
    Date.parse('2026-12-11T17:00:00.000Z')
  );

  // Ca biên đổi năm: 30/12 nhìn thấy 02/01 -> 2027
  const refDec30 = Date.parse('2026-12-30T03:00:00.000Z');
  assert.equal(
    parseVietnamDateTime('02/01 19:00', refDec30),
    Date.parse('2027-01-02T12:00:00.000Z')
  );

  // Ca biên cuối năm với "ngày mai"
  const refDec31 = Date.parse('2026-12-31T13:00:00.000Z'); // 20:00 VN 31/12/2026
  assert.equal(
    parseVietnamDateTime('Ngày mai 12:00 trưa', refDec31),
    Date.parse('2027-01-01T05:00:00.000Z')
  );

  // Timestamp giây và mili-giây
  assert.equal(parseVietnamDateTime(1765368000, refDec9), 1765368000000);
  assert.equal(parseVietnamDateTime(1765368000000, refDec9), 1765368000000);

  // Ca âm
  assert.equal(parseVietnamDateTime(null, refDec9), null);
  assert.equal(parseVietnamDateTime(undefined, refDec9), null);
  assert.equal(parseVietnamDateTime('Giảm sâu không ghi giờ', refDec9), null);
  assert.equal(parseVietnamDateTime(-100, refDec9), null);
});

test('parseLazMallHtml: doc JSON-LD hop le va nhan dien trang SPA JS-only', () => {
  const validHtml = `
    <html><head>
      <script type="application/ld+json">
      {
        "@type": "BroadcastEvent",
        "identifier": "laz-live-101",
        "name": "Phiên live đồ gia dụng",
        "isLiveBroadcast": true,
        "startDate": "2026-12-09T19:00:00+07:00",
        "endDate": "2026-12-09T22:00:00+07:00",
        "url": "https://www.lazada.vn/shop/locknlock-flagship-store",
        "organizer": { "name": "Lock&Lock Official" }
      }
      </script>
    </head><body></body></html>
  `;
  const parsed = parseLazMallHtml(validHtml, { id: 'lazmall-public-web', officialScope: true });
  assert.equal(parsed.jsOnly, false);
  assert.equal(parsed.candidates.length, 1);
  assert.equal(parsed.candidates[0].sessionId, 'laz-live-101');
  assert.equal(parsed.candidates[0].liveVerified, true);

  const spaHtml = `<html><body><div id="root"></div><script src="/lazlive.bundle.js"></script></body></html>`;
  const spaParsed = parseLazMallHtml(spaHtml, { id: 'lazada-lazlive-public', officialScope: false });
  assert.equal(spaParsed.candidates.length, 0);
  assert.equal(spaParsed.jsOnly, true);
});

test('parseTikTokPublicHtml: doc JSON nhung hop le va chiu duoc du lieu hong', () => {
  const html = `
    <html><body>
      <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">
      {
        "__DEFAULT_SCOPE__": {
          "webapp.live": {
            "room": {
              "roomId": "74455667788",
              "title": "Phiên live Lock&Lock chính hãng",
              "status": 2,
              "startTime": 1796817600,
              "user_count": 320,
              "owner": { "id": "tt-lock-01", "uniqueId": "locknlock_vn", "nickname": "Lock&Lock Official" }
            }
          }
        }
      }
      </script>
    </body></html>
  `;
  const parsed = parseTikTokPublicHtml(html, { id: 'tiktok-live-public' });
  assert.equal(parsed.jsOnly, false);
  assert.equal(parsed.candidates.length, 1);
  assert.equal(parsed.candidates[0].roomUrl, 'https://www.tiktok.com/@locknlock_vn/live');
  assert.equal(parsed.candidates[0].viewerCount, 320);

  const broken = parseTikTokPublicHtml('<script id="SIGI_STATE">{broken</script>', { id: 'tiktok-live-public' });
  assert.deepEqual(broken.candidates, []);
  assert.equal(parseTikTokPublicHtml(null).candidates.length, 0);
});

test('parseTelegramPublicHtml: neo gio tuong doi theo thoi gian bai dang va loc dung tin live', () => {
  const html = `
    <div class="tgme_widget_message_wrap">
      <div class="tgme_widget_message" data-post="kenh/101">
        <div class="tgme_widget_message_text">Lock&amp;Lock livestream tối nay 20h00<br/>Link phòng: <a href="https://www.tiktok.com/@locknlock_vn/live">vào live</a></div>
        <time datetime="2026-12-09T09:00:00+00:00">16:00</time>
      </div>
    </div>
    <div class="tgme_widget_message_wrap">
      <div class="tgme_widget_message" data-post="kenh/99">
        <div class="tgme_widget_message_text">Lock&amp;Lock livestream tối nay 20h00<br/><a href="https://www.tiktok.com/@locknlock_vn/live">phòng cũ</a></div>
        <time datetime="2026-12-02T09:00:00+00:00">16:00</time>
      </div>
    </div>
    <div class="tgme_widget_message_wrap">
      <div class="tgme_widget_message" data-post="kenh/102">
        <div class="tgme_widget_message_text">Shop Gia Dụng Lẻ livestream tối nay 21h00 https://www.tiktok.com/@shop_le_xyz/live</div>
        <time datetime="2026-12-09T09:30:00+00:00">16:30</time>
      </div>
    </div>
  `;
  const nowMs = Date.parse('2026-12-09T12:00:00.000Z'); // 19:00 VN ngày 09/12
  const parsed = parseTelegramPublicHtml(html, { id: 'tg-tt', platform: 'tiktok' }, { now: nowMs });
  assert.equal(parsed.candidates.length, 3);

  const built = buildLiveSchedule(parsed.candidates, {
    now: nowMs,
    officialRegistry: OFFICIAL_REGISTRY,
    linkConfig: LINK_CONFIG,
  });
  assert.equal(built.liveSchedule.length, 1);
  assert.equal(built.liveSchedule[0].starts_at, '2026-12-09T13:00:00.000Z');
  assert.equal(built.stats.droppedByReason.expired, 1);
  assert.equal(built.stats.droppedByReason.not_official_store, 1);
});

test('parsePublicJsonFeed: bo qua gia goc gia va xu ly JSON loi', () => {
  const raw = JSON.stringify({
    items: [
      {
        platform: 'lazada',
        session_id: 'feed-1',
        brand: 'Apple Flagship Store',
        title: 'Phiên live Apple',
        starts_at: '2026-12-09T20:00:00+07:00',
        expires_at: '2026-12-09T22:00:00+07:00',
        url: 'https://www.lazada.vn/shop/apple-flagship-store',
        official_store: true,
        original_price: 99999000,
        viewer_count: 'không rõ',
      },
    ],
  });
  const parsed = parsePublicJsonFeed(raw, { id: 'feed-laz', trustOfficialDeclared: true });
  assert.equal(parsed.parseError, undefined);
  assert.equal(parsed.candidates.length, 1);

  const built = buildLiveSchedule(parsed.candidates, {
    now: Date.parse('2026-12-09T12:00:00.000Z'),
    officialRegistry: OFFICIAL_REGISTRY,
    linkConfig: LINK_CONFIG,
  });
  assert.equal(built.liveSchedule.length, 1);
  assert.equal('original_price' in built.liveSchedule[0], false);
  assert.equal(built.liveSchedule[0].viewer_count, null);

  const bad = parsePublicJsonFeed('{not-json', { id: 'feed-laz' });
  assert.ok(bad.parseError);
  assert.deepEqual(bad.candidates, []);
});

test('buildLiveSchedule: xep LIVE truoc, gioi han 24 phien, khu trung va chiu du lieu thieu', () => {
  const nowMs = Date.parse('2026-12-09T12:00:00.000Z'); // 19:00 VN

  // Ca biên dữ liệu thiếu
  assert.deepEqual(buildLiveSchedule(null, { now: nowMs }).liveSchedule, []);
  assert.deepEqual(buildLiveSchedule(undefined, { now: nowMs }).liveSchedule, []);
  assert.deepEqual(buildLiveSchedule([null, {}, { platform: 'shopee' }], { now: nowMs }).liveSchedule, []);

  const candidates = [];
  // 28 phiên UPCOMING hợp lệ (khác khung giờ 30 phút)
  for (let i = 0; i < 28; i++) {
    const start = new Date(nowMs + (i + 1) * 30 * 60 * 1000).toISOString();
    candidates.push({
      platform: 'lazada',
      brand: 'Apple Flagship Store',
      title: `Phiên đặt lịch ${i + 1}`,
      startsAt: start,
      roomUrl: 'https://www.lazada.vn/shop/apple-flagship-store',
      officialDeclared: true,
      trustOfficialDeclared: true,
      sourceId: 's1',
    });
  }
  // 2 bản trùng cùng phiên LIVE (1 bản không có sessionId, 1 bản có sessionId + LIVE)
  candidates.push({
    platform: 'tiktok',
    brand: 'Lock&Lock Official',
    title: 'Bản đặt lịch trùng',
    startsAt: new Date(nowMs - 10 * 60 * 1000).toISOString(),
    expiresAt: new Date(nowMs + 60 * 60 * 1000).toISOString(),
    roomUrl: 'https://www.tiktok.com/@locknlock_vn/live',
    linkKind: 'shop',
    sourceId: 's2',
  });
  candidates.push({
    platform: 'tiktok',
    sessionId: 'tt-live-77',
    brand: 'Lock&Lock Official',
    title: 'Bản đang phát ưu tiên',
    startsAt: new Date(nowMs - 10 * 60 * 1000).toISOString(),
    expiresAt: new Date(nowMs + 60 * 60 * 1000).toISOString(),
    roomUrl: 'https://www.tiktok.com/@locknlock_vn/live',
    linkKind: 'room',
    viewerCount: 150,
    sourceId: 's3',
  });
  // 1 phiên vượt quá 7 ngày
  candidates.push({
    platform: 'lazada',
    brand: 'Apple Flagship Store',
    title: 'Phiên quá xa',
    startsAt: new Date(nowMs + 10 * 24 * 3600 * 1000).toISOString(),
    roomUrl: 'https://www.lazada.vn/shop/apple-flagship-store',
    officialDeclared: true,
    trustOfficialDeclared: true,
    sourceId: 's1',
  });

  const built = buildLiveSchedule(candidates, {
    now: nowMs,
    officialRegistry: OFFICIAL_REGISTRY,
    linkConfig: LINK_CONFIG,
  });

  assert.equal(built.liveSchedule.length, 24);
  assert.equal(built.liveSchedule[0].status, 'LIVE');
  assert.equal(built.liveSchedule[0].session_id, 'tt-live-77');
  assert.equal(built.liveSchedule[0].viewer_count, 150);
  assert.equal(built.liveSchedule[1].status, 'UPCOMING');
  assert.ok(Date.parse(built.liveSchedule[1].starts_at) < Date.parse(built.liveSchedule[2].starts_at));
  assert.equal(built.stats.droppedByReason.duplicate, 1);
  assert.equal(built.stats.droppedByReason.beyond_horizon, 1);
  assert.equal(built.stats.droppedByReason.capped_max_items, 5);
});

test('runJob: ca duong thu thap 2 san, boc link JayT va ghi tep thanh cong', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jayt-m1-ok-'));
  const outPath = path.join(tmpDir, 'schedule.json');
  const reportPath = path.join(tmpDir, 'report.json');
  const nowMs = Date.parse('2026-12-09T12:00:00.000Z');

  const config = {
    limits: { maxItems: 24, maxHorizonDays: 7, defaultSessionDurationMinutes: 120 },
    officialRegistry: OFFICIAL_REGISTRY,
    sources: [
      {
        id: 'lazmall-public-web',
        platform: 'lazada',
        parser: 'lazmall-html',
        url: 'https://www.lazada.vn/lazmall/',
        officialScope: true,
        trustOfficialDeclared: true,
        enabled: true,
      },
      {
        id: 'tiktok-tg',
        platform: 'tiktok',
        parser: 'telegram-public',
        url: 'https://t.me/s/demo_official_live',
        enabled: true,
      },
    ],
  };

  const mockFetch = async (url) => {
    if (url.includes('lazada.vn')) {
      return {
        status: 200,
        url,
        headers: new Headers(),
        text: async () => `
          <script type="application/ld+json">
          {
            "@type": "BroadcastEvent",
            "identifier": "laz-1",
            "name": "Phiên live LazMall",
            "isLiveBroadcast": true,
            "startDate": "2026-12-09T18:30:00+07:00",
            "endDate": "2026-12-09T21:00:00+07:00",
            "url": "https://www.lazada.vn/shop/apple-flagship-store",
            "organizer": { "name": "Apple Flagship Store" }
          }
          </script>
        `,
      };
    }
    return {
      status: 200,
      url,
      headers: new Headers(),
      text: async () => `
        <div class="tgme_widget_message_wrap">
          <div class="tgme_widget_message" data-post="demo/1">
            <div class="tgme_widget_message_text">Lock&amp;Lock livestream tối nay 20h00 https://www.tiktok.com/@locknlock_vn/live</div>
            <time datetime="2026-12-09T10:00:00+00:00">17:00</time>
          </div>
        </div>
      `,
    };
  };

  try {
    const res = await runJob({
      config,
      now: nowMs,
      outPath,
      reportPath,
      linkConfig: LINK_CONFIG,
      fetchImpl: mockFetch,
    });

    assert.equal(res.exitCode, EXIT_CODES.OK);
    assert.equal(res.overwroteSchedule, true);
    assert.equal(res.schedulePayload.liveSchedule.length, 2);
    assert.equal(res.schedulePayload.liveSchedule[0].status, 'LIVE');
    assert.equal(res.schedulePayload.liveSchedule[1].status, 'UPCOMING');
    for (const item of res.schedulePayload.liveSchedule) {
      assert.ok(item.jayt_url.startsWith('https://go.'));
      assert.ok(Number.isFinite(Date.parse(item.expires_at)));
    }

    const saved = JSON.parse(await fs.readFile(outPath, 'utf8'));
    assert.equal(saved.count, 2);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('runJob: ca am bi chan IP va captcha tra 0 dong -> exit 2 va giu nguyen tep cu', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jayt-m1-blocked-'));
  const outPath = path.join(tmpDir, 'schedule.json');
  const reportPath = path.join(tmpDir, 'report.json');
  const nowMs = Date.parse('2026-12-09T12:00:00.000Z');

  const previousPayload = {
    schema_version: 'liveSchedule.v1',
    count: 1,
    liveSchedule: [{ id: 'old-keep', expires_at: '2026-12-09T18:00:00.000Z' }],
  };
  await fs.writeFile(outPath, JSON.stringify(previousPayload), 'utf8');

  const config = {
    officialRegistry: OFFICIAL_REGISTRY,
    sources: [
      { id: 'lazmall-web', platform: 'lazada', parser: 'lazmall-html', url: 'https://www.lazada.vn/lazmall/' },
      { id: 'tiktok-web', platform: 'tiktok', parser: 'tiktok-public-html', url: 'https://www.tiktok.com/live' },
    ],
  };

  const mockFetch = async (url) => {
    if (url.includes('lazada.vn')) {
      return {
        status: 200,
        url: 'https://www.lazada.vn/_____tmd_____/punish',
        headers: new Headers(),
        text: async () => '<script>var x5secdata = "blocked";</script>',
      };
    }
    return {
      status: 403,
      url,
      headers: new Headers(),
      text: async () => 'Access Denied',
    };
  };

  try {
    const res = await runJob({
      config,
      now: nowMs,
      outPath,
      reportPath,
      linkConfig: LINK_CONFIG,
      fetchImpl: mockFetch,
    });

    assert.equal(res.exitCode, EXIT_CODES.BLOCKED_OR_CAPTCHA);
    assert.equal(res.overwroteSchedule, false);
    assert.equal(res.report.summary.sources_blocked_or_captcha, 2);

    const stillOld = JSON.parse(await fs.readFile(outPath, 'utf8'));
    assert.equal(stillOld.liveSchedule[0].id, 'old-keep');

    // Kiểm tra chuẩn chữ tiếng Việt theo Luật 4
    const allMessages = [res.report.reason, ...res.report.sources.map((s) => s.blockedReason)].join(' ');
    assert.equal(allMessages.includes('!'), false);
    assert.equal(allMessages.toLowerCase().includes('hoa hồng'), false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('runJob: ca am tat ca nguon JS-only tra 0 dong -> exit 1', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jayt-m1-js-'));
  const outPath = path.join(tmpDir, 'schedule.json');
  const reportPath = path.join(tmpDir, 'report.json');

  const config = {
    officialRegistry: OFFICIAL_REGISTRY,
    sources: [
      { id: 'lazlive-spa', platform: 'lazada', parser: 'lazmall-html', url: 'https://www.lazada.vn/lazlive/' },
    ],
  };

  const mockFetch = async (url) => ({
    status: 200,
    url,
    headers: new Headers(),
    text: async () => '<html><body><div id="app"></div><script src="/bundle.js"></script></body></html>',
  });

  try {
    const res = await runJob({
      config,
      now: Date.parse('2026-12-09T12:00:00.000Z'),
      outPath,
      reportPath,
      linkConfig: LINK_CONFIG,
      fetchImpl: mockFetch,
    });
    assert.equal(res.exitCode, EXIT_CODES.ZERO_ROWS);
    assert.equal(res.report.sources[0].status, SOURCE_STATUS.JS_ONLY);
    assert.equal(res.overwroteSchedule, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('runJob: ca bien bao ve roi qua nua (Muc 2) giu nguyen ban tot cu khi co nguon loi', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jayt-m1-drop-'));
  const outPath = path.join(tmpDir, 'schedule.json');
  const reportPath = path.join(tmpDir, 'report.json');
  const nowMs = Date.parse('2026-12-09T12:00:00.000Z');

  const previousItems = Array.from({ length: 6 }, (_, i) => ({
    id: `prev-${i + 1}`,
    expires_at: '2026-12-09T20:00:00.000Z',
  }));
  await fs.writeFile(outPath, JSON.stringify({ count: 6, liveSchedule: previousItems }), 'utf8');

  const config = {
    limits: { minPreviousForDropGuard: 4, maxDropRatioOnSourceError: 0.5 },
    officialRegistry: OFFICIAL_REGISTRY,
    sources: [
      { id: 'laz-ok', platform: 'lazada', parser: 'public-json-feed', url: 'https://example.com/laz.json', trustOfficialDeclared: true },
      { id: 'tt-403', platform: 'tiktok', parser: 'tiktok-public-html', url: 'https://www.tiktok.com/live' },
    ],
  };

  const mockFetch = async (url) => {
    if (url.includes('laz.json')) {
      return {
        status: 200,
        url,
        headers: new Headers(),
        text: async () =>
          JSON.stringify([
            {
              platform: 'lazada',
              session_id: 'new-1',
              brand: 'Apple Flagship Store',
              starts_at: '2026-12-09T20:00:00+07:00',
              url: 'https://www.lazada.vn/shop/apple-flagship-store',
              official_store: true,
            },
            {
              platform: 'lazada',
              session_id: 'new-2',
              brand: 'Lock&Lock Official',
              starts_at: '2026-12-09T21:00:00+07:00',
              url: 'https://www.lazada.vn/shop/locknlock',
              official_store: true,
            },
          ]),
      };
    }
    return { status: 403, url, headers: new Headers(), text: async () => 'Blocked' };
  };

  try {
    const res = await runJob({
      config,
      now: nowMs,
      outPath,
      reportPath,
      linkConfig: LINK_CONFIG,
      fetchImpl: mockFetch,
    });
    assert.equal(res.exitCode, EXIT_CODES.DEGRADED_DROP);
    assert.equal(res.overwroteSchedule, false);
    const preserved = JSON.parse(await fs.readFile(outPath, 'utf8'));
    assert.equal(preserved.liveSchedule.length, 6);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('runJob: che do --probe-only khong ghi de schedule va bao ket qua trung thuc', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jayt-m1-probe-'));
  const outPath = path.join(tmpDir, 'schedule.json');
  const probeOutPath = path.join(tmpDir, 'probe.json');
  const nowMs = Date.parse('2026-12-09T12:00:00.000Z');

  const config = {
    officialRegistry: OFFICIAL_REGISTRY,
    sources: [
      { id: 'laz-feed', platform: 'lazada', parser: 'public-json-feed', url: 'https://example.com/laz.json', trustOfficialDeclared: true },
    ],
  };

  const mockFetch = async (url) => ({
    status: 200,
    url,
    headers: new Headers(),
    text: async () =>
      JSON.stringify([
        {
          platform: 'lazada',
          session_id: 'probe-1',
          brand: 'Apple Flagship Store',
          starts_at: '2026-12-09T20:00:00+07:00',
          url: 'https://www.lazada.vn/shop/apple-flagship-store',
          official_store: true,
        },
      ]),
  });

  try {
    // Trong probe-only, chưa cần cấu hình link JayT vẫn đo được số phiên nguồn trả về nhưng KHÔNG ghi tệp schedule
    const res = await runJob({
      config,
      probeOnly: true,
      now: nowMs,
      outPath,
      probeOutPath,
      linkConfig: {},
      fetchImpl: mockFetch,
    });
    assert.equal(res.exitCode, EXIT_CODES.OK);
    assert.equal(res.overwroteSchedule, false);
    assert.equal(res.report.mode, 'probe');
    assert.equal(res.report.summary.sessions_kept, 1);

    await assert.rejects(() => fs.access(outPath));
    const probeReport = JSON.parse(await fs.readFile(probeOutPath, 'utf8'));
    assert.equal(probeReport.summary.sessions_kept, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
