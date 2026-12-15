import {createHash} from 'node:crypto';

export const DEFAULT_FETCH_POLICY = Object.freeze({
  timeout_ms: 12_000,
  min_interval_ms: 1_500,
  max_bytes: 2 * 1024 * 1024,
  max_redirects: 2,
});

export const ALLOWED_KINDS = Object.freeze(['rss', 'wpjson', 'telegram', 'html']);
export const ALLOWED_CATEGORIES = Object.freeze(['deal', 'fnb']);
export const ALLOWED_PLATFORMS = Object.freeze(['shopee', 'lazada', 'tiki', 'tiktok', 'cellphones']);

const PLACEHOLDER_URL_RE = /CAN_TDH_DIEN_/i;

const PRIVATE_GROUP_PATTERNS = [
  /(?:^|\.)facebook\.com\/groups\//i,
  /(?:^|\.)fb\.com\/groups\//i,
  /(?:^|\.)zalo\.me\/g\//i,
  /(?:^|\.)chat\.zalo\.me(?:\/|$)/i,
  /(?:^|\.)t\.me\/(?:\+|joinchat\/)/i,
  /(?:^|\.)telegram\.me\/(?:\+|joinchat\/)/i,
];

export const BLOCKED_REDIRECTOR_HOSTS = Object.freeze([
  'isclix.com',
  'accesstrade.vn',
  'accesstrade.com.vn',
  'masoffer.net',
  'masoffer.com',
  'ecomobi.com',
  'ecotrackings.com',
  'adpia.vn',
  'adflex.vn',
  'bit.ly',
  'bitly.com',
  'tinyurl.com',
  'atplink.com',
  'rutgon.me',
  'shorten.asia',
  's.net.vn',
  'bom.so',
  'bom.to',
  'cutt.ly',
  'rebrand.ly',
  'rb.gy',
  'shorturl.at',
  'goo.gl',
  'ow.ly',
  't.co',
  'skimresources.com',
  'rstyle.me',
  'c.lazada.vn',
]);

export const MARKETPLACE_SHORTLINK_HOSTS = Object.freeze([
  's.shopee.vn',
  'shp.ee',
  'shope.ee',
  's.lazada.vn',
  'vt.tiktok.com',
  'vm.tiktok.com',
]);

const UNWRAP_PARAM_KEYS = Object.freeze([
  'url',
  'target',
  'u',
  'dest',
  'destination',
  'redirect',
  'redirect_url',
  'link',
  'deep_link',
]);

const TRACKING_QUERY_KEYS = new Set([
  'fbclid',
  'gclid',
  'msclkid',
  'yclid',
  'dclid',
  'aff_sid',
  'aff_sub',
  'aff_short_key',
  'at_campaign',
  'at_source',
  'at_medium',
  'at_content',
  'click_id',
  'publish_id',
  'sub_id',
  'sub_id1',
  'sub_id2',
  'sub_id3',
  'sub_id4',
  'ref',
  'src',
  'source',
  'af_c_id',
  'pid',
]);

const DISALLOWED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.localdomain',
  '.home.arpa',
  '.corp',
  '.intranet',
];

const BLOCKED_BODY_RE = /captcha|cf-challenge|cf-browser-verification|Just a moment|Attention Required|Access denied|verify you are human|hcaptcha|g-recaptcha|challenges\.cloudflare\.com/i;
const FB_LOGIN_WALL_RE = /id=["']login_form["']|login\/device-based|You must log in to continue|Đăng nhập vào Facebook/i;

const CODE_STOPWORDS = new Set([
  'HTTPS', 'HTTP2', 'HTML5', 'CSS3', 'UTF8', 'UTF16', 'MP3', 'MP4', 'H264', 'H265',
  'USB2', 'USB3', 'WIFI5', 'WIFI6', 'WIFI7', 'IP67', 'IP68', '4K60', '1080P', '720P',
  'IOS17', 'IOS18', 'GEN2', 'GEN3', 'PRO2', 'MAX2', 'S24', 'S25', 'A55', 'A56',
  '15PRO', '16PRO', '17PRO', 'VND', 'CODE', 'VOUCHER', 'COUPON', 'SHOPEE', 'LAZADA',
  'TIKI', 'TIKTOK', 'CLICK', 'LINK', 'NULL', 'TRUE', 'FALSE', 'NONE', 'ERROR',
  'JSON', 'XMLNS', 'CDATA', 'CLASS', 'STYLE', 'WIDTH', 'HEIGHT', 'INDEX', 'PAGE1',
  'PAGE2', 'ITEM1', 'POST1', 'DIV1', 'SPAN1',
]);

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  dong: '₫',
});

const FNB_KEYWORDS_RE = /(?:buffet|combo|giảm|ưu đãi|khuyến mãi|đồng giá|tặng|mua 1 tặng 1|1\+1|vé xem phim|xem phim|bắp nước|cafe|cà phê|trà sữa|lẩu|nướng|pizza|gà rán|voucher|thành viên|happy hour|check-in)/i;

const COPY_FORBIDDEN_RE = /hoa\s+h\u1ed3ng/gi;

function normalizeHost(host) {
  return String(host || '').trim().toLowerCase().replace(/\.$/, '');
}

function stripWww(host) {
  return normalizeHost(host).replace(/^www\./, '');
}

export function hostMatchesList(hostname, baseDomains) {
  const h = normalizeHost(hostname);
  if (!h) return false;
  for (const base of baseDomains) {
    const b = normalizeHost(base);
    if (h === b || h.endsWith(`.${b}`)) return true;
  }
  return false;
}

export function isMarketingRedirectorHost(hostname) {
  return hostMatchesList(hostname, BLOCKED_REDIRECTOR_HOSTS);
}

export function isMarketplaceShortlinkHost(hostname) {
  return hostMatchesList(hostname, MARKETPLACE_SHORTLINK_HOSTS);
}

export function isPrivateOrDisallowedHost(hostname) {
  const h = normalizeHost(hostname);
  if (!h || !h.includes('.')) return true;
  if (h.startsWith('[') || h.includes(':')) return true;
  if (/[\s/\\@]/.test(h)) return true;
  if (h === 'localhost') return true;
  for (const suffix of DISALLOWED_HOST_SUFFIXES) {
    if (h.endsWith(suffix)) return true;
  }
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(h)) return true;
  if (/^(?:\d+|0x[0-9a-f]+)(?:\.(?:\d+|0x[0-9a-f]+))*$/i.test(h)) return true;
  return false;
}

export function isPrivateGroupUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let target = rawUrl.trim();
  try {
    const u = new URL(target);
    target = `${u.hostname}${u.pathname}`;
  } catch {
    // Check raw string fallback if unparseable
  }
  return PRIVATE_GROUP_PATTERNS.some(re => re.test(target));
}

