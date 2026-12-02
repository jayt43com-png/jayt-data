import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const USER_AGENT = 'JayTDataBot/1.0 (+https://jayt43.com)';
export const BOT_NAME = 'JayTDataBot';
export const MIN_DELAY_MS = 1500;
export const DEFAULT_DELAY_MS = 1600;
export const DEFAULT_TIMEOUT_MS = 15000;
export const DEFAULT_MIN_OFFERS = 4;
export const MAX_VALID_DAYS = 540;
export const MAX_CONDITION_LENGTH = 160;
export const DEFAULT_MAX_ITEMS_PER_SOURCE = 12;

export const SOURCES = {
  vnpay: {
    key: 'vnpay',
    wallet: 'vnpay_qr',
    origin: 'https://vnpay.vn',
    robotsUrl: 'https://vnpay.vn/robots.txt',
    listUrl: 'https://vnpay.vn/khuyen-mai',
  },
  momo: {
    key: 'momo',
    wallet: 'momo',
    origin: 'https://www.momo.vn',
    robotsUrl: 'https://www.momo.vn/robots.txt',
    listUrl: 'https://www.momo.vn/tin-tuc/khuyen-mai',
  },
};

const BANNED_TERM_PATTERNS = [
  /(?<![\p{L}\p{N}])hoa\s*hồng(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])hoa\s*hong(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])tiếp\s+thị\s+liên\s+kết(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])tuyển\s+(?:cộng\s+tác\s+viên|ctv)(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])cá\s+độ(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])đánh\s+bạc(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])tín\s+dụng\s+đen(?![\p{L}\p{N}])/iu,
];

const PROMO_CODE_STOPWORDS = new Set([
  'VNPAY',
  'MOMO',
  'ZALOPAY',
  'HTTP',
  'HTTPS',
  'HTML',
  'JSON',
  'VND',
  'VNĐ',
  'FREE',
  'SALE',
  'CODE',
  'QR',
  'APP',
]);

const HTML_NAMED_ENTITIES = {
  nbsp: ' ',
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  ndash: '–',
  mdash: '—',
  hellip: '...',
  laquo: '"',
  raquo: '"',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
};

const MONEY_NUM = '(\\d{1,3}(?:[.,]\\d{3})+|\\d+(?:[.,]\\d{1,2})?)';
const MONEY_UNIT = '(vnđ|vnd|đồng|đ|triệu(?:\\s*đồng)?|tr|k)(?![\\p{L}\\p{N}])';

const DATE_RANGE_RE =
  /(?<![\p{L}\p{N}])\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{4})?\s*(?:[-–—]|đến(?:\s+hết)?(?:\s+ngày)?|tới(?:\s+hết)?(?:\s+ngày)?)\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?![\p{L}\p{N}])/giu;

const DATE_END_DMY_RE =
  /(?<![\p{L}\p{N}])(?:đến\s+hết(?:\s+ngày)?|đến\s+ngày|đến|tới\s+hết(?:\s+ngày)?|tới\s+ngày|tới|hết\s+ngày|hạn(?:\s+sử\s+dụng|\s+dùng|\s+đến|\s+áp\s+dụng)?|kết\s+thúc(?:\s+vào)?(?:\s+ngày)?)\s*:?\s*(?:\d{1,2}h\d{0,2}\s*(?:ngày\s*)?)?(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?![\p{L}\p{N}])/giu;

const DATE_END_VN_WORDS_RE =
  /(?<![\p{L}\p{N}])(?:đến\s+hết|đến|tới\s+hết|tới|hết|hạn(?:\s+sử\s+dụng|\s+dùng|\s+đến)?|kết\s+thúc)\s*:?\s*(?:ngày\s+)?(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(\d{4})(?![\p{L}\p{N}])/giu;

const DATE_END_ISO_RE =
  /(?<![\p{L}\p{N}])(?:đến\s+hết(?:\s+ngày)?|đến\s+ngày|đến|hạn(?:\s+sử\s+dụng|\s+dùng|\s+đến)?|kết\s+thúc(?:\s+ngày)?)\s*:?\s*(\d{4})-(\d{2})-(\d{2})(?![\p{L}\p{N}])/giu;

const PCT_RE =
  /(?<![\p{L}\p{N}])(?:giảm|hoàn(?:\s+tiền)?|chiết\s+khấu|ưu\s+đãi)\s*(?:ngay|thêm|đến|lên\s+đến|tới|tối\s+đa)?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/giu;

const CAP_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:tối\\s+đa|lên\\s+đến|lên\\s+tới|giảm\\s+đến|hoàn\\s+đến|thưởng\\s+đến|nhận\\s+đến|ưu\\s+đãi\\s+đến|tặng\\s+đến)\\s*${MONEY_NUM}\\s*${MONEY_UNIT}`,
  'giu',
);

const MIN_ORDER_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:đơn(?:\\s+hàng)?|giao\\s+dịch|hóa\\s+đơn|thanh\\s+toán|chi\\s+tiêu)\\s*(?:từ|tối\\s+thiểu|trên|>=)\\s*${MONEY_NUM}\\s*${MONEY_UNIT}`,
  'giu',
);

