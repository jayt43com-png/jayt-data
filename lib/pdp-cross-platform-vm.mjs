const INVALID_PLATFORMS = new Set([
  '',
  'unknown',
  'other',
  'none',
  'null',
  'undefined',
  'n/a',
  'na',
  '-',
]);

const PLATFORM_MAP = new Map([
  ['shopee', { key: 'shopee', label: 'Shopee' }],
  ['shopeemall', { key: 'shopee', label: 'Shopee' }],
  ['shopee.vn', { key: 'shopee', label: 'Shopee' }],
  ['lazada', { key: 'lazada', label: 'Lazada' }],
  ['lazmall', { key: 'lazada', label: 'Lazada' }],
  ['lazada.vn', { key: 'lazada', label: 'Lazada' }],
  ['tiki', { key: 'tiki', label: 'Tiki' }],
  ['tikitrading', { key: 'tiki', label: 'Tiki' }],
  ['tiki.vn', { key: 'tiki', label: 'Tiki' }],
  ['tiktok', { key: 'tiktok', label: 'TikTok Shop' }],
  ['tiktokshop', { key: 'tiktok', label: 'TikTok Shop' }],
  ['sendo', { key: 'sendo', label: 'Sendo' }],
  ['sendo.vn', { key: 'sendo', label: 'Sendo' }],
  ['cellphones', { key: 'cellphones', label: 'CellphoneS' }],
  ['tgdd', { key: 'thegioididong', label: 'Thế Giới Di Động' }],
  ['thegioididong', { key: 'thegioididong', label: 'Thế Giới Di Động' }],
  ['fptshop', { key: 'fptshop', label: 'FPT Shop' }],
  ['dienmayxanh', { key: 'dienmayxanh', label: 'Điện Máy Xanh' }],
  ['hasaki', { key: 'hasaki', label: 'Hasaki' }],
  ['concung', { key: 'concung', label: 'Con Cưng' }],
]);

const LINK_FIELDS = [
  'goUrl',
  'go_url',
  'redirectUrl',
  'redirect_url',
  'url',
  'href',
  'link',
  'sourceUrl',
  'source_url',
  'productUrl',
  'product_url',
];

const UNAVAILABLE_STATUSES = new Set([
  'UNAVAILABLE',
  'OUT_OF_STOCK',
  'SOLD_OUT',
  'EXPIRED',
  'DISABLED',
  'INVALID',
  'REMOVED',
  'DELETED',
]);

function stripDiacritics(str) {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function sanitizeDisplayText(str) {
  return String(str).replace(/!+/g, '').replace(/\s+/g, ' ').trim();
}

export function formatVnd(amount) {
  const n = Math.round(Number(amount));
  if (!Number.isFinite(n)) return '0đ';
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function normalizePlatform(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = sanitizeDisplayText(raw);
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (INVALID_PLATFORMS.has(lower)) return null;

  const compact = stripDiacritics(lower).replace(/[\s_-]+/g, '');
  if (INVALID_PLATFORMS.has(compact)) return null;

  const mapped = PLATFORM_MAP.get(compact);
  if (mapped) return mapped;

  return {
    key: compact,
    label: trimmed,
  };
}

function parsePositivePrice(raw) {
  let num;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    num = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isFinite(num) || num <= 0) return null;
  const rounded = Math.round(num);
  return rounded > 0 ? rounded : null;
}

function validateOfferUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return null;

  if (trimmed.startsWith('/go/')) {
    const rest = trimmed.slice(4);
    const [pathPart] = rest.split(/[?#]/, 1);
    if (!pathPart || pathPart.includes('..')) return null;
    return { url: trimmed, isGoLink: true };
  }

  if (trimmed.startsWith('//')) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname;
    if (!host || !host.includes('.') || host.startsWith('.') || host.endsWith('.')) {
      return null;
    }
    return { url: trimmed, isGoLink: false };
  } catch {
    return null;
  }
}

function extractLink(entry) {
  for (const field of LINK_FIELDS) {
    if (typeof entry[field] !== 'string') continue;
    const valid = validateOfferUrl(entry[field]);
    if (valid) return valid;
  }
  return null;
}

function isEntryVerifiedAndAvailable(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  if (entry.verified === false || entry.isVerified === false) return false;
  if (
    entry.estimated === true ||
    entry.isEstimated === true ||
    entry.synthetic === true ||
    entry.fabricated === true ||
    entry.mock === true ||
    entry.isMock === true
  ) {
    return false;
  }
  if (entry.available === false || entry.inStock === false) return false;
  if (typeof entry.status === 'string') {
    const st = entry.status.trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (UNAVAILABLE_STATUSES.has(st)) return false;
  }
  return true;
}

function collectRawCandidates(item) {
  const candidates = [];

  const addFromCollection = (source) => {
    if (!source) return;
    if (Array.isArray(source)) {
      for (const entry of source) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const platformRaw =
          entry.platform ?? entry.merchant ?? entry.source ?? entry.site;
        candidates.push({ platformRaw, entry });
      }
      return;
    }
    if (typeof source === 'object') {
      for (const key of Object.keys(source)) {
        const entry = source[key];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const platformRaw = entry.platform ?? entry.merchant ?? key;
        candidates.push({ platformRaw, entry });
      }
    }
  };

  addFromCollection(item.price_by_platform);
  addFromCollection(item.priceByPlatform);
  if (item.crossPlatformVerified !== false) {
    addFromCollection(item.crossPlatform);
  }

  return candidates;
}