export function assertSafePublicUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('UNSAFE_URL:EMPTY');
  }
  const trimmed = rawUrl.trim();
  if (PLACEHOLDER_URL_RE.test(trimmed)) {
    throw new Error('UNSAFE_URL:PLACEHOLDER');
  }
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    throw new Error('UNSAFE_URL:INVALID');
  }
  if (u.protocol !== 'https:') {
    throw new Error('UNSAFE_URL:HTTPS_ONLY');
  }
  if (u.username || u.password) {
    throw new Error('UNSAFE_URL:CREDENTIALS');
  }
  if (u.port !== '' && u.port !== '443') {
    throw new Error('UNSAFE_URL:PORT');
  }
  if (isPrivateOrDisallowedHost(u.hostname)) {
    throw new Error('UNSAFE_URL:PRIVATE_HOST');
  }
  if (isMarketingRedirectorHost(u.hostname)) {
    throw new Error('UNSAFE_URL:MARKETING_REDIRECTOR');
  }
  if (!options.allowMarketplaceShortlink && isMarketplaceShortlinkHost(u.hostname)) {
    throw new Error('UNSAFE_URL:MARKETPLACE_SHORTLINK');
  }
  if (isPrivateGroupUrl(u.href)) {
    throw new Error('UNSAFE_URL:PRIVATE_GROUP');
  }
  if (options.expectedHost) {
    const expected = stripWww(options.expectedHost);
    const actual = stripWww(u.hostname);
    if (actual !== expected && !actual.endsWith(`.${expected}`)) {
      throw new Error(`UNSAFE_URL:HOST_MISMATCH:${actual}`);
    }
  }
  return u.href;
}

export function validateSourceConfig(src) {
  const errors = [];
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    return {ok: false, errors: ['INVALID_SOURCE_OBJECT']};
  }
  if (typeof src.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,63}$/i.test(src.id)) {
    errors.push('INVALID_ID');
  }
  if (typeof src.name !== 'string' || !src.name.trim()) {
    errors.push('MISSING_NAME');
  }
  if (!ALLOWED_KINDS.includes(src.kind)) {
    errors.push(`INVALID_KIND:${String(src.kind)}`);
  }
  if (!ALLOWED_CATEGORIES.includes(src.category)) {
    errors.push(`INVALID_CATEGORY:${String(src.category)}`);
  }
  if (typeof src.host !== 'string' || !src.host.trim() || isPrivateOrDisallowedHost(src.host)) {
    errors.push('INVALID_HOST');
  }
  if (src.enabled === true && src.can_xac_minh_url === true) {
    errors.push('ENABLED_UNVERIFIED_SOURCE');
  }
  if (PLACEHOLDER_URL_RE.test(String(src.url || ''))) {
    errors.push('PLACEHOLDER_URL');
  }
  try {
    assertSafePublicUrl(src.url, {expectedHost: src.host});
  } catch (e) {
    errors.push(`INVALID_URL:${e.message}`);
  }
  if (src.fallback_urls !== undefined) {
    if (!Array.isArray(src.fallback_urls)) {
      errors.push('INVALID_FALLBACK_URLS');
    } else {
      for (const fb of src.fallback_urls) {
        if (PLACEHOLDER_URL_RE.test(String(fb || ''))) {
          errors.push('PLACEHOLDER_FALLBACK_URL');
          continue;
        }
        try {
          assertSafePublicUrl(fb, {expectedHost: src.host});
        } catch (e) {
          errors.push(`INVALID_FALLBACK_URL:${e.message}`);
        }
      }
    }
  }
  if (src.max_pages !== undefined) {
    const mp = Number(src.max_pages);
    if (!Number.isInteger(mp) || mp < 1 || mp > 15) {
      errors.push('INVALID_MAX_PAGES');
    }
  }
  if (src.min_interval_ms !== undefined) {
    const mi = Number(src.min_interval_ms);
    if (!Number.isFinite(mi) || mi < 500) {
      errors.push('INVALID_MIN_INTERVAL_MS');
    }
  }
  if (src.timeout_ms !== undefined) {
    const tm = Number(src.timeout_ms);
    if (!Number.isFinite(tm) || tm < 1000 || tm > 15_000) {
      errors.push('INVALID_TIMEOUT_MS');
    }
  }
  return {ok: errors.length === 0, errors};
}

export function createHostRateLimiter(options = {}) {
  const minIntervalMs = Math.max(500, Number(options.minIntervalMs ?? DEFAULT_FETCH_POLICY.min_interval_ms) || 1500);
  const nowImpl = typeof options.nowImpl === 'function' ? options.nowImpl : () => Date.now();
  const sleepImpl = typeof options.sleepImpl === 'function'
    ? options.sleepImpl
    : ms => new Promise(resolve => setTimeout(resolve, ms));
  const lastByHost = new Map();

  return {
    minIntervalMs,
    async wait(urlOrHost) {
      let host = String(urlOrHost || '').trim().toLowerCase();
      if (host.includes('://')) {
        try {
          host = new URL(host).hostname.toLowerCase();
        } catch {
          // Keep normalized fallback
        }
      }
      if (!host) return 0;
      const now = nowImpl();
      const prev = lastByHost.get(host);
      let waited = 0;
      if (prev !== undefined) {
        const elapsed = now - prev;
        if (elapsed < minIntervalMs) {
          waited = minIntervalMs - elapsed;
          await sleepImpl(waited);
        }
      }
      lastByHost.set(host, nowImpl());
      return waited;
    },
  };
}

