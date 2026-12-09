export const DEFAULT_M6_CONFIG = Object.freeze({
  priceWindowMinutes: 30,
  defaultTtlDays: 30,
  maxTtlDays: 90,
  maxWatchesPerDevice: 20,
  minTargetPriceVnd: 1000,
  maxTargetPriceVnd: 500000000,
  maxPriceRowsPerRun: 5000,
  maxWatchRowsPerRun: 5000,
  requireInStock: true,
  requireOfficialStore: false,
  allowedPlatforms: ['shopee', 'lazada', 'tiktok']
});

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const WATCH_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const MAX_URL_LENGTH = 2048;
const MAX_TITLE_LENGTH = 120;
const MAX_FUTURE_SKEW_MS = 10 * 60 * 1000;

function fnv1a32(str, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function shortStableHash(input) {
  const text = String(input ?? '');
  return `${fnv1a32(text, 0x811c9dc5)}${fnv1a32(`jayt:${text}`, 0x9e3779b9)}`;
}

export function mergeM6Config(overrides) {
  if (!overrides || typeof overrides !== 'object') {
    return { ...DEFAULT_M6_CONFIG };
  }
  return {
    ...DEFAULT_M6_CONFIG,
    ...overrides,
    allowedPlatforms: Array.isArray(overrides.allowedPlatforms) && overrides.allowedPlatforms.length > 0
      ? overrides.allowedPlatforms.map((p) => String(p).toLowerCase())
      : [...DEFAULT_M6_CONFIG.allowedPlatforms]
  };
}

export function isValidDeviceId(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!DEVICE_ID_RE.test(trimmed)) return false;
  if (trimmed.includes('@')) return false;
  return true;
}

export function isValidWatchId(value) {
  if (typeof value !== 'string') return false;
  return WATCH_ID_RE.test(value.trim());
}

export function generateAnonymousId(prefix = 'dev', randomBytesFn = null) {
  const bytes = new Uint8Array(16);
  if (typeof randomBytesFn === 'function') {
    const out = randomBytesFn(16);
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = out[i] & 0xff;
    }
  } else if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('Không tìm thấy bộ sinh số ngẫu nhiên an toàn trên môi trường chạy');
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `${prefix}_${hex}`;
}

export function generateAnonymousDeviceId(randomBytesFn = null) {
  return generateAnonymousId('dev', randomBytesFn);
}

export function generateWatchId(randomBytesFn = null) {
  return generateAnonymousId('sw', randomBytesFn);
}

export function maskDeviceId(deviceId) {
  if (typeof deviceId !== 'string' || deviceId.length < 8) return 'anon';
  return `${deviceId.slice(0, 6)}...${deviceId.slice(-4)}`;
}

function isDisallowedHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (IPV4_RE.test(host) || host.includes(':') || host.startsWith('[')) {
    return true;
  }
  return false;
}

function detectPlatformFromHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'shopee.vn' || host.endsWith('.shopee.vn') || host === 'shp.ee') {
    return 'shopee';
  }
  if (host === 'lazada.vn' || host.endsWith('.lazada.vn')) {
    return 'lazada';
  }
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    return 'tiktok';
  }
  return null;
}

