import test, { after } from 'node:test';
import assert from 'node:assert/strict';

import * as linkGuardModule from '../lib/kiem-link-chet-truoc-go.mjs';
import {
  STATUS,
  ACTION,
  MAX_TIMEOUT_MS,
  AFFILIATE_WRAPPER_DOMAINS,
  DEFAULT_ALLOWED_DOMAINS,
  clampTimeoutMs,
  isAffiliateWrapperHost,
  isAllowedDestinationHost,
  extractVisibleText,
  probeDestinationUrl,
  guardBeforeAffiliateWrap,
  filterRecordsStatic,
  probeBatchBeforeWrap,
} from '../lib/kiem-link-chet-truoc-go.mjs';

const originalGlobalFetch = globalThis.fetch;
let unexpectedGlobalFetchCalls = 0;
let allowGlobalFetchSelfTest = false;

globalThis.fetch = async (url) => {
  if (!allowGlobalFetchSelfTest) {
    unexpectedGlobalFetchCalls += 1;
  }
  throw new Error(`Cam goi mang that trong test: globalThis.fetch bi goi voi ${String(url)}`);
};

after(() => {
  globalThis.fetch = originalGlobalFetch;
  assert.equal(unexpectedGlobalFetchCalls, 0);
});

function makeResponse(status, { headers = {}, body = '' } = {}) {
  return {
    status,
    headers: new Headers(headers),
    async text() {
      return body;
    },
  };
}

const WRAPPER_HOST_CASES = [
  { host: 's.shopee.vn', url: 'https://s.shopee.vn/9f3abcXYZ' },
  { host: 'shp.ee', url: 'https://shp.ee/abcd123' },
  { host: 'vn.shp.ee', url: 'https://vn.shp.ee/xy12345' },
  { host: 'shope.ee', url: 'https://shope.ee/mn67890' },
  { host: 's.lazada.vn', url: 'https://s.lazada.vn/s.12345' },
  { host: 'c.lazada.vn', url: 'https://c.lazada.vn/t/c.0abc' },
  { host: 'vt.tiktok.com', url: 'https://vt.tiktok.com/ZS2abcd/' },
  { host: 'vm.tiktok.com', url: 'https://vm.tiktok.com/ZM8abcd/' },
  { host: 'ti.ki', url: 'https://ti.ki/abc123' },
  { host: 'isclix.com', url: 'https://isclix.com/deep_link/123' },
  { host: 'go.isclix.com', url: 'https://go.isclix.com/deep_link/123?url=https://shopee.vn' },
  { host: 'sub.isclix.com', url: 'https://sub.isclix.com/track/456' },
  { host: 'accesstrade.vn', url: 'https://accesstrade.vn/campaign/123' },
  { host: 'click.accesstrade.vn', url: 'https://click.accesstrade.vn/redirect/123' },
  { host: 'fast.accesstrade.vn', url: 'https://fast.accesstrade.vn/c/123' },
  { host: 'pub.accesstrade.vn', url: 'https://pub.accesstrade.vn/link/123' },
  { host: 'go.accesstrade.vn', url: 'https://go.accesstrade.vn/r/123' },
  { host: 'accesstrade.com', url: 'https://accesstrade.com/r/123' },
  { host: 'tracking.accesstrade.co.id', url: 'https://tracking.accesstrade.co.id/r/123' },
  { host: 'shorten.asia', url: 'https://shorten.asia/abc123' },
  { host: 'atlink.vn', url: 'https://atlink.vn/abc123' },
];

test('0. Khoa globalThis.fetch nem loi ngay neu co ro ri goi mang', async () => {
  allowGlobalFetchSelfTest = true;
  try {
    await assert.rejects(
      () => globalThis.fetch('https://shopee.vn/khong-duoc-goi'),
      /Cam goi mang that trong test/
    );
  } finally {
    allowGlobalFetchSelfTest = false;
  }
  assert.equal(unexpectedGlobalFetchCalls, 0);
});