const DIRECT_VND_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:giảm|hoàn(?:\\s+tiền)?|tặng|thưởng|nhận(?:\\s+ngay|\\s+ưu\\s+đãi)?|ưu\\s+đãi)\\s*(?:ngay|thêm|trực\\s+tiếp)?\\s*${MONEY_NUM}\\s*${MONEY_UNIT}`,
  'giu',
);

const PROMO_CODE_RE =
  /(?<![\p{L}\p{N}])(?:nhập\s+mã|mã(?:\s+ưu\s+đãi|\s+khuyến\s+mãi)?)\s*:?\s*([A-Za-z0-9]{4,20})(?![\p{L}\p{N}])/giu;

const VNPAY_URL_RE = /^https:\/\/vnpay\.vn\/[a-z0-9-]+-[a-z0-9]+$/i;
const MOMO_URL_RE = /^https:\/\/www\.momo\.vn\/tin-tuc\/khuyen-mai\/[a-z0-9-]+$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function getVietnamDateParts(date = new Date()) {
  const safeDate = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  const vn = new Date(safeDate.getTime() + 7 * 60 * 60 * 1000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mm = String(vn.getUTCMinutes()).padStart(2, '0');
  const ss = String(vn.getUTCSeconds()).padStart(2, '0');
  return {
    todayVn: `${y}-${m}-${d}`,
    checkedAt: `${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`,
  };
}

export function diffDaysIso(startIso, endIso) {
  if (!ISO_DATE_RE.test(String(startIso || '')) || !ISO_DATE_RE.test(String(endIso || ''))) {
    return null;
  }
  const [y1, m1, d1] = startIso.split('-').map(Number);
  const [y2, m2, d2] = endIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

export function decodeHtmlEntities(input) {
  if (typeof input !== 'string' || input.length === 0) return '';
  return input
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-z]+);/gi, (full, name) => HTML_NAMED_ENTITIES[name.toLowerCase()] ?? full);
}

export function stripHtml(html) {
  if (typeof html !== 'string' || html.length === 0) return '';
  const withoutScripts = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  const withBreaks = withoutScripts
    .replace(/<\/?(?:p|div|br|li|ul|ol|tr|td|th|h[1-6]|section|article)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withBreaks).replace(/\s+/g, ' ').trim();
}

export function hasBannedTerm(text) {
  if (typeof text !== 'string' || text.length === 0) return false;
  return BANNED_TERM_PATTERNS.some((re) => re.test(text));
}

export function sanitizeUserText(text) {
  if (typeof text !== 'string') return '';
  return decodeHtmlEntities(text)
    .replace(/[!！]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
}

export function truncateText(text, maxLength = MAX_CONDITION_LENGTH) {
  const clean = sanitizeUserText(text);
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, Math.max(0, maxLength - 3));
  const lastSpace = slice.lastIndexOf(' ');
  const head = lastSpace > Math.floor(maxLength * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${head.replace(/[,;:\s-]+$/, '')}...`;
}

export function formatVnd(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '';
  return Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function extractNextData(html) {
  if (typeof html !== 'string' || html.length === 0) return null;
  const match = html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match || !match[1]) return null;
  try {
    return JSON.parse(match[1].trim());
  } catch {
    return null;
  }
}