export function parseWatchUrl(rawUrl, config = DEFAULT_M6_CONFIG) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, error: 'Đường dẫn sản phẩm không hợp lệ' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
    return { ok: false, error: 'Đường dẫn sản phẩm trống hoặc quá dài' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Đường dẫn sản phẩm không đúng định dạng liên kết web' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Chỉ hỗ trợ liên kết bắt đầu bằng http hoặc https' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Liên kết không được chứa thông tin đăng nhập' };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (isDisallowedHost(host)) {
    return { ok: false, error: 'Tên miền trong liên kết không được hỗ trợ' };
  }

  const platform = detectPlatformFromHost(host);
  const allowed = Array.isArray(config?.allowedPlatforms)
    ? config.allowedPlatforms
    : DEFAULT_M6_CONFIG.allowedPlatforms;

  if (!platform || !allowed.includes(platform)) {
    return {
      ok: false,
      error: 'Hiện chỉ hỗ trợ liên kết sản phẩm hoặc phòng live từ Shopee, Lazada và TikTok'
    };
  }

  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const baseCleanUrl = `https://${host}${pathname}`;

  if (platform === 'shopee') {
    if (host === 'live.shopee.vn') {
      const session = parsed.searchParams.get('session')?.trim() ?? '';
      if (/^\d{3,24}$/.test(session)) {
        return {
          ok: true,
          platform: 'shopee',
          item_key: `shopee:session:${session}`,
          shop_id: null,
          item_id: null,
          session_id: session,
          source_url: `https://live.shopee.vn/p/share?session=${session}`,
          is_short_link: false
        };
      }
    }

    const slugMatch = pathname.match(/(?:^|[.-])i\.(\d{1,20})\.(\d{1,20})(?:$|\/)/i);
    if (slugMatch) {
      return {
        ok: true,
        platform: 'shopee',
        item_key: `shopee:${slugMatch[1]}:${slugMatch[2]}`,
        shop_id: slugMatch[1],
        item_id: slugMatch[2],
        session_id: null,
        source_url: baseCleanUrl,
        is_short_link: false
      };
    }

    const prodMatch = pathname.match(/\/product\/(\d{1,20})\/(\d{1,20})(?:$|\/)/i);
    if (prodMatch) {
      return {
        ok: true,
        platform: 'shopee',
        item_key: `shopee:${prodMatch[1]}:${prodMatch[2]}`,
        shop_id: prodMatch[1],
        item_id: prodMatch[2],
        session_id: null,
        source_url: baseCleanUrl,
        is_short_link: false
      };
    }

    const isShort = host === 'shp.ee' || host === 's.shopee.vn';
    return {
      ok: true,
      platform: 'shopee',
      item_key: `shopee:url:${shortStableHash(baseCleanUrl)}`,
      shop_id: null,
      item_id: null,
      session_id: null,
      source_url: baseCleanUrl,
      is_short_link: isShort
    };
  }

  if (platform === 'lazada') {
    const lazMatch = pathname.match(/-i(\d{4,20})(?:-s\d+)?\.html(?:$|\/)/i);
    if (lazMatch) {
      return {
        ok: true,
        platform: 'lazada',
        item_key: `lazada:${lazMatch[1]}`,
        shop_id: null,
        item_id: lazMatch[1],
        session_id: null,
        source_url: baseCleanUrl,
        is_short_link: false
      };
    }
    const isShort = host === 's.lazada.vn';
    return {
      ok: true,
      platform: 'lazada',
      item_key: `lazada:url:${shortStableHash(baseCleanUrl)}`,
      shop_id: null,
      item_id: null,
      session_id: null,
      source_url: baseCleanUrl,
      is_short_link: isShort
    };
  }

  const tiktokMatch = pathname.match(/\/(?:view\/)?product\/(\d{6,24})(?:$|\/)/i);
  if (tiktokMatch) {
    return {
      ok: true,
      platform: 'tiktok',
      item_key: `tiktok:${tiktokMatch[1]}`,
      shop_id: null,
      item_id: tiktokMatch[1],
      session_id: null,
      source_url: baseCleanUrl,
      is_short_link: false
    };
  }

  const isShort = host === 'vt.tiktok.com' || host === 'vm.tiktok.com';
  return {
    ok: true,
    platform: 'tiktok',
    item_key: `tiktok:url:${shortStableHash(baseCleanUrl)}`,
    shop_id: null,
    item_id: null,
    session_id: null,
    source_url: baseCleanUrl,
    is_short_link: isShort
  };
}

export function sanitizeTitle(rawTitle) {
  if (rawTitle === null || rawTitle === undefined) return null;
  if (typeof rawTitle !== 'string') return null;
  const cleaned = rawTitle.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_TITLE_LENGTH);
}

export function validateWatchInput(payload, config = DEFAULT_M6_CONFIG) {
  const cfg = mergeM6Config(config);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, status: 400, error: 'Dữ liệu gửi lên phải là đối tượng JSON hợp lệ' };
  }

  const parsedUrl = parseWatchUrl(payload.url, cfg);
  if (!parsedUrl.ok) {
    return { ok: false, status: 400, error: parsedUrl.error };
  }

  const targetPrice = payload.target_price;
  if (typeof targetPrice !== 'number' || !Number.isInteger(targetPrice)) {
    return { ok: false, status: 400, error: 'Giá mục tiêu phải là số nguyên tính bằng đồng' };
  }
  if (targetPrice < cfg.minTargetPriceVnd || targetPrice > cfg.maxTargetPriceVnd) {
    return {
      ok: false,
      status: 400,
      error: `Giá mục tiêu phải nằm trong khoảng từ ${cfg.minTargetPriceVnd.toLocaleString('vi-VN')}đ đến ${cfg.maxTargetPriceVnd.toLocaleString('vi-VN')}đ`
    };
  }

  let ttlDays = cfg.defaultTtlDays;
  if (payload.ttl_days !== undefined && payload.ttl_days !== null) {
    if (typeof payload.ttl_days !== 'number' || !Number.isInteger(payload.ttl_days) || payload.ttl_days < 1 || payload.ttl_days > cfg.maxTtlDays) {
      return {
        ok: false,
        status: 400,
        error: `Số ngày canh phải là số nguyên từ 1 đến ${cfg.maxTtlDays}`
      };
    }
    ttlDays = payload.ttl_days;
  }

  if (payload.device_id !== undefined && payload.device_id !== null && !isValidDeviceId(payload.device_id)) {
    return {
      ok: false,
      status: 400,
      error: 'Mã thiết bị không đúng định dạng ẩn danh cho phép'
    };
  }

  return {
    ok: true,
    data: {
      platform: parsedUrl.platform,
      item_key: parsedUrl.item_key,
      source_url: parsedUrl.source_url,
      is_short_link: parsedUrl.is_short_link,
      item_title: sanitizeTitle(payload.title ?? payload.item_title),
      target_price: targetPrice,
      ttl_days: ttlDays,
      device_id: payload.device_id ? payload.device_id.trim() : null
    }
  };
}