test('1. AFFILIATE_WRAPPER_DOMAINS gom du link rut gon da boc va moi host AccessTrade; 0 luot goi mang cho tung host', async (t) => {
  const requiredExplicitHosts = [
    's.shopee.vn',
    'shp.ee',
    'vn.shp.ee',
    's.lazada.vn',
    'c.lazada.vn',
    'vt.tiktok.com',
    'vm.tiktok.com',
    'isclix.com',
    'go.isclix.com',
    'accesstrade.vn',
    'click.accesstrade.vn',
    'fast.accesstrade.vn',
    'accesstrade.com',
  ];

  for (const host of requiredExplicitHosts) {
    assert.ok(
      AFFILIATE_WRAPPER_DOMAINS.includes(host),
      `AFFILIATE_WRAPPER_DOMAINS phai chua ${host}`
    );
    assert.ok(
      !DEFAULT_ALLOWED_DOMAINS.includes(host),
      `DEFAULT_ALLOWED_DOMAINS khong duoc chua ${host}`
    );
  }

  for (const item of WRAPPER_HOST_CASES) {
    await t.test(`Khong goi mang voi host ${item.host}`, async () => {
      assert.equal(isAffiliateWrapperHost(item.host), true);
      assert.equal(isAllowedDestinationHost(item.host), false);
      assert.equal(isAllowedDestinationHost(item.host, [item.host]), false);

      // Goi khong truyen fetchImpl: neu lot xuong globalThis.fetch se nem loi ngay
      const probeDefault = await probeDestinationUrl(item.url);
      assert.equal(probeDefault.status, STATUS.SKIPPED_AFFILIATE_WRAPPER);
      assert.equal(probeDefault.reason, 'ALREADY_AFFILIATE_WRAPPER');
      assert.equal(probeDefault.isDead, false);
      assert.equal(probeDefault.isAffiliateWrapper, true);
      assert.equal(probeDefault.networkCalls, 0);

      // Ke ca khi nguoi goi ep allowedDomains chua chinh host nay, van cam goi mang
      const probeForcedAllowed = await probeDestinationUrl(item.url, {
        allowedDomains: [item.host],
      });
      assert.equal(probeForcedAllowed.status, STATUS.SKIPPED_AFFILIATE_WRAPPER);
      assert.equal(probeForcedAllowed.networkCalls, 0);

      const guard = guardBeforeAffiliateWrap({ url: item.url }, probeDefault);
      assert.equal(guard.action, ACTION.KEEP_ALREADY_WRAPPED);
      assert.equal(guard.keepItem, true);
      assert.equal(guard.allowWrap, false);
      assert.equal(guard.isDead, false);
      assert.equal(guard.isAffiliateWrapper, true);
      assert.equal('safeFallbackUrl' in guard, false);
    });
  }

  assert.equal(unexpectedGlobalFetchCalls, 0);
});

test('2. Redirect tro sang link rut gon da boc hoac host AccessTrade -> dung ngay, 0 luot goi host boc', async (t) => {
  const redirectTargets = [
    'https://s.shopee.vn/abc123',
    'https://vn.shp.ee/xyz999',
    'https://c.lazada.vn/t/c.123',
    'https://vm.tiktok.com/ZM9abc/',
    'https://go.isclix.com/deep_link/123?url=https://shopee.vn',
    'https://click.accesstrade.vn/redirect/999',
  ];

  for (const targetUrl of redirectTargets) {
    await t.test(`Dung truoc redirect toi ${targetUrl}`, async () => {
      const calledUrls = [];
      const fetchImpl = async (url) => {
        calledUrls.push(url);
        return makeResponse(302, { headers: { location: targetUrl } });
      };

      const record = { url: 'https://shopee.vn/san-pham-hop-le-i.1.2' };
      const probe = await probeDestinationUrl(record.url, { fetchImpl });

      assert.equal(calledUrls.length, 1);
      assert.equal(calledUrls[0], 'https://shopee.vn/san-pham-hop-le-i.1.2');
      assert.equal(probe.networkCalls, 1);
      assert.equal(probe.status, STATUS.SKIPPED_AFFILIATE_WRAPPER);
      assert.equal(probe.reason, 'REDIRECT_TO_AFFILIATE_WRAPPER');
      assert.equal(probe.isDead, false);
      assert.equal(probe.isAffiliateWrapper, true);

      const guard = guardBeforeAffiliateWrap(record, probe);
      assert.equal(guard.action, ACTION.KEEP_ALREADY_WRAPPED);
      assert.equal(guard.allowWrap, false);
      assert.equal(guard.isDead, false);
      assert.equal('safeFallbackUrl' in guard, false);
    });
  }
});