function escapeRegexLiteral(str) {
  return str.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function matchRobotsRule(pattern, targetPath) {
  if (!pattern) return false;
  const endsWithDollar = pattern.endsWith('$');
  const body = endsWithDollar ? pattern.slice(0, -1) : pattern;
  const regexBody = body.split('*').map(escapeRegexLiteral).join('.*');
  const re = new RegExp(`^${regexBody}${endsWithDollar ? '$' : ''}`);
  return re.test(targetPath);
}

export function isPathAllowedByRobots(robotsTxt, targetPath, botName = BOT_NAME) {
  if (typeof robotsTxt !== 'string') return false;
  const normalizedTarget = typeof targetPath === 'string' && targetPath.startsWith('/') ? targetPath : '/';
  const botToken = String(botName || BOT_NAME).toLowerCase();

  const groups = [];
  let currentGroup = null;
  let seenDirectiveInGroup = false;

  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const field = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (field === 'user-agent') {
      if (!currentGroup || seenDirectiveInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        seenDirectiveInGroup = false;
      }
      currentGroup.agents.push(value.toLowerCase());
    } else if (field === 'allow' || field === 'disallow') {
      if (!currentGroup) continue;
      seenDirectiveInGroup = true;
      if (field === 'disallow' && value === '') continue;
      currentGroup.rules.push({ type: field, pattern: value });
    }
  }

  const specificRules = [];
  const wildcardRules = [];

  for (const group of groups) {
    const matchesSpecific = group.agents.some(
      (agent) => agent !== '*' && (botToken === agent || botToken.startsWith(`${agent}/`)),
    );
    const matchesWildcard = group.agents.includes('*');
    if (matchesSpecific) {
      specificRules.push(...group.rules);
    } else if (matchesWildcard) {
      wildcardRules.push(...group.rules);
    }
  }

  const activeRules = specificRules.length > 0 ? specificRules : wildcardRules;
  if (activeRules.length === 0) return true;

  let bestRule = null;
  for (const rule of activeRules) {
    if (!matchRobotsRule(rule.pattern, normalizedTarget)) continue;
    const specificity = rule.pattern.replace(/\$$/, '').length;
    if (!bestRule || specificity > bestRule.specificity) {
      bestRule = { type: rule.type, specificity };
    } else if (specificity === bestRule.specificity && rule.type === 'allow') {
      bestRule = { type: 'allow', specificity };
    }
  }

  return bestRule ? bestRule.type === 'allow' : true;
}

function toValidIsoDate(day, month, year) {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y)) return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    return null;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function extractExpiryDate(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  const normalized = text.replace(/\s+/g, ' ').trim();
  const candidates = new Set();

  for (const match of normalized.matchAll(DATE_RANGE_RE)) {
    const iso = toValidIsoDate(match[1], match[2], match[3]);
    if (iso) candidates.add(iso);
  }
  for (const match of normalized.matchAll(DATE_END_DMY_RE)) {
    const iso = toValidIsoDate(match[1], match[2], match[3]);
    if (iso) candidates.add(iso);
  }
  for (const match of normalized.matchAll(DATE_END_VN_WORDS_RE)) {
    const iso = toValidIsoDate(match[1], match[2], match[3]);
    if (iso) candidates.add(iso);
  }
  for (const match of normalized.matchAll(DATE_END_ISO_RE)) {
    const iso = toValidIsoDate(match[3], match[2], match[1]);
    if (iso) candidates.add(iso);
  }

  if (candidates.size === 0) return null;
  const sorted = [...candidates].sort();
  return sorted[sorted.length - 1];
}

export function parseVndAmount(rawNum, rawUnit) {
  if (!rawNum || !rawUnit) return null;
  const unit = String(rawUnit).trim().toLowerCase();
  const numText = String(rawNum).trim();

  let multiplier = 1;
  if (unit.startsWith('triệu') || unit === 'tr') {
    multiplier = 1_000_000;
  } else if (unit === 'k') {
    multiplier = 1_000;
  } else if (unit === 'đ' || unit === 'đồng' || unit === 'vnd' || unit === 'vnđ') {
    multiplier = 1;
  } else {
    return null;
  }

  let numericValue;
  if (multiplier === 1) {
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(numText)) {
      numericValue = Number(numText.replace(/[.,]/g, ''));
    } else if (/^\d+$/.test(numText)) {
      numericValue = Number(numText);
    } else {
      return null;
    }
  } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(numText)) {
    numericValue = Number(numText.replace(/[.,]/g, ''));
  } else if (/^\d+(?:[.,]\d{1,2})?$/.test(numText)) {
    numericValue = Number(numText.replace(',', '.'));
  } else {
    return null;
  }

  if (!Number.isFinite(numericValue) || numericValue <= 0) return null;
  const vnd = Math.round(numericValue * multiplier);
  if (vnd < 1000 || vnd > 50_000_000) return null;
  return vnd;
}

