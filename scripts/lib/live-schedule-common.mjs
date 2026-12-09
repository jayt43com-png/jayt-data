import fs from 'node:fs/promises';
import path from 'node:path';

export const MAX_LIVE_SCHEDULE_ITEMS = 24;
export const DEFAULT_SESSION_DURATION_MS = 2 * 60 * 60 * 1000;
export const VN_UTC_OFFSET_HOURS = 7;

export const EXIT_CODES = Object.freeze({
  OK: 0,
  ZERO_ROWS: 1,
  BLOCKED_OR_CAPTCHA: 2,
  DEGRADED_DROP: 3,
  CONFIG_ERROR: 4,
});

export const SOURCE_STATUS = Object.freeze({
  OK: 'OK',
  BLOCKED_IP: 'BLOCKED_IP',
  CAPTCHA: 'CAPTCHA',
  JS_ONLY: 'JS_ONLY',
  EMPTY: 'EMPTY',
  HTTP_ERROR: 'HTTP_ERROR',
  NETWORK_ERROR: 'NETWORK_ERROR',
  SKIPPED: 'SKIPPED',
});

export const PLATFORM_META = Object.freeze({
  lazada: Object.freeze({
    platform: 'lazada',
    channelBadge: 'LazMall',
    allowedHosts: Object.freeze([
      'lazada.vn',
      'www.lazada.vn',
      'm.lazada.vn',
      's.lazada.vn',
      'pages.lazada.vn',
    ]),
  }),
  tiktok: Object.freeze({
    platform: 'tiktok',
    channelBadge: 'TikTok Official',
    allowedHosts: Object.freeze([
      'tiktok.com',
      'www.tiktok.com',
      'm.tiktok.com',
      'live.tiktok.com',
      'shop.tiktok.com',
      'vt.tiktok.com',
      'vm.tiktok.com',
    ]),
  }),
});

const CAPTCHA_URL_PATTERNS = [
  /\/punish\b/i,
  /\/captcha\b/i,
  /x5sec/i,
  /verify_center/i,
  /sec\.tiktok/i,
  /challenge-platform/i,
];

const CAPTCHA_BODY_PATTERNS = [
  /x5secdata/i,
  /_____tmd_____/i,
  /rgv587_flag/i,
  /baxia-dialog/i,
  /secsdk-captcha/i,
  /tiktok-verify-page/i,
  /verify_center/i,
  /captcha_verify/i,
  /tt-captcha/i,
  /cf-turnstile/i,
  /challenge-platform/i,
  /g-recaptcha/i,
  /h-captcha/i,
  /please verify you are (?:a )?human/i,
  /verify you are human/i,
  /complete the captcha/i,
  /security verification required/i,
  /<title>[^<]*just a moment[^<]*<\/title>/i,
];

const IP_BLOCK_BODY_PATTERNS = [
  /<title>[^<]*(access denied|attention required|403 forbidden|too many requests|request blocked)[^<]*<\/title>/i,
  /error\s*1020/i,
  /your ip (?:address )?has been blocked/i,
  /access to this page has been denied/i,
];