test('3. URL hop le (HEAD 200) -> ALIVE, KEEP_AND_WRAP va dung UA trinh duyet pho thong', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({
      url,
      method: init.method,
      redirect: init.redirect,
      userAgent: init.headers?.['user-agent'],
    });
    return makeResponse(200);
  };

  const record = {
    id: 'deal-1',
    san: 'shopee',
    url: 'https://shopee.vn/tai-nghe-bluetooth-i.123.456',
  };

  const probe = await probeDestinationUrl(record.url, { fetchImpl, timeoutMs: 2000 });
  assert.equal(probe.status, STATUS.ALIVE);
  assert.equal(probe.ok, true);
  assert.equal(probe.isDead, false);
  assert.equal(probe.methodUsed, 'HEAD');
  assert.equal(probe.networkCalls, 1);
  assert.equal(calls[0].redirect, 'manual');
  assert.ok(calls[0].userAgent.includes('Mozilla/5.0'));
  assert.ok(!calls[0].userAgent.includes('JayTLinkChecker'));

  const guard = guardBeforeAffiliateWrap(record, probe);
  assert.equal(guard.action, ACTION.KEEP_AND_WRAP);
  assert.equal(guard.keepItem, true);
  assert.equal(guard.allowWrap, true);
  assert.equal(guard.reason, STATUS.ALIVE);
  assert.equal('safeFallbackUrl' in guard, false);
});

test('4. Khong con safeFallbackUrl; HTTP 404 va 410 -> DEAD_LINK va loai han mon (DROP_ITEM)', async () => {
  assert.equal('buildSafeFallbackUrl' in linkGuardModule, false);
  assert.equal('DEFAULT_FALLBACK_BASE_URL' in linkGuardModule, false);

  const probe404 = await probeDestinationUrl('https://tiki.vn/sach-khong-ton-tai-p999999.html', {
    fetchImpl: async () => makeResponse(404),
  });
  assert.equal(probe404.status, STATUS.DEAD_LINK);
  assert.equal(probe404.isDead, true);
  assert.equal(probe404.httpStatus, 404);
  assert.equal(probe404.reason, 'HTTP_404_NOT_FOUND');

  const guard404 = guardBeforeAffiliateWrap(
    { id: 'deal-404', url: 'https://tiki.vn/sach-khong-ton-tai-p999999.html' },
    probe404
  );
  assert.equal(guard404.action, ACTION.DROP_ITEM);
  assert.equal(guard404.keepItem, false);
  assert.equal(guard404.allowWrap, false);
  assert.equal(guard404.isDead, true);
  assert.equal(guard404.reason, STATUS.DEAD_LINK);
  assert.equal('safeFallbackUrl' in guard404, false);

  const probe410 = await probeDestinationUrl(
    'https://www.lazada.vn/products/mon-da-xoa-i111.html',
    { fetchImpl: async () => makeResponse(410) }
  );
  assert.equal(probe410.status, STATUS.DEAD_LINK);
  assert.equal(probe410.isDead, true);
  assert.equal(probe410.httpStatus, 410);
  assert.equal(probe410.reason, 'HTTP_410_GONE');

  const guard410 = guardBeforeAffiliateWrap(
    { id: 'deal-410', url: 'https://www.lazada.vn/products/mon-da-xoa-i111.html' },
    probe410
  );
  assert.equal(guard410.action, ACTION.DROP_ITEM);
  assert.equal(guard410.keepItem, false);
  assert.equal(guard410.allowWrap, false);
  assert.equal('safeFallbackUrl' in guard410, false);
});