export function extractAmounts(text) {
  const empty = {
    giam_vnd: null,
    giam_pct: null,
    toi_da: null,
    don_toi_thieu: null,
  };
  if (typeof text !== 'string' || text.length === 0) return empty;
  const normalized = text.replace(/\s+/g, ' ').trim();

  const pctValues = [];
  for (const match of normalized.matchAll(PCT_RE)) {
    const pct = Number(String(match[1]).replace(',', '.'));
    if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
      pctValues.push(pct);
    }
  }

  const capValues = [];
  for (const match of normalized.matchAll(CAP_RE)) {
    const vnd = parseVndAmount(match[1], match[2]);
    if (vnd !== null) capValues.push(vnd);
  }

  const minOrderValues = [];
  for (const match of normalized.matchAll(MIN_ORDER_RE)) {
    const vnd = parseVndAmount(match[1], match[2]);
    if (vnd !== null) minOrderValues.push(vnd);
  }

  const directVndValues = [];
  for (const match of normalized.matchAll(DIRECT_VND_RE)) {
    const vnd = parseVndAmount(match[1], match[2]);
    if (vnd !== null) directVndValues.push(vnd);
  }

  const giam_pct = pctValues.length > 0 ? Math.max(...pctValues) : null;
  const toi_da = capValues.length > 0 ? Math.max(...capValues) : null;
  const don_toi_thieu = minOrderValues.length > 0 ? Math.min(...minOrderValues) : null;
  let giam_vnd = directVndValues.length > 0 ? Math.max(...directVndValues) : null;

  if (giam_vnd === null && giam_pct === null && toi_da !== null) {
    giam_vnd = toi_da;
  }

  return { giam_vnd, giam_pct, toi_da, don_toi_thieu };
}

export function extractPromoCode(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  for (const match of text.matchAll(PROMO_CODE_RE)) {
    const code = match[1];
    if (
      code &&
      code === code.toUpperCase() &&
      /[A-Z]/.test(code) &&
      code.length >= 4 &&
      code.length <= 20 &&
      !PROMO_CODE_STOPWORDS.has(code)
    ) {
      return code;
    }
  }
  return null;
}

export function classifyScope(title, bodyText, wallet) {
  const combined = `${title || ''} ${bodyText || ''}`;
  const rules = [
    { re: /redbus/i, san: 'redBus', pham_vi: 'du_lich' },
    { re: /shinhan\s*finance|ishinhan|shinhan/i, san: 'Shinhan Finance', pham_vi: 'tai_chinh' },
    { re: /\bfwd\b/i, san: 'FWD Việt Nam', pham_vi: 'tai_chinh' },
    { re: /fpt\s*play/i, san: 'FPT Play', pham_vi: 'giai_tri' },
    { re: /fpt\s*telecom|hóa\s+đơn.*fpt|dịch\s+vụ\s+fpt|mmfpt/i, san: 'FPT Telecom', pham_vi: 'hoa_don' },
    { re: /google\s*play/i, san: 'Google Play', pham_vi: 'giai_tri' },
    { re: /shopee/i, san: 'Shopee', pham_vi: 'san_tmdt' },
    { re: /lazada/i, san: 'Lazada', pham_vi: 'san_tmdt' },
    { re: /\btiki\b/i, san: 'Tiki', pham_vi: 'san_tmdt' },
    { re: /tiktok\s*shop/i, san: 'TikTok Shop', pham_vi: 'san_tmdt' },
    { re: /sendo/i, san: 'Sendo', pham_vi: 'san_tmdt' },
    { re: /hoàn\s+tiền\s+mua\s+sắm|ngày\s+sale|sàn\s+thương\s+mại|tmđt/i, san: 'Sàn thương mại điện tử', pham_vi: 'san_tmdt' },
    { re: /hóa\s+đơn|tiền\s+điện|tiền\s+nước|điện,\s*nước|internet|truyền\s+hình/i, san: 'Hóa đơn tiện ích', pham_vi: 'hoa_don' },
    { re: /vé\s+máy\s+bay|vé\s+xe|khách\s+sạn|du\s+lịch|đặt\s+phòng|tàu\s+hỏa|vietjet|vietnam\s+airlines/i, san: 'Du lịch và di chuyển', pham_vi: 'du_lich' },
    { re: /bảo\s+hiểm|tài\s+chính|thẻ\s+tín\s+dụng|home\s+credit|hd\s+saison|trả\s+góp/i, san: 'Tài chính và bảo hiểm', pham_vi: 'tai_chinh' },
    { re: /nạp\s+game|mua\s+app|xem\s+phim|cgv|lotte\s+cinema|giải\s+trí/i, san: 'Giải trí và ứng dụng', pham_vi: 'giai_tri' },
  ];

  for (const rule of rules) {
    if (rule.re.test(combined)) {
      return { san: rule.san, pham_vi: rule.pham_vi };
    }
  }
  return {
    san: wallet === 'momo' ? 'MoMo' : 'VNPAY-QR',
    pham_vi: 'khac',
  };
}

