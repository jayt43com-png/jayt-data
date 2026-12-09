import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_PAGE_TIMEOUT_MS = 25_000;
export const MAX_PAGE_TIMEOUT_MS = 25_000;
export const DEFAULT_MAX_PAGES_PER_RUN = 6;
export const MAX_PAGES_PER_RUN = 6;
export const DEFAULT_NETWORK_IDLE_MS = 8_000;
export const DEFAULT_MAX_JSON_RESPONSES = 40;
export const DEFAULT_MAX_JSON_BYTES = 2_000_000;

export const RENDER_STATUS = Object.freeze({
  OK: 'ok',
  BLOCKED: 'blocked',
  TIMEOUT: 'timeout',
  PAGE_LIMIT_REACHED: 'page_limit_reached',
  RENDER_UNAVAILABLE: 'render_unavailable',
  RENDER_ERROR: 'render_error',
});

const NOISE_URL_PATTERNS = [
  /google-analytics\.com/i,
  /googletagmanager\.com/i,
  /doubleclick\.net/i,
  /connect\.facebook\.net/i,
  /facebook\.com\/tr\b/i,
  /sentry\.io/i,
  /hotjar\.com/i,
  /clarity\.ms/i,
  /datadoghq\.com/i,
  /newrelic\.com/i,
  /segment\.io/i,
  /mixpanel\.com/i,
  /amplitude\.com/i,
];

const CAPTCHA_URL_RE =
  /(?:^|\/)(?:cdn-cgi\/challenge|captcha|verify-?captcha|punish|waf|challenge|verifycenter|secsdk|arkoselabs|geetest)/i;

