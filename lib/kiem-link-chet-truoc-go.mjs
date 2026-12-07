/**
 * Module kiem tra va chan link chet truoc khi boc go.isclix.com.
 * Chi chay o vong nen trong qa\vong-du-lieu.ps1 truoc buoc export-studio-bundle,
 * KHONG goi mang trong luong /go nong cua Cloudflare Workers.
 * Node 20+ ESM, 0 thu vien ngoai.
 */

export const MAX_TIMEOUT_MS = 4000;
export const DEFAULT_TIMEOUT_MS = 4000;
export const DEFAULT_MAX_REDIRECTS = 5;
export const DEFAULT_MAX_BODY_BYTES = 16384;
export const DEFAULT_CONCURRENCY = 5;
export const DEFAULT_PER_HOST_CONCURRENCY = 2;
export const DEFAULT_PER_HOST_DELAY_MS = 250;

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const STATUS = Object.freeze({
  ALIVE: 'ALIVE',
  DEAD_LINK: 'DEAD_LINK',
  UNKNOWN_BOT_BLOCK: 'UNKNOWN_BOT_BLOCK',
  TIMEOUT: 'TIMEOUT',
  REDIRECT_LOOP: 'REDIRECT_LOOP',
  TOO_MANY_REDIRECTS: 'TOO_MANY_REDIRECTS',
  STATIC_BLOCKED: 'STATIC_BLOCKED',
  SKIPPED_AFFILIATE_WRAPPER: 'SKIPPED_AFFILIATE_WRAPPER',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  NETWORK_ERROR: 'NETWORK_ERROR',
  UNPROBED: 'UNPROBED',
});

export const ACTION = Object.freeze({
  KEEP_AND_WRAP: 'KEEP_AND_WRAP',
  KEEP_ALREADY_WRAPPED: 'KEEP_ALREADY_WRAPPED',
  DROP_ITEM: 'DROP_ITEM',
});

export const AFFILIATE_WRAPPER_DOMAINS = Object.freeze([
  // AccessTrade / Isclix
  'isclix.com',
  'go.isclix.com',
  'accesstrade.vn',
  'click.accesstrade.vn',
  'fast.accesstrade.vn',
  'pub.accesstrade.vn',
  'go.accesstrade.vn',
  'accesstrade.com',
  'accesstrade.net',
  'accesstrade.global',
  'shorten.asia',
  'atlink.vn',
  // Link rut gon da boc tiep thi cua cac san
  's.shopee.vn',
  'shp.ee',
  'vn.shp.ee',
  'shope.ee',
  's.lazada.vn',
  'c.lazada.vn',
  'vt.tiktok.com',
  'vm.tiktok.com',
  'ti.ki',
]);

export const DEFAULT_ALLOWED_DOMAINS = Object.freeze([
  'shopee.vn',
  'lazada.vn',
  'tiki.vn',
  'tiktok.com',
  'shop.tiktok.com',
  'sendo.vn',
  'hasaki.vn',
  'fahasa.com',
  'thegioididong.com',
  'dienmayxanh.com',
  'bachhoaxanh.com',
  'fptshop.com.vn',
  'cellphones.com.vn',
  'nguyenkim.com',
  'grab.com',
  'food.grab.com',
  'shopeefood.vn',
  'be.com.vn',
  'xanhsm.com',
  'klook.com',
  'traveloka.com',
  'vexere.com',
  'cgv.vn',
  'lottecinemavn.com',
  'galaxycine.vn',
]);

const ACCESSTRADE_HOST_RE = /(?:^|\.)(?:accesstrade|isclix)\.[a-z]{2,}(?:\.[a-z]{2,})?$/;

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'com.vn',
  'net.vn',
  'org.vn',
  'edu.vn',
  'gov.vn',
  'co.uk',
  'com.sg',
  'co.id',
]);

const REDIRECT_HTTP_CODES = new Set([301, 302, 303, 307, 308]);

const DEAD_STATUS_VALUES = new Set([
  'dead',
  'dead_link',
  'deadlink',
  'deleted',
  'removed',
  'not_found',
  'notfound',
  '404',
  '410',
]);

const EXPIRED_STATUS_VALUES = new Set([
  'expired',
  'het_han',
  'hethan',
  'ended',
  'inactive',
  'disabled',
]);

const OUT_OF_STOCK_STATUS_VALUES = new Set([
  'out_of_stock',
  'outofstock',
  'sold_out',
  'soldout',
  'het_hang',
  'hethang',
  'unavailable',
]);

const STATIC_ERROR_PATH_RE =
  /(?:^|\/)(?:404|410|error|errors|not-found|notfound|page-not-found|product-not-found|item-not-found|item-deleted|product-deleted|deleted|unavailable)(?:\.html?)?(?:\/|$)/i;

const STATIC_ERROR_QUERY_RE =
  /(?:^|[?&])(?:error|err|status)=(?:404|410|not_found|notfound|deleted|unavailable)(?:&|$)/i;

const CAPTCHA_URL_RE =
  /(?:^|\/)(?:captcha|verify\/captcha|verify\/traffic|security-check|bot-check|anti-bot|punish|_____tmd_____|baxia|cdn-cgi\/l\/chk|cdn-cgi\/challenge|sorry\/index)(?:\/|$|\?)|(?:^|[?&])(?:captcha|x5secdata|cf_chl_|__cf_chl_)/i;

const BOT_BLOCK_REDIRECT_PATH_RE =
  /(?:^|\/)(?:captcha|verify\/captcha|verify\/traffic|security-check|bot-check|anti-bot|punish|_____tmd_____|baxia|cdn-cgi\/l\/chk|cdn-cgi\/challenge|sorry\/index|buyer\/login|account\/login|user\/login|login)(?:\/|$|\?)|(?:^|[?&])(?:captcha|x5secdata|cf_chl_|__cf_chl_)/i;