export async function readBodyLimited(response, maxBytes = DEFAULT_FETCH_POLICY.max_bytes) {
  const cap = Math.min(2 * 1024 * 1024, Math.max(1024, Number(maxBytes) || DEFAULT_FETCH_POLICY.max_bytes));
  if (response && response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    let truncated = false;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const buf = value instanceof Uint8Array ? value : new Uint8Array(value);
        if (total + buf.byteLength > cap) {
          const remain = cap - total;
          if (remain > 0) chunks.push(buf.subarray(0, remain));
          total = cap;
          truncated = true;
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(buf);
        total += buf.byteLength;
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore already released lock
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    const text = new TextDecoder('utf-8', {fatal: false}).decode(merged);
    return {text, bytes: total, truncated};
  }
  const raw = typeof response?.text === 'function' ? String(await response.text()) : '';
  const rawBuf = Buffer.from(raw, 'utf8');
  if (rawBuf.byteLength > cap) {
    return {text: rawBuf.subarray(0, cap).toString('utf8'), bytes: cap, truncated: true};
  }
  return {text: raw, bytes: rawBuf.byteLength, truncated: false};
}

export function isBlockedResponseBody(text, url = '', status = 200) {
  const head = String(text || '').slice(0, 25_000);
  if (BLOCKED_BODY_RE.test(head)) return true;
  if (status === 403 || status === 429) return true;
  if (/(?:^|\.)facebook\.com/i.test(String(url || '')) && FB_LOGIN_WALL_RE.test(head)) {
    return true;
  }
  return false;
}

export async function fetchExternalSourceSafe(rawUrl, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('FETCH_IMPL_MISSING');
  }
  const timeoutMs = Math.min(15_000, Math.max(1_000, Number(options.timeoutMs ?? DEFAULT_FETCH_POLICY.timeout_ms) || 12_000));
  const maxBytes = Math.min(2 * 1024 * 1024, Math.max(1_024, Number(options.maxBytes ?? DEFAULT_FETCH_POLICY.max_bytes) || 2 * 1024 * 1024));
  const rawMaxRedirects = Number(options.maxRedirects ?? DEFAULT_FETCH_POLICY.max_redirects);
  const maxRedirects = Math.min(3, Math.max(0, Number.isFinite(rawMaxRedirects) ? Math.trunc(rawMaxRedirects) : DEFAULT_FETCH_POLICY.max_redirects));
  const rateLimiter = options.rateLimiter ?? null;
  const accept = options.accept || 'text/html,application/rss+xml,application/xml,application/json;q=0.9,*/*;q=0.8';

  let currentUrl = assertSafePublicUrl(rawUrl, options.expectedHost ? {expectedHost: options.expectedHost} : {});

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (rateLimiter) {
      await rateLimiter.wait(currentUrl);
    }
    const res = await fetchImpl(currentUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; JayTDealBot/1.0; +https://jayt43.com)',
        Accept: accept,
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.5',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const status = Number(res?.status || 0);
    if ([301, 302, 303, 307, 308].includes(status)) {
      const location = res?.headers?.get?.('location') || '';
      await res?.body?.cancel?.().catch(() => {});
      if (!location) {
        return {ok: false, status, blocked: false, text: '', bytes: 0, truncated: false, url: rawUrl, finalUrl: currentUrl, headers: res?.headers, error: 'REDIRECT_NO_LOCATION'};
      }
      if (hop >= maxRedirects) {
        return {ok: false, status, blocked: false, text: '', bytes: 0, truncated: false, url: rawUrl, finalUrl: currentUrl, headers: res?.headers, error: 'TOO_MANY_REDIRECTS'};
      }
      let nextUrl;
      try {
        nextUrl = new URL(location, currentUrl).href;
      } catch {
        return {ok: false, status, blocked: true, text: '', bytes: 0, truncated: false, url: rawUrl, finalUrl: currentUrl, headers: res?.headers, error: 'UNSAFE_REDIRECT_INVALID'};
      }
      currentUrl = assertSafePublicUrl(nextUrl, options.strictRedirectHost && options.expectedHost ? {expectedHost: options.expectedHost} : {});
      continue;
    }

    const {text, bytes, truncated} = await readBodyLimited(res, maxBytes);
    const blocked = isBlockedResponseBody(text, currentUrl, status);
    return {
      ok: status >= 200 && status < 300 && !blocked,
      status,
      blocked,
      text,
      bytes,
      truncated,
      url: rawUrl,
      finalUrl: currentUrl,
      headers: res?.headers,
    };
  }

  return {ok: false, status: 0, blocked: false, text: '', bytes: 0, truncated: false, url: rawUrl, finalUrl: currentUrl, error: 'TOO_MANY_REDIRECTS'};
}

export function decodeHtmlEntities(input) {
  if (input == null) return '';
  return String(input).replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi, (full, hex, dec, name) => {
    if (hex) {
      const cp = Number.parseInt(hex, 16);
      if (cp > 0 && cp <= 0x10ffff) return String.fromCodePoint(cp);
      return full;
    }
    if (dec) {
      const cp = Number.parseInt(dec, 10);
      if (cp > 0 && cp <= 0x10ffff) return String.fromCodePoint(cp);
      return full;
    }
    const mapped = NAMED_ENTITIES[String(name || '').toLowerCase()];
    return mapped !== undefined ? mapped : full;
  });
}

export function stripNonContentHtml(html) {
  if (html == null) return '';
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ');
}

export function htmlToPlainText(html) {
  if (html == null) return '';
  const cleaned = stripNonContentHtml(html)
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/article|\/section)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(cleaned)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function sanitizeCustomerText(text, maxLen = 180) {
  if (text == null) return '';
  let s = decodeHtmlEntities(String(text))
    .replace(/<[^>]+>/g, ' ')
    .replace(COPY_FORBIDDEN_RE, '')
    .replace(/!+/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.\s*/, '')
    .replace(/\s*\.$/, '');
  if (s.length > maxLen) {
    s = s.slice(0, maxLen).trim();
  }
  return s;
}

export function parseVndPrice(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const rounded = Math.round(raw);
    return rounded >= 1_000 && rounded <= 500_000_000 ? rounded : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/(?:^|\s)-\s*\d/.test(s)) return null;

  const millionMatch = s.match(/^(\d{1,3})(?:[.,](\d{1,2}))?\s*(?:tr|triệu|trieu)\b/i);
  if (millionMatch) {
    const val = Number(`${millionMatch[1]}.${millionMatch[2] || '0'}`) * 1_000_000;
    const rounded = Math.round(val);
    return rounded >= 1_000 && rounded <= 500_000_000 ? rounded : null;
  }

  const thousandMatch = s.match(/^(\d{1,4})(?:[.,](\d{1,2}))?\s*k\b/i);
  if (thousandMatch) {
    const val = Number(`${thousandMatch[1]}.${thousandMatch[2] || '0'}`) * 1_000;
    const rounded = Math.round(val);
    return rounded >= 1_000 && rounded <= 500_000_000 ? rounded : null;
  }

  const compact = s
    .replace(/(?:vnđ|vnd|đ|₫)/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!compact || !/^\d[\d.,]*$/.test(compact)) return null;

  const decimalTail = compact.match(/^(\d[\d.,]*)[.,](\d{1,2})$/);
  let value;
  if (decimalTail) {
    const intDigits = decimalTail[1].replace(/[.,]/g, '');
    value = Number(`${intDigits}.${decimalTail[2]}`);
  } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(compact) || /^\d{4,9}$/.test(compact)) {
    value = Number(compact.replace(/[.,]/g, ''));
  } else {
    return null;
  }
  if (!Number.isFinite(value) || value <= 0) return null;
  const rounded = Math.round(value);
  return rounded >= 1_000 && rounded <= 500_000_000 ? rounded : null;
}