const LOGIN_URL_RE =
  /(?:^|\/)(?:login|signin|sign-in|sign_in|dang-nhap|user\/login|account\/login|auth\/login|passport\/login|oauth\/authorize)(?:[/?#]|$)/i;

const CAPTCHA_HTML_MARKERS = [
  'cf-challenge',
  'challenge-platform',
  'just a moment...',
  'attention required! | cloudflare',
  'cf-turnstile',
  'g-recaptcha',
  'h-captcha',
  'captcha-verify',
  'baxia-dialog',
  'nc_1_n1z',
  'secsdk-captcha',
  'tiktok-verify-page',
  'px-captcha',
  'datadome',
  'verify you are human',
  'please verify you are a human',
  'slide to verify',
  'puzzle verify',
  'are you a robot',
  'human verification',
  'bot verification',
  'xác minh bạn không phải người máy',
  'xác nhận bạn không phải người máy',
  'kéo để xác minh',
  'hoàn thành captcha',
];

const CAPTCHA_TITLE_RE =
  /(?:just a moment|attention required|access denied|security check|captcha|robot check|verify you are human|xác minh truy cập|kiểm tra bảo mật)/i;

const LOGIN_TITLE_RE = /^(?:đăng nhập|log ?in|sign ?in)\b/i;

const LOGIN_GATE_PHRASES = [
  'vui lòng đăng nhập để tiếp tục',
  'đăng nhập để tiếp tục',
  'đăng nhập để xem',
  'please log in to continue',
  'please sign in to continue',
  'log in to continue',
  'sign in to continue',
  'you must be logged in',
  'login required',
];

export function isRenderEnabled(env = process.env) {
  if (!env || typeof env !== 'object') return false;
  const raw = String(env.JAYT_RENDER ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true';
}

export function isNoiseJsonUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return true;
  return NOISE_URL_PATTERNS.some((rx) => rx.test(url));
}

function stripNonVisibleHtml(html) {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getPathnameAndSearch(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return rawUrl.toLowerCase();
  }
}

export function detectBlockedOrLogin(input = {}) {
  const safe = input && typeof input === 'object' ? input : {};
  const httpStatus = Number(safe.httpStatus ?? 200);
  const originalUrl = typeof safe.url === 'string' ? safe.url : '';
  const finalUrl = typeof safe.finalUrl === 'string' && safe.finalUrl ? safe.finalUrl : originalUrl;
  const html = typeof safe.html === 'string' ? safe.html : '';

  if (httpStatus === 401) {
    return {
      blocked: true,
      blockType: 'login',
      marker: 'http_401',
      reason: 'Nguồn trả HTTP 401 yêu cầu đăng nhập, dừng sạch không vượt',
    };
  }
  if (httpStatus === 403) {
    return {
      blocked: true,
      blockType: 'http_blocked',
      marker: 'http_403',
      reason: 'Nguồn trả HTTP 403 từ chối truy cập, dừng sạch không vượt',
    };
  }
  if (httpStatus === 429) {
    return {
      blocked: true,
      blockType: 'http_blocked',
      marker: 'http_429',
      reason: 'Nguồn trả HTTP 429 giới hạn tần suất, dừng sạch không vượt',
    };
  }

  const finalPath = getPathnameAndSearch(finalUrl);
  const originalPath = getPathnameAndSearch(originalUrl);

  if (finalPath && CAPTCHA_URL_RE.test(finalPath)) {
    return {
      blocked: true,
      blockType: 'captcha',
      marker: 'url_captcha',
      reason: 'Trang chuyển hướng sang màn hình xác minh captcha, dừng sạch không vượt',
    };
  }

  if (finalPath && LOGIN_URL_RE.test(finalPath) && !LOGIN_URL_RE.test(originalPath)) {
    return {
      blocked: true,
      blockType: 'login',
      marker: 'url_login',
      reason: 'Trang chuyển hướng sang màn hình đăng nhập, dừng sạch không vượt',
    };
  }

  const sampleRaw = html.slice(0, 60_000);
  const sampleLower = sampleRaw.toLowerCase();
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(sampleRaw);
  const effectiveTitle = String(safe.title || (titleMatch ? titleMatch[1] : ''))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (effectiveTitle && CAPTCHA_TITLE_RE.test(effectiveTitle)) {
    return {
      blocked: true,
      blockType: 'captcha',
      marker: `title:${effectiveTitle.slice(0, 60)}`,
      reason: 'Trang hiển thị màn hình kiểm tra truy cập hoặc captcha, dừng sạch không vượt',
    };
  }

  for (const marker of CAPTCHA_HTML_MARKERS) {
    if (sampleLower.includes(marker)) {
      return {
        blocked: true,
        blockType: 'captcha',
        marker,
        reason: 'Phát hiện dấu hiệu captcha trên trang, dừng sạch không vượt',
      };
    }
  }

  if (effectiveTitle && LOGIN_TITLE_RE.test(effectiveTitle)) {
    return {
      blocked: true,
      blockType: 'login',
      marker: 'title_login',
      reason: 'Trang yêu cầu đăng nhập, dừng sạch không vượt',
    };
  }

  if (sampleRaw) {
    const visibleLower = stripNonVisibleHtml(sampleRaw).toLowerCase();
    for (const phrase of LOGIN_GATE_PHRASES) {
      if (visibleLower.includes(phrase)) {
        return {
          blocked: true,
          blockType: 'login',
          marker: phrase,
          reason: 'Trang khóa nội dung và yêu cầu đăng nhập, dừng sạch không vượt',
        };
      }
    }

    const hasPasswordInput = /<input\b[^>]*type=["']password["'][^>]*>/i.test(sampleRaw);
    if (
      hasPasswordInput &&
      visibleLower.length > 0 &&
      visibleLower.length < 2500 &&
      /(?:đăng nhập|log ?in|sign ?in|mật khẩu|password)/i.test(visibleLower)
    ) {
      return {
        blocked: true,
        blockType: 'login',
        marker: 'password_login_wall',
        reason: 'Phát hiện biểu mẫu yêu cầu đăng nhập, dừng sạch không vượt',
      };
    }
  }

  return {
    blocked: false,
    blockType: null,
    marker: null,
    reason: '',
  };
}

async function tryImportSpecifier(specifier) {
  try {
    const mod = await import(specifier);
    const resolved = mod?.chromium ? mod : mod?.default?.chromium ? mod.default : null;
    if (resolved && typeof resolved.chromium?.launch === 'function') {
      return resolved;
    }
  } catch {
    // Tiếp tục thử nguồn cài đặt khác
  }
  return null;
}

async function tryRequireFromRoot(rootDir, packageNames = ['playwright', 'playwright-core']) {
  if (typeof rootDir !== 'string' || !rootDir.trim()) return null;
  const trimmed = rootDir.trim();
  const baseReq = createRequire(path.join(trimmed, 'noop.js'));

  for (const pkg of packageNames) {
    try {
      const mod = baseReq(pkg);
      const resolved = mod?.chromium ? mod : mod?.default?.chromium ? mod.default : null;
      if (resolved && typeof resolved.chromium?.launch === 'function') {
        return resolved;
      }
    } catch (err) {
      if (err?.code === 'ERR_REQUIRE_ESM') {
        try {
          const resolvedPath = baseReq.resolve(pkg);
          const imported = await tryImportSpecifier(pathToFileURL(resolvedPath).href);
          if (imported) return imported;
        } catch {
          // Tiếp tục thử gói khác
        }
      }
    }
  }

  try {
    const directReq = createRequire(import.meta.url);
    const mod = directReq(trimmed);
    const resolved = mod?.chromium ? mod : mod?.default?.chromium ? mod.default : null;
    if (resolved && typeof resolved.chromium?.launch === 'function') {
      return resolved;
    }
  } catch {
    // Bỏ qua nếu đường dẫn không tồn tại
  }

  return null;
}

export async function loadPlaywright(options = {}) {
  const safe = options && typeof options === 'object' ? options : {};
  if (safe.playwright && typeof safe.playwright.chromium?.launch === 'function') {
    return { ok: true, playwright: safe.playwright, error: '' };
  }

  const directPlaywright = (await tryImportSpecifier('playwright')) || (await tryImportSpecifier('playwright-core'));
  if (directPlaywright) {
    return { ok: true, playwright: directPlaywright, error: '' };
  }

  const env = safe.env && typeof safe.env === 'object' ? safe.env : process.env;
  const candidateRoots = [];
  if (typeof env.JAYT_PLAYWRIGHT_PATH === 'string' && env.JAYT_PLAYWRIGHT_PATH.trim()) {
    candidateRoots.push(env.JAYT_PLAYWRIGHT_PATH.trim());
  }
  const homeDir = os.homedir();
  if (homeDir) {
    candidateRoots.push(path.join(homeDir, '.cache', 'jayt-playwright'));
  }
  if (typeof env.NODE_PATH === 'string' && env.NODE_PATH.trim()) {
    for (const entry of env.NODE_PATH.split(path.delimiter)) {
      if (entry.trim()) candidateRoots.push(entry.trim());
    }
  }

  for (const root of candidateRoots) {
    const found = await tryRequireFromRoot(root);
    if (found) {
      return { ok: true, playwright: found, error: '' };
    }
  }

  return {
    ok: false,
    playwright: null,
    error: 'Chưa tìm thấy gói Playwright Chromium trong môi trường chạy',
  };
}

function clampPageTimeout(value, fallback = DEFAULT_PAGE_TIMEOUT_MS) {
  const raw = Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(Math.max(10, raw), MAX_PAGE_TIMEOUT_MS);
}

function clampMaxPages(value, fallback = DEFAULT_MAX_PAGES_PER_RUN) {
  const raw = Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(Math.max(1, raw), MAX_PAGES_PER_RUN);
}

function isTimeoutError(err) {
  if (!err) return false;
  const name = String(err.name || '');
  const message = String(err.message || '');
  return name === 'TimeoutError' || /timeout|timed out|abort/i.test(message);
}

async function safeClose(target, waitMs = 2000) {
  if (!target || typeof target.close !== 'function') return;
  let timer = null;
  try {
    await Promise.race([
      Promise.resolve()
        .then(() => target.close())
        .catch(() => {}),
      new Promise((resolve) => {
        timer = setTimeout(resolve, waitMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isValidHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function createRenderSession(options = {}) {
  const safe = options && typeof options === 'object' ? options : {};
  const maxPages = clampMaxPages(safe.maxPages, DEFAULT_MAX_PAGES_PER_RUN);
  const defaultPageTimeoutMs = clampPageTimeout(safe.pageTimeoutMs, DEFAULT_PAGE_TIMEOUT_MS);
  const networkIdleTimeoutMs = Number.isFinite(safe.networkIdleTimeoutMs)
    ? Math.max(50, Math.min(Math.trunc(safe.networkIdleTimeoutMs), MAX_PAGE_TIMEOUT_MS))
    : DEFAULT_NETWORK_IDLE_MS;
  const maxJsonResponses = Number.isFinite(safe.maxJsonResponses)
    ? Math.max(1, Math.min(Math.trunc(safe.maxJsonResponses), 200))
    : DEFAULT_MAX_JSON_RESPONSES;
  const maxJsonBytes = Number.isFinite(safe.maxJsonBytes)
    ? Math.max(1024, Math.min(Math.trunc(safe.maxJsonBytes), 10_000_000))
    : DEFAULT_MAX_JSON_BYTES;
  const blockHeavyResources = safe.blockHeavyResources !== false;
  const env = safe.env && typeof safe.env === 'object' ? safe.env : process.env;
  const launchArgs = Array.isArray(safe.launchArgs)
    ? safe.launchArgs
    : ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'];

  let browser = null;
  let pagesUsed = 0;
  let closed = false;

  async function ensureBrowser() {
    if (browser) {
      return { ok: true, browser, reason: '' };
    }
    const loaded = await loadPlaywright({ playwright: safe.playwright, env });
    if (!loaded.ok || !loaded.playwright) {
      return { ok: false, browser: null, reason: loaded.error };
    }
    try {
      browser = await loaded.playwright.chromium.launch({
        headless: true,
        args: launchArgs,
      });
      return { ok: true, browser, reason: '' };
    } catch (err) {
      return {
        ok: false,
        browser: null,
        reason: `Không khởi chạy được Chromium headless: ${err?.message || 'lỗi trình duyệt'}`,
      };
    }
  }

  async function renderPage(url, pageOptions = {}) {
    const opts = pageOptions && typeof pageOptions === 'object' ? pageOptions : {};
    if (!isValidHttpUrl(url)) {
      return {
        ok: false,
        status: RENDER_STATUS.RENDER_ERROR,
        blocked: false,
        blockType: null,
        marker: 'invalid_url',
        reason: 'Đường dẫn không hợp lệ để dựng trang bằng trình duyệt',
        httpStatus: 0,
        url: String(url || ''),
        finalUrl: String(url || ''),
        title: '',
        html: '',
        jsonResponses: [],
        latencyMs: 0,
        pagesUsed,
        maxPages,
      };
    }

    if (closed) {
      return {
        ok: false,
        status: RENDER_STATUS.RENDER_ERROR,
        blocked: false,
        blockType: null,
        marker: 'session_closed',
        reason: 'Phiên dựng trình duyệt đã đóng',
        httpStatus: 0,
        url,
        finalUrl: url,
        title: '',
        html: '',
        jsonResponses: [],
        latencyMs: 0,
        pagesUsed,
        maxPages,
      };
    }

    if (pagesUsed >= maxPages) {
      return {
        ok: false,
        status: RENDER_STATUS.PAGE_LIMIT_REACHED,
        blocked: false,
        blockType: null,
        marker: 'max_pages',
        reason: `Đã chạm trần tối đa ${maxPages} trang mỗi lượt dựng trình duyệt`,
        httpStatus: 0,
        url,
        finalUrl: url,
        title: '',
        html: '',
        jsonResponses: [],
        latencyMs: 0,
        pagesUsed,
        maxPages,
      };
    }

    const ensured = await ensureBrowser();
    if (!ensured.ok || !ensured.browser) {
      return {
        ok: false,
        status: RENDER_STATUS.RENDER_UNAVAILABLE,
        blocked: false,
        blockType: null,
        marker: 'playwright_unavailable',
        reason: ensured.reason || 'Chưa sẵn sàng Playwright Chromium',
        httpStatus: 0,
        url,
        finalUrl: url,
        title: '',
        html: '',
        jsonResponses: [],
        latencyMs: 0,
        pagesUsed,
        maxPages,
      };
    }

    pagesUsed += 1;
    const limitMs = clampPageTimeout(opts.pageTimeoutMs, defaultPageTimeoutMs);
    const startedAt = Date.now();
    const deadline = startedAt + limitMs;

    let timedOut = false;
    let timeoutId = null;
    let context = null;
    let page = null;
    let lastHttpStatus = 0;
    let lastUrl = url;
    const jsonResponses = [];
    const pendingJsonReads = new Set();

    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        resolve({ __timedOut: true });
      }, limitMs);
      if (typeof timeoutId.unref === 'function') timeoutId.unref();
    });

    const workPromise = (async () => {
      if (typeof ensured.browser.newContext === 'function') {
        const contextOptions = {
          locale: 'vi-VN',
          timezoneId: 'Asia/Ho_Chi_Minh',
          extraHTTPHeaders: {
            'accept-language': 'vi-VN,vi;q=0.9,en;q=0.5',
          },
        };
        if (typeof opts.userAgent === 'string' && opts.userAgent.trim()) {
          contextOptions.userAgent = opts.userAgent.trim();
        }
        context = await ensured.browser.newContext(contextOptions);
        page = await context.newPage();
      } else if (typeof ensured.browser.newPage === 'function') {
        page = await ensured.browser.newPage();
      } else {
        throw new Error('Đối tượng trình duyệt không hỗ trợ mở trang mới');
      }

      if (timedOut) return null;

      if (blockHeavyResources && typeof page.route === 'function') {
        await page.route('**/*', (route) => {
          const req = typeof route?.request === 'function' ? route.request() : null;
          const type = typeof req?.resourceType === 'function' ? req.resourceType() : '';
          if (type === 'media' || type === 'font') {
            return Promise.resolve(route.abort()).catch(() => {});
          }
          return Promise.resolve(route.continue()).catch(() => {});
        });
      }

      if (typeof page.on === 'function') {
        page.on('response', (response) => {
          if (timedOut || jsonResponses.length >= maxJsonResponses) return;
          const resUrl = typeof response?.url === 'function' ? response.url() : '';
          if (!resUrl || isNoiseJsonUrl(resUrl)) return;

          const status = typeof response?.status === 'function' ? Number(response.status()) : 0;
          if (status < 200 || status >= 300) return;

          const req = typeof response?.request === 'function' ? response.request() : null;
          const resourceType = typeof req?.resourceType === 'function' ? req.resourceType() : '';
          const headers = typeof response?.headers === 'function' ? response.headers() || {} : {};
          const contentType = String(headers['content-type'] || headers['Content-Type'] || '').toLowerCase();
          const isJsonType = contentType.includes('application/json') || contentType.includes('+json');
          const isXhrOrFetch = resourceType === 'xhr' || resourceType === 'fetch';
          if (!isJsonType && !isXhrOrFetch) return;

          const task = (async () => {
            try {
              if (typeof response.text === 'function') {
                const text = await response.text();
                if (timedOut || typeof text !== 'string') return;
                const trimmed = text.trim();
                if (!trimmed || trimmed.length > maxJsonBytes) return;
                const firstChar = trimmed[0];
                if (firstChar !== '{' && firstChar !== '[') return;
                const parsed = JSON.parse(trimmed);
                if (!timedOut && jsonResponses.length < maxJsonResponses) {
                  jsonResponses.push({
                    url: resUrl,
                    status,
                    contentType,
                    resourceType: resourceType || 'xhr',
                    data: parsed,
                    textLength: trimmed.length,
                  });
                }
              } else if (typeof response.json === 'function') {
                const parsed = await response.json();
                if (parsed !== undefined && !timedOut && jsonResponses.length < maxJsonResponses) {
                  jsonResponses.push({
                    url: resUrl,
                    status,
                    contentType,
                    resourceType: resourceType || 'xhr',
                    data: parsed,
                    textLength: 0,
                  });
                }
              }
            } catch {
              // Bỏ qua phản hồi XHR không phải JSON hoặc bị hủy khi trang đóng
            }
          })();

          pendingJsonReads.add(task);
          task.finally(() => pendingJsonReads.delete(task));
        });
      }

      const gotoTimeout = Math.max(10, deadline - Date.now());
      const mainResponse = await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: gotoTimeout,
      });
      if (timedOut) return null;

      lastHttpStatus = typeof mainResponse?.status === 'function' ? Number(mainResponse.status()) : 200;
      lastUrl = typeof page.url === 'function' ? page.url() || url : url;

      const earlyBlock = detectBlockedOrLogin({
        httpStatus: lastHttpStatus,
        url,
        finalUrl: lastUrl,
      });
      if (earlyBlock.blocked) {
        return {
          ok: false,
          status: RENDER_STATUS.BLOCKED,
          blocked: true,
          blockType: earlyBlock.blockType,
          marker: earlyBlock.marker,
          reason: earlyBlock.reason,
          httpStatus: lastHttpStatus,
          url,
          finalUrl: lastUrl,
          title: '',
          html: '',
          jsonResponses: [],
          latencyMs: Date.now() - startedAt,
          pagesUsed,
          maxPages,
        };
      }

      const remainingForIdle = deadline - Date.now();
      if (remainingForIdle > 0 && typeof page.waitForLoadState === 'function') {
        const idleBudget = Math.min(remainingForIdle, networkIdleTimeoutMs);
        try {
          await page.waitForLoadState('networkidle', { timeout: idleBudget });
        } catch {
          if (timedOut || Date.now() >= deadline) {
            return { __timedOut: true };
          }
        }
      }
      if (timedOut || Date.now() >= deadline) return { __timedOut: true };

      if (pendingJsonReads.size > 0) {
        const settleBudget = Math.min(1000, Math.max(0, deadline - Date.now()));
        if (settleBudget > 0) {
          let settleTimer = null;
          try {
            await Promise.race([
              Promise.allSettled([...pendingJsonReads]),
              new Promise((resolve) => {
                settleTimer = setTimeout(resolve, settleBudget);
                if (typeof settleTimer.unref === 'function') settleTimer.unref();
              }),
            ]);
          } finally {
            if (settleTimer) clearTimeout(settleTimer);
          }
        }
      }
      if (timedOut) return null;

      lastUrl = typeof page.url === 'function' ? page.url() || lastUrl : lastUrl;
      const title =
        typeof page.title === 'function'
          ? await Promise.resolve(page.title()).catch(() => '')
          : '';
      const html = typeof page.content === 'function' ? await page.content() : '';
      if (timedOut) return null;

      const fullBlock = detectBlockedOrLogin({
        httpStatus: lastHttpStatus,
        url,
        finalUrl: lastUrl,
        title,
        html,
      });
      if (fullBlock.blocked) {
        return {
          ok: false,
          status: RENDER_STATUS.BLOCKED,
          blocked: true,
          blockType: fullBlock.blockType,
          marker: fullBlock.marker,
          reason: fullBlock.reason,
          httpStatus: lastHttpStatus,
          url,
          finalUrl: lastUrl,
          title: String(title || ''),
          html: '',
          jsonResponses: [],
          latencyMs: Date.now() - startedAt,
          pagesUsed,
          maxPages,
        };
      }

      return {
        ok: true,
        status: RENDER_STATUS.OK,
        blocked: false,
        blockType: null,
        marker: null,
        reason: '',
        httpStatus: lastHttpStatus,
        url,
        finalUrl: lastUrl,
        title: String(title || ''),
        html: typeof html === 'string' ? html : '',
        jsonResponses: [...jsonResponses],
        latencyMs: Date.now() - startedAt,
        pagesUsed,
        maxPages,
      };
    })().catch((err) => ({ __error: err }));

    try {
      const outcome = await Promise.race([workPromise, timeoutPromise]);
      if (!outcome || outcome.__timedOut || timedOut) {
        return {
          ok: false,
          status: RENDER_STATUS.TIMEOUT,
          blocked: false,
          blockType: null,
          marker: 'page_timeout',
          reason: `Quá trần thời gian dựng trang (${limitMs} ms)`,
          httpStatus: lastHttpStatus,
          url,
          finalUrl: lastUrl,
          title: '',
          html: '',
          jsonResponses: [],
          latencyMs: Date.now() - startedAt,
          pagesUsed,
          maxPages,
        };
      }

      if (outcome.__error) {
        if (isTimeoutError(outcome.__error)) {
          return {
            ok: false,
            status: RENDER_STATUS.TIMEOUT,
            blocked: false,
            blockType: null,
            marker: 'page_timeout',
            reason: `Quá trần thời gian dựng trang (${limitMs} ms)`,
            httpStatus: lastHttpStatus,
            url,
            finalUrl: lastUrl,
            title: '',
            html: '',
            jsonResponses: [],
            latencyMs: Date.now() - startedAt,
            pagesUsed,
            maxPages,
          };
        }
        return {
          ok: false,
          status: RENDER_STATUS.RENDER_ERROR,
          blocked: false,
          blockType: null,
          marker: 'render_error',
          reason: `Lỗi dựng trang bằng trình duyệt: ${outcome.__error?.message || 'không rõ nguyên nhân'}`,
          httpStatus: lastHttpStatus,
          url,
          finalUrl: lastUrl,
          title: '',
          html: '',
          jsonResponses: [],
          latencyMs: Date.now() - startedAt,
          pagesUsed,
          maxPages,
        };
      }

      return outcome;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      await safeClose(page);
      await safeClose(context);
    }
  }

  async function close() {
    closed = true;
    const current = browser;
    browser = null;
    await safeClose(current);
  }

  function getStats() {
    return { pagesUsed, maxPages, pageTimeoutMs: defaultPageTimeoutMs, closed };
  }

  return { renderPage, close, getStats };
}

export async function renderPage(url, options = {}) {
  const session = createRenderSession({ ...options, maxPages: 1 });
  try {
    return await session.renderPage(url, options);
  } finally {
    await session.close();
  }
}