const BOT_BLOCK_REDIRECT_HOST_RE =
  /(?:^|\.)(?:challenges\.cloudflare\.com|captcha\.|verify\.|sec\.|security\.|baxia\.|passport\.|accounts\.|waf\.)/i;

const SOFT_BOT_BLOCK_PATTERNS = [
  /verify you are human/i,
  /attention required!?\s*\|\s*cloudflare/i,
  /just a moment\.\.\./i,
  /cf-challenge|cdn-cgi\/challenge|challenges\.cloudflare\.com/i,
  /access denied/i,
  /too many requests/i,
  /unusual traffic/i,
  /robot check|are you a robot/i,
  /xac minh ban khong phai robot|xác minh bạn không phải (?:người máy|robot)/i,
  /vui lòng xác minh|vui long xac minh/i,
  /x5secdata|_____tmd_____|\/punish\b/i,
];

const SOFT_404_PATTERNS = [
  /sản phẩm không tồn tại|san pham khong ton tai/i,
  /sản phẩm này không tồn tại|san pham nay khong ton tai/i,
  /sản phẩm đã bị xóa|san pham da bi xoa|sản phẩm đã bị xoá/i,
  /sản phẩm ngừng kinh doanh|san pham ngung kinh doanh/i,
  /không tìm thấy sản phẩm|khong tim thay san pham/i,
  /không tìm thấy trang|khong tim thay trang/i,
  /trang không tồn tại|trang khong ton tai/i,
  /rất tiếc,?\s*trang bạn tìm không tồn tại/i,
  /product not found/i,
  /item not found/i,
  /page not found/i,
  /this (?:product|item|listing) is no longer available/i,
  /item (?:does not exist|has been removed|was deleted)/i,
  /error\s*404|404\s*not\s*found/i,
];

function normalizeHost(hostname) {
  if (typeof hostname !== 'string') return '';
  return hostname.trim().toLowerCase().replace(/\.$/, '');
}

export function clampTimeoutMs(timeoutMs) {
  const parsed = Number(timeoutMs);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(Math.floor(parsed), 50), MAX_TIMEOUT_MS);
}

function clampMaxRedirects(maxRedirects) {
  const parsed = Number(maxRedirects);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_MAX_REDIRECTS;
  return Math.min(Math.floor(parsed), 10);
}

function clampConcurrency(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_CONCURRENCY;
  return Math.min(Math.floor(parsed), 20);
}

function clampPerHostConcurrency(value, maxTotal) {
  const parsed = Number(value);
  const base =
    !Number.isFinite(parsed) || parsed < 1
      ? DEFAULT_PER_HOST_CONCURRENCY
      : Math.min(Math.floor(parsed), 5);
  return Math.min(base, maxTotal);
}

function clampPerHostDelayMs(value) {
  if (value == null || value === '') return DEFAULT_PER_HOST_DELAY_MS;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_PER_HOST_DELAY_MS;
  return Math.min(Math.floor(parsed), 5000);
}

function getNowMs(nowOption) {
  if (typeof nowOption === 'function') {
    const value = Number(nowOption());
    return Number.isFinite(value) ? value : Date.now();
  }
  if (nowOption instanceof Date) {
    const value = nowOption.getTime();
    return Number.isFinite(value) ? value : Date.now();
  }
  if (typeof nowOption === 'number' && Number.isFinite(nowOption)) {
    return nowOption;
  }
  return Date.now();
}

function parseTimestampMs(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Ho tro ca giay Unix (10 chu so) va mili-giay Unix
    return value > 0 && value < 1e11 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      return parseTimestampMs(Number(trimmed));
    }
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function isHostInList(hostname, domainList) {
  const host = normalizeHost(hostname);
  if (!host || !Array.isArray(domainList) || domainList.length === 0) {
    return false;
  }
  for (const rawDomain of domainList) {
    const domain = normalizeHost(rawDomain);
    if (!domain) continue;
    if (host === domain || host.endsWith(`.${domain}`)) {
      return true;
    }
  }
  return false;
}

export function isAffiliateWrapperHost(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (isHostInList(host, AFFILIATE_WRAPPER_DOMAINS)) return true;
  return ACCESSTRADE_HOST_RE.test(host);
}

export function isAllowedDestinationHost(hostname, allowedDomains = DEFAULT_ALLOWED_DOMAINS) {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (isAffiliateWrapperHost(host)) return false;
  return isHostInList(host, allowedDomains);
}