function parsePositivePrice(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    const num = Number(value.trim());
    if (Number.isFinite(num) && num > 0) return Math.round(num);
  }
  return null;
}

function parseBooleanFlag(value, defaultValue) {
  if (value === undefined || value === null) return defaultValue;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === '1' || lower === 'true' || lower === 'yes' || lower === 'in_stock') return true;
    if (lower === '0' || lower === 'false' || lower === 'no' || lower === 'out_of_stock') return false;
  }
  return defaultValue;
}

export function normalizeLivePriceRow(row, config = DEFAULT_M6_CONFIG) {
  if (!row || typeof row !== 'object') return null;

  // Chỉ dùng giá thật đo được (giá cuối sau mã hoặc giá live), tuyệt đối không dùng giá gốc/giá gạch
  const effectivePrice =
    parsePositivePrice(row.final_price) ??
    parsePositivePrice(row.live_price) ??
    parsePositivePrice(row.price);

  if (effectivePrice === null) return null;

  const observedAtRaw = row.observed_at ?? row.updated_at ?? row.created_at;
  const observedMs = typeof observedAtRaw === 'string' || typeof observedAtRaw === 'number'
    ? Date.parse(String(observedAtRaw))
    : Number.NaN;
  if (!Number.isFinite(observedMs)) return null;

  let platform = typeof row.platform === 'string' ? row.platform.trim().toLowerCase() : null;
  let itemKey = typeof row.item_key === 'string' && row.item_key.trim() ? row.item_key.trim().toLowerCase() : null;
  let sessionId = row.session_id !== undefined && row.session_id !== null && String(row.session_id).trim()
    ? String(row.session_id).trim()
    : null;
  let matchedUrl = typeof row.live_url === 'string' && row.live_url.trim()
    ? row.live_url.trim()
    : (typeof row.product_url === 'string' && row.product_url.trim()
      ? row.product_url.trim()
      : (typeof row.url === 'string' && row.url.trim() ? row.url.trim() : null));

  if (!itemKey && platform === 'shopee' && row.shop_id && row.item_id) {
    itemKey = `shopee:${String(row.shop_id).trim()}:${String(row.item_id).trim()}`;
  } else if (!itemKey && (platform === 'lazada' || platform === 'tiktok') && row.item_id) {
    itemKey = `${platform}:${String(row.item_id).trim()}`;
  }

  if ((!itemKey || !platform) && matchedUrl) {
    const parsed = parseWatchUrl(matchedUrl, config);
    if (parsed.ok) {
      if (!platform) platform = parsed.platform;
      if (!itemKey) itemKey = parsed.item_key;
      if (!sessionId && parsed.session_id) sessionId = parsed.session_id;
    }
  }

  if (!itemKey) return null;

  const inStock = row.stock_status !== undefined
    ? parseBooleanFlag(row.stock_status, true)
    : parseBooleanFlag(row.in_stock, true);

  const isOfficial = parseBooleanFlag(row.is_official, false);
  const sessionKey = platform === 'shopee' && sessionId && /^\d{3,24}$/.test(sessionId)
    ? `shopee:session:${sessionId}`
    : null;

  return {
    id: row.id !== undefined && row.id !== null ? String(row.id) : null,
    platform: platform || itemKey.split(':')[0] || 'unknown',
    item_key: itemKey,
    session_key: sessionKey,
    session_id: sessionId,
    effective_price: effectivePrice,
    in_stock: inStock,
    is_official: isOfficial,
    matched_url: matchedUrl,
    observed_ms: observedMs,
    observed_at: new Date(observedMs).toISOString()
  };
}