export function extractPricesFromText(text) {
  const s = String(text || '');
  if (!s) return {price_vnd: null, original_price_vnd: null, all_prices: []};

  const re = /(?<![\d-])(\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnđ|vnd)?|\d{1,4}(?:[.,]\d{1,2})?\s*k\b|\d{1,3}(?:[.,]\d{1,2})?\s*(?:tr|triệu)\b)/gi;
  const found = [];
  for (const m of s.matchAll(re)) {
    const rawToken = m[1];
    const start = m.index ?? 0;
    const before = s.slice(Math.max(0, start - 32), start).toLowerCase();
    // Skip minimum-order thresholds and voucher caps when inferring item price
    if (/(?:đơn\s*(?:từ|tối\s*thiểu)?|tối\s*đa|giảm\s*(?:đến|tới|ngay|thêm)?)\s*$/i.test(before.trim())) {
      continue;
    }
    const v = parseVndPrice(rawToken);
    if (v !== null) found.push({value: v, before});
  }
  if (found.length === 0) return {price_vnd: null, original_price_vnd: null, all_prices: []};

  let sale = null;
  let original = null;
  for (const item of found) {
    if (/(?:chỉ\s*còn|còn|giá\s*sale|giá\s*sốc|giá\s*ưu\s*đãi|giảm\s*còn)\s*[:：]?\s*$/i.test(item.before.trim())) {
      sale = item.value;
    } else if (/(?:giá\s*gốc|niêm\s*yết|giá\s*cũ)\s*[:：]?\s*$/i.test(item.before.trim())) {
      original = item.value;
    }
  }
  const uniq = [...new Set(found.map(x => x.value))];
  if (sale === null && uniq.length === 1) {
    sale = uniq[0];
  } else if (sale === null && uniq.length >= 2) {
    const sorted = [...uniq].sort((a, b) => a - b);
    sale = sorted[0];
    original = original ?? sorted[sorted.length - 1];
  }
  if (original !== null && sale !== null && original <= sale) {
    original = null;
  }
  return {price_vnd: sale, original_price_vnd: original, all_prices: uniq};
}

export function extractMaxDiscountPct(text) {
  const s = String(text || '');
  if (!s) return null;
  const patterns = [
    /(?:giảm|sale|off|ưu\s*đãi|tiết\s*kiệm|hoàn|deal)\s*(?:đến|tới|lên\s*đến|sốc|ngay|thêm|mạnh)?\s*(\d{1,2})\s*%(?!\s*(?:chính\s*hãng|nguyên\s*chất|tự\s*nhiên|cotton|an\s*toàn))/gi,
    /(?:^|[\s([\-–])-\s*(\d{1,2})\s*%/g,
    /\b(\d{1,2})\s*%\s*(?:off|giảm|sale)\b/gi,
  ];
  let maxPct = 0;
  for (const re of patterns) {
    for (const m of s.matchAll(re)) {
      const pct = Number(m[1]);
      if (Number.isInteger(pct) && pct >= 1 && pct <= 95 && pct > maxPct) {
        maxPct = pct;
      }
    }
  }
  return maxPct > 0 ? maxPct : null;
}

function isLikelyVoucherCode(rawCode, fromExplicitAttr = false) {
  if (typeof rawCode !== 'string') return false;
  const code = rawCode.trim();
  if (code.length < 4 || code.length > 20) return false;
  if (code !== code.toUpperCase()) return false;
  if (!/^[A-Z0-9][A-Z0-9_-]{3,19}$/.test(code)) return false;
  if (CODE_STOPWORDS.has(code)) return false;
  const hasLetter = /[A-Z]/.test(code);
  const hasDigit = /\d/.test(code);
  if (hasLetter && hasDigit) return true;
  if (fromExplicitAttr && hasLetter && code.length >= 6) return true;
  return false;
}

function parseCodeContext(contextStr) {
  const ctx = String(contextStr || '');
  const discount_pct = extractMaxDiscountPct(ctx);
  let discount_vnd = null;
  const dVndMatch = ctx.match(/giảm\s*(?:ngay|thêm|đến|tới)?\s*(\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnđ|vnd)?|\d{1,4}(?:[.,]\d{1,2})?\s*k\b)/i);
  if (dVndMatch) discount_vnd = parseVndPrice(dVndMatch[1]);

  let min_order_vnd = null;
  const minMatch = ctx.match(/đơn\s*(?:từ|tối\s*thiểu)?\s*(\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnđ|vnd)?|\d{1,4}(?:[.,]\d{1,2})?\s*k\b|0\s*đ)/i);
  if (minMatch) {
    min_order_vnd = /^0\s*đ/i.test(minMatch[1].trim()) ? 0 : parseVndPrice(minMatch[1]);
  }

  let max_discount_vnd = null;
  const maxMatch = ctx.match(/tối\s*đa\s*(\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnđ|vnd)?|\d{1,4}(?:[.,]\d{1,2})?\s*k\b)/i);
  if (maxMatch) max_discount_vnd = parseVndPrice(maxMatch[1]);

  const is_deep = (discount_pct !== null && discount_pct >= 30)
    || (discount_vnd !== null && discount_vnd >= 50_000)
    || (max_discount_vnd !== null && max_discount_vnd >= 100_000);

  return {discount_pct, discount_vnd, min_order_vnd, max_discount_vnd, is_deep};
}