export function buildCrossPlatformCompare(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { visible: false, rows: [] };
  }

  const candidates = collectRawCandidates(item);
  if (candidates.length === 0) {
    return { visible: false, rows: [] };
  }

  const byPlatform = new Map();

  for (const { platformRaw, entry } of candidates) {
    if (!isEntryVerifiedAndAvailable(entry)) continue;

    const plat = normalizePlatform(platformRaw);
    if (!plat) continue;

    const price = parsePositivePrice(
      entry.price ??
        entry.priceVnd ??
        entry.price_vnd ??
        entry.salePrice ??
        entry.sale_price ??
        entry.currentPrice
    );
    if (price === null) continue;

    const linkInfo = extractLink(entry);
    if (!linkInfo) continue;

    const normalized = {
      platform: plat.key,
      platformLabel: plat.label,
      price,
      url: linkInfo.url,
      isGoLink: linkInfo.isGoLink,
    };

    const existing = byPlatform.get(plat.key);
    if (!existing) {
      byPlatform.set(plat.key, normalized);
    } else if (
      normalized.price < existing.price ||
      (normalized.price === existing.price && normalized.isGoLink && !existing.isGoLink)
    ) {
      byPlatform.set(plat.key, normalized);
    }
  }

  if (byPlatform.size < 2) {
    return { visible: false, rows: [] };
  }

  const sorted = Array.from(byPlatform.values()).sort((a, b) => {
    if (a.price !== b.price) return a.price - b.price;
    if (a.isGoLink !== b.isGoLink) return a.isGoLink ? -1 : 1;
    return a.platform.localeCompare(b.platform);
  });

  const cheapestPrice = sorted[0].price;
  const highestPrice = sorted[sorted.length - 1].price;
  const savingVnd = highestPrice - cheapestPrice;
  const savingPct =
    savingVnd > 0 && highestPrice > 0
      ? Math.round((savingVnd / highestPrice) * 100)
      : 0;

  const rows = sorted.map((entry) => {
    const diffFromCheapestVnd = entry.price - cheapestPrice;
    const diffFromCheapestPct =
      diffFromCheapestVnd > 0 && cheapestPrice > 0
        ? Math.round((diffFromCheapestVnd / cheapestPrice) * 100)
        : 0;
    const isCheapest = entry.price === cheapestPrice;

    let badge = '';
    if (isCheapest) {
      badge = savingVnd > 0 ? 'Rẻ nhất' : 'Đồng giá';
    }

    let diffText = '';
    if (diffFromCheapestVnd > 0) {
      diffText =
        diffFromCheapestPct > 0
          ? `+${formatVnd(diffFromCheapestVnd)} (+${diffFromCheapestPct}%)`
          : `+${formatVnd(diffFromCheapestVnd)}`;
    }

    return {
      platform: entry.platform,
      platformLabel: entry.platformLabel,
      price: entry.price,
      priceText: formatVnd(entry.price),
      url: entry.url,
      isGoLink: entry.isGoLink,
      isCheapest,
      badge,
      diffFromCheapestVnd,
      diffFromCheapestPct,
      diffText,
      ctaText: `Xem tại ${entry.platformLabel}`,
    };
  });

  let summaryText;
  if (savingVnd > 0) {
    summaryText =
      savingPct > 0
        ? `Thấp hơn ${formatVnd(savingVnd)} (${savingPct}%) so với sàn cao nhất`
        : `Thấp hơn ${formatVnd(savingVnd)} so với sàn cao nhất`;
  } else {
    summaryText = 'Giá ngang nhau giữa các sàn đang có';
  }

  return {
    visible: true,
    rows,
    cheapestPlatform: rows[0].platform,
    cheapestPlatformLabel: rows[0].platformLabel,
    cheapestPrice,
    highestPrice,
    savingVnd,
    savingPct,
    headingText: 'So sánh giá theo sàn',
    summaryText,
  };
}