export function getHostRateLimitKey(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return '';
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) return host;
  const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return `${labels[labels.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

export function normalizeForLoop(urlStr) {
  try {
    const parsed = new URL(urlStr);
    parsed.hash = '';
    if (
      (parsed.protocol === 'https:' && parsed.port === '443') ||
      (parsed.protocol === 'http:' && parsed.port === '80')
    ) {
      parsed.port = '';
    }
    parsed.hostname = normalizeHost(parsed.hostname);
    return parsed.toString();
  } catch {
    return String(urlStr || '').trim();
  }
}

export function extractDestinationUrl(record) {
  if (typeof record === 'string') return record.trim();
  if (!record || typeof record !== 'object') return '';
  const candidates = [
    record.destinationUrl,
    record.targetUrl,
    record.originUrl,
    record.productUrl,
    record.url,
    record.link,
    record.href,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return '';
}

export function detectPlatformSlug(record, urlString = '') {
  const fields =
    record && typeof record === 'object'
      ? [record.san, record.platform, record.merchant, record.store, record.source]
      : [];

  for (const raw of fields) {
    if (typeof raw !== 'string') continue;
    const lower = raw.trim().toLowerCase();
    if (!lower) continue;
    if (lower.includes('shopee')) return 'shopee';
    if (lower.includes('lazada')) return 'lazada';
    if (lower.includes('tiki')) return 'tiki';
    if (lower.includes('tiktok')) return 'tiktok';
    if (lower.includes('sendo')) return 'sendo';
  }

  const candidateUrl = urlString || extractDestinationUrl(record);
  if (candidateUrl) {
    try {
      const host = normalizeHost(new URL(candidateUrl).hostname);
      if (isHostInList(host, ['shopee.vn', 'shp.ee', 'shope.ee'])) return 'shopee';
      if (isHostInList(host, ['lazada.vn'])) return 'lazada';
      if (isHostInList(host, ['tiki.vn', 'ti.ki'])) return 'tiki';
      if (isHostInList(host, ['tiktok.com'])) return 'tiktok';
      if (isHostInList(host, ['sendo.vn'])) return 'sendo';
    } catch {
      // Bo qua URL khong phan tich duoc
    }
  }

  return null;
}

function checkRecordLifecycleFlags(record, nowMs) {
  if (!record || typeof record !== 'object') return null;

  const statusCandidates = [record.status, record.state, record.availability]
    .filter((v) => typeof v === 'string')
    .map((v) => v.trim().toLowerCase());

  if (
    record.deadLink === true ||
    record.isDeadLink === true ||
    record.isDead === true ||
    record.deleted === true ||
    record.isDeleted === true ||
    statusCandidates.some((s) => DEAD_STATUS_VALUES.has(s))
  ) {
    return { reason: 'FLAGGED_DEAD_LINK', isDead: true };
  }

  if (
    record.expired === true ||
    record.isExpired === true ||
    statusCandidates.some((s) => EXPIRED_STATUS_VALUES.has(s))
  ) {
    return { reason: 'FLAGGED_EXPIRED', isDead: true };
  }

  const expiryFields = [
    record.expiresAt,
    record.expiredAt,
    record.endAt,
    record.validUntil,
    record.hanDung,
  ];
  for (const field of expiryFields) {
    const ts = parseTimestampMs(field);
    if (ts !== null && ts <= nowMs) {
      return { reason: 'FLAGGED_EXPIRED', isDead: true };
    }
  }

  if (
    record.outOfStock === true ||
    record.isOutOfStock === true ||
    record.soldOut === true ||
    record.inStock === false ||
    record.stock === 0 ||
    statusCandidates.some((s) => OUT_OF_STOCK_STATUS_VALUES.has(s))
  ) {
    return { reason: 'FLAGGED_OUT_OF_STOCK', isDead: true };
  }

  return null;
}

export function checkStaticUrl(rawUrl, options = {}) {
  const allowedDomains = options.allowedDomains || DEFAULT_ALLOWED_DOMAINS;

  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'EMPTY_URL',
      isDead: true,
      isAffiliateWrapper: false,
      url: null,
      hostname: null,
    };
  }

  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'INVALID_URL',
      isDead: true,
      isAffiliateWrapper: false,
      url: trimmed,
      hostname: null,
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'INVALID_PROTOCOL',
      isDead: true,
      isAffiliateWrapper: false,
      url: trimmed,
      hostname: normalizeHost(parsed.hostname) || null,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'INVALID_URL_CREDENTIALS',
      isDead: true,
      isAffiliateWrapper: false,
      url: parsed.toString(),
      hostname: normalizeHost(parsed.hostname) || null,
    };
  }

  const host = normalizeHost(parsed.hostname);
  if (isAffiliateWrapperHost(host)) {
    return {
      pass: false,
      status: STATUS.SKIPPED_AFFILIATE_WRAPPER,
      reason: 'ALREADY_AFFILIATE_WRAPPER',
      isDead: false,
      isAffiliateWrapper: true,
      url: parsed.toString(),
      hostname: host,
    };
  }

  if (!isAllowedDestinationHost(host, allowedDomains)) {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'DISALLOWED_DOMAIN',
      isDead: true,
      isAffiliateWrapper: false,
      url: parsed.toString(),
      hostname: host,
    };
  }

  const pathAndQuery = `${parsed.pathname}${parsed.search}`;
  if (CAPTCHA_URL_RE.test(pathAndQuery)) {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'STATIC_CAPTCHA_URL',
      isDead: true,
      isAffiliateWrapper: false,
      url: parsed.toString(),
      hostname: host,
    };
  }

  if (STATIC_ERROR_PATH_RE.test(parsed.pathname) || STATIC_ERROR_QUERY_RE.test(parsed.search)) {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'STATIC_ERROR_URL',
      isDead: true,
      isAffiliateWrapper: false,
      url: parsed.toString(),
      hostname: host,
    };
  }

  return {
    pass: true,
    status: STATUS.UNPROBED,
    reason: 'STATIC_OK',
    isDead: false,
    isAffiliateWrapper: false,
    url: parsed.toString(),
    hostname: host,
  };
}

export function classifyRecordStatic(record, options = {}) {
  if (record == null) {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: 'EMPTY_RECORD',
      isDead: true,
      isAffiliateWrapper: false,
      url: null,
      hostname: null,
      platform: null,
    };
  }

  const nowMs = getNowMs(options.now);
  const url = extractDestinationUrl(record);
  const platform = detectPlatformSlug(record, url);

  const flagResult = checkRecordLifecycleFlags(record, nowMs);
  if (flagResult) {
    return {
      pass: false,
      status: STATUS.STATIC_BLOCKED,
      reason: flagResult.reason,
      isDead: flagResult.isDead,
      isAffiliateWrapper: false,
      url: url || null,
      hostname: null,
      platform,
    };
  }

  const urlCheck = checkStaticUrl(url, options);
  return {
    ...urlCheck,
    platform,
  };
}

function getHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    const val = headers.get(name);
    return typeof val === 'string' ? val : '';
  }
  if (typeof headers === 'object') {
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target && typeof v === 'string') {
        return v;
      }
    }
  }
  return '';
}

async function cancelBodyQuietly(res) {
  try {
    if (res?.body && typeof res.body.cancel === 'function') {
      await res.body.cancel();
    }
  } catch {
    // Bo qua loi dong stream
  }
}

async function readBodySnippet(res, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  if (!res) return '';
  try {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });
      const parts = [];
      let total = 0;
      try {
        while (total < maxBytes) {
          const { value, done } = await reader.read();
          if (done || !value) break;
          const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
          const slice =
            total + bytes.byteLength > maxBytes
              ? bytes.subarray(0, maxBytes - total)
              : bytes;
          parts.push(decoder.decode(slice, { stream: true }));
          total += slice.byteLength;
        }
        parts.push(decoder.decode());
      } finally {
        try {
          await reader.cancel();
        } catch {
          // Bo qua loi huy reader
        }
      }
      return parts.join('');
    }
    if (typeof res.text === 'function') {
      const text = await res.text();
      return typeof text === 'string' ? text.slice(0, maxBytes) : '';
    }
  } catch {
    return '';
  }
  return '';
}

async function readBodySnippetWithTimeout(res, maxBytes, remainingMs) {
  if (remainingMs <= 0) {
    await cancelBodyQuietly(res);
    const err = new Error('Probe body timeout');
    err.name = 'AbortError';
    throw err;
  }

  let timerId;
  const timeoutPromise = new Promise((_resolve, reject) => {
    timerId = setTimeout(() => {
      cancelBodyQuietly(res);
      const err = new Error(`Probe body timeout after ${remainingMs}ms`);
      err.name = 'AbortError';
      reject(err);
    }, remainingMs);
  });

  try {
    const readPromise = readBodySnippet(res, maxBytes);
    readPromise.catch(() => {});
    return await Promise.race([readPromise, timeoutPromise]);
  } finally {
    clearTimeout(timerId);
  }
}

export function extractVisibleText(rawHtml) {
  if (typeof rawHtml !== 'string' || rawHtml.length === 0) return '';
  return rawHtml
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)/gi, ' ')
    .replace(/<template\b[^>]*>[\s\S]*?(?:<\/template\s*>|$)/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?(?:<\/svg\s*>|$)/gi, ' ')
    .replace(/<[^>]*?(?:>|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inspectTextBody(rawSnippet) {
  if (!rawSnippet || typeof rawSnippet !== 'string') return null;

  for (const pattern of SOFT_BOT_BLOCK_PATTERNS) {
    if (pattern.test(rawSnippet)) {
      return {
        status: STATUS.UNKNOWN_BOT_BLOCK,
        isDead: false,
        isBotBlock: true,
        reason: 'SOFT_BOT_BLOCK',
      };
    }
  }

  const visibleText = extractVisibleText(rawSnippet);
  if (!visibleText) return null;

  for (const pattern of SOFT_404_PATTERNS) {
    if (pattern.test(visibleText)) {
      return {
        status: STATUS.DEAD_LINK,
        isDead: true,
        isBotBlock: false,
        reason: 'SOFT_404_PRODUCT_NOT_FOUND',
      };
    }
  }

  return null;
}

async function fetchWithTimeout(fetchImpl, url, init, remainingMs) {
  const controller = new AbortController();
  let timerId;
  let timedOut = false;

  const timeoutPromise = new Promise((_resolve, reject) => {
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      const err = new Error(`Probe timeout after ${remainingMs}ms`);
      err.name = 'AbortError';
      reject(err);
    }, remainingMs);
  });

  try {
    const fetchPromise = Promise.resolve().then(() =>
      fetchImpl(url, { ...init, signal: controller.signal })
    );
    fetchPromise.catch(() => {});
    return await Promise.race([fetchPromise, timeoutPromise]);
  } catch (err) {
    if (timedOut || controller.signal.aborted) {
      const abortErr = new Error(err?.message || 'Probe timeout');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Kiem tra URL dich o vong nen truoc export-studio-bundle.
 * Khong bao gio goi host trong AFFILIATE_WRAPPER_DOMAINS hoac AccessTrade.
 * Dung HEAD truoc, roi ve GET Range nhe khi san tra 405/501,
 * ap dung timeout cung <= 4000ms va phan biet ro UNKNOWN_BOT_BLOCK voi DEAD_LINK.
 */
export async function probeDestinationUrl(url, options = {}) {
  const startMs = Date.now();
  const checkedAt = new Date(getNowMs(options.now)).toISOString();
  const allowedDomains = options.allowedDomains || DEFAULT_ALLOWED_DOMAINS;
  const effectiveTimeoutMs = clampTimeoutMs(options.timeoutMs);
  const effectiveMaxRedirects = clampMaxRedirects(options.maxRedirects);
  const maxBodyBytes =
    Number.isFinite(Number(options.maxBodyBytes)) && Number(options.maxBodyBytes) > 0
      ? Math.min(Math.floor(Number(options.maxBodyBytes)), 65536)
      : DEFAULT_MAX_BODY_BYTES;

  const makeResult = (fields) => ({
    status: STATUS.NETWORK_ERROR,
    ok: false,
    isDead: false,
    isBotBlock: false,
    isAffiliateWrapper: false,
    reason: 'UNKNOWN',
    httpStatus: null,
    methodUsed: null,
    finalUrl: null,
    redirectChain: [],
    networkCalls: 0,
    elapsedMs: Math.max(0, Date.now() - startMs),
    checkedAt,
    ...fields,
  });

  const staticCheck = checkStaticUrl(url, { allowedDomains });
  if (!staticCheck.pass) {
    return makeResult({
      status: staticCheck.status,
      ok: false,
      isDead: staticCheck.isDead,
      isBotBlock: false,
      isAffiliateWrapper: staticCheck.isAffiliateWrapper,
      reason: staticCheck.reason,
      finalUrl: staticCheck.url,
      networkCalls: 0,
    });
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return makeResult({
      status: STATUS.NETWORK_ERROR,
      reason: 'FETCH_NOT_AVAILABLE',
      finalUrl: staticCheck.url,
    });
  }

  const baseHeaders = {
    'user-agent': options.userAgent || DEFAULT_USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
    ...(options.headers && typeof options.headers === 'object' ? options.headers : {}),
  };

  const deadline = startMs + effectiveTimeoutMs;
  let currentUrl = staticCheck.url;
  const visited = new Set([normalizeForLoop(currentUrl)]);
  const redirectChain = [currentUrl];
  let networkCalls = 0;
  let methodUsed = null;

  try {
    for (let hop = 0; hop <= effectiveMaxRedirects; hop += 1) {
      let remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        return makeResult({
          status: STATUS.TIMEOUT,
          reason: 'PROBE_TIMEOUT',
          methodUsed,
          finalUrl: currentUrl,
          redirectChain,
          networkCalls,
        });
      }

      methodUsed = 'HEAD';
      networkCalls += 1;
      let res = await fetchWithTimeout(
        fetchImpl,
        currentUrl,
        { method: 'HEAD', redirect: 'manual', headers: baseHeaders },
        remainingMs
      );

      let httpStatus = Number(res?.status);
      if (httpStatus === 405 || httpStatus === 501) {
        await cancelBodyQuietly(res);
        remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          return makeResult({
            status: STATUS.TIMEOUT,
            reason: 'PROBE_TIMEOUT',
            methodUsed,
            finalUrl: currentUrl,
            redirectChain,
            networkCalls,
          });
        }
        methodUsed = 'GET';
        networkCalls += 1;
        res = await fetchWithTimeout(
          fetchImpl,
          currentUrl,
          {
            method: 'GET',
            redirect: 'manual',
            headers: { ...baseHeaders, Range: 'bytes=0-8191' },
          },
          remainingMs
        );
        httpStatus = Number(res?.status);
      }

      if (REDIRECT_HTTP_CODES.has(httpStatus)) {
        await cancelBodyQuietly(res);
        const location = getHeader(res?.headers, 'location').trim();
        if (!location) {
          return makeResult({
            status: STATUS.UPSTREAM_ERROR,
            reason: 'REDIRECT_WITHOUT_LOCATION',
            httpStatus,
            methodUsed,
            finalUrl: currentUrl,
            redirectChain,
            networkCalls,
          });
        }

        let nextParsed;
        try {
          nextParsed = new URL(location, currentUrl);
        } catch {
          return makeResult({
            status: STATUS.DEAD_LINK,
            isDead: true,
            reason: 'INVALID_REDIRECT_LOCATION',
            httpStatus,
            methodUsed,
            finalUrl: currentUrl,
            redirectChain,
            networkCalls,
          });
        }

        if (nextParsed.protocol !== 'https:' && nextParsed.protocol !== 'http:') {
          return makeResult({
            status: STATUS.STATIC_BLOCKED,
            isDead: true,
            reason: 'INVALID_REDIRECT_PROTOCOL',
            httpStatus,
            methodUsed,
            finalUrl: nextParsed.toString(),
            redirectChain,
            networkCalls,
          });
        }

        const nextUrl = nextParsed.toString();
        const nextHost = normalizeHost(nextParsed.hostname);
        const nextPathAndQuery = `${nextParsed.pathname}${nextParsed.search}`;

        if (isAffiliateWrapperHost(nextHost)) {
          redirectChain.push(nextUrl);
          return makeResult({
            status: STATUS.SKIPPED_AFFILIATE_WRAPPER,
            isDead: false,
            isAffiliateWrapper: true,
            reason: 'REDIRECT_TO_AFFILIATE_WRAPPER',
            httpStatus,
            methodUsed,
            finalUrl: nextUrl,
            redirectChain,
            networkCalls,
          });
        }

        if (
          BOT_BLOCK_REDIRECT_PATH_RE.test(nextPathAndQuery) ||
          BOT_BLOCK_REDIRECT_HOST_RE.test(nextHost)
        ) {
          redirectChain.push(nextUrl);
          return makeResult({
            status: STATUS.UNKNOWN_BOT_BLOCK,
            isBotBlock: true,
            isDead: false,
            reason: 'REDIRECT_TO_BOT_CHALLENGE',
            httpStatus,
            methodUsed,
            finalUrl: nextUrl,
            redirectChain,
            networkCalls,
          });
        }

        if (
          STATIC_ERROR_PATH_RE.test(nextParsed.pathname) ||
          STATIC_ERROR_QUERY_RE.test(nextParsed.search)
        ) {
          redirectChain.push(nextUrl);
          return makeResult({
            status: STATUS.DEAD_LINK,
            isDead: true,
            reason: 'REDIRECT_TO_ERROR_PAGE',
            httpStatus,
            methodUsed,
            finalUrl: nextUrl,
            redirectChain,
            networkCalls,
          });
        }

        if (!isAllowedDestinationHost(nextHost, allowedDomains)) {
          redirectChain.push(nextUrl);
          return makeResult({
            status: STATUS.UPSTREAM_ERROR,
            isDead: false,
            reason: 'DISALLOWED_REDIRECT_DOMAIN',
            httpStatus,
            methodUsed,
            finalUrl: nextUrl,
            redirectChain,
            networkCalls,
          });
        }

        const normNext = normalizeForLoop(nextUrl);
        if (visited.has(normNext)) {
          redirectChain.push(nextUrl);
          return makeResult({
            status: STATUS.REDIRECT_LOOP,
            isDead: true,
            reason: 'REDIRECT_LOOP',
            httpStatus,
            methodUsed,
            finalUrl: nextUrl,
            redirectChain,
            networkCalls,
          });
        }

        if (hop === effectiveMaxRedirects) {
          redirectChain.push(nextUrl);
          return makeResult({
            status: STATUS.TOO_MANY_REDIRECTS,
            isDead: true,
            reason: 'TOO_MANY_REDIRECTS',
            httpStatus,
            methodUsed,
            finalUrl: nextUrl,
            redirectChain,
            networkCalls,
          });
        }

        visited.add(normNext);
        redirectChain.push(nextUrl);
        currentUrl = nextUrl;
        continue;
      }

      if (httpStatus === 404 || httpStatus === 410) {
        await cancelBodyQuietly(res);
        return makeResult({
          status: STATUS.DEAD_LINK,
          isDead: true,
          reason: httpStatus === 410 ? 'HTTP_410_GONE' : 'HTTP_404_NOT_FOUND',
          httpStatus,
          methodUsed,
          finalUrl: currentUrl,
          redirectChain,
          networkCalls,
        });
      }

      if (httpStatus === 403 || httpStatus === 429 || httpStatus === 401) {
        await cancelBodyQuietly(res);
        const reason =
          httpStatus === 429
            ? 'HTTP_429_RATE_LIMITED'
            : httpStatus === 401
              ? 'HTTP_401_AUTH_REQUIRED'
              : 'HTTP_403_BOT_BLOCK';
        return makeResult({
          status: STATUS.UNKNOWN_BOT_BLOCK,
          isBotBlock: true,
          isDead: false,
          reason,
          httpStatus,
          methodUsed,
          finalUrl: currentUrl,
          redirectChain,
          networkCalls,
        });
      }

      if (httpStatus >= 200 && httpStatus < 300) {
        if (methodUsed === 'GET') {
          const contentType = getHeader(res?.headers, 'content-type').toLowerCase();
          const shouldInspectText =
            !contentType ||
            contentType.includes('text/html') ||
            contentType.includes('application/xhtml') ||
            contentType.includes('text/plain');

          if (shouldInspectText) {
            remainingMs = deadline - Date.now();
            const snippet = await readBodySnippetWithTimeout(res, maxBodyBytes, remainingMs);
            const softVerdict = inspectTextBody(snippet);
            if (softVerdict) {
              return makeResult({
                status: softVerdict.status,
                ok: false,
                isDead: softVerdict.isDead,
                isBotBlock: softVerdict.isBotBlock,
                reason: softVerdict.reason,
                httpStatus,
                methodUsed,
                finalUrl: currentUrl,
                redirectChain,
                networkCalls,
              });
            }
          } else {
            await cancelBodyQuietly(res);
          }
        } else {
          await cancelBodyQuietly(res);
        }

        return makeResult({
          status: STATUS.ALIVE,
          ok: true,
          isDead: false,
          isBotBlock: false,
          reason: `HTTP_${httpStatus}`,
          httpStatus,
          methodUsed,
          finalUrl: currentUrl,
          redirectChain,
          networkCalls,
        });
      }

      await cancelBodyQuietly(res);

      return makeResult({
        status: STATUS.UPSTREAM_ERROR,
        isDead: false,
        reason: Number.isFinite(httpStatus) ? `HTTP_${httpStatus}` : 'INVALID_HTTP_STATUS',
        httpStatus: Number.isFinite(httpStatus) ? httpStatus : null,
        methodUsed,
        finalUrl: currentUrl,
        redirectChain,
        networkCalls,
      });
    }

    return makeResult({
      status: STATUS.TOO_MANY_REDIRECTS,
      isDead: true,
      reason: 'TOO_MANY_REDIRECTS',
      methodUsed,
      finalUrl: currentUrl,
      redirectChain,
      networkCalls,
    });
  } catch (err) {
    const isAbort =
      err?.name === 'AbortError' ||
      err?.name === 'TimeoutError' ||
      err?.code === 'ABORT_ERR';

    if (isAbort) {
      return makeResult({
        status: STATUS.TIMEOUT,
        reason: 'PROBE_TIMEOUT',
        methodUsed,
        finalUrl: currentUrl,
        redirectChain,
        networkCalls,
      });
    }

    return makeResult({
      status: STATUS.NETWORK_ERROR,
      reason: 'NETWORK_ERROR',
      methodUsed,
      finalUrl: currentUrl,
      redirectChain,
      networkCalls,
    });
  }
}

/**
 * Cong quyet dinh truoc khi boc go.isclix.com va xuat export-studio-bundle.
 * Khong co safeFallbackUrl: moi DEAD_LINK hoac ban ghi loi/het han deu DROP_ITEM (keepItem: false).
 * UNKNOWN_BOT_BLOCK (403/429/401/trang chong may) luon giu mon (keepItem: true, allowWrap: true).
 */
export function guardBeforeAffiliateWrap(record, probeResult = null, options = {}) {
  const staticCheck = classifyRecordStatic(record, options);

  if (staticCheck.status === STATUS.SKIPPED_AFFILIATE_WRAPPER) {
    return {
      action: ACTION.KEEP_ALREADY_WRAPPED,
      keepItem: true,
      allowWrap: false,
      status: STATUS.SKIPPED_AFFILIATE_WRAPPER,
      reason: staticCheck.reason,
      detailReason: staticCheck.reason,
      isDead: false,
      isBotBlock: false,
      isAffiliateWrapper: true,
      shouldRetry: false,
    };
  }

  if (!staticCheck.pass) {
    return {
      action: ACTION.DROP_ITEM,
      keepItem: false,
      allowWrap: false,
      status: STATUS.STATIC_BLOCKED,
      reason: staticCheck.reason,
      detailReason: staticCheck.reason,
      isDead: true,
      isBotBlock: false,
      isAffiliateWrapper: false,
      shouldRetry: false,
    };
  }

  if (!probeResult || typeof probeResult !== 'object') {
    return {
      action: ACTION.KEEP_AND_WRAP,
      keepItem: true,
      allowWrap: true,
      status: STATUS.UNPROBED,
      reason: 'STATIC_PASS_UNPROBED',
      detailReason: 'STATIC_PASS_UNPROBED',
      isDead: false,
      isBotBlock: false,
      isAffiliateWrapper: false,
      shouldRetry: false,
    };
  }

  const status = probeResult.status;

  if (status === STATUS.SKIPPED_AFFILIATE_WRAPPER) {
    return {
      action: ACTION.KEEP_ALREADY_WRAPPED,
      keepItem: true,
      allowWrap: false,
      status: STATUS.SKIPPED_AFFILIATE_WRAPPER,
      reason: probeResult.reason || 'REDIRECT_TO_AFFILIATE_WRAPPER',
      detailReason: probeResult.reason || 'REDIRECT_TO_AFFILIATE_WRAPPER',
      isDead: false,
      isBotBlock: false,
      isAffiliateWrapper: true,
      shouldRetry: false,
    };
  }

  if (
    status === STATUS.DEAD_LINK ||
    probeResult.httpStatus === 404 ||
    probeResult.httpStatus === 410
  ) {
    return {
      action: ACTION.DROP_ITEM,
      keepItem: false,
      allowWrap: false,
      status: STATUS.DEAD_LINK,
      reason: STATUS.DEAD_LINK,
      detailReason: probeResult.reason || STATUS.DEAD_LINK,
      isDead: true,
      isBotBlock: false,
      isAffiliateWrapper: false,
      shouldRetry: false,
    };
  }

  if (status === STATUS.REDIRECT_LOOP || status === STATUS.TOO_MANY_REDIRECTS) {
    return {
      action: ACTION.DROP_ITEM,
      keepItem: false,
      allowWrap: false,
      status,
      reason: status,
      detailReason: probeResult.reason || status,
      isDead: true,
      isBotBlock: false,
      isAffiliateWrapper: false,
      shouldRetry: false,
    };
  }

  if (status === STATUS.STATIC_BLOCKED) {
    return {
      action: ACTION.DROP_ITEM,
      keepItem: false,
      allowWrap: false,
      status: STATUS.STATIC_BLOCKED,
      reason: probeResult.reason || STATUS.STATIC_BLOCKED,
      detailReason: probeResult.reason || STATUS.STATIC_BLOCKED,
      isDead: true,
      isBotBlock: false,
      isAffiliateWrapper: false,
      shouldRetry: false,
    };
  }

  if (
    status === STATUS.UNKNOWN_BOT_BLOCK ||
    probeResult.httpStatus === 403 ||
    probeResult.httpStatus === 429 ||
    probeResult.httpStatus === 401
  ) {
    return {
      action: ACTION.KEEP_AND_WRAP,
      keepItem: true,
      allowWrap: true,
      status: STATUS.UNKNOWN_BOT_BLOCK,
      reason: STATUS.UNKNOWN_BOT_BLOCK,
      detailReason: probeResult.reason || STATUS.UNKNOWN_BOT_BLOCK,
      isDead: false,
      isBotBlock: true,
      isAffiliateWrapper: false,
      shouldRetry: true,
    };
  }

  if (
    status === STATUS.TIMEOUT ||
    status === STATUS.UPSTREAM_ERROR ||
    status === STATUS.NETWORK_ERROR
  ) {
    return {
      action: ACTION.KEEP_AND_WRAP,
      keepItem: true,
      allowWrap: true,
      status,
      reason: status,
      detailReason: probeResult.reason || status,
      isDead: false,
      isBotBlock: false,
      isAffiliateWrapper: false,
      shouldRetry: true,
    };
  }

  return {
    action: ACTION.KEEP_AND_WRAP,
    keepItem: true,
    allowWrap: true,
    status: STATUS.ALIVE,
    reason: STATUS.ALIVE,
    detailReason: probeResult.reason || 'HTTP_200',
    isDead: false,
    isBotBlock: false,
    isAffiliateWrapper: false,
    shouldRetry: false,
  };
}

/**
 * Loc tinh danh sach ban ghi (0 goi mang).
 */
export function filterRecordsStatic(records, options = {}) {
  const list = Array.isArray(records) ? records : [];
  const toProbe = [];
  const keepAlreadyWrapped = [];
  const dropped = [];

  for (const record of list) {
    const check = classifyRecordStatic(record, options);
    if (check.pass) {
      toProbe.push({ record, staticCheck: check });
    } else {
      const guard = guardBeforeAffiliateWrap(record, null, options);
      if (guard.action === ACTION.KEEP_ALREADY_WRAPPED) {
        keepAlreadyWrapped.push({ record, staticCheck: check, guard });
      } else {
        dropped.push({ record, staticCheck: check, guard });
      }
    }
  }

  return {
    toProbe,
    keepAlreadyWrapped,
    dropped,
    summary: {
      total: list.length,
      toProbe: toProbe.length,
      keepAlreadyWrapped: keepAlreadyWrapped.length,
      dropped: dropped.length,
    },
  };
}

/**
 * Vong kiem tra nen theo lo truoc khi boc go.isclix.com va xuat export-studio-bundle.
 * Co gop trung URL, gioi han dong thoi tong (concurrency),
 * gioi han dong thoi theo tung san (perHostConcurrency) va gian nhip (perHostDelayMs).
 */
export async function probeBatchBeforeWrap(records, options = {}) {
  const list = Array.isArray(records) ? records : [];
  const batchNowMs = getNowMs(options.now);
  const evalOptions = { ...options, now: batchNowMs };
  const concurrency = clampConcurrency(options.concurrency);
  const perHostConcurrency = clampPerHostConcurrency(options.perHostConcurrency, concurrency);
  const perHostDelayMs = clampPerHostDelayMs(options.perHostDelayMs);

  const staticChecks = new Array(list.length);
  const uniqueJobsByKey = new Map();
  const pendingJobs = [];

  for (let i = 0; i < list.length; i += 1) {
    const check = classifyRecordStatic(list[i], evalOptions);
    staticChecks[i] = check;
    if (check.pass && check.url) {
      const key = normalizeForLoop(check.url);
      if (!uniqueJobsByKey.has(key)) {
        const job = {
          key,
          url: check.url,
          hostKey: getHostRateLimitKey(check.hostname) || '__unknown__',
          result: null,
        };
        uniqueJobsByKey.set(key, job);
        pendingJobs.push(job);
      }
    }
  }

  if (pendingJobs.length > 0) {
    await new Promise((resolveAll) => {
      const hostInFlight = new Map();
      const hostNextAllowedAt = new Map();
      let totalInFlight = 0;
      let wakeTimer = null;

      const clearWakeTimer = () => {
        if (wakeTimer !== null) {
          clearTimeout(wakeTimer);
          wakeTimer = null;
        }
      };

      const finishIfDone = () => {
        if (pendingJobs.length === 0 && totalInFlight === 0) {
          clearWakeTimer();
          resolveAll();
          return true;
        }
        return false;
      };

      const scheduleNext = () => {
        clearWakeTimer();
        if (finishIfDone()) return;

        while (totalInFlight < concurrency && pendingJobs.length > 0) {
          const now = Date.now();
          let pickedIndex = -1;
          let earliestWaitMs = Infinity;

          for (let i = 0; i < pendingJobs.length; i += 1) {
            const job = pendingJobs[i];
            const activeForHost = hostInFlight.get(job.hostKey) || 0;
            if (activeForHost >= perHostConcurrency) continue;

            const nextAllowed = hostNextAllowedAt.get(job.hostKey) || 0;
            if (nextAllowed <= now) {
              pickedIndex = i;
              break;
            }
            const waitMs = nextAllowed - now;
            if (waitMs < earliestWaitMs) {
              earliestWaitMs = waitMs;
            }
          }

          if (pickedIndex === -1) {
            if (Number.isFinite(earliestWaitMs) && earliestWaitMs > 0) {
              wakeTimer = setTimeout(() => {
                wakeTimer = null;
                scheduleNext();
              }, earliestWaitMs);
            }
            break;
          }

          const [job] = pendingJobs.splice(pickedIndex, 1);
          totalInFlight += 1;
          hostInFlight.set(job.hostKey, (hostInFlight.get(job.hostKey) || 0) + 1);
          if (perHostDelayMs > 0) {
            hostNextAllowedAt.set(job.hostKey, now + perHostDelayMs);
          }

          probeDestinationUrl(job.url, evalOptions)
            .then((probeResult) => {
              job.result = probeResult;
            })
            .catch(() => {
              job.result = {
                status: STATUS.NETWORK_ERROR,
                ok: false,
                isDead: false,
                isBotBlock: false,
                isAffiliateWrapper: false,
                reason: 'NETWORK_ERROR',
                httpStatus: null,
                methodUsed: null,
                finalUrl: job.url,
                redirectChain: [job.url],
                networkCalls: 0,
                elapsedMs: 0,
                checkedAt: new Date(batchNowMs).toISOString(),
              };
            })
            .finally(() => {
              totalInFlight -= 1;
              const remainingForHost = (hostInFlight.get(job.hostKey) || 1) - 1;
              if (remainingForHost <= 0) {
                hostInFlight.delete(job.hostKey);
              } else {
                hostInFlight.set(job.hostKey, remainingForHost);
              }
              scheduleNext();
            });
        }
      };

      scheduleNext();
    });
  }

  const results = new Array(list.length);
  const kept = [];
  const readyToWrap = [];
  const keepAlreadyWrapped = [];
  const dropped = [];
  const botBlocked = [];
  const transientErrors = [];
  let staticBlockedCount = 0;
  let skippedAffiliateWrappersCount = 0;
  let deadLinksCount = 0;

  for (let i = 0; i < list.length; i += 1) {
    const record = list[i];
    const staticCheck = staticChecks[i];
    let probeResult = null;

    if (staticCheck.pass && staticCheck.url) {
      const key = normalizeForLoop(staticCheck.url);
      probeResult = uniqueJobsByKey.get(key)?.result ?? null;
    }

    const guard = guardBeforeAffiliateWrap(record, probeResult, evalOptions);
    const item = { record, staticCheck, probeResult, guard };
    results[i] = item;

    if (guard.keepItem) {
      kept.push(item);
    } else {
      dropped.push(item);
    }

    if (guard.action === ACTION.KEEP_AND_WRAP) {
      readyToWrap.push(item);
    } else if (guard.action === ACTION.KEEP_ALREADY_WRAPPED) {
      keepAlreadyWrapped.push(item);
      skippedAffiliateWrappersCount += 1;
    }

    if (guard.status === STATUS.STATIC_BLOCKED) {
      staticBlockedCount += 1;
    }
    if (guard.isDead && guard.status !== STATUS.STATIC_BLOCKED) {
      deadLinksCount += 1;
    }
    if (guard.isBotBlock) {
      botBlocked.push(item);
    }
    if (
      guard.status === STATUS.TIMEOUT ||
      guard.status === STATUS.UPSTREAM_ERROR ||
      guard.status === STATUS.NETWORK_ERROR
    ) {
      transientErrors.push(item);
    }
  }

  let totalNetworkCalls = 0;
  for (const job of uniqueJobsByKey.values()) {
    totalNetworkCalls += Number(job.result?.networkCalls) || 0;
  }

  return {
    results,
    kept,
    readyToWrap,
    keepAlreadyWrapped,
    dropped,
    botBlocked,
    transientErrors,
    summary: {
      total: list.length,
      kept: kept.length,
      readyToWrap: readyToWrap.length,
      keepAlreadyWrapped: keepAlreadyWrapped.length,
      dropped: dropped.length,
      staticBlocked: staticBlockedCount,
      skippedAffiliateWrappers: skippedAffiliateWrappersCount,
      deadLinks: deadLinksCount,
      botBlocked: botBlocked.length,
      transientErrors: transientErrors.length,
      uniqueProbes: uniqueJobsByKey.size,
      totalNetworkCalls,
    },
  };
}
