import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_MAX_PAGES_PER_RUN,
  DEFAULT_PAGE_TIMEOUT_MS,
  MAX_PAGE_TIMEOUT_MS,
  RENDER_STATUS,
  createRenderSession,
  detectBlockedOrLogin,
  isRenderEnabled,
} from '../scripts/lib/san-render.mjs';
import { parseRenderedJsonResponses } from '../scripts/lib/live-source-parsers.mjs';
import { runJob as runM1Job } from '../scripts/lazmall-tiktok-live-schedule-job.mjs';
import {
  extractDealsFromJsonResponses,
  harvestSources,
} from '../scripts/lib/san-an-uong/sources-f1-f3.mjs';

const JS_SHELL_HTML =
  '<!doctype html><html><head><title>App</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>';

const SAMPLE_LAZMALL_XHR_JSON = {
  ret: ['SUCCESS::OK'],
  data: {
    liveList: [
      {
        liveId: 'laz-live-9001',
        title: 'Phiên live gia dụng chính hãng giảm sâu buổi tối',
        shopName: 'LocknLock Official Store',
        shopId: 'shop-locknlock',
        liveUrl: 'https://www.lazada.vn/lazlive/room-9001',
        isLive: true,
        isLazMall: true,
        startTime: '2026-12-09T16:00:00+07:00',
        endTime: '2026-12-09T19:00:00+07:00',
        viewerCount: 1450,
      },
    ],
  },
};

const SAMPLE_TIKTOK_XHR_JSON = {
  status_code: 0,
  data: [
    {
      room: {
        id_str: '7446123456789012345',
        title: 'Phiên live phụ kiện chính hãng cuối ngày',
        status: 2,
        user_count: 820,
        startTime: '2026-12-09T16:30:00+07:00',
        officialBrand: true,
        owner: {
          id: 'tt-shop-01',
          unique_id: 'anker_vietnam_official',
          nickname: 'Anker Vietnam Official',
        },
      },
    },
  ],
};

const SAMPLE_GRABFOOD_XHR_JSON = {
  searchResult: {
    searchMerchants: [
      {
        id: 'VN-GRAB-101',
        address: { name: 'Bún Bò Huế Bà Xuân - Hải Châu' },
        merchantBrief: {
          displayName: 'Bún Bò Huế Bà Xuân - Đà Nẵng',
          photoHref: 'https://food-cms.grab.com/compressed_webp/merchants/bunbo.webp',
          promo: {
            hasPromo: true,
            description: 'Giảm 25.000đ cho đơn từ 60.000đ, freeship 0đ',
          },
        },
        url: '/vn/vi/restaurant/bun-bo-hue-ba-xuan/VN-GRAB-101',
      },
    ],
  },
};

const SAMPLE_PIZZAHUT_XHR_JSON = {
  code: 200,
  data: {
    promotions: [
      {
        id: 'ph-bogo-01',
        title: 'Mua 1 tặng 1 Pizza cỡ vừa thứ 3 hàng tuần',
        description: 'Ưu đãi mua 1 tặng 1 áp dụng đặt trực tuyến toàn quốc',
        voucherCode: 'PHBOGO3',
        dealPrice: 189000,
        originalPrice: 378000,
        endDate: '2026-12-31T23:59:59+07:00',
        url: '/khuyen-mai/mua-1-tang-1',
        imageUrl: 'https://cdn.pizzahut.vn/promo/bogo.jpg',
      },
    ],
  },
};

const SAMPLE_PASGO_RENDERED_HTML = `<!doctype html>
<html><head><title>Pasgo Đà Nẵng</title></head><body>
  <article data-district="Hải Châu" data-price="199000" data-original-price="299000">
    <a href="/da-nang/nha-hang/lau-nuong-hai-chau-123" title="Lẩu Nướng Hải Châu giảm 33%">
      <h3>Lẩu Nướng Hải Châu giảm 33% đặt bàn Pasgo Đà Nẵng</h3>
      <img src="https://pasgo.vn/Upload/anh-nha-hang.jpg" alt="Lẩu Nướng Hải Châu" />
    </a>
    <p>Ưu đãi giảm 33% từ 299.000đ còn 199.000đ tại quận Hải Châu, Đà Nẵng</p>
  </article>
</body></html>`;