test('5. HEAD 405 roi ve GET Range nhe: trang song -> ALIVE, soft-404 hien thi that -> DEAD_LINK (DROP_ITEM)', async () => {
  const calls = [];
  const fetchLive = async (url, init) => {
    calls.push({ url, method: init.method, range: init.headers?.Range });
    if (init.method === 'HEAD') return makeResponse(405);
    return makeResponse(200, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: '<html><head><title>Binh giu nhiet</title></head><body><h1>Con hang</h1></body></html>',
    });
  };

  const probeLive = await probeDestinationUrl('https://tiki.vn/binh-giu-nhiet-p12345.html', {
    fetchImpl: fetchLive,
  });
  assert.equal(probeLive.status, STATUS.ALIVE);
  assert.equal(probeLive.methodUsed, 'GET');
  assert.equal(probeLive.networkCalls, 2);
  assert.equal(calls[0].method, 'HEAD');
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].range, 'bytes=0-8191');

  const probeSoft404 = await probeDestinationUrl('https://shopee.vn/mon-bi-xoa-i.1.2', {
    fetchImpl: async (_url, init) => {
      if (init.method === 'HEAD') return makeResponse(405);
      return makeResponse(200, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: '<html><body><div>Sản phẩm không tồn tại hoặc đã bị xóa</div></body></html>',
      });
    },
  });
  assert.equal(probeSoft404.status, STATUS.DEAD_LINK);
  assert.equal(probeSoft404.isDead, true);
  assert.equal(probeSoft404.reason, 'SOFT_404_PRODUCT_NOT_FOUND');

  const guardSoft404 = guardBeforeAffiliateWrap(
    { url: 'https://shopee.vn/mon-bi-xoa-i.1.2' },
    probeSoft404
  );
  assert.equal(guardSoft404.action, ACTION.DROP_ITEM);
  assert.equal(guardSoft404.keepItem, false);
  assert.equal(guardSoft404.allowWrap, false);
  assert.equal('safeFallbackUrl' in guardSoft404, false);
});

test('6. Loc bo <script>/<style> (ke ca the bi cat ngang) truoc khi khop soft-404 -> khong xoa nham trang con hang', async () => {
  const htmlWithScript404 = [
    '<html><head><title>Tai nghe Bluetooth chinh hang</title>',
    '<style>.page-not-found { display: none; } /* 404 not found */</style>',
    '<script>window.__I18N__ = { err: "Sản phẩm không tồn tại", e404: "404 Not Found" };</script>',
    '</head><body><h1>Tai nghe Bluetooth dang ban</h1></body></html>',
  ].join('');

  assert.equal(
    extractVisibleText(htmlWithScript404),
    'Tai nghe Bluetooth chinh hang Tai nghe Bluetooth dang ban'
  );

  const probe1 = await probeDestinationUrl('https://shopee.vn/tai-nghe-con-hang-i.1.2', {
    fetchImpl: async (_url, init) => {
      if (init.method === 'HEAD') return makeResponse(405);
      return makeResponse(200, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: htmlWithScript404,
      });
    },
  });
  assert.equal(probe1.status, STATUS.ALIVE);
  assert.equal(probe1.isDead, false);

  const truncatedScriptHtml =
    '<html><head><title>Ao thun</title><script>window.__i18n={"msg":"page not found","vi":"Sản phẩm đã bị xóa"';
  const probe2 = await probeDestinationUrl('https://www.lazada.vn/products/ao-thun-i9.html', {
    fetchImpl: async (_url, init) => {
      if (init.method === 'HEAD') return makeResponse(501);
      return makeResponse(200, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: truncatedScriptHtml,
      });
    },
  });
  assert.equal(probe2.status, STATUS.ALIVE);
  assert.equal(probe2.isDead, false);
});