export function buildConditionText({ amounts, promoCode, fullText, fallbackText }) {
  const parts = [];
  if (promoCode) parts.push(`Nhập mã ${promoCode}`);
  if (amounts.don_toi_thieu) parts.push(`Đơn từ ${formatVnd(amounts.don_toi_thieu)}đ`);
  if (amounts.giam_pct && amounts.toi_da) {
    parts.push(`Giảm ${amounts.giam_pct}% tối đa ${formatVnd(amounts.toi_da)}đ`);
  } else if (amounts.toi_da && amounts.giam_vnd && amounts.toi_da !== amounts.giam_vnd) {
    parts.push(`Tối đa ${formatVnd(amounts.toi_da)}đ`);
  }

  const text = String(fullText || '');
  if (/lần\s+đầu|khách\s+hàng\s+mới|khách\s+mới/i.test(text)) {
    parts.push('Áp dụng khách mới hoặc lần đầu');
  }
  const freqMatch = text.match(/(\d+\s*lần\s*\/\s*(?:tháng|tuần|ngày|chương\s+trình))/i);
  if (freqMatch) {
    parts.push(sanitizeUserText(freqMatch[1]));
  }
  if (/thẻ\s+tín\s+dụng/i.test(text)) {
    parts.push('Thanh toán thẻ tín dụng');
  }

  const rawCondition = parts.length > 0 ? parts.join('; ') : sanitizeUserText(fallbackText || '');
  return truncateText(rawCondition || 'Xem chi tiết thể lệ tại trang nguồn', MAX_CONDITION_LENGTH);
}

export function buildVnpayDetailUrl(item) {
  if (!item || typeof item !== 'object') return null;
  const rawSlug = String(item.slug || '').trim().replace(/^\/+|\/+$/g, '');
  const rawId = item.postId ?? item.post_id ?? item.id;
  if (!rawSlug) return null;
  if (rawId === undefined || rawId === null || String(rawId).trim() === '') {
    return VNPAY_URL_RE.test(`https://vnpay.vn/${rawSlug}`) ? `https://vnpay.vn/${rawSlug}` : null;
  }
  const idStr = String(rawId).trim();
  const suffix = `-${idStr}`;
  const pathSlug = rawSlug.endsWith(suffix) ? rawSlug : `${rawSlug}${suffix}`;
  const url = `${SOURCES.vnpay.origin}/${pathSlug}`;
  return VNPAY_URL_RE.test(url) ? url : null;
}

export function parseVnpayListing(nextData) {
  const list = nextData?.props?.pageProps?.postList?.data;
  if (!Array.isArray(list)) return [];
  const entries = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const url = buildVnpayDetailUrl(item);
    if (!url) continue;
    entries.push({
      sourceId: String(item.postId ?? item.post_id ?? item.id ?? url),
      title: sanitizeUserText(item.title || item.name || ''),
      description: stripHtml(item.description || item.shortDescription || item.summary || ''),
      url,
    });
  }
  return entries;
}

export function extractVnpayDetailContent(nextData) {
  const post = nextData?.props?.pageProps?.post;
  if (!post || typeof post !== 'object') return null;
  const title = sanitizeUserText(post.title || post.name || '');
  const description = stripHtml(post.description || '');
  const detail = stripHtml(post.detail || post.content || '');
  return { title, description, detail };
}

export function buildMomoDetailUrl(item) {
  if (!item || typeof item !== 'object') return null;
  const rawLink = item.Link ?? item.link ?? item.Url ?? item.url;
  const rawSlug = item.Slug ?? item.slug;
  const rawId = item.Id ?? item.id;

  let candidate = null;
  if (typeof rawLink === 'string' && rawLink.trim()) {
    try {
      candidate = new URL(rawLink.trim(), SOURCES.momo.origin).toString();
    } catch {
      candidate = null;
    }
  } else if (typeof rawSlug === 'string' && rawSlug.trim()) {
    const cleanSlug = rawSlug.trim().replace(/^\/+|\/+$/g, '');
    const idStr = rawId !== undefined && rawId !== null ? String(rawId).trim() : '';
    const slugWithId = idStr && !cleanSlug.endsWith(`-${idStr}`) ? `${cleanSlug}-${idStr}` : cleanSlug;
    if (slugWithId.startsWith('tin-tuc/khuyen-mai/')) {
      candidate = `${SOURCES.momo.origin}/${slugWithId}`;
    } else {
      candidate = `${SOURCES.momo.origin}/tin-tuc/khuyen-mai/${slugWithId}`;
    }
  }

  if (!candidate) return null;
  const cleanUrl = candidate.split('?')[0].split('#')[0].replace(/\/+$/, '');
  return MOMO_URL_RE.test(cleanUrl) ? cleanUrl : null;
}