function createMockPlaywright(planByUrl) {
  const stats = {
    launches: 0,
    pagesOpened: 0,
    pagesClosed: 0,
    contextsClosed: 0,
    browsersClosed: 0,
    idleWaits: 0,
  };

  const playwright = {
    chromium: {
      async launch() {
        stats.launches += 1;
        return {
          async newContext() {
            return {
              async newPage() {
                stats.pagesOpened += 1;
                const listeners = { response: [] };
                let currentUrl = '';
                let currentPlan = null;

                function emitResponses(list) {
                  for (const item of list || []) {
                    const fakeRes = {
                      url: () => item.url,
                      status: () => item.status ?? 200,
                      headers: () => item.headers || { 'content-type': 'application/json; charset=utf-8' },
                      request: () => ({ resourceType: () => item.resourceType || 'xhr' }),
                      text: async () =>
                        typeof item.body === 'string' ? item.body : JSON.stringify(item.body),
                    };
                    for (const fn of listeners.response) {
                      fn(fakeRes);
                    }
                  }
                }

                return {
                  on(event, fn) {
                    if (listeners[event]) listeners[event].push(fn);
                  },
                  async route() {},
                  async goto(url) {
                    currentPlan =
                      typeof planByUrl === 'function' ? planByUrl(url) : planByUrl[url] || {};
                    currentUrl = currentPlan.finalUrl || url;
                    if (currentPlan.hangGoto) {
                      return new Promise(() => {});
                    }
                    if (currentPlan.gotoError) {
                      throw currentPlan.gotoError;
                    }
                    emitResponses(currentPlan.xhrDuringGoto);
                    return { status: () => currentPlan.httpStatus ?? 200 };
                  },
                  async waitForLoadState() {
                    stats.idleWaits += 1;
                    if (currentPlan?.hangIdle) {
                      return new Promise(() => {});
                    }
                    emitResponses(currentPlan?.xhrDuringIdle);
                  },
                  url: () => currentUrl,
                  title: async () => currentPlan?.title || '',
                  content: async () => currentPlan?.html || '',
                  async close() {
                    stats.pagesClosed += 1;
                  },
                };
              },
              async close() {
                stats.contextsClosed += 1;
              },
            };
          },
          async close() {
            stats.browsersClosed += 1;
          },
        };
      },
    },
  };

  return { playwright, stats };
}

test('san-render: bắt JSON XHR ưu tiên, lọc bỏ JSON theo dõi và dọn trang sạch', async () => {
  const targetUrl = 'https://www.lazada.vn/lazlive/';
  const { playwright, stats } = createMockPlaywright({
    [targetUrl]: {
      httpStatus: 200,
      title: 'LazLive',
      html: JS_SHELL_HTML,
      xhrDuringGoto: [
        { url: 'https://www.google-analytics.com/g/collect?v=2', body: { ok: true } },
        { url: 'https://acs-m.lazada.vn/h5/mtop.lazada.live.list/1.0/', body: SAMPLE_LAZMALL_XHR_JSON },
        { url: 'https://acs-m.lazada.vn/h5/error', status: 500, body: { error: true } },
      ],
    },
  });

  const session = createRenderSession({ playwright });
  try {
    const res = await session.renderPage(targetUrl);
    assert.equal(res.ok, true);
    assert.equal(res.status, RENDER_STATUS.OK);
    assert.equal(res.blocked, false);
    assert.equal(res.jsonResponses.length, 1);
    assert.deepEqual(res.jsonResponses[0].data, SAMPLE_LAZMALL_XHR_JSON);
    assert.equal(res.pagesUsed, 1);
    assert.equal(res.maxPages, DEFAULT_MAX_PAGES_PER_RUN);
  } finally {
    await session.close();
  }

  assert.equal(stats.pagesOpened, 1);
  assert.equal(stats.pagesClosed, 1);
  assert.equal(stats.contextsClosed, 1);
  assert.equal(stats.browsersClosed, 1);
});