test('7. UNKNOWN_BOT_BLOCK (403, 429, 401, redirect chong may/dang nhap, HTML Cloudflare) luon giu mon, khong xoa oan', async (t) => {
  const cases = [
    {
      name: 'HTTP 403',
      url: 'https://shopee.vn/ao-khoac-gio-i.55.66',
      fetchImpl: async () => makeResponse(403),
      expectedReason: 'HTTP_403_BOT_BLOCK',
    },
    {
      name: 'HTTP 429',
      url: 'https://www.lazada.vn/products/chuot-khong-day-i222.html',
      fetchImpl: async () => makeResponse(429, { headers: { 'retry-after': '60' } }),
      expectedReason: 'HTTP_429_RATE_LIMITED',
    },
    {
      name: 'HTTP 401',
      url: 'https://shop.tiktok.com/view/product/123456',
      fetchImpl: async () => makeResponse(401),
      expectedReason: 'HTTP_401_AUTH_REQUIRED',
    },
    {
      name: 'Redirect Shopee /buyer/login',
      url: 'https://shopee.vn/ban-phim-co-i.1.9',
      fetchImpl: async () =>
        makeResponse(302, {
          headers: { location: 'https://shopee.vn/buyer/login?next=%2Fban-phim-co-i.1.9' },
        }),
      expectedReason: 'REDIRECT_TO_BOT_CHALLENGE',
    },
    {
      name: 'Redirect Lazada punish/x5secdata',
      url: 'https://www.lazada.vn/products/sac-du-phong-i333.html',
      fetchImpl: async () =>
        makeResponse(302, {
          headers: { location: 'https://www.lazada.vn/punish?x5secdata=abc123' },
        }),
      expectedReason: 'REDIRECT_TO_BOT_CHALLENGE',
    },
    {
      name: 'Redirect Cloudflare challenge host',
      url: 'https://cellphones.com.vn/dien-thoai-abc.html',
      fetchImpl: async () =>
        makeResponse(302, {
          headers: { location: 'https://challenges.cloudflare.com/turnstile' },
        }),
      expectedReason: 'REDIRECT_TO_BOT_CHALLENGE',
    },
    {
      name: 'Soft bot-block HTML Cloudflare',
      url: 'https://cellphones.com.vn/tai-nghe-xyz.html',
      fetchImpl: async (_url, init) => {
        if (init.method === 'HEAD') return makeResponse(405);
        return makeResponse(200, {
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: '<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>',
        });
      },
      expectedReason: 'SOFT_BOT_BLOCK',
    },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const probe = await probeDestinationUrl(c.url, { fetchImpl: c.fetchImpl });
      assert.equal(probe.status, STATUS.UNKNOWN_BOT_BLOCK);
      assert.equal(probe.isBotBlock, true);
      assert.equal(probe.isDead, false);
      assert.equal(probe.reason, c.expectedReason);

      const guard = guardBeforeAffiliateWrap({ url: c.url }, probe);
      assert.equal(guard.action, ACTION.KEEP_AND_WRAP);
      assert.equal(guard.keepItem, true);
      assert.equal(guard.allowWrap, true);
      assert.equal(guard.isDead, false);
      assert.equal(guard.isBotBlock, true);
      assert.equal(guard.shouldRetry, true);
      assert.equal('safeFallbackUrl' in guard, false);
    });
  }
});

test('8. HTTP 400 va redirect sang ten mien ngoai danh sach -> UPSTREAM_ERROR (giu mon, khong danh chet oan)', async () => {
  const probe400 = await probeDestinationUrl('https://shopee.vn/san-pham-waf-400-i.1.2', {
    fetchImpl: async () => makeResponse(400),
  });
  assert.equal(probe400.status, STATUS.UPSTREAM_ERROR);
  assert.equal(probe400.isDead, false);
  assert.equal(probe400.reason, 'HTTP_400');

  const guard400 = guardBeforeAffiliateWrap(
    { url: 'https://shopee.vn/san-pham-waf-400-i.1.2' },
    probe400
  );
  assert.equal(guard400.action, ACTION.KEEP_AND_WRAP);
  assert.equal(guard400.keepItem, true);
  assert.equal(guard400.allowWrap, true);
  assert.equal(guard400.isDead, false);
  assert.equal(guard400.shouldRetry, true);

  const calledUrls = [];
  const probeOffDomain = await probeDestinationUrl('https://cellphones.com.vn/sp-1.html', {
    fetchImpl: async (url) => {
      calledUrls.push(url);
      return makeResponse(302, {
        headers: { location: 'https://gate.unknown-edge-cdn.example/check' },
      });
    },
  });
  assert.equal(calledUrls.length, 1);
  assert.equal(probeOffDomain.status, STATUS.UPSTREAM_ERROR);
  assert.equal(probeOffDomain.reason, 'DISALLOWED_REDIRECT_DOMAIN');
  assert.equal(probeOffDomain.isDead, false);

  const guardOffDomain = guardBeforeAffiliateWrap(
    { url: 'https://cellphones.com.vn/sp-1.html' },
    probeOffDomain
  );
  assert.equal(guardOffDomain.action, ACTION.KEEP_AND_WRAP);
  assert.equal(guardOffDomain.keepItem, true);
  assert.equal(guardOffDomain.allowWrap, true);
  assert.equal(guardOffDomain.isDead, false);
});

