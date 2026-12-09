import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  SOURCE_REGISTRY,
  discoverLocalDanangDeals,
  harvestSources,
  isPublicTelegramChannelUrl,
  parseLocalDanangDealsJson,
  parsePasgoDanangHtml,
  parseTelegramShopeeFoodHtml,
} from '../scripts/lib/san-an-uong/sources-f1-f3.mjs';
import {
  parseLazMallHtml,
  parseRenderedJsonResponses,
  parseTikTokPublicHtml,
} from '../scripts/lib/live-source-parsers.mjs';
import { formatProbeMarkdown, probeF2AndM1 } from '../scripts/san-probe-f2-m1.mjs';

function makeResponse(status, body) {
  return {
    status,
    async text() {
      return body;
    },
  };
}

test('SOURCE_REGISTRY: bỏ GrabFood, đặt F1 tệp địa phương, F2 7 chuỗi Đà Nẵng và F3 Telegram', () => {
  const byId = new Map(SOURCE_REGISTRY.map((s) => [s.id, s]));

  assert.equal(byId.get('grabfood')?.status, 'blocked_github');
  assert.equal(byId.get('grabfood')?.url, null);

  assert.equal(byId.get('danang_local_deals')?.machine, 'F1');
  assert.equal(byId.get('danang_local_deals')?.status, 'active');
  assert.equal(byId.get('danang_local_deals')?.kind, 'local_file');

  for (const chainId of ['pizzahut', 'dominos', 'kfc', 'lotteria', 'phuc_long', 'jollibee']) {
    assert.equal(byId.get(chainId)?.machine, 'F2', `${chainId} phải thuộc F2`);
    assert.equal(byId.get(chainId)?.status, 'active', `${chainId} phải ở trạng thái active`);
    assert.ok(Array.isArray(byId.get(chainId)?.candidateUrls) && byId.get(chainId).candidateUrls.length >= 2);
  }
  assert.equal(byId.get('highlands')?.machine, 'F2');
  assert.equal(byId.get('highlands')?.status, 'blocked_403');

  assert.equal(byId.get('telegram_shopeefood')?.machine, 'F3');
  assert.equal(byId.get('telegram_shopeefood')?.urlEnv, 'SAN_TELEGRAM_F3_URLS');
  assert.equal(byId.get('telegram_shopeefood')?.fallbackUrlEnv, 'SAN_TELEGRAM_SHOPEEFOOD_URL');
});