export function parseMomoListing(nextData) {
  const listsNode = nextData?.props?.pageProps?.dataHomePost?.Data?.Lists;
  let items = [];
  if (Array.isArray(listsNode?.Items)) {
    items = listsNode.Items;
  } else if (Array.isArray(listsNode)) {
    items = listsNode.flatMap((group) => (Array.isArray(group?.Items) ? group.Items : [group]));
  }
  if (!Array.isArray(items) || items.length === 0) return [];

  const entries = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const url = buildMomoDetailUrl(item);
    if (!url) continue;
    entries.push({
      sourceId: String(item.Id ?? item.id ?? url),
      title: sanitizeUserText(item.Title ?? item.title ?? item.Name ?? ''),
      description: stripHtml(item.ShortContent ?? item.Short ?? item.Description ?? item.Summary ?? ''),
      url,
    });
  }
  return entries;
}

export function extractMomoDetailContent(nextData) {
  const data = nextData?.props?.pageProps?.dataPostDetail?.Data;
  if (!data || typeof data !== 'object') return null;
  const title = sanitizeUserText(data.Title ?? data.title ?? '');
  const description = stripHtml(data.ShortContent ?? data.Short ?? data.Description ?? '');
  const detail = stripHtml(data.Content ?? data.content ?? '');
  return { title, description, detail };
}

export function normalizeOffer({
  wallet,
  title,
  description,
  detail,
  url,
  todayVn,
  checkedAt,
}) {
  const cleanTitle = sanitizeUserText(title || '');
  const cleanDescription = sanitizeUserText(description || '');
  const cleanDetail = sanitizeUserText(detail || '');
  const fullText = `${cleanTitle}. ${cleanDescription}. ${cleanDetail}`.trim();

  if (!cleanTitle || !url) return null;
  if (hasBannedTerm(cleanTitle) || hasBannedTerm(cleanDescription) || hasBannedTerm(fullText)) {
    return null;
  }

  const han = extractExpiryDate(fullText);
  if (!han || han < todayVn) return null;

  const daysAhead = diffDaysIso(todayVn, han);
  if (daysAhead === null || daysAhead < 0 || daysAhead > MAX_VALID_DAYS) return null;

  const amounts = extractAmounts(fullText);
  if (amounts.giam_vnd === null && amounts.giam_pct === null) return null;

  const { san, pham_vi } = classifyScope(cleanTitle, `${cleanDescription} ${cleanDetail}`, wallet);
  const promoCode = extractPromoCode(fullText);
  const dieu_kien = buildConditionText({
    amounts,
    promoCode,
    fullText,
    fallbackText: cleanDescription || cleanTitle,
  });

  if (!dieu_kien || dieu_kien.length > MAX_CONDITION_LENGTH || hasBannedTerm(dieu_kien)) {
    return null;
  }

  return {
    ten: cleanTitle,
    vi: wallet,
    san,
    pham_vi,
    giam_vnd: amounts.giam_vnd,
    giam_pct: amounts.giam_pct,
    toi_da: amounts.toi_da,
    don_toi_thieu: amounts.don_toi_thieu,
    han,
    dieu_kien,
    url_nguon: url,
    checked_at: checkedAt,
  };
}

export function deduplicateOffers(offers) {
  if (!Array.isArray(offers)) return [];
  const seenUrls = new Set();
  const seenKeys = new Set();
  const result = [];

  for (const item of offers) {
    if (!item || typeof item !== 'object') continue;
    const urlKey = String(item.url_nguon || '').toLowerCase();
    const compositeKey = [
      item.vi,
      String(item.san || '').toLowerCase(),
      item.pham_vi,
      item.giam_vnd ?? '',
      item.giam_pct ?? '',
      item.han,
    ].join('|');

    if (seenUrls.has(urlKey) || seenKeys.has(compositeKey)) continue;
    seenUrls.add(urlKey);
    seenKeys.add(compositeKey);
    result.push(item);
  }
  return result;
}