export function extractVoucherCodes(text, html = '') {
  const byCode = new Map();
  const safeText = String(text || '');
  const safeHtml = stripNonContentHtml(String(html || ''));

  const addCandidate = (rawCode, context, fromAttr = false) => {
    if (!isLikelyVoucherCode(rawCode, fromAttr)) return;
    const code = rawCode.trim();
    const meta = parseCodeContext(context);
    const prev = byCode.get(code);
    if (!prev || (meta.is_deep && !prev.is_deep) || ((meta.discount_pct || 0) > (prev.discount_pct || 0))) {
      byCode.set(code, {
        code,
        discount_pct: meta.discount_pct ?? prev?.discount_pct ?? null,
        discount_vnd: meta.discount_vnd ?? prev?.discount_vnd ?? null,
        min_order_vnd: meta.min_order_vnd ?? prev?.min_order_vnd ?? null,
        max_discount_vnd: meta.max_discount_vnd ?? prev?.max_discount_vnd ?? null,
        is_deep: Boolean(meta.is_deep || prev?.is_deep),
        note: sanitizeCustomerText(context, 140),
      });
    }
  };

  const textPatterns = [
    /(?:nhập\s*mã|mã(?:\s+giảm(?:\s+giá)?|\s+ưu\s+đãi|\s+voucher)?(?:\s+[^\n:：]{1,28})?|voucher(?:\s+[^\n:：]{1,28})?|coupon|code)\s*[:：]\s*["'\[「`]?([A-Za-z0-9][A-Za-z0-9_-]{3,19})\b/gi,
    /(?:nhập\s*mã|mã\s*voucher|mã\s*giảm\s*giá|mã|voucher|code)\s+["'\[「`]?([A-Za-z0-9][A-Za-z0-9_-]{4,19})\b/gi,
  ];
  for (const re of textPatterns) {
    for (const m of safeText.matchAll(re)) {
      const idx = m.index ?? 0;
      const ctx = safeText.slice(Math.max(0, idx - 80), Math.min(safeText.length, idx + 140));
      addCandidate(m[1], ctx, false);
    }
  }

  const attrRe = /data-(?:clipboard-text|code|coupon|voucher)=["']([A-Za-z0-9][A-Za-z0-9_-]{3,19})["']/gi;
  for (const m of safeHtml.matchAll(attrRe)) {
    const idx = m.index ?? 0;
    const rawSnippet = safeHtml.slice(Math.max(0, idx - 120), Math.min(safeHtml.length, idx + 220));
    addCandidate(m[1], htmlToPlainText(rawSnippet), true);
  }

  const codeTagRe = /<code\b[^>]*>\s*([A-Za-z0-9][A-Za-z0-9_-]{3,19})\s*<\/code>/gi;
  for (const m of safeHtml.matchAll(codeTagRe)) {
    const idx = m.index ?? 0;
    const rawSnippet = safeHtml.slice(Math.max(0, idx - 120), Math.min(safeHtml.length, idx + 220));
    addCandidate(m[1], htmlToPlainText(rawSnippet), true);
  }

  return [...byCode.values()];
}

function cleanMarketplaceUrl(u, isShortlink) {
  u.protocol = 'https:';
  u.port = '';
  u.hash = '';
  if (!isShortlink) {
    for (const key of [...u.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || lower.startsWith('aff_') || lower.startsWith('sub_id') || TRACKING_QUERY_KEYS.has(lower)) {
        u.searchParams.delete(key);
      }
    }
  }
  return u.href;
}

export function classifyMarketplaceUrl(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || depth > 2) return null;
  const cleaned = decodeHtmlEntities(rawUrl.trim()).replace(/[),.;'"<>\]}]+$/g, '');
  let u;
  try {
    u = new URL(cleaned);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  if (u.port !== '' && !(u.protocol === 'https:' && u.port === '443') && !(u.protocol === 'http:' && u.port === '80')) return null;
  if (isPrivateOrDisallowedHost(u.hostname)) return null;
  if (isPrivateGroupUrl(u.href)) return null;

  const host = normalizeHost(u.hostname);

  // P0-1: Static-only unwrap of affiliate redirector query params; NEVER fetch, NEVER emit unknown_redirect
  if (isMarketingRedirectorHost(host)) {
    for (const key of UNWRAP_PARAM_KEYS) {
      let val = u.searchParams.get(key);
      if (!val) continue;
      if (/^https?%3a/i.test(val)) {
        try {
          val = decodeURIComponent(val);
        } catch {
          // Keep original string if malformed percent encoding
        }
      }
      const inner = classifyMarketplaceUrl(val, depth + 1);
      if (inner) {
        return {...inner, unwrapped_statically: true};
      }
    }
    return null;
  }

  let platform = null;
  let isShortlink = false;
  if (host === 'shopee.vn' || host === 'www.shopee.vn') {
    platform = 'shopee';
  } else if (host === 's.shopee.vn' || host === 'shp.ee' || host === 'shope.ee') {
    platform = 'shopee';
    isShortlink = true;
  } else if (host === 'lazada.vn' || host === 'www.lazada.vn' || host === 'pages.lazada.vn') {
    platform = 'lazada';
  } else if (host === 's.lazada.vn') {
    platform = 'lazada';
    isShortlink = true;
  } else if (host === 'tiki.vn' || host === 'www.tiki.vn') {
    platform = 'tiki';
  } else if (host === 'tiktok.com' || host === 'www.tiktok.com' || host === 'shop.tiktok.com') {
    platform = 'tiktok';
  } else if (host === 'vt.tiktok.com' || host === 'vm.tiktok.com') {
    platform = 'tiktok';
    isShortlink = true;
  } else if (host === 'cellphones.com.vn' || host === 'www.cellphones.com.vn') {
    platform = 'cellphones';
  } else {
    return null;
  }

  const finalUrl = cleanMarketplaceUrl(u, isShortlink);
  const parsedFinal = new URL(finalUrl);
  const isHomepage = (parsedFinal.pathname === '/' || parsedFinal.pathname === '') && !parsedFinal.search;

  return {
    platform,
    url: finalUrl,
    host,
    is_shortlink: isShortlink,
    is_homepage: isHomepage,
    unwrapped_statically: false,
  };
}

export function buildJaytGoUrl(targetUrl, meta = {}, options = {}) {
  const safeTarget = assertSafePublicUrl(targetUrl, {allowMarketplaceShortlink: true});
  const basePath = String(options.goPath || '/go').trim() || '/go';
  const paramName = String(options.goParam || 'url').trim() || 'url';
  const params = new URLSearchParams();
  params.set(paramName, safeTarget);
  if (meta.platform) params.set('platform', String(meta.platform));
  if (meta.source_id) params.set('src', String(meta.source_id));
  if (meta.kind) params.set('kind', String(meta.kind));
  const sep = basePath.includes('?') ? '&' : '?';
  return `${basePath}${sep}${params.toString()}`;
}

export function extractMarketplaceLinksFromContent(html, text) {
  const candidates = [];
  const safeHtml = stripNonContentHtml(String(html || ''));
  for (const m of safeHtml.matchAll(/href=["']([^"']+)["']/gi)) {
    candidates.push(m[1]);
  }
  const safeText = String(text || '');
  for (const m of safeText.matchAll(/https?:\/\/[^\s<>"')\]}]+/gi)) {
    candidates.push(m[0]);
  }
  const seen = new Map();
  for (const raw of candidates) {
    const classified = classifyMarketplaceUrl(raw);
    if (!classified) continue;
    if (!seen.has(classified.url)) {
      seen.set(classified.url, classified);
    }
  }
  return [...seen.values()];
}

export function inferPlatformFromContext(text, source = {}) {
  if (source.default_platform && ALLOWED_PLATFORMS.includes(source.default_platform)) {
    return source.default_platform;
  }
  const s = `${text || ''} ${source.host || ''} ${source.name || ''}`.toLowerCase();
  if (/shopee/.test(s)) return 'shopee';
  if (/lazada/.test(s)) return 'lazada';
  if (/tiki/.test(s)) return 'tiki';
  if (/tiktok/.test(s)) return 'tiktok';
  if (/cellphones|sforum/.test(s)) return 'cellphones';
  return null;
}

const PLATFORM_FALLBACK_ROOT = Object.freeze({
  shopee: 'https://shopee.vn',
  lazada: 'https://www.lazada.vn',
  tiki: 'https://tiki.vn',
  tiktok: 'https://www.tiktok.com',
  cellphones: 'https://cellphones.com.vn',
});

export function extractJsonLdProducts(html) {
  const out = [];
  const rawHtml = String(html || '');
  const scriptRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (Array.isArray(node['@graph'])) visit(node['@graph']);

    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    const isProduct = types.some(t => typeof t === 'string' && /^(?:Product|Offer|AggregateOffer)$/i.test(t));
    if (isProduct) {
      const offers = Array.isArray(node.offers) ? node.offers : (node.offers ? [node.offers] : [node]);
      for (const offer of offers) {
        if (!offer || typeof offer !== 'object') continue;
        const rawUrl = offer.url || node.url || '';
        const classified = classifyMarketplaceUrl(rawUrl);
        if (!classified || classified.is_homepage) continue;
        const priceVnd = parseVndPrice(offer.price ?? offer.lowPrice ?? node.price);
        const origVnd = parseVndPrice(offer.highPrice ?? offer.priceSpecification?.price);
        let pct = null;
        if (origVnd && priceVnd && origVnd > priceVnd) {
          pct = Math.round(((origVnd - priceVnd) / origVnd) * 100);
        }
        out.push({
          title: sanitizeCustomerText(node.name || offer.name || '', 160),
          link: classified,
          price_vnd: priceVnd,
          original_price_vnd: origVnd && priceVnd && origVnd > priceVnd ? origVnd : null,
          discount_pct: pct,
        });
      }
    }
  };

  for (const m of rawHtml.matchAll(scriptRe)) {
    try {
      const parsed = JSON.parse(m[1].trim());
      visit(parsed);
    } catch {
      // Skip malformed JSON-LD block safely
    }
  }
  return out;
}

export function extractYoutubeFeedUrl(html) {
  const s = String(html || '');
  const direct = s.match(/https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{20,26})/);
  if (direct) {
    try {
      return assertSafePublicUrl(direct[0]);
    } catch {
      return null;
    }
  }
  const idMatch = s.match(/"(?:channelId|externalId)"\s*:\s*"(UC[A-Za-z0-9_-]{20,26})"/);
  if (idMatch) {
    try {
      return assertSafePublicUrl(`https://www.youtube.com/feeds/videos.xml?channel_id=${idMatch[1]}`);
    } catch {
      return null;
    }
  }
  return null;
}

function unwrapCdata(val) {
  return String(val || '').replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim();
}

function pickXmlTag(block, tagName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? unwrapCdata(m[1]) : '';
}

export function parseRssOrAtom(xml, source = {}) {
  const raw = String(xml || '');
  if (!raw.trim()) return [];
  const entries = [];
  const itemMatches = [...raw.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const atomMatches = itemMatches.length === 0 ? [...raw.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)] : [];

  for (const m of itemMatches) {
    const block = m[1];
    const title = decodeHtmlEntities(pickXmlTag(block, 'title').replace(/<[^>]+>/g, ' ')).trim();
    const link = decodeHtmlEntities(pickXmlTag(block, 'link')).trim();
    const pubDate = pickXmlTag(block, 'pubDate') || pickXmlTag(block, 'dc:date') || null;
    const encoded = pickXmlTag(block, 'content:encoded');
    const desc = pickXmlTag(block, 'description');
    const html = encoded || desc || '';
    const text = `${title}\n${htmlToPlainText(html)}`.trim();
    entries.push({title, url: link || source.url || '', html, text, published_at: pubDate});
  }

  for (const m of atomMatches) {
    const block = m[1];
    const title = decodeHtmlEntities(pickXmlTag(block, 'title').replace(/<[^>]+>/g, ' ')).trim();
    const altLink = block.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i)
      || block.match(/<link\b[^>]*href=["']([^"']+)["']/i);
    const link = altLink ? decodeHtmlEntities(altLink[1]).trim() : (source.url || '');
    const pubDate = pickXmlTag(block, 'published') || pickXmlTag(block, 'updated') || null;
    const html = pickXmlTag(block, 'content') || pickXmlTag(block, 'media:description') || pickXmlTag(block, 'summary') || '';
    const text = `${title}\n${htmlToPlainText(html)}`.trim();
    entries.push({title, url: link, html, text, published_at: pubDate});
  }

  return entries;
}

export function parseWpJsonPosts(payload, source = {}) {
  let posts = payload;
  if (typeof payload === 'string') {
    try {
      posts = JSON.parse(payload);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(posts)) return [];
  return posts.map(p => {
    const title = decodeHtmlEntities(String(p?.title?.rendered || '').replace(/<[^>]+>/g, ' ')).trim();
    const html = String(p?.content?.rendered || p?.excerpt?.rendered || '');
    const text = `${title}\n${htmlToPlainText(html)}`.trim();
    return {
      title,
      url: String(p?.link || source.url || ''),
      html,
      text,
      published_at: p?.date_gmt || p?.date || null,
    };
  });
}

export function parseTelegramHtml(html, source = {}) {
  const raw = String(html || '');
  if (!raw.trim()) return {entries: [], nextBeforeId: null};
  const parts = raw.split(/(?=<div[^>]*class="[^"]*tgme_widget_message_wrap)/i);
  const entries = [];
  let minPostId = null;

  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    const postMatch = chunk.match(/data-post="([^/"]+)\/(\d+)"/i);
    if (!postMatch) continue;
    const channel = postMatch[1];
    const postId = Number(postMatch[2]);
    if (Number.isInteger(postId) && (minPostId === null || postId < minPostId)) {
      minPostId = postId;
    }
    const timeMatch = chunk.match(/<time\b[^>]*datetime="([^"]+)"/i);
    const textBlockMatch = chunk.match(/<div[^>]*class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const previewMatch = chunk.match(/<a[^>]*class="[^"]*tgme_widget_message_link_preview[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    const bodyHtml = `${textBlockMatch ? textBlockMatch[1] : chunk}\n${previewMatch ? previewMatch[0] : ''}`;
    const plain = htmlToPlainText(bodyHtml);
    if (!plain) continue;
    const firstLine = plain.split('\n').find(l => l.trim().length >= 6) || plain.slice(0, 120);
    entries.push({
      title: firstLine.trim().slice(0, 160),
      url: `https://t.me/${channel}/${postId}`,
      html: bodyHtml,
      text: plain,
      published_at: timeMatch ? timeMatch[1] : null,
      post_id: postId,
    });
  }
  return {entries, nextBeforeId: minPostId};
}

export function parseHtmlDealPage(html, source = {}) {
  const raw = String(html || '');
  const jsonLdProducts = extractJsonLdProducts(raw);
  const bodyOnly = stripNonContentHtml(raw);
  const entries = [];

  const blockRe = /<(?:article|li)\b[^>]*>([\s\S]*?)<\/(?:article|li)>/gi;
  for (const m of bodyOnly.matchAll(blockRe)) {
    const block = m[1];
    if (block.length < 30 || block.length > 20_000) continue;
    const plain = htmlToPlainText(block);
    if (!plain || plain.length < 15) continue;
    const heading = block.match(/<h[1-5]\b[^>]*>([\s\S]*?)<\/h[1-5]>/i);
    const title = heading ? htmlToPlainText(heading[1]) : plain.split('\n')[0].slice(0, 150);
    entries.push({
      title,
      url: source.url || '',
      html: block,
      text: plain,
      published_at: null,
    });
  }

  if (entries.length === 0) {
    const plain = htmlToPlainText(bodyOnly);
    if (plain) {
      entries.push({
        title: source.name || '',
        url: source.url || '',
        html: bodyOnly,
        text: plain,
        published_at: null,
      });
    }
  }

  return {entries, jsonLdProducts};
}

function classifyFnbType(text, defaultType = 'food') {
  const s = String(text || '').toLowerCase();
  if (/buffet|lẩu|nướng|bbq|sashimi|sushi/.test(s)) return 'buffet';
  if (/xem phim|vé phim|rạp|bắp nước|cinema|cgv|galaxy|cinestar/.test(s)) return 'cinema';
  if (/cafe|cà phê|trà sữa|coffee|latte|matcha|đồ uống/.test(s)) return 'cafe';
  if (/giải trí|karaoke|bowling|công viên|vé vào cửa/.test(s)) return 'entertainment';
  if (/ví|zalopay|vnpay|hoàn tiền|thanh toán/.test(s)) return 'wallet_promo';
  return defaultType || 'food';
}

function collectNextDataPromos(html, baseUrl) {
  const out = [];
  const m = String(html || '').match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return out;
  let parsed;
  try {
    parsed = JSON.parse(m[1]);
  } catch {
    return out;
  }
  const seen = new Set();
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 8 || out.length >= 60) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    const title = typeof node.title === 'string' ? node.title
      : (typeof node.name === 'string' ? node.name : (typeof node.heading === 'string' ? node.heading : ''));
    const desc = typeof node.description === 'string' ? node.description
      : (typeof node.shortDescription === 'string' ? node.shortDescription : (typeof node.excerpt === 'string' ? node.excerpt : ''));
    const rawLink = typeof node.url === 'string' ? node.url
      : (typeof node.href === 'string' ? node.href : (typeof node.slug === 'string' ? node.slug : ''));
    const combined = `${title} ${desc}`.trim();
    if (title.length >= 10 && title.length <= 220 && FNB_KEYWORDS_RE.test(combined)) {
      let targetUrl = baseUrl;
      if (rawLink) {
        try {
          targetUrl = new URL(rawLink, baseUrl).href;
        } catch {
          targetUrl = baseUrl;
        }
      }
      const key = `${title.toLowerCase()}|${targetUrl}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({title, summary: desc || title, url: targetUrl});
      }
    }
    for (const v of Object.values(node)) {
      if (v && typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(parsed, 0);
  return out;
}

export function extractFnbOffersFromHtml(html, source, options = {}) {
  const raw = String(html || '');
  const baseUrl = source?.url || '';
  const fetchedAt = options.fetchedAt || new Date().toISOString();
  const candidates = collectNextDataPromos(raw, baseUrl);
  const bodyOnly = stripNonContentHtml(raw);

  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of bodyOnly.matchAll(anchorRe)) {
    const href = decodeHtmlEntities(m[1]).trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href) || /^mailto:/i.test(href)) continue;
    const innerHtml = m[2];
    let title = htmlToPlainText(innerHtml);
    if (!title || title.length < 10) {
      const alt = innerHtml.match(/(?:alt|title)=["']([^"']{10,200})["']/i);
      if (alt) title = decodeHtmlEntities(alt[1]).trim();
    }
    if (!title || title.length < 10 || title.length > 220) continue;
    if (!FNB_KEYWORDS_RE.test(title)) continue;
    let resolved;
    try {
      resolved = new URL(href, baseUrl).href;
    } catch {
      continue;
    }
    candidates.push({title, summary: title, url: resolved});
  }

  const offers = [];
  const seen = new Set();
  for (const c of candidates) {
    let safeTarget;
    try {
      safeTarget = assertSafePublicUrl(c.url);
    } catch {
      continue;
    }
    const cleanTitle = sanitizeCustomerText(c.title, 160);
    if (cleanTitle.length < 10) continue;
    const dedupKey = `${source.id}|${safeTarget}|${cleanTitle.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const combined = `${cleanTitle} ${c.summary || ''}`;
    const prices = extractPricesFromText(combined);
    const pct = extractMaxDiscountPct(combined);
    const codes = extractVoucherCodes(combined, '');
    offers.push({
      id: stableId('fnb', `${source.id}|${safeTarget}|${cleanTitle}`),
      title: cleanTitle,
      summary: sanitizeCustomerText(c.summary || cleanTitle, 200),
      brand: source.brand || source.name,
      platform: 'fnb',
      fnb_type: classifyFnbType(combined, source.fnb_type || 'food'),
      price_vnd: prices.price_vnd,
      discount_pct: pct,
      code: codes[0]?.code || null,
      target_url: safeTarget,
      click_url: buildJaytGoUrl(safeTarget, {platform: 'fnb', source_id: source.id, kind: 'fnb'}, options),
      source_id: source.id,
      source_name: source.name,
      source_url: source.url,
      fetched_at: fetchedAt,
    });
  }
  return offers;
}

export function stableId(prefix, key) {
  const hash = createHash('sha256').update(String(key || '')).digest('hex').slice(0, 12);
  return `${prefix}_${hash}`;
}

export function extractDealsAndCodesFromEntry(entry, source, options = {}) {
  const minDiscountPct = Number(options.minDiscountPct ?? 30);
  const fetchedAt = options.fetchedAt || new Date().toISOString();
  const title = sanitizeCustomerText(entry?.title || source?.name || '', 160);
  const text = String(entry?.text || '');
  const html = String(entry?.html || '');

  const links = extractMarketplaceLinksFromContent(html, text);
  const nonHomeLinks = links.filter(l => !l.is_homepage);
  const explicitPct = extractMaxDiscountPct(`${title}\n${text}`);
  const prices = extractPricesFromText(`${title}\n${text}`);
  let computedPct = null;
  if (prices.original_price_vnd && prices.price_vnd && prices.original_price_vnd > prices.price_vnd) {
    const p = Math.round(((prices.original_price_vnd - prices.price_vnd) / prices.original_price_vnd) * 100);
    if (p >= 1 && p <= 95) computedPct = p;
  }
  const discountPct = Math.max(explicitPct || 0, computedPct || 0) || null;

  const deals = [];
  if (discountPct !== null && discountPct >= minDiscountPct && nonHomeLinks.length > 0) {
    for (const link of nonHomeLinks.slice(0, 8)) {
      deals.push({
        id: stableId('deal', `${link.platform}|${link.url}`),
        title: title || `Ưu đãi ${link.platform} giảm ${discountPct}%`,
        platform: link.platform,
        target_url: link.url,
        click_url: buildJaytGoUrl(link.url, {platform: link.platform, source_id: source.id, kind: 'deal'}, options),
        is_shortlink: link.is_shortlink,
        price_vnd: prices.price_vnd,
        original_price_vnd: prices.original_price_vnd,
        discount_pct: discountPct,
        source_id: source.id,
        source_name: source.name,
        source_url: entry?.url || source.url,
        published_at: entry?.published_at || null,
        fetched_at: fetchedAt,
      });
    }
  }

  const extractedCodes = extractVoucherCodes(text, html);
  const codes = [];
  const primaryLink = nonHomeLinks[0] || links[0] || null;
  const inferredPlatform = primaryLink?.platform || inferPlatformFromContext(`${title} ${text}`, source);

  for (const c of extractedCodes) {
    if (!inferredPlatform) continue;
    const platform = inferredPlatform;
    const targetUrl = primaryLink?.url || PLATFORM_FALLBACK_ROOT[platform];
    if (!targetUrl) continue;
    const effectivePct = c.discount_pct ?? discountPct;
    const isDeep = Boolean(c.is_deep || (effectivePct !== null && effectivePct >= minDiscountPct));
    codes.push({
      id: stableId('code', `${platform}|${c.code}`),
      code: c.code,
      platform,
      discount_pct: effectivePct,
      discount_vnd: c.discount_vnd,
      min_order_vnd: c.min_order_vnd,
      max_discount_vnd: c.max_discount_vnd,
      is_deep: isDeep,
      note: c.note || title,
      target_url: targetUrl,
      has_direct_product_link: Boolean(primaryLink && !primaryLink.is_homepage),
      click_url: buildJaytGoUrl(targetUrl, {platform, source_id: source.id, kind: 'code'}, options),
      source_id: source.id,
      source_name: source.name,
      source_url: entry?.url || source.url,
      published_at: entry?.published_at || null,
      fetched_at: fetchedAt,
    });
  }

  return {deals, codes};
}

// 15/12 M1 (S66): lượt 49483787626 đếm 129 "deal" mà phần lớn là bài báo mã (tiền giảm bị đọc thành giá món) và bài năm 2020-2021.
// Trả về null nếu là món giảm giá thật còn mới; không thì trả lý do. Chỉ món null mới được tính vào mục tiêu.
export const TUOI_CONG_DONG_MS = 7 * 86400000;
const CHU_MA = /(^|[^\p{L}])(mã|voucher|coupon|freeship|xtra|đơn từ|toàn sàn|chương trình|sinh nhật|siêu sale|sale giữa|đại tiệc|săn sale|shopeevip|vip|hoàn xu)(?=$|[^\p{L}])|s\.shopee\.vn|https?:/iu;
const LINK_MON = /shopee\.vn\/(?:product\/\d+\/\d+|[^?]*-i\.\d+\.\d+)|lazada\.vn\/products\/|tiki\.vn\/[^?]*-p\d+\.html|tiktok\.com\/(?:view\/product|[^?]*\/product)\/|cellphones\.com\.vn\/[^?]+\.html/i;
export function lyDoKhongPhaiDealThat(d, now = Date.now()) {
  const dang = Date.parse(d?.published_at || '');
  if (Number.isFinite(dang) && now - dang > TUOI_CONG_DONG_MS) return 'QUA_7_NGAY';
  if (CHU_MA.test(String(d?.title || '').normalize('NFC'))) return 'BAI_BAO_MA';
  const gia = Number(d?.price_vnd), goc = Number(d?.original_price_vnd);
  if (!(gia > 0) || !(goc > gia)) return 'THIEU_GIA_GOC';
  const pct = Math.round((1 - gia / goc) * 100);
  if (pct > 80 || Math.abs(pct - Number(d.discount_pct)) > 3) return 'GIA_KHONG_KHOP';
  if (!d.is_shortlink && !LINK_MON.test(String(d.target_url || ''))) return 'KHONG_PHAI_LINK_MON';
  return null;
}
export const maConMoi = (c, now = Date.now()) => { const t = Date.parse(c?.published_at || ''); return Number.isFinite(t) && now - t <= TUOI_CONG_DONG_MS; };

export function dedupeDeals(deals) {
  const map = new Map();
  for (const d of Array.isArray(deals) ? deals : []) {
    if (!d || !d.platform || !d.target_url) continue;
    const key = `${d.platform}|${d.target_url}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, d);
      continue;
    }
    const score = item => (item.discount_pct || 0) * 10 + (item.price_vnd ? 5 : 0) + (item.original_price_vnd ? 2 : 0) + (item.title?.length >= 15 ? 2 : 0);
    if (score(d) > score(prev)) {
      map.set(key, d);
    }
  }
  return [...map.values()].sort((a, b) => (b.discount_pct || 0) - (a.discount_pct || 0));
}

export function dedupeCodes(codes) {
  const map = new Map();
  for (const c of Array.isArray(codes) ? codes : []) {
    if (!c || !c.code || !c.platform) continue;
    const key = `${c.platform}|${c.code.toUpperCase()}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {...c, sources: [c.source_id]});
      continue;
    }
    const mergedSources = [...new Set([...(prev.sources || [prev.source_id]), c.source_id])];
    const preferNew = (c.is_deep && !prev.is_deep)
      || ((c.discount_pct || 0) > (prev.discount_pct || 0))
      || (c.has_direct_product_link && !prev.has_direct_product_link);
    const chosen = preferNew ? c : prev;
    map.set(key, {
      ...chosen,
      discount_pct: Math.max(prev.discount_pct || 0, c.discount_pct || 0) || null,
      discount_vnd: Math.max(prev.discount_vnd || 0, c.discount_vnd || 0) || null,
      is_deep: Boolean(prev.is_deep || c.is_deep),
      sources: mergedSources,
    });
  }
  return [...map.values()].sort((a, b) => Number(b.is_deep) - Number(a.is_deep) || (b.discount_pct || 0) - (a.discount_pct || 0));
}

export function dedupeFnbOffers(offers) {
  const map = new Map();
  for (const o of Array.isArray(offers) ? offers : []) {
    if (!o || !o.target_url || !o.title) continue;
    const key = `${o.source_id}|${o.target_url}|${o.title.toLowerCase()}`;
    if (!map.has(key)) map.set(key, o);
  }
  return [...map.values()];
}