test('ca dương M1: JAYT_RENDER=1 lấy lịch live LazMall và TikTok từ JSON XHR mẫu khi HTML thô rỗng', async () => {
  const lazUrl = 'https://www.lazada.vn/lazlive/';
  const ttUrl = 'https://www.tiktok.com/live';

  const { playwright } = createMockPlaywright({
    [lazUrl]: {
      httpStatus: 200,
      title: 'LazLive',
      html: JS_SHELL_HTML,
      xhrDuringIdle: [
        { url: 'https://acs-m.lazada.vn/h5/lazlive/feed', body: SAMPLE_LAZMALL_XHR_JSON },
      ],
    },
    [ttUrl]: {
      httpStatus: 200,
      title: 'TikTok LIVE',
      html: JS_SHELL_HTML,
      xhrDuringIdle: [
        { url: 'https://webcast.tiktok.com/webcast/feed/', body: SAMPLE_TIKTOK_XHR_JSON },
      ],
    },
  });

  const mockFetch = async (url) => ({
    status: 200,
    url,
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    text: async () => JS_SHELL_HTML,
  });

  const config = {
    sources: [
      {
        id: 'lazada-lazlive-public',
        platform: 'lazada',
        parser: 'lazmall-html',
        url: lazUrl,
        officialScope: true,
        enabled: true,
      },
      {
        id: 'tiktok-live-public',
        platform: 'tiktok',
        parser: 'tiktok-public-html',
        url: ttUrl,
        trustOfficialDeclared: true,
        enabled: true,
      },
    ],
    officialRegistry: [],
    limits: { maxItems: 20, maxHorizonDays: 7 },
  };

  const withRender = await runM1Job({
    probeOnly: true,
    writeFiles: false,
    now: '2026-12-09T15:00:00+07:00',
    env: { JAYT_RENDER: '1' },
    config,
    fetchImpl: mockFetch,
    createRenderSession: (opts) => createRenderSession({ ...opts, playwright }),
  });

  assert.equal(withRender.report.summary.sources_ok, 2);
  assert.ok(withRender.report.summary.candidates_parsed >= 2);
  assert.equal(withRender.report.sources[0].renderUsed, true);
  assert.equal(withRender.report.sources[0].renderSource, 'xhr_json');
  assert.equal(withRender.report.sources[0].itemsParsed, 1);
  assert.equal(withRender.report.sources[1].renderUsed, true);
  assert.equal(withRender.report.sources[1].renderSource, 'xhr_json');
  assert.equal(withRender.report.sources[1].itemsParsed, 1);

  let renderFactoryCalls = 0;
  const fallbackHtmlOnly = await runM1Job({
    probeOnly: true,
    writeFiles: false,
    now: '2026-12-09T15:00:00+07:00',
    env: { JAYT_RENDER: '0' },
    config,
    fetchImpl: mockFetch,
    createRenderSession: (opts) => {
      renderFactoryCalls += 1;
      return createRenderSession({ ...opts, playwright });
    },
  });

  assert.equal(renderFactoryCalls, 0);
  assert.equal(fallbackHtmlOnly.report.summary.sources_ok, 0);
  assert.equal(fallbackHtmlOnly.report.sources[0].renderUsed, undefined);
});

test('ca dương Săn ăn uống: JAYT_RENDER=1 ưu tiên XHR JSON (GrabFood, Pizza Hut) và lùi DOM (Pasgo)', async () => {
  const grabUrl = 'https://food.grab.com/vn/vi/';
  const pizzaUrl = 'https://pizzahut.vn/khuyen-mai';
  const pasgoUrl = 'https://pasgo.vn/da-nang/nha-hang';

  const { playwright } = createMockPlaywright({
    [grabUrl]: {
      httpStatus: 200,
      title: 'GrabFood',
      html: JS_SHELL_HTML,
      xhrDuringIdle: [
        { url: 'https://portal.grab.com/foodweb/v2/search', body: SAMPLE_GRABFOOD_XHR_JSON },
      ],
    },
    [pizzaUrl]: {
      httpStatus: 200,
      title: 'Khuyến mãi Pizza Hut',
      html: JS_SHELL_HTML,
      xhrDuringIdle: [
        { url: 'https://api.pizzahut.vn/v1/promotions', body: SAMPLE_PIZZAHUT_XHR_JSON },
      ],
    },
    [pasgoUrl]: {
      httpStatus: 200,
      title: 'Pasgo Đà Nẵng',
      html: SAMPLE_PASGO_RENDERED_HTML,
      xhrDuringIdle: [],
    },
  });

  const mockFetch = async () => ({
    status: 200,
    text: async () => JS_SHELL_HTML,
  });

  const sources = [
    { id: 'grabfood', name: 'GrabFood', machine: 'F2', status: 'active', url: grabUrl },
    { id: 'pizzahut', name: 'Pizza Hut', machine: 'F1', status: 'active', url: pizzaUrl },
    { id: 'pasgo_danang', name: 'Pasgo Đà Nẵng', machine: 'F3', status: 'active', url: pasgoUrl },
  ];

  const renderedOut = await harvestSources({
    sources,
    now: new Date('2026-12-09T10:00:00+07:00'),
    env: { JAYT_RENDER: '1' },
    fetchImpl: mockFetch,
    createRenderSession: (opts) => createRenderSession({ ...opts, playwright }),
  });

  assert.equal(renderedOut.rawDeals.length, 3);
  const byId = Object.fromEntries(renderedOut.sourceReports.map((r) => [r.id, r]));
  assert.equal(byId.grabfood.status, 'ok');
  assert.equal(byId.grabfood.renderSource, 'xhr_json');
  assert.equal(byId.pizzahut.status, 'ok');
  assert.equal(byId.pizzahut.renderSource, 'xhr_json');
  assert.equal(byId.pasgo_danang.status, 'ok');
  assert.equal(byId.pasgo_danang.renderSource, 'dom');

  const pizzaDeal = renderedOut.rawDeals.find((d) => d.sourceId === 'pizzahut');
  assert.equal(pizzaDeal.voucherCode, 'PHBOGO3');
  assert.equal(pizzaDeal.dealPrice, 189000);

  let renderCalls = 0;
  const fallbackOut = await harvestSources({
    sources,
    now: new Date('2026-12-09T10:00:00+07:00'),
    env: {},
    fetchImpl: mockFetch,
    createRenderSession: (opts) => {
      renderCalls += 1;
      return createRenderSession({ ...opts, playwright });
    },
  });

  assert.equal(renderCalls, 0);
  assert.equal(fallbackOut.rawDeals.length, 0);
  assert.ok(fallbackOut.sourceReports.every((r) => r.status === 'empty_200'));
});