export function matchWatchesAgainstPrices(watches, livePrices, options = {}) {
  const cfg = mergeM6Config(options.config);
  const nowMs = options.now instanceof Date
    ? options.now.getTime()
    : (typeof options.now === 'number' ? options.now : Date.now());
  const nowIso = new Date(nowMs).toISOString();
  const windowMs = cfg.priceWindowMinutes * 60 * 1000;

  const safeWatches = Array.isArray(watches) ? watches : [];
  const safePrices = Array.isArray(livePrices) ? livePrices : [];

  const bestByItemKey = new Map();
  const bestBySessionKey = new Map();
  let validPriceCount = 0;
  let freshPriceCount = 0;
  const skippedPrices = {
    malformed: 0,
    stale: 0,
    outOfStock: 0,
    nonOfficial: 0
  };

  for (const rawRow of safePrices) {
    const row = normalizeLivePriceRow(rawRow, cfg);
    if (!row) {
      skippedPrices.malformed += 1;
      continue;
    }
    validPriceCount += 1;

    const ageMs = nowMs - row.observed_ms;
    if (ageMs > windowMs || ageMs < -MAX_FUTURE_SKEW_MS) {
      skippedPrices.stale += 1;
      continue;
    }
    if (cfg.requireInStock && !row.in_stock) {
      skippedPrices.outOfStock += 1;
      continue;
    }
    if (cfg.requireOfficialStore && !row.is_official) {
      skippedPrices.nonOfficial += 1;
      continue;
    }

    freshPriceCount += 1;
    const prevItem = bestByItemKey.get(row.item_key);
    if (!prevItem || row.effective_price < prevItem.effective_price) {
      bestByItemKey.set(row.item_key, row);
    }
    if (row.session_key) {
      const prevSess = bestBySessionKey.get(row.session_key);
      if (!prevSess || row.effective_price < prevSess.effective_price) {
        bestBySessionKey.set(row.session_key, row);
      }
    }
  }

  let activeWatchCount = 0;
  const expiredIds = [];
  const hits = [];

  for (const watch of safeWatches) {
    if (!watch || typeof watch !== 'object') continue;
    if (watch.status && watch.status !== 'watching') continue;

    const watchId = typeof watch.id === 'string' ? watch.id.trim() : '';
    const itemKey = typeof watch.item_key === 'string' ? watch.item_key.trim().toLowerCase() : '';
    const targetPrice = parsePositivePrice(watch.target_price);
    if (!watchId || !itemKey || targetPrice === null) continue;

    if (watch.expires_at) {
      const expMs = Date.parse(String(watch.expires_at));
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        expiredIds.push(watchId);
        continue;
      }
    }

    activeWatchCount += 1;
    const matched = bestByItemKey.get(itemKey) ?? bestBySessionKey.get(itemKey) ?? null;
    if (!matched) continue;

    if (matched.effective_price <= targetPrice) {
      hits.push({
        watch_id: watchId,
        device_id_masked: maskDeviceId(watch.device_id),
        platform: watch.platform || matched.platform,
        item_key: itemKey,
        target_price: targetPrice,
        matched_price: matched.effective_price,
        below_target_vnd: targetPrice - matched.effective_price,
        matched_session_id: matched.session_id,
        matched_price_id: matched.id,
        matched_url: matched.matched_url || watch.source_url || null,
        is_official: matched.is_official,
        matched_at: nowIso
      });
    }
  }

  return {
    now: nowIso,
    validPriceCount,
    freshPriceCount,
    activeWatchCount,
    expiredIds,
    hits,
    skippedPrices
  };
}

export function detectBlockedHttpResponse(status, bodyText = '', headers = null) {
  const code = Number(status);
  const text = typeof bodyText === 'string' ? bodyText.slice(0, 8192).toLowerCase() : '';

  let cfMitigated = '';
  if (headers && typeof headers.get === 'function') {
    cfMitigated = String(headers.get('cf-mitigated') || '').toLowerCase();
  } else if (headers && typeof headers === 'object') {
    cfMitigated = String(headers['cf-mitigated'] || headers['CF-Mitigated'] || '').toLowerCase();
  }

  if (cfMitigated === 'challenge') {
    return { blocked: true, reason: `Nguồn chặn bằng thử thách Cloudflare (HTTP ${code || 'unknown'})` };
  }
  if (code === 403) {
    return { blocked: true, reason: 'Nguồn từ chối truy cập hoặc chặn IP (HTTP 403)' };
  }
  if (code === 429) {
    return { blocked: true, reason: 'Nguồn giới hạn tần suất truy cập (HTTP 429)' };
  }

  const markers = [
    'cf-challenge',
    'cdn-cgi/challenge-platform',
    'verify you are human',
    'just a moment...',
    'captcha',
    'access denied',
    'ip blocked'
  ];

  for (const marker of markers) {
    if (text.includes(marker)) {
      return { blocked: true, reason: `Nguồn xuất hiện dấu hiệu chặn máy hoặc captcha (${marker}, HTTP ${code || 'unknown'})` };
    }
  }

  return { blocked: false, reason: '' };
}