export function normalizeForMatch(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function sanitizeText(value, maxLen = 160) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trim()}…` : cleaned;
}

export function parseNonNegativeInt(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const num = typeof value === 'number' ? value : Number(String(value).replace(/[.,\s]/g, ''));
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) return null;
  return num;
}

function getVietnamDateParts(ms) {
  const shifted = new Date(ms + VN_UTC_OFFSET_HOURS * 3600 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function vnPartsToUtcMs(year, month, day, hour, minute = 0, second = 0) {
  if (
    !Number.isInteger(year) || year < 2020 || year > 2100 ||
    !Number.isInteger(month) || month < 1 || month > 12 ||
    !Number.isInteger(day) || day < 1 || day > 31 ||
    !Number.isInteger(hour) || hour < 0 || hour > 23 ||
    !Number.isInteger(minute) || minute < 0 || minute > 59 ||
    !Number.isInteger(second) || second < 0 || second > 59
  ) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return check.getTime() - VN_UTC_OFFSET_HOURS * 3600 * 1000;
}

export function parseVietnamDateTime(input, referenceNow = Date.now()) {
  if (input === null || input === undefined) return null;
  const refMs =
    typeof referenceNow === 'number' && Number.isFinite(referenceNow)
      ? referenceNow
      : typeof referenceNow === 'string' && Number.isFinite(Date.parse(referenceNow))
        ? Date.parse(referenceNow)
        : Date.now();

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    if (input >= 1e12 && input < 1e14) return Math.trunc(input);
    if (input >= 1e9 && input < 1e11) return Math.trunc(input * 1000);
    return null;
  }

  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^\d{10,13}$/.test(trimmed)) {
    return parseVietnamDateTime(Number(trimmed), refMs);
  }

  const isoMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (isoMatch) {
    if (isoMatch[7]) {
      const parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return vnPartsToUtcMs(
      Number(isoMatch[1]),
      Number(isoMatch[2]),
      Number(isoMatch[3]),
      Number(isoMatch[4]),
      Number(isoMatch[5]),
      Number(isoMatch[6] || 0)
    );
  }

  const clean = trimmed.replace(/https?:\/\/\S+/gi, ' ');
  const timeMatch = clean.match(
    /(?:^|[^\d])([01]?\d|2[0-3])\s*(?:h(?:\s*([0-5]\d))?(?=$|[^\da-zA-ZÀ-ỹ])|:([0-5]\d)(?=$|[^\d]))/i
  );
  if (!timeMatch) return null;

  let hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2] ?? timeMatch[3] ?? 0);
  const lower = clean.toLowerCase();

  if (hour >= 1 && hour <= 11 && /(?:^|[^\p{L}])(tối|toi|chiều|chieu|đêm|dem)(?=$|[^\p{L}])/iu.test(lower)) {
    hour += 12;
  } else if (hour === 12 && /(?:^|[^\p{L}])(nửa đêm|nua dem|khuya)(?=$|[^\p{L}])/iu.test(lower)) {
    hour = 0;
  }

  const refParts = getVietnamDateParts(refMs);
  const dateRegex = /(?:^|[^\d])([0-3]?\d)[\/.-]([01]?\d)(?:[\/.-](20\d{2}))?(?=$|[^\d%kđd])/gi;
  for (const m of clean.matchAll(dateRegex)) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const explicitYear = m[3] ? Number(m[3]) : null;
    if (day < 1 || day > 31 || month < 1 || month > 12) continue;

    if (explicitYear !== null) {
      const ms = vnPartsToUtcMs(explicitYear, month, day, hour, minute);
      if (ms !== null) return ms;
      continue;
    }

    let bestMs = null;
    let bestDiff = Infinity;
    for (const candidateYear of [refParts.year - 1, refParts.year, refParts.year + 1]) {
      const candMs = vnPartsToUtcMs(candidateYear, month, day, hour, minute);
      if (candMs === null) continue;
      const diff = Math.abs(candMs - refMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestMs = candMs;
      }
    }
    if (bestMs !== null) return bestMs;
  }

  if (/(?:^|[^\p{L}])(ngày mai|ngay mai|mai)(?=$|[^\p{L}])/iu.test(lower)) {
    const tomorrow = getVietnamDateParts(refMs + 24 * 3600 * 1000);
    return vnPartsToUtcMs(tomorrow.year, tomorrow.month, tomorrow.day, hour, minute);
  }

  if (
    /(?:^|[^\p{L}])(hôm nay|hom nay|tối nay|toi nay|trưa nay|trua nay|sáng nay|sang nay|chiều nay|chieu nay|đêm nay|dem nay)(?=$|[^\p{L}])/iu.test(
      lower
    )
  ) {
    return vnPartsToUtcMs(refParts.year, refParts.month, refParts.day, hour, minute);
  }

  return null;
}

function readHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || '');
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v.join(', ') : String(v ?? '');
    }
  }
  return '';
}

export function classifyHttpResponse({ status = 0, headers = null, body = '', finalUrl = '' } = {}) {
  const safeBody = typeof body === 'string' ? body : '';
  const safeUrl = typeof finalUrl === 'string' ? finalUrl : '';
  const cfMitigated = readHeader(headers, 'cf-mitigated').toLowerCase();

  if (cfMitigated.includes('challenge')) {
    return {
      status: SOURCE_STATUS.CAPTCHA,
      reason: 'Nguồn yêu cầu xác minh chống máy Cloudflare, dừng không vượt',
      evidence: 'header:cf-mitigated=challenge',
    };
  }

  for (const rx of CAPTCHA_URL_PATTERNS) {
    if (rx.test(safeUrl)) {
      return {
        status: SOURCE_STATUS.CAPTCHA,
        reason: 'Nguồn chuyển hướng sang trang xác minh captcha, dừng không vượt',
        evidence: `url:${rx.source}`,
      };
    }
  }

  for (const rx of CAPTCHA_BODY_PATTERNS) {
    if (rx.test(safeBody)) {
      return {
        status: SOURCE_STATUS.CAPTCHA,
        reason: 'Phát hiện lớp xác minh captcha hoặc chống máy, dừng không vượt',
        evidence: `body:${rx.source}`,
      };
    }
  }

  if (status === 403 || status === 429 || status === 451) {
    return {
      status: SOURCE_STATUS.BLOCKED_IP,
      reason: `Nguồn chặn IP hoặc giới hạn truy cập (HTTP ${status})`,
      evidence: `http:${status}`,
    };
  }

  if (status === 503 && (readHeader(headers, 'retry-after') || /cloudflare|akamai|denied|limit/i.test(safeBody))) {
    return {
      status: SOURCE_STATUS.BLOCKED_IP,
      reason: 'Nguồn tạm chặn truy cập từ IP máy chủ (HTTP 503)',
      evidence: 'http:503',
    };
  }

  if (status < 200 || status >= 300) {
    return {
      status: SOURCE_STATUS.HTTP_ERROR,
      reason: `Nguồn trả lỗi HTTP ${status}`,
      evidence: `http:${status}`,
    };
  }

  if (safeBody.trim().length < 20) {
    return {
      status: SOURCE_STATUS.EMPTY,
      reason: 'Phản hồi rỗng từ nguồn công khai',
      evidence: 'body:empty',
    };
  }

  if (safeBody.length <= 30_000) {
    for (const rx of IP_BLOCK_BODY_PATTERNS) {
      if (rx.test(safeBody)) {
        return {
          status: SOURCE_STATUS.BLOCKED_IP,
          reason: 'Trang công khai báo từ chối truy cập từ IP máy chủ',
          evidence: `body:${rx.source}`,
        };
      }
    }
  }

  return {
    status: SOURCE_STATUS.OK,
    reason: '',
    evidence: `http:${status}`,
  };
}

export function looksLikeJsShell(html) {
  if (typeof html !== 'string' || !html.trim()) return false;
  const hasScript = /<script\b/i.test(html);
  if (!hasScript) return false;

  const visibleText = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const hasSpaRoot = /id=["'](?:root|app|__next|__nuxt|ice-container)["']/i.test(html);
  const hasEnableJsNotice = /enable javascript|please enable js|javascript is required/i.test(visibleText);
  return hasEnableJsNotice || (hasSpaRoot && visibleText.length < 400) || visibleText.length < 120;
}

export function isAllowedPlatformUrl(rawUrl, platform) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  const meta = PLATFORM_META[platform];
  if (!meta) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  return meta.allowedHosts.includes(host);
}

export function wrapJaytDeepLink(rawUrl, platform, linkConfig = {}) {
  const cleanUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!isAllowedPlatformUrl(cleanUrl, platform)) {
    return {
      ok: false,
      url: null,
      reason: 'Link phòng hoặc gian không thuộc miền chính thức của sàn',
    };
  }

  const cfg = linkConfig && typeof linkConfig === 'object' ? linkConfig : {};
  const template =
    platform === 'lazada'
      ? cfg.lazadaTemplate || cfg.defaultTemplate || ''
      : cfg.tiktokTemplate || cfg.defaultTemplate || '';
  const baseUrl =
    platform === 'lazada'
      ? cfg.lazadaBaseUrl || cfg.defaultBaseUrl || ''
      : cfg.tiktokBaseUrl || cfg.defaultBaseUrl || '';

  if (typeof template === 'string' && template.trim()) {
    const trimmedTpl = template.trim();
    if (!trimmedTpl.startsWith('https://') || !trimmedTpl.includes('{url}')) {
      return {
        ok: false,
        url: null,
        reason: 'Mẫu bọc link JayT không hợp lệ',
      };
    }
    const candidate = trimmedTpl
      .replaceAll('{url}', encodeURIComponent(cleanUrl))
      .replaceAll('{platform}', encodeURIComponent(platform));
    try {
      const checked = new URL(candidate);
      if (checked.protocol !== 'https:') {
        return { ok: false, url: null, reason: 'Link JayT sau khi bọc không dùng HTTPS' };
      }
      return { ok: true, url: checked.toString(), reason: '' };
    } catch {
      return { ok: false, url: null, reason: 'Không tạo được link JayT hợp lệ từ mẫu' };
    }
  }

  if (typeof baseUrl === 'string' && baseUrl.trim()) {
    let target;
    try {
      target = new URL(baseUrl.trim());
    } catch {
      return { ok: false, url: null, reason: 'Đường dẫn gốc bọc link JayT không hợp lệ' };
    }
    if (target.protocol !== 'https:') {
      return { ok: false, url: null, reason: 'Đường dẫn gốc bọc link JayT phải dùng HTTPS' };
    }
    target.searchParams.set('url', cleanUrl);
    if (cfg.utmSource) target.searchParams.set('utm_source', String(cfg.utmSource));
    if (cfg.utmMedium) target.searchParams.set('utm_medium', String(cfg.utmMedium));
    if (cfg.utmCampaign) target.searchParams.set('utm_campaign', String(cfg.utmCampaign));
    return { ok: true, url: target.toString(), reason: '' };
  }

  if (cfg.allowUnwrappedInProbe === true) {
    return {
      ok: true,
      url: null,
      reason: 'Chế độ đo nguồn chưa cấu hình link JayT',
    };
  }

  return {
    ok: false,
    url: null,
    reason: `Thiếu cấu hình bọc link JayT cho sàn ${platform}`,
  };
}

function extractHandlesFromUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return [];
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return [];
  }
  const handles = [];
  const segments = parsed.pathname.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    const seg = decodeURIComponent(segments[i]).trim().toLowerCase();
    if (seg.startsWith('@') && seg.length > 1) {
      handles.push(seg.slice(1));
    } else if (seg === 'shop' && segments[i + 1]) {
      handles.push(decodeURIComponent(segments[i + 1]).trim().toLowerCase());
    }
  }
  return handles;
}

export function isVerifiedOfficialStore({
  platform,
  brand = '',
  shopName = '',
  shopId = null,
  roomUrl = '',
  title = '',
  officialDeclared = false,
  trustOfficialDeclared = false,
  officialRegistry = [],
} = {}) {
  const list = Array.isArray(officialRegistry) ? officialRegistry : [];
  const platformEntries = list.filter((entry) => entry && entry.platform === platform);

  const normalizedShopId = shopId !== null && shopId !== undefined ? String(shopId).trim().toLowerCase() : '';
  const urlHandles = extractHandlesFromUrl(roomUrl);
  const haystack = ` ${normalizeForMatch(`${brand} ${shopName} ${title}`)} `;

  for (const entry of platformEntries) {
    const entryShopIds = Array.isArray(entry.shopIds)
      ? entry.shopIds.map((x) => String(x).trim().toLowerCase()).filter(Boolean)
      : [];
    if (normalizedShopId && entryShopIds.includes(normalizedShopId)) {
      return { verified: true, matchedBrand: entry.brand || brand || shopName, reason: 'khớp shop_id chính hãng' };
    }

    const entryHandles = Array.isArray(entry.handles)
      ? entry.handles.map((x) => String(x).trim().toLowerCase().replace(/^@/, '')).filter(Boolean)
      : [];
    if (urlHandles.some((h) => entryHandles.includes(h))) {
      return { verified: true, matchedBrand: entry.brand || brand || shopName, reason: 'khớp handle gian chính hãng' };
    }

    const aliases = [entry.brand, ...(Array.isArray(entry.aliases) ? entry.aliases : [])]
      .map((a) => normalizeForMatch(a))
      .filter((a) => a.length >= 3);
    for (const alias of aliases) {
      if (haystack.includes(` ${alias} `)) {
        return { verified: true, matchedBrand: entry.brand || brand || shopName, reason: 'khớp tên hãng chính hãng' };
      }
    }
  }

  const label = sanitizeText(brand || shopName, 100);
  if (officialDeclared === true && trustOfficialDeclared === true && label) {
    return { verified: true, matchedBrand: label, reason: 'nguồn chính hãng xác nhận' };
  }

  return { verified: false, matchedBrand: null, reason: 'chưa xác thực gian chính hãng' };
}

function scoreRecordPriority(record) {
  let score = 0;
  if (record.status === 'LIVE') score += 100;
  if (record.link_kind === 'room') score += 20;
  if (record.session_id) score += 10;
  if (record.viewer_count !== null) score += 5;
  if (record.reminder_count !== null) score += 5;
  if (record.shop_id) score += 2;
  return score;
}

export function buildLiveSchedule(rawCandidates, options = {}) {
  const candidates = Array.isArray(rawCandidates) ? rawCandidates : [];
  const nowMs =
    typeof options.now === 'number' && Number.isFinite(options.now)
      ? options.now
      : typeof options.now === 'string' && Number.isFinite(Date.parse(options.now))
        ? Date.parse(options.now)
        : Date.now();
  const maxItems =
    Number.isInteger(options.maxItems) && options.maxItems > 0 ? options.maxItems : MAX_LIVE_SCHEDULE_ITEMS;
  const maxHorizonDays =
    typeof options.maxHorizonDays === 'number' && options.maxHorizonDays > 0 ? options.maxHorizonDays : 7;
  const defaultDurationMs =
    typeof options.defaultSessionDurationMs === 'number' && options.defaultSessionDurationMs > 0
      ? options.defaultSessionDurationMs
      : DEFAULT_SESSION_DURATION_MS;
  const requireJaytLink = options.requireJaytLink !== false;
  const officialRegistry = Array.isArray(options.officialRegistry) ? options.officialRegistry : [];
  const linkConfig = options.linkConfig || {};

  const droppedByReason = {};
  const drop = (reason) => {
    droppedByReason[reason] = (droppedByReason[reason] || 0) + 1;
  };

  const keptRecords = [];
  const bySessionKey = new Map();
  const bySlotKey = new Map();

  const horizonEndMs = nowMs + maxHorizonDays * 24 * 3600 * 1000;
  const nowIso = new Date(nowMs).toISOString();

  for (const item of candidates) {
    if (!item || typeof item !== 'object') {
      drop('invalid_record');
      continue;
    }

    const platform = typeof item.platform === 'string' ? item.platform.trim().toLowerCase() : '';
    const meta = PLATFORM_META[platform];
    if (!meta) {
      drop('unsupported_platform');
      continue;
    }

    const roomUrl = typeof item.roomUrl === 'string' ? item.roomUrl.trim() : '';
    if (!isAllowedPlatformUrl(roomUrl, platform)) {
      drop('invalid_room_url');
      continue;
    }

    const officialCheck = isVerifiedOfficialStore({
      platform,
      brand: item.brand,
      shopName: item.shopName,
      shopId: item.shopId,
      roomUrl,
      title: item.title,
      officialDeclared: Boolean(item.officialDeclared),
      trustOfficialDeclared: Boolean(item.trustOfficialDeclared),
      officialRegistry,
    });
    if (!officialCheck.verified) {
      drop('not_official_store');
      continue;
    }

    let startsMs = parseVietnamDateTime(item.startsAt, nowMs);
    if (startsMs === null && item.liveVerified === true) {
      startsMs = nowMs;
    }
    if (startsMs === null) {
      drop('missing_start_time');
      continue;
    }

    let expiresMs = parseVietnamDateTime(item.expiresAt, startsMs);
    if (expiresMs === null || expiresMs <= startsMs) {
      expiresMs = startsMs + defaultDurationMs;
      if (item.liveVerified === true && expiresMs <= nowMs) {
        expiresMs = nowMs + 60 * 60 * 1000;
      }
    }

    if (expiresMs <= nowMs) {
      drop('expired');
      continue;
    }

    if (startsMs > horizonEndMs) {
      drop('beyond_horizon');
      continue;
    }

    const wrapped = wrapJaytDeepLink(roomUrl, platform, {
      ...linkConfig,
      allowUnwrappedInProbe: !requireJaytLink,
    });
    if (!wrapped.ok || (requireJaytLink && !wrapped.url)) {
      drop('missing_jayt_link');
      continue;
    }

    const status = startsMs <= nowMs && nowMs < expiresMs ? 'LIVE' : 'UPCOMING';
    const brand = sanitizeText(officialCheck.matchedBrand || item.brand || item.shopName, 100);
    const shopName = sanitizeText(item.shopName || brand, 100);
    const title = sanitizeText(item.title || `Phiên live ${brand}`, 140);
    const sessionId =
      item.sessionId !== null && item.sessionId !== undefined && String(item.sessionId).trim()
        ? sanitizeText(String(item.sessionId), 80)
        : null;
    const shopId =
      item.shopId !== null && item.shopId !== undefined && String(item.shopId).trim()
        ? sanitizeText(String(item.shopId), 80)
        : null;
    const linkKind = item.linkKind === 'room' || status === 'LIVE' ? 'room' : 'shop';

    const slotBucket = Math.floor(startsMs / (15 * 60 * 1000));
    const storeKey = normalizeForMatch(shopId || brand || shopName) || 'unknown';
    const slotKey = `${platform}:slot:${storeKey}:${slotBucket}`;
    const sessionKey = sessionId ? `${platform}:session:${sessionId}` : null;

    const record = {
      id: sessionKey || slotKey,
      session_id: sessionId,
      platform,
      channel_badge: meta.channelBadge,
      official_store: true,
      brand,
      shop_name: shopName,
      shop_id: shopId,
      title,
      status,
      starts_at: new Date(startsMs).toISOString(),
      expires_at: new Date(expiresMs).toISOString(),
      room_url: roomUrl,
      jayt_url: wrapped.url,
      link_kind: linkKind,
      reminder_count: parseNonNegativeInt(item.reminderCount),
      viewer_count: parseNonNegativeInt(item.viewerCount),
      source_id: sanitizeText(item.sourceId || 'unknown', 80),
      fetched_at: nowIso,
    };

    const existingIdx =
      (sessionKey && bySessionKey.has(sessionKey) ? bySessionKey.get(sessionKey) : undefined) ??
      (bySlotKey.has(slotKey) ? bySlotKey.get(slotKey) : undefined);

    if (existingIdx !== undefined) {
      drop('duplicate');
      if (scoreRecordPriority(record) > scoreRecordPriority(keptRecords[existingIdx])) {
        keptRecords[existingIdx] = record;
        if (sessionKey) bySessionKey.set(sessionKey, existingIdx);
        bySlotKey.set(slotKey, existingIdx);
      }
      continue;
    }

    const idx = keptRecords.length;
    keptRecords.push(record);
    if (sessionKey) bySessionKey.set(sessionKey, idx);
    bySlotKey.set(slotKey, idx);
  }

  keptRecords.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'LIVE' ? -1 : 1;
    const startDiff = Date.parse(a.starts_at) - Date.parse(b.starts_at);
    if (startDiff !== 0) return startDiff;
    const brandDiff = a.brand.localeCompare(b.brand, 'vi');
    if (brandDiff !== 0) return brandDiff;
    return a.id.localeCompare(b.id);
  });

  const liveSchedule = keptRecords.slice(0, maxItems);
  const cappedDropped = keptRecords.length - liveSchedule.length;
  if (cappedDropped > 0) {
    droppedByReason.capped_max_items = cappedDropped;
  }

  const droppedCount = Object.values(droppedByReason).reduce((acc, n) => acc + n, 0);
  return {
    liveSchedule,
    stats: {
      inputCount: candidates.length,
      keptCount: liveSchedule.length,
      droppedCount,
      droppedByReason,
    },
  };
}

export function evaluatePublishSafety({
  nextItems = [],
  previousItems = [],
  nowMs = Date.now(),
  sourceReports = [],
  minPreviousForGuard = 4,
  maxDropRatio = 0.5,
  probeOnly = false,
} = {}) {
  const nextList = Array.isArray(nextItems) ? nextItems : [];
  const prevList = Array.isArray(previousItems) ? previousItems : [];
  const reports = Array.isArray(sourceReports) ? sourceReports : [];

  const activePreviousCount = prevList.filter((item) => {
    if (!item || typeof item.expires_at !== 'string') return false;
    const exp = Date.parse(item.expires_at);
    return Number.isFinite(exp) && exp > nowMs;
  }).length;

  const blockedSources = reports.filter(
    (r) => r && (r.status === SOURCE_STATUS.BLOCKED_IP || r.status === SOURCE_STATUS.CAPTCHA)
  );
  const failedSources = reports.filter(
    (r) =>
      r &&
      r.status !== SOURCE_STATUS.OK &&
      r.status !== SOURCE_STATUS.SKIPPED &&
      r.status !== SOURCE_STATUS.EMPTY
  );

  if (nextList.length === 0) {
    if (blockedSources.length > 0) {
      const names = blockedSources.map((s) => `${s.sourceId} (${s.status})`).join(', ');
      return {
        allowOverwrite: false,
        exitCode: EXIT_CODES.BLOCKED_OR_CAPTCHA,
        activePreviousCount,
        reason: `0 phiên hợp lệ do nguồn bị chặn IP hoặc captcha: ${names}`,
      };
    }
    return {
      allowOverwrite: false,
      exitCode: EXIT_CODES.ZERO_ROWS,
      activePreviousCount,
      reason: '0 phiên hợp lệ sau khi lọc nguồn công khai, dừng sạch và không ghi đè dữ liệu cũ',
    };
  }

  if (
    !probeOnly &&
    activePreviousCount >= minPreviousForGuard &&
    failedSources.length > 0 &&
    nextList.length < activePreviousCount * (1 - maxDropRatio)
  ) {
    return {
      allowOverwrite: false,
      exitCode: EXIT_CODES.DEGRADED_DROP,
      activePreviousCount,
      reason: `Số phiên giảm từ ${activePreviousCount} xuống ${nextList.length} (rơi quá nửa) khi có nguồn lỗi, giữ nguyên bản tốt gần nhất`,
    };
  }

  return {
    allowOverwrite: !probeOnly,
    exitCode: EXIT_CODES.OK,
    activePreviousCount,
    reason: probeOnly
      ? `Đo nguồn đạt ${nextList.length} phiên hợp lệ`
      : `Thu thập đạt ${nextList.length} phiên hợp lệ`,
  };
}

export async function readPreviousLiveSchedule(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return [];
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.liveSchedule)) return parsed.liveSchedule;
    if (Array.isArray(parsed)) return parsed;
    return [];
  } catch {
    return [];
  }
}

export async function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  await fs.writeFile(tmpPath, payload, 'utf8');
  await fs.rename(tmpPath, filePath);
}