test('ca âm captcha và đăng nhập: dừng sạch, ghi blocked, không vượt và không báo nhầm trang thường', async () => {
  const captchaUrl = 'https://www.tiktok.com/live';
  const loginRedirectUrl = 'https://www.lazada.vn/lazlive/';

  const { playwright, stats } = createMockPlaywright({
    [captchaUrl]: {
      httpStatus: 200,
      title: 'Just a moment...',
      html: '<html><head><title>Just a moment...</title></head><body><div class="cf-challenge">Verify you are human</div><div class="g-recaptcha"></div></body></html>',
    },
    [loginRedirectUrl]: {
      httpStatus: 200,
      finalUrl: 'https://member.lazada.vn/user/login?redirect=https%3A%2F%2Fwww.lazada.vn%2Flazlive%2F',
      title: 'Đăng nhập',
      html: '<html><body><form><input type="password" /></form></body></html>',
    },
  });

  const session = createRenderSession({ playwright });
  try {
    const captchaRes = await session.renderPage(captchaUrl);
    assert.equal(captchaRes.ok, false);
    assert.equal(captchaRes.status, RENDER_STATUS.BLOCKED);
    assert.equal(captchaRes.blocked, true);
    assert.equal(captchaRes.blockType, 'captcha');
    assert.equal(captchaRes.html, '');
    assert.deepEqual(captchaRes.jsonResponses, []);

    const idleWaitsBeforeLogin = stats.idleWaits;
    const loginRes = await session.renderPage(loginRedirectUrl);
    assert.equal(loginRes.ok, false);
    assert.equal(loginRes.status, RENDER_STATUS.BLOCKED);
    assert.equal(loginRes.blocked, true);
    assert.equal(loginRes.blockType, 'login');
    assert.equal(stats.idleWaits, idleWaitsBeforeLogin);
  } finally {
    await session.close();
  }

  const normalHeaderCheck = detectBlockedOrLogin({
    httpStatus: 200,
    url: 'https://pizzahut.vn/khuyen-mai',
    finalUrl: 'https://pizzahut.vn/khuyen-mai',
    title: 'Khuyến mãi Pizza Hut',
    html: '<html><body><header><a href="/login">Đăng nhập</a></header><main>Khuyến mãi mua 1 tặng 1</main></body></html>',
  });
  assert.equal(normalHeaderCheck.blocked, false);

  const mockFetch = async (url) => ({
    status: 200,
    url,
    headers: new Headers({ 'content-type': 'text/html' }),
    text: async () => JS_SHELL_HTML,
  });

  const m1Blocked = await runM1Job({
    probeOnly: true,
    writeFiles: false,
    now: '2026-12-09T15:00:00+07:00',
    env: { JAYT_RENDER: '1' },
    config: {
      sources: [
        {
          id: 'tiktok-live-public',
          platform: 'tiktok',
          parser: 'tiktok-public-html',
          url: captchaUrl,
          enabled: true,
        },
      ],
    },
    fetchImpl: mockFetch,
    createRenderSession: (opts) => createRenderSession({ ...opts, playwright }),
  });
  assert.equal(m1Blocked.report.summary.sources_blocked_or_captcha, 1);
  assert.equal(m1Blocked.report.sources[0].renderStatus, 'blocked');
  assert.equal(m1Blocked.report.sources[0].itemsParsed, 0);

  const foodBlocked = await harvestSources({
    sources: [{ id: 'pizzahut', name: 'Pizza Hut', machine: 'F1', status: 'active', url: captchaUrl }],
    env: { JAYT_RENDER: '1' },
    fetchImpl: mockFetch,
    createRenderSession: (opts) => createRenderSession({ ...opts, playwright }),
  });
  assert.equal(foodBlocked.rawDeals.length, 0);
  assert.equal(foodBlocked.sourceReports[0].status, 'blocked');
  assert.equal(foodBlocked.sourceReports[0].renderStatus, 'blocked');
});