test('F1: tự dò tệp ưu đãi Đà Nẵng trong data/ và state/, đọc đúng 3 kèo Highlands và bỏ qua tệp không liên quan', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'san-f1-test-'));
  try {
    await fs.mkdir(path.join(tmpDir, 'data'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'state'), { recursive: true });

    await fs.writeFile(
      path.join(tmpDir, 'data', 'danang-highlands.json'),
      JSON.stringify({
        deals: [
          {
            brand: 'Highlands Coffee',
            title: 'Mua 1 tặng 1 Freeze Trà Xanh tại Đà Nẵng',
            description: 'Áp dụng khung giờ chiều tại quán Highlands Hải Châu',
            voucherCode: 'HLFREEZE1',
            url: 'https://zalo.me/highlandscoffee',
            district: 'Hải Châu',
          },
          {
            brand: 'Highlands Coffee',
            title: 'Giảm 30k đơn từ 99k Phin Sữa Đá',
            description: 'Ưu đãi thành viên Zalo OA Highlands Đà Nẵng',
            voucherCode: 'HL30K',
            url: 'https://zalo.me/highlandscoffee',
          },
          {
            brand: 'Highlands Coffee',
            title: 'Combo 2 ly Trà Sen Vàng giá 79k',
            description: 'Áp dụng tại cửa hàng Đà Nẵng',
            dealPrice: 79000,
            originalPrice: 110000,
          },
          {
            brand: 'Highlands Coffee',
            title: 'Kèo cũ đã hết hạn',
            status: 'expired',
          },
        ],
      }),
      'utf8'
    );

    await fs.writeFile(
      path.join(tmpDir, 'state', 'live-schedule.json'),
      JSON.stringify({
        sessions: [
          {
            platform: 'shopee',
            title: 'Phiên live điện tử giảm 50%',
            room_url: 'https://live.shopee.vn/share?from=live&session=1',
          },
        ],
      }),
      'utf8'
    );

    await fs.writeFile(
      path.join(tmpDir, 'data', 'shopee-tech.json'),
      JSON.stringify({
        items: [
          {
            platform: 'shopee',
            title: 'Tai nghe không dây giảm 20%',
            description: 'Hàng điện tử chính hãng',
          },
        ],
      }),
      'utf8'
    );

    const discovered = await discoverLocalDanangDeals({
      dataRoot: tmpDir,
      now: new Date('2026-12-09T09:00:00+07:00'),
    });

    assert.equal(discovered.status, 'ok');
    assert.equal(discovered.deals.length, 3);
    assert.deepEqual(discovered.matchedFiles, ['data/danang-highlands.json']);
    assert.equal(discovered.deals[0].machine, 'F1');
    assert.equal(discovered.deals[0].sourceId, 'danang_local_deals');
    assert.equal(discovered.deals[0].itemKind, 'drink');
    assert.equal(discovered.deals[0].locationScope, 'danang');
    assert.equal(discovered.deals[2].dealPrice, 79000);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('F1: xử lý an toàn khi dữ liệu null/undefined/rỗng hoặc tệp chỉ định bị thiếu', async () => {
  assert.deepEqual(parseLocalDanangDealsJson(null), []);
  assert.deepEqual(parseLocalDanangDealsJson(undefined), []);
  assert.deepEqual(parseLocalDanangDealsJson(''), []);
  assert.deepEqual(parseLocalDanangDealsJson('{bad json'), []);

  const missing = await discoverLocalDanangDeals({
    dataRoot: os.tmpdir(),
    explicitFiles: 'khong-ton-tai-xyz-999.json',
  });
  assert.equal(missing.status, 'local_file_error');
  assert.equal(missing.deals.length, 0);
  assert.ok(missing.errors.length === 1);
});

test('F2 và GrabFood: thử URL kế khi gặp 404, dừng ngay khi 403/captcha và không gọi GrabFood', async () => {
  const calledUrls = [];
  const fetchImpl = async (url) => {
    calledUrls.push(url);
    if (url === 'https://pizzahut.vn/order/deals') {
      return makeResponse(404, 'Not Found');
    }
    if (url === 'https://pizzahut.vn/promotions') {
      return makeResponse(
        200,
        '<html><body><article><h2>Mua 1 tặng 1 Pizza Hải Sản thứ Ba</h2><a href="/deal-1">Chi tiết giảm 50%</a></article></body></html>'
      );
    }
    if (url === 'https://dominos.vn/voucher') {
      return makeResponse(403, 'Access Denied');
    }
    if (url === 'https://kfcvietnam.com.vn/menu/hot-deal') {
      return makeResponse(
        200,
        '<html><body><script id="__NEXT_DATA__" type="application/json">{"props":{"deals":[{"promoTitle":"Combo Gà Rán 79k","promoDescription":"Giảm 30% combo trưa KFC","dealPrice":79000,"url":"/hot-deal/79k"}]}}</script></body></html>'
      );
    }
    return makeResponse(200, '<html><body></body></html>');
  };

  const subset = SOURCE_REGISTRY.filter((s) =>
    ['grabfood', 'pizzahut', 'dominos', 'kfc'].includes(s.id)
  );
  const res = await harvestSources({
    sources: subset,
    fetchImpl,
    render: false,
    now: new Date('2026-12-09T10:00:00+07:00'),
  });

  assert.equal(calledUrls.some((u) => u.includes('grab.com')), false);
  assert.equal(calledUrls.includes('https://dominos.vn/promotions'), false);

  const reportById = new Map(res.sourceReports.map((r) => [r.id, r]));
  assert.equal(reportById.get('grabfood')?.status, 'skipped_known_issue');
  assert.equal(reportById.get('grabfood')?.knownIssue, 'blocked_github');

  assert.equal(reportById.get('pizzahut')?.status, 'ok');
  assert.equal(reportById.get('pizzahut')?.rawCount, 1);
  assert.equal(reportById.get('pizzahut')?.triedUrls.length, 2);
  assert.equal(reportById.get('pizzahut')?.triedUrls[0].httpCode, 404);
  assert.equal(reportById.get('pizzahut')?.triedUrls[1].httpCode, 200);

  assert.equal(reportById.get('dominos')?.status, 'blocked_403');
  assert.equal(reportById.get('dominos')?.triedUrls.length, 1);

  assert.equal(reportById.get('kfc')?.status, 'ok');
  assert.equal(reportById.get('kfc')?.rawCount, 1);
});

test('F3: xác thực URL công khai t.me/s/, đọc nhiều kênh, và tăng cường tách thẻ Pasgo', async () => {
  assert.equal(isPublicTelegramChannelUrl('https://t.me/s/san_an_uong_dn'), true);
  assert.equal(isPublicTelegramChannelUrl('https://t.me/+privateInvite'), false);
  assert.equal(isPublicTelegramChannelUrl('https://t.me/khong_co_s'), false);

  const tgHtml = `
    <div class="tgme_widget_message_wrap">
      <div class="tgme_widget_message_text">Phúc Long giảm 30% trà sữa hôm nay<br/><a href="https://phuclong.com.vn/khuyen-mai">Xem ưu đãi</a></div>
      <a class="tgme_widget_message_date" href="https://t.me/kenh_test/101">10:00</a>
    </div>
  `;
  const parsedTg = parseTelegramShopeeFoodHtml(tgHtml, {
    sourceUrl: 'https://t.me/s/kenh_test',
    now: new Date('2026-12-09T10:00:00+07:00'),
  });
  assert.equal(parsedTg.length, 1);
  assert.equal(parsedTg[0].machine, 'F3');
  assert.equal(parsedTg[0].brand, 'Phúc Long');
  assert.equal(parsedTg[0].itemKind, 'drink');

  const tgSource = SOURCE_REGISTRY.find((s) => s.id === 'telegram_shopeefood');
  const invalidRun = await harvestSources({
    sources: [tgSource],
    env: { SAN_TELEGRAM_F3_URLS: 'https://t.me/+privateInvite' },
    fetchImpl: async () => {
      throw new Error('Không được gọi mạng với URL riêng tư');
    },
    render: false,
  });
  assert.equal(invalidRun.sourceReports[0].status, 'invalid_telegram_url');

  const pasgoHtml = `
    <html><body>
      <a href="/nha-hang/lau-nuong-hai-chau-da-nang">Lẩu Nướng Hải Châu Đà Nẵng - Giảm 20% buffet tối</a>
    </body></html>
  `;
  const pasgoDeals = parsePasgoDanangHtml(pasgoHtml, {
    sourceUrl: 'https://pasgo.vn/da-nang/nha-hang',
  });
  assert.equal(pasgoDeals.length, 1);
  assert.equal(pasgoDeals[0].locationScope, 'danang');
});

test('M1 live-source-parsers: đọc URL thiếu giao thức //, JSONP LazLive, liveRoomUserInfo và display_id TikTok', () => {
  const lazHtml = `
    <html><body><script>
      window.__INITIAL_STATE__ = {"items":[{"liveId":"lz-101","shopName":"L'Oreal LazMall","title":"Mega Sale 12.12","startTime":1765278000,"jumpUrl":"//www.lazada.vn/lazlive/room/101","isLazMall":true,"liveStatus":1}]};
    </script></body></html>
  `;
  const lazParsed = parseLazMallHtml(lazHtml, { id: 'lazmall-public-web', officialScope: true });
  assert.equal(lazParsed.candidates.length, 1);
  assert.equal(lazParsed.candidates[0].roomUrl, 'https://www.lazada.vn/lazlive/room/101');
  assert.equal(lazParsed.candidates[0].liveVerified, true);

  const lazJsonp = parseRenderedJsonResponses(
    [
      {
        data: 'mtopjsonp1({"data":{"list":[{"roomId":"lz-202","brandName":"Unilever Official","title":"Deal 0đ khung 20h","liveStartTime":1765281600,"h5Url":"//pages.lazada.vn/wow/gcp/vn/lazlive/room202"}]}})',
      },
    ],
    { id: 'lazada-lazlive-public', platform: 'lazada', parser: 'lazmall-html' }
  );
  assert.equal(lazJsonp.candidates.length, 1);
  assert.equal(lazJsonp.candidates[0].roomUrl, 'https://pages.lazada.vn/wow/gcp/vn/lazlive/room202');

  const tiktokHtml = `
    <html><body>
      <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">
        {"__DEFAULT_SCOPE__":{"webapp.live-detail":{"liveRoomUserInfo":{"user":{"id":"u1","uniqueId":"lorealparis_vn","nickname":"L'Oreal Paris VN","roomId":"744001122"},"liveRoom":{"title":"Siêu hội 12.12 chính hãng","status":2,"startTime":1765278000,"liveRoomStats":{"userCount":920}}}}}}
      </script>
    </body></html>
  `;
  const ttParsed = parseTikTokPublicHtml(tiktokHtml, { id: 'tiktok-live-public' });
  assert.equal(ttParsed.candidates.length, 1);
  assert.equal(ttParsed.candidates[0].roomUrl, 'https://www.tiktok.com/@lorealparis_vn/live');
  assert.equal(ttParsed.candidates[0].title, 'Siêu hội 12.12 chính hãng');
  assert.equal(ttParsed.candidates[0].viewerCount, 920);
  assert.equal(ttParsed.candidates[0].liveVerified, true);

  const ttXhr = parseRenderedJsonResponses(
    [
      {
        data: {
          data: [
            {
              id_str: '744998877',
              title: 'Live chính hãng 20h',
              status: 2,
              create_time: 1765281600,
              user_count: 410,
              owner: { display_id: 'unilever_vn', nickname: 'Unilever VN', sec_uid: 'sec1' },
            },
          ],
        },
      },
    ],
    { id: 'tiktok-live-public', platform: 'tiktok', parser: 'tiktok-public-html' }
  );
  assert.equal(ttXhr.candidates.length, 1);
  assert.equal(ttXhr.candidates[0].roomUrl, 'https://www.tiktok.com/@unilever_vn/live');
  assert.equal(ttXhr.candidates[0].viewerCount, 410);

  assert.deepEqual(parseLazMallHtml(null).candidates, []);
  assert.deepEqual(parseTikTokPublicHtml(undefined).candidates, []);
  assert.deepEqual(parseRenderedJsonResponses([]).candidates, []);
});

test('probeF2AndM1 và cấu hình M1: báo cáo trung thực giữ Shopee nguồn chính khi LazLive/TikTok rỗng', async () => {
  const cfgRaw = await fs.readFile(path.resolve('config/san-live-sources-m1.json'), 'utf8');
  const cfg = JSON.parse(cfgRaw);
  assert.equal(cfg.primarySource, 'shopee-live-api');

  const report = await probeF2AndM1({
    render: false,
    sources: SOURCE_REGISTRY.filter((s) => ['danang_local_deals', 'grabfood', 'pizzahut'].includes(s.id)),
    localFiles: [
      {
        path: 'data/highlands.json',
        data: [
          { brand: 'Highlands Coffee', title: 'Mua 1 tặng 1 Phin Sữa Đá Đà Nẵng', voucherCode: 'HL1' },
        ],
      },
    ],
    m1Config: {
      primarySource: 'shopee-live-api',
      m1ProbeCandidates: [
        {
          id: 'probe-lazlive',
          name: 'LazLive',
          platform: 'lazada',
          parser: 'lazmall-html',
          url: 'https://pages.lazada.vn/wow/gcp/vn/lazlive/index',
        },
        {
          id: 'probe-tiktok',
          name: 'TikTok Live',
          platform: 'tiktok',
          parser: 'tiktok-public-html',
          url: 'https://www.tiktok.com/live',
        },
      ],
    },
    fetchImpl: async (url) => {
      if (url.includes('pizzahut')) return makeResponse(404, 'Not found');
      if (url.includes('tiktok')) return makeResponse(403, 'Access Denied');
      return makeResponse(200, '<html><body></body></html>');
    },
    now: new Date('2026-12-09T11:00:00+07:00'),
  });

  assert.equal(report.sanAnUong.totalRawDeals, 1);
  assert.equal(report.m1Live.primarySource, 'shopee-live-api');
  assert.equal(report.m1Live.nonShopeeLiveTotal, 0);
  assert.ok(report.m1Live.decision.includes('Shopee Live API'));
  assert.equal(report.m1Live.decision.includes('!'), false);
  assert.equal(/hoa\s+hồng/i.test(report.m1Live.decision), false);

  const md = formatProbeMarkdown(report);
  assert.ok(md.includes('Săn ăn uống'));
  assert.ok(md.includes('Shopee Live API'));
  assert.equal(md.includes('!'), false);
});