test('9. Timeout / AbortError (ca pha fetch va pha doc body GET) & ep tran timeout <= 4000ms', async () => {
  assert.equal(clampTimeoutMs(15000), MAX_TIMEOUT_MS);
  assert.equal(clampTimeoutMs(4000), 4000);
  assert.equal(clampTimeoutMs(1500), 1500);

  let aborted = false;
  const probeFetchTimeout = await probeDestinationUrl('https://shopee.vn/cham-phan-hoi-i.1.9', {
    timeoutMs: 60,
    fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  assert.equal(aborted, true);
  assert.equal(probeFetchTimeout.status, STATUS.TIMEOUT);
  assert.equal(probeFetchTimeout.isDead, false);

  const guardTimeout = guardBeforeAffiliateWrap(
    { url: 'https://shopee.vn/cham-phan-hoi-i.1.9' },
    probeFetchTimeout
  );
  assert.equal(guardTimeout.action, ACTION.KEEP_AND_WRAP);
  assert.equal(guardTimeout.keepItem, true);
  assert.equal(guardTimeout.shouldRetry, true);

  let bodyCancelled = false;
  const probeBodyTimeout = await probeDestinationUrl('https://tiki.vn/body-treo-p1.html', {
    timeoutMs: 60,
    fetchImpl: async (_url, init) => {
      if (init.method === 'HEAD') return makeResponse(405);
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        body: {
          getReader() {
            return {
              read() {
                return new Promise(() => {});
              },
              async cancel() {
                bodyCancelled = true;
              },
            };
          },
          async cancel() {
            bodyCancelled = true;
          },
        },
      };
    },
  });
  assert.equal(probeBodyTimeout.status, STATUS.TIMEOUT);
  assert.equal(probeBodyTimeout.isDead, false);
  assert.equal(bodyCancelled, true);
});

test('10. Redirect loop (A -> B -> A) va TOO_MANY_REDIRECTS -> DROP_ITEM, khong safeFallbackUrl', async () => {
  const probeLoop = await probeDestinationUrl('https://shopee.vn/vong-a', {
    maxRedirects: 5,
    fetchImpl: async (url) => {
      if (url.endsWith('/vong-a')) {
        return makeResponse(302, { headers: { location: 'https://shopee.vn/vong-b' } });
      }
      return makeResponse(302, { headers: { location: 'https://shopee.vn/vong-a' } });
    },
  });
  assert.equal(probeLoop.status, STATUS.REDIRECT_LOOP);
  assert.equal(probeLoop.isDead, true);
  assert.equal(probeLoop.networkCalls, 2);

  const guardLoop = guardBeforeAffiliateWrap({ url: 'https://shopee.vn/vong-a' }, probeLoop);
  assert.equal(guardLoop.action, ACTION.DROP_ITEM);
  assert.equal(guardLoop.keepItem, false);
  assert.equal(guardLoop.allowWrap, false);
  assert.equal('safeFallbackUrl' in guardLoop, false);

  let step = 0;
  const probeTooMany = await probeDestinationUrl('https://tiki.vn/hop-0', {
    maxRedirects: 2,
    fetchImpl: async () => {
      step += 1;
      return makeResponse(302, { headers: { location: `https://tiki.vn/hop-${step}` } });
    },
  });
  assert.equal(probeTooMany.status, STATUS.TOO_MANY_REDIRECTS);
  assert.equal(probeTooMany.isDead, true);

  const guardTooMany = guardBeforeAffiliateWrap({ url: 'https://tiki.vn/hop-0' }, probeTooMany);
  assert.equal(guardTooMany.action, ACTION.DROP_ITEM);
  assert.equal(guardTooMany.keepItem, false);
  assert.equal(guardTooMany.allowWrap, false);
  assert.equal('safeFallbackUrl' in guardTooMany, false);
});

test('11. Chan tinh (0 goi mang, khong truyen fetchImpl): URL loi, /404, /captcha, het han, het hang, deadLink', async () => {
  const badUrls = [
    { url: '', expectedReason: 'EMPTY_URL' },
    { url: '   ', expectedReason: 'EMPTY_URL' },
    { url: null, expectedReason: 'EMPTY_URL' },
    { url: 'javascript:alert(1)', expectedReason: 'INVALID_PROTOCOL' },
    { url: 'ftp://shopee.vn/file', expectedReason: 'INVALID_PROTOCOL' },
    { url: 'https://evil-shopee.vn/fake', expectedReason: 'DISALLOWED_DOMAIN' },
    { url: 'https://shopee.vn/404', expectedReason: 'STATIC_ERROR_URL' },
    { url: 'https://shopee.vn/verify/captcha', expectedReason: 'STATIC_CAPTCHA_URL' },
  ];

  for (const item of badUrls) {
    const probe = await probeDestinationUrl(item.url);
    assert.equal(probe.status, STATUS.STATIC_BLOCKED);
    assert.equal(probe.reason, item.expectedReason);
    assert.equal(probe.networkCalls, 0);

    const guard = guardBeforeAffiliateWrap({ url: item.url }, probe);
    assert.equal(guard.action, ACTION.DROP_ITEM);
    assert.equal(guard.keepItem, false);
    assert.equal(guard.allowWrap, false);
    assert.equal('safeFallbackUrl' in guard, false);
  }

  const fixedNow = Date.parse('2026-12-08T08:00:00+07:00');
  const records = [
    null,
    { url: 'https://shopee.vn/sp-1', expired: true },
    { url: 'https://tiki.vn/sp-2', expiresAt: '2026-12-07T23:59:59+07:00' },
    { url: 'https://www.lazada.vn/products/sp-3.html', outOfStock: true },
    { url: 'https://shop.tiktok.com/view/product/123', deadLink: true },
    { url: 'https://s.shopee.vn/da-het-han', expired: true },
    { url: 'https://s.shopee.vn/con-han', expiresAt: '2026-12-12T23:59:59+07:00' },
    { url: 'https://shopee.vn/sp-con-song', expiresAt: '2026-12-12T23:59:59+07:00' },
  ];

  const { toProbe, keepAlreadyWrapped, dropped, summary } = filterRecordsStatic(records, {
    now: fixedNow,
  });
  assert.equal(summary.total, 8);
  assert.equal(summary.toProbe, 1);
  assert.equal(summary.keepAlreadyWrapped, 1);
  assert.equal(summary.dropped, 6);
  assert.equal(toProbe[0].record.url, 'https://shopee.vn/sp-con-song');
  assert.equal(keepAlreadyWrapped[0].record.url, 'https://s.shopee.vn/con-han');
  assert.equal(keepAlreadyWrapped[0].guard.allowWrap, false);
  assert.equal(dropped[5].guard.reason, 'FLAGGED_EXPIRED');
  assert.equal(unexpectedGlobalFetchCalls, 0);
});

test('12. probeBatchBeforeWrap gop trung URL, chiu null/mang rong, loai han DEAD_LINK va giu UNKNOWN_BOT_BLOCK', async () => {
  const emptyNull = await probeBatchBeforeWrap(null);
  assert.equal(emptyNull.summary.total, 0);
  assert.equal(emptyNull.kept.length, 0);
  assert.equal(emptyNull.dropped.length, 0);

  const emptyArr = await probeBatchBeforeWrap([]);
  assert.equal(emptyArr.summary.total, 0);

  let fetchCalls = 0;
  const fetchImpl = async (url) => {
    fetchCalls += 1;
    if (url.includes('chet')) return makeResponse(404);
    if (url.includes('bot')) return makeResponse(429);
    return makeResponse(200);
  };

  const batch = await probeBatchBeforeWrap(
    [
      null,
      { id: '1', url: 'https://shopee.vn/deal-trung' },
      { id: '2', url: 'https://shopee.vn/deal-trung' },
      { id: '3', url: 'https://tiki.vn/deal-chet' },
      { id: '4', url: 'https://www.lazada.vn/products/deal-bot.html' },
      { id: '5', url: 'https://shopee.vn/deal-het-han', expired: true },
      { id: '6', url: 'https://s.shopee.vn/link-da-boc' },
      { id: '7', url: 'https://click.accesstrade.vn/campaign/7' },
    ],
    { fetchImpl, concurrency: 3, perHostDelayMs: 0 }
  );

  assert.equal(batch.summary.total, 8);
  assert.equal(batch.summary.uniqueProbes, 3);
  assert.equal(batch.summary.totalNetworkCalls, 3);
  assert.equal(fetchCalls, 3);
  assert.equal(batch.summary.kept, 5);
  assert.equal(batch.summary.readyToWrap, 3);
  assert.equal(batch.summary.keepAlreadyWrapped, 2);
  assert.equal(batch.summary.dropped, 3);
  assert.equal(batch.summary.staticBlocked, 2);
  assert.equal(batch.summary.skippedAffiliateWrappers, 2);
  assert.equal(batch.summary.deadLinks, 1);
  assert.equal(batch.summary.botBlocked, 1);

  for (const item of batch.kept) {
    assert.equal(item.guard.keepItem, true);
    assert.equal(item.guard.isDead, false);
    assert.notEqual(item.guard.status, STATUS.DEAD_LINK);
  }
  for (const item of batch.results) {
    assert.equal('safeFallbackUrl' in item.guard, false);
  }
});

test('13. probeBatchBeforeWrap gioi han dong thoi va gian nhip theo tung san (perHostConcurrency, perHostDelayMs)', async () => {
  const activePerHost = new Map();
  const maxActivePerHost = new Map();
  const startTimesPerHost = new Map();
  let activeTotal = 0;
  let maxActiveTotal = 0;

  const fetchImpl = async (url) => {
    const host = new URL(url).hostname;
    const now = Date.now();
    if (!startTimesPerHost.has(host)) startTimesPerHost.set(host, []);
    startTimesPerHost.get(host).push(now);

    activeTotal += 1;
    maxActiveTotal = Math.max(maxActiveTotal, activeTotal);
    const nextHostActive = (activePerHost.get(host) || 0) + 1;
    activePerHost.set(host, nextHostActive);
    maxActivePerHost.set(host, Math.max(maxActivePerHost.get(host) || 0, nextHostActive));

    await new Promise((resolve) => setTimeout(resolve, 45));

    activeTotal -= 1;
    activePerHost.set(host, (activePerHost.get(host) || 1) - 1);
    return makeResponse(200);
  };

  const records = [
    { id: 's1', url: 'https://shopee.vn/item-1' },
    { id: 's2', url: 'https://shopee.vn/item-2' },
    { id: 's3', url: 'https://shopee.vn/item-3' },
    { id: 's4', url: 'https://shopee.vn/item-4' },
    { id: 't1', url: 'https://tiki.vn/item-1' },
    { id: 't2', url: 'https://tiki.vn/item-2' },
    { id: 't3', url: 'https://tiki.vn/item-3' },
    { id: 't4', url: 'https://tiki.vn/item-4' },
  ];

  const batch = await probeBatchBeforeWrap(records, {
    fetchImpl,
    concurrency: 5,
    perHostConcurrency: 2,
    perHostDelayMs: 25,
  });

  assert.equal(batch.summary.readyToWrap, 8);
  assert.equal(batch.summary.totalNetworkCalls, 8);
  assert.ok(maxActivePerHost.get('shopee.vn') <= 2);
  assert.ok(maxActivePerHost.get('tiki.vn') <= 2);
  assert.ok(maxActiveTotal <= 4);

  for (const host of ['shopee.vn', 'tiki.vn']) {
    const starts = startTimesPerHost.get(host);
    assert.equal(starts.length, 4);
    for (let i = 1; i < starts.length; i += 1) {
      assert.ok(
        starts[i] - starts[i - 1] >= 20,
        `Khoang cach giua 2 luot goi lien tiep tren ${host} qua ngan: ${starts[i] - starts[i - 1]}ms`
      );
    }
  }
});