export function validateOutputPayload(payload, todayVn, minOffers = DEFAULT_MIN_OFFERS) {
  const errors = [];
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.items)) {
    return { ok: false, errors: ['Cấu trúc JSON đầu ra không hợp lệ hoặc thiếu mảng items'] };
  }

  if (payload.items.length < minOffers) {
    errors.push(`Số ưu đãi còn hạn (${payload.items.length}) thấp hơn ngưỡng tối thiểu (${minOffers})`);
  }

  for (let i = 0; i < payload.items.length; i += 1) {
    const item = payload.items[i];
    if (!item || typeof item !== 'object') {
      errors.push(`Bản ghi #${i} không hợp lệ`);
      continue;
    }
    if (!item.ten || typeof item.ten !== 'string' || item.ten.includes('!') || hasBannedTerm(item.ten)) {
      errors.push(`Bản ghi #${i} có tên không hợp lệ`);
    }
    if (item.vi !== 'vnpay_qr' && item.vi !== 'momo') {
      errors.push(`Bản ghi #${i} có mã ví không hợp lệ: ${item.vi}`);
    }
    if (!ISO_DATE_RE.test(String(item.han || ''))) {
      errors.push(`Bản ghi #${i} thiếu hoặc sai định dạng hạn YYYY-MM-DD`);
    } else {
      if (item.han < todayVn) {
        errors.push(`Bản ghi #${i} đã hết hạn (${item.han} < ${todayVn})`);
      }
      const daysAhead = diffDaysIso(todayVn, item.han);
      if (daysAhead === null || daysAhead > MAX_VALID_DAYS) {
        errors.push(`Bản ghi #${i} có hạn vượt ngưỡng ${MAX_VALID_DAYS} ngày`);
      }
    }
    const hasVnd = typeof item.giam_vnd === 'number' && Number.isFinite(item.giam_vnd) && item.giam_vnd > 0;
    const hasPct = typeof item.giam_pct === 'number' && Number.isFinite(item.giam_pct) && item.giam_pct > 0;
    if (!hasVnd && !hasPct) {
      errors.push(`Bản ghi #${i} thiếu số tiền hoặc phần trăm giảm hợp lệ`);
    }
    if (
      typeof item.dieu_kien !== 'string' ||
      item.dieu_kien.length === 0 ||
      item.dieu_kien.length > MAX_CONDITION_LENGTH ||
      item.dieu_kien.includes('!') ||
      hasBannedTerm(item.dieu_kien)
    ) {
      errors.push(`Bản ghi #${i} có dieu_kien vượt 160 ký tự hoặc chứa ký tự cấm`);
    }
    const validUrl =
      item.vi === 'vnpay_qr'
        ? VNPAY_URL_RE.test(String(item.url_nguon || ''))
        : MOMO_URL_RE.test(String(item.url_nguon || ''));
    if (!validUrl) {
      errors.push(`Bản ghi #${i} có url_nguon không khớp mẫu chuẩn`);
    }
  }

  return { ok: errors.length === 0, errors };
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTextWithThrottle({ url, fetchImpl, sleepImpl, delayMs, state, timeoutMs }) {
  if (state.requestCount > 0) {
    const enforcedDelay = Math.max(MIN_DELAY_MS, delayMs);
    await sleepImpl(enforcedDelay);
  }
  state.requestCount += 1;

  const init = {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.8',
    },
  };
  if (typeof AbortSignal?.timeout === 'function' && timeoutMs > 0) {
    init.signal = AbortSignal.timeout(timeoutMs);
  }

  const response = await fetchImpl(url, init);
  if (!response || response.status !== 200) {
    const code = response ? response.status : 'NO_RESPONSE';
    throw new Error(`HTTP ${code} khi tải ${url}`);
  }
  return response.text();
}

async function collectSingleSource({
  source,
  parseListing,
  extractDetail,
  fetchImpl,
  sleepImpl,
  delayMs,
  timeoutMs,
  maxItemsPerSource,
  todayVn,
  checkedAt,
  state,
}) {
  const robotsTxt = await fetchTextWithThrottle({
    url: source.robotsUrl,
    fetchImpl,
    sleepImpl,
    delayMs,
    state,
    timeoutMs,
  });

  const listPathname = new URL(source.listUrl).pathname;
  if (!isPathAllowedByRobots(robotsTxt, listPathname, BOT_NAME)) {
    throw new Error(`robots.txt của ${source.key} không cho phép truy cập ${listPathname}`);
  }

  const listHtml = await fetchTextWithThrottle({
    url: source.listUrl,
    fetchImpl,
    sleepImpl,
    delayMs,
    state,
    timeoutMs,
  });

  const listNextData = extractNextData(listHtml);
  if (!listNextData) {
    throw new Error(`Không tìm thấy #__NEXT_DATA__ hợp lệ tại ${source.listUrl}`);
  }

  const listingEntries = parseListing(listNextData).slice(0, maxItemsPerSource);
  const offers = [];
  const warnings = [];
  let detailSuccessCount = 0;

  for (const entry of listingEntries) {
    const detailPathname = new URL(entry.url).pathname;
    if (!isPathAllowedByRobots(robotsTxt, detailPathname, BOT_NAME)) {
      warnings.push(`Bỏ qua theo robots.txt: ${entry.url}`);
      continue;
    }

    try {
      const detailHtml = await fetchTextWithThrottle({
        url: entry.url,
        fetchImpl,
        sleepImpl,
        delayMs,
        state,
        timeoutMs,
      });
      const detailNextData = extractNextData(detailHtml);
      const detailContent = extractDetail(detailNextData);
      if (!detailContent) {
        warnings.push(`Thiếu dữ liệu chi tiết #__NEXT_DATA__ tại ${entry.url}`);
        continue;
      }
      detailSuccessCount += 1;

      const normalized = normalizeOffer({
        wallet: source.wallet,
        title: detailContent.title || entry.title,
        description: detailContent.description || entry.description,
        detail: detailContent.detail,
        url: entry.url,
        todayVn,
        checkedAt,
      });
      if (normalized) {
        offers.push(normalized);
      }
    } catch (err) {
      warnings.push(`Lỗi đọc chi tiết ${entry.url}: ${err.message}`);
    }
  }

  if (listingEntries.length > 0 && detailSuccessCount === 0) {
    throw new Error(`Không đọc được trang chi tiết nào cho nguồn ${source.key}`);
  }

  return { offers, warnings };
}