test('ca hết giờ: dừng đúng trần thời gian mỗi trang, đóng trang sạch và ép trần tối đa 25 giây', async () => {
  const giuVongLap = setInterval(() => {}, 1000); // CI: hen gio unref + promise treo -> vong lap rong
  const slowGotoUrl = 'https://food.grab.com/vn/vi/';
  const slowIdleUrl = 'https://pizzahut.vn/khuyen-mai';
  const { playwright, stats } = createMockPlaywright({
    [slowGotoUrl]: { hangGoto: true },
    [slowIdleUrl]: { httpStatus: 200, hangIdle: true },
  });

  const cappedSession = createRenderSession({ playwright, pageTimeoutMs: 999_999 });
  assert.equal(cappedSession.getStats().pageTimeoutMs, MAX_PAGE_TIMEOUT_MS);
  assert.equal(DEFAULT_PAGE_TIMEOUT_MS, 25_000);
  await cappedSession.close();

  const session = createRenderSession({ playwright, pageTimeoutMs: 60 });
  try {
    const started = Date.now();
    const resGoto = await session.renderPage(slowGotoUrl);
    const elapsed = Date.now() - started;
    assert.equal(resGoto.ok, false);
    assert.equal(resGoto.status, RENDER_STATUS.TIMEOUT);
    assert.equal(resGoto.blocked, false);
    assert.ok(elapsed < 1000);

    const resIdle = await session.renderPage(slowIdleUrl);
    assert.equal(resIdle.ok, false);
    assert.equal(resIdle.status, RENDER_STATUS.TIMEOUT);
  } finally {
    await session.close();
  }

  assert.equal(stats.pagesOpened, 2);
  assert.equal(stats.pagesClosed, 2);
  assert.equal(stats.contextsClosed, 2);

  const foodTimeout = await harvestSources({
    sources: [{ id: 'grabfood', name: 'GrabFood', machine: 'F2', status: 'active', url: slowGotoUrl }],
    env: { JAYT_RENDER: '1' },
    renderTimeoutMs: 50,
    fetchImpl: async () => ({ status: 200, text: async () => JS_SHELL_HTML }),
    createRenderSession: (opts) => createRenderSession({ ...opts, playwright }),
  });
  assert.equal(foodTimeout.rawDeals.length, 0);
  assert.equal(foodTimeout.sourceReports[0].status, 'render_timeout');
  assert.equal(foodTimeout.sourceReports[0].renderStatus, 'timeout');
  clearInterval(giuVongLap);
});

test('trần tối đa 6 trang mỗi lượt và an toàn với dữ liệu null/undefined/rỗng', async () => {
  const { playwright, stats } = createMockPlaywright(() => ({
    httpStatus: 200,
    title: 'Trang mẫu',
    html: '<html><body>Nội dung mẫu</body></html>',
  }));

  const session = createRenderSession({ playwright, maxPages: 12 });
  assert.equal(session.getStats().maxPages, 6);

  try {
    for (let i = 1; i <= 6; i++) {
      const okRes = await session.renderPage(`https://example.com/page-${i}`);
      assert.equal(okRes.ok, true);
      assert.equal(okRes.pagesUsed, i);
    }
    const seventh = await session.renderPage('https://example.com/page-7');
    assert.equal(seventh.ok, false);
    assert.equal(seventh.status, RENDER_STATUS.PAGE_LIMIT_REACHED);
    assert.equal(seventh.pagesUsed, 6);
    assert.equal(stats.pagesOpened, 6);
  } finally {
    await session.close();
  }

  assert.equal(isRenderEnabled(null), false);
  assert.equal(isRenderEnabled(undefined), false);
  assert.equal(isRenderEnabled({ JAYT_RENDER: '1' }), true);
  assert.equal(detectBlockedOrLogin(null).blocked, false);
  assert.deepEqual(parseRenderedJsonResponses(null, null), {
    candidates: [],
    jsOnly: false,
    matchedResponses: 0,
  });
  assert.deepEqual(extractDealsFromJsonResponses(null, null), []);
  assert.deepEqual(extractDealsFromJsonResponses([null, { data: {} }], { id: 'pizzahut' }), []);
});