export async function collectVnpayMomoPromos(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    sleepImpl = defaultSleep,
    delayMs = DEFAULT_DELAY_MS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxItemsPerSource = DEFAULT_MAX_ITEMS_PER_SOURCE,
    now = new Date(),
  } = options;

  if (typeof fetchImpl !== 'function') {
    throw new Error('Môi trường thiếu hàm fetch chuẩn');
  }

  const { todayVn, checkedAt } = getVietnamDateParts(now);
  const state = { requestCount: 0 };

  const vnpayResult = await collectSingleSource({
    source: SOURCES.vnpay,
    parseListing: parseVnpayListing,
    extractDetail: extractVnpayDetailContent,
    fetchImpl,
    sleepImpl,
    delayMs,
    timeoutMs,
    maxItemsPerSource,
    todayVn,
    checkedAt,
    state,
  });

  const momoResult = await collectSingleSource({
    source: SOURCES.momo,
    parseListing: parseMomoListing,
    extractDetail: extractMomoDetailContent,
    fetchImpl,
    sleepImpl,
    delayMs,
    timeoutMs,
    maxItemsPerSource,
    todayVn,
    checkedAt,
    state,
  });

  const items = deduplicateOffers([...vnpayResult.offers, ...momoResult.offers]);
  const vnpayCount = items.filter((item) => item.vi === 'vnpay_qr').length;
  const momoCount = items.filter((item) => item.vi === 'momo').length;

  return {
    payload: {
      schema_version: 1,
      nguon: ['vnpay', 'momo'],
      checked_at: checkedAt,
      today_vn: todayVn,
      tong_so: items.length,
      thong_ke: {
        vnpay_qr: vnpayCount,
        momo: momoCount,
      },
      items,
    },
    warnings: [...vnpayResult.warnings, ...momoResult.warnings],
    todayVn,
  };
}

export async function writeJsonAtomically(outputPath, data) {
  const dir = path.dirname(outputPath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = `${outputPath}.tmp-${process.pid}-${Date.now()}`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  await fs.writeFile(tempPath, serialized, 'utf8');
  await fs.rename(tempPath, outputPath);
}

export async function runVnpayMomoJob(options = {}) {
  const {
    outputPath = path.resolve(process.cwd(), 'data/wallet-promos-vnpay-momo.json'),
    minOffers = DEFAULT_MIN_OFFERS,
    ...collectOptions
  } = options;

  const { payload, warnings, todayVn } = await collectVnpayMomoPromos(collectOptions);
  const gate = validateOutputPayload(payload, todayVn, minOffers);
  if (!gate.ok) {
    throw new Error(`Không đạt ngưỡng cổng đầu ra: ${gate.errors.join('; ')}`);
  }

  await writeJsonAtomically(outputPath, payload);
  return { outputPath, payload, warnings };
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  runVnpayMomoJob()
    .then(({ outputPath, payload, warnings }) => {
      for (const warning of warnings) {
        console.warn(`[canh-bao] ${warning}`);
      }
      console.log(
        `Đã xuất ${payload.tong_so} ưu đãi còn hạn (VNPAY-QR: ${payload.thong_ke.vnpay_qr}, MoMo: ${payload.thong_ke.momo}) vào ${outputPath}`,
      );
    })
    .catch((err) => {
      console.error(`[loi] ${err.message}. Giữ nguyên tệp dữ liệu cũ nếu đã tồn tại.`);
      process.exitCode = 1;
    });
}
