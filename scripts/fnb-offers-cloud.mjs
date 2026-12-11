import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Thu thập ưu đãi ăn uống, cafe, giải trí, xem phim, buffet áp dụng tại Đà Nẵng hoặc toàn quốc.
// Chạy tự động trên GitHub Actions (+ Cloudflare Worker relay tùy chọn), không đăng nhập,
// không vượt captcha, không gọi host link rút gọn tiếp thị.

const USER_AGENT = 'Mozilla/5.0 (compatible; JayTDealBot/1.0; +https://jayt43.com)';
const DEFAULT_HEADERS = {
  'User-Agent': USER_AGENT,
  Accept: 'text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.5',
};

export const BLOCKED_AFFILIATE_HOSTS = [
  'isclix.com',
  'accesstrade.vn',
  'accesstrade.com.vn',
  'masoffer.com',
  'masoffer.net',
  'ecomobi.com',
  'adpia.vn',
  'invol.co',
  'skimresources.com',
  'bit.ly',
  'bitly.com',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'rebrand.ly',
  'ow.ly',
  'is.gd',
  's.id',
  'rutgon.com.vn',
  'shp.ee',
  's.shopee.vn',
  's.lazada.vn',
  'vt.tiktok.com',
];

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'aff_id',
  'affiliate_id',
]);

const CATEGORY_ORDER = ['phim', 'buffet', 'cafe', 'an_uong', 'giai_tri'];

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  times: 'x',
  deg: '°',
};

export function foldVi(input) {
  return String(input ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

export function decodeHtmlEntities(input) {
  return String(input ?? '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X'
        ? Number.parseInt(ent.slice(2), 16)
        : Number.parseInt(ent.slice(1), 10);
      if (Number.isInteger(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return full;
    }
    const mapped = NAMED_ENTITIES[ent.toLowerCase()];
    return mapped !== undefined ? mapped : full;
  });
}

export function stripHtml(html) {
  return decodeHtmlEntities(
    String(html ?? '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/?(?:p|div|li|br|tr|td|th|h[1-6]|section|article|header|footer|dd|dt)\b[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

const EMOJI_RE = /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\p{Extended_Pictographic}|[\u2600-\u27BF]|[\uFE0E\uFE0F\u200D\u20E3])/gu;
const BANNED_COPY_RE = /(?<![\p{L}\p{N}])(?:hoa\s+h[oóòỏõọôốồổỗộ]ng|ti[eếềểễệ]p\s+th[iị]\s+li[eêếềểễệ]n\s+k[eếềểễệ]t|affiliate|cam\s+k[eếềểễệ]t\s+100%)(?![\p{L}\p{N}])/giu;

export function sanitizeUserText(input) {
  const plain = stripHtml(input);
  if (!plain) return '';
  return plain
    .replace(EMOJI_RE, ' ')
    .replace(BANNED_COPY_RE, '')
    .replace(/[!！‼⁉]+\s*(?=[A-ZÀ-Ỹa-zà-ỹ0-9])/g, '. ')
    .replace(/[!！‼⁉]+/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s,-]+|[.\s]+$/g, '')
    .trim();
}

export function containsCommissionPitch(text) {
  return /\b(?:hoa\s+hong|tiep\s+thi\s+lien\s+ket|affiliate)\b/.test(foldVi(text));
}

export function isPrivateOrLocalHost(hostname) {
  const raw = String(hostname ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!raw) return true;
  if (
    raw === 'localhost' ||
    raw.endsWith('.localhost') ||
    raw.endsWith('.local') ||
    raw.endsWith('.internal') ||
    raw.endsWith('.home.arpa') ||
    (!raw.includes('.') && !raw.includes(':'))
  ) {
    return true;
  }
  if (raw.includes(':')) return true;
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(raw)) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    ) {
      return true;
    }
  }
  return false;
}

export function isBlockedAffiliateOrShortenerUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return true;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!host) return true;
  return BLOCKED_AFFILIATE_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
}

export function isSafePublicHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (isPrivateOrLocalHost(parsed.hostname)) return false;
  return !isBlockedAffiliateOrShortenerUrl(parsed.href);
}

export function canonicalizeUrl(rawUrl, baseUrl = undefined) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /^(?:javascript|mailto|tel|data):/i.test(trimmed) || trimmed.startsWith('#')) {
    return null;
  }
  let parsed;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (isPrivateOrLocalHost(parsed.hostname)) return null;
  if (isBlockedAffiliateOrShortenerUrl(parsed.href)) return null;
  parsed.hash = '';
  for (const key of [...parsed.searchParams.keys()]) {
    const lk = key.toLowerCase();
    if (lk.startsWith('utm_') || TRACKING_PARAMS.has(lk)) {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.href;
}

const STRONG_BLOCK_RE = /cf-challenge|\/cdn-cgi\/challenge-platform|<title[^>]*>\s*(?:Just a moment|Attention Required|Access [Dd]enied|403 Forbidden|Are you a robot|Robot or human|Verify you are human|One moment, please)|captcha-delivery|Please verify you are a human|Checking your browser before accessing/i;
const SOFT_BLOCK_RE = /captcha|Access denied|Attention Required|Just a moment|cf-turnstile|g-recaptcha|hcaptcha/i;

export function detectBlocked(httpStatus, html) {
  const text = String(html ?? '');
  const head = text.slice(0, 40000);
  if (STRONG_BLOCK_RE.test(head)) return true;
  if (httpStatus === 403 || httpStatus === 429 || httpStatus === 503 || httpStatus === 451) {
    if (SOFT_BLOCK_RE.test(head) || head.length < 15000) return true;
  }
  if (httpStatus === 200 && SOFT_BLOCK_RE.test(head) && stripHtml(text).length < 1500) {
    return true;
  }
  return false;
}

export function formatVnd(amount) {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return `${Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

export function parseMoneyVnd(numStr, unitStr) {
  if (!numStr || !unitStr) return null;
  const cleanNum = String(numStr).trim();
  const unit = foldVi(unitStr).trim();
  let value = NaN;
  if (unit === 'tr' || unit === 'trieu') {
    value = Number.parseFloat(cleanNum.replace(',', '.')) * 1_000_000;
  } else if (unit === 'k' || unit === 'nghin' || unit === 'ngan') {
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleanNum)) {
      value = Number.parseInt(cleanNum.replace(/[.,]/g, ''), 10) * 1000;
    } else {
      value = Number.parseFloat(cleanNum.replace(',', '.')) * 1000;
    }
  } else {
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleanNum)) {
      value = Number.parseInt(cleanNum.replace(/[.,]/g, ''), 10);
    } else {
      value = Number.parseInt(cleanNum.replace(/[.,]/g, ''), 10);
    }
  }
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 5000 || rounded > 50_000_000) return null;
  return rounded;
}

const FALSE_PCT_CONTEXT_RE = /\b(?:vat|thue|lai\s+suat|nguyen\s+chat|tu\s+nhien|arabica|robusta|tuoi\s+song|huu\s+co|thit\s+bo)\b/;
const MONEY_UNIT = '(?:đồng|vnđ|vnd|triệu|nghìn|ngàn|đ|₫|tr|k)(?![\\p{L}\\p{N}])';
const MONEY_NUM = '(\\d{1,3}(?:[.,]\\d{3})+|\\d{1,4}(?:[.,]\\d{1,2})?)';

const PCT_RE = /(?:giảm(?:\s+(?:ngay|đến|tới|tối\s+đa|trực\s+tiếp|thêm|sốc|mạnh|lên\s+đến))?|ưu\s+đãi(?:\s+(?:ngay|đến|tới))?|chiết\s+khấu(?:\s+đến)?|hoàn(?:\s+tiền)?(?:\s+(?:ngay|đến|tối\s+đa))?|off|sale(?:\s+up\s+to)?)\s*[:\-]?\s*(\d{1,2}|100)\s*%/giu;
const DASH_PCT_RE = /(?<!\d)-(\d{1,2})\s*%/g;
const CAP_MONEY_RE = new RegExp(`(?:tối\\s+đa|đến|max)\\s*[:\\-]?\\s*${MONEY_NUM}\\s*(${MONEY_UNIT})`, 'iu');
const AMOUNT_DISCOUNT_RE = new RegExp(
  `(?:giảm(?:\\s+(?:ngay|đến|tới|tối\\s+đa|trực\\s+tiếp|thêm|lên\\s+đến))?|hoàn(?:\\s+tiền)?(?:\\s+(?:ngay|đến|tối\\s+đa))?|tặng(?:\\s+ngay)?\\s+(?:voucher|e-voucher|evoucher|mã\\s+giảm|phiếu\\s+ưu\\s+đãi)|trừ\\s+ngay|tiết\\s+kiệm(?:\\s+đến)?|ưu\\s+đãi(?:\\s+ngay)?)\\s*[:\\-]?\\s*${MONEY_NUM}\\s*(${MONEY_UNIT})`,
  'giu'
);
const BOGO_RE = /(?:mua\s+(\d)\s+tặng\s+(\d)|(?<!\d)([1-4])\s*\+\s*([1-2])(?![\p{L}\p{N}])|đi\s+(\d)\s+(?:tính\s+tiền|trả\s+tiền)\s+(\d)|đi\s+(\d)\s+(?:tặng|miễn\s+phí)\s+(\d)|nhóm\s+(\d)\s+(?:miễn\s+phí|tặng)\s+(\d))/iu;
const FLAT_PRICE_RE = new RegExp(
  `(đồng\\s+giá|(?:vé(?:\\s+xem\\s+phim|\\s+2d|\\s+3d)?|buffet|combo|ly\\s+thứ\\s+2|suất\\s+buffet|set\\s+menu|bắp\\s+nước|trà\\s+sữa|cà\\s+phê)\\s+(?:chỉ\\s+từ|chỉ\\s+còn|chỉ\\s+với|giá\\s+chỉ|chỉ)|chỉ\\s+(?:từ|còn|với))\\s*[:\\-]?\\s*${MONEY_NUM}\\s*(${MONEY_UNIT})`,
  'giu'
);
const GIFT_RE = /(?:miễn\s+phí|tặng\s+ngay|tặng\s+miễn\s+phí|tặng)\s+(?:0?1\s+)?(?:suất\s+buffet|vé\s+xem\s+phim|vé\s+2d|ly\s+(?:trà\s+sữa|trà|cà\s+phê|cafe|nước)|bắp\s+nước|phần\s+ăn|món\s+ăn|nước\s+uống|topping|upsize|nước\s+lẩu|tráng\s+miệng)/iu;

export function parseDiscount(rawText) {
  const text = sanitizeUserText(rawText);
  if (!text) return null;

  // 1. Giảm theo phần trăm
  for (const re of [PCT_RE, DASH_PCT_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const pct = Number.parseInt(m[1], 10);
      if (pct < 5 || pct > 100) continue;
      const around = foldVi(text.slice(Math.max(0, m.index - 24), Math.min(text.length, m.index + m[0].length + 28)));
      if (FALSE_PCT_CONTEXT_RE.test(around)) continue;
      if (pct === 100 && !/\b(?:giam|mien\s+phi|hoan)\b/.test(around)) continue;
      const after = text.slice(m.index + m[0].length, m.index + m[0].length + 45);
      const capMatch = CAP_MONEY_RE.exec(after);
      const capVnd = capMatch ? parseMoneyVnd(capMatch[1], capMatch[2]) : null;
      const verb = /\bhoan\b/.test(foldVi(m[0])) ? 'Hoàn' : 'Giảm';
      const discountText = capVnd
        ? `${verb} ${pct}% (tối đa ${formatVnd(capVnd)})`
        : `${verb} ${pct}%`;
      return {
        discount_text: discountText,
        discount_type: 'percent',
        discount_percent: pct,
        discount_amount_vnd: capVnd,
      };
    }
  }

  // 2. Giảm theo số tiền cụ thể
  AMOUNT_DISCOUNT_RE.lastIndex = 0;
  let am;
  while ((am = AMOUNT_DISCOUNT_RE.exec(text)) !== null) {
    const amount = parseMoneyVnd(am[1], am[2]);
    if (!amount) continue;
    const prefix = foldVi(am[0]);
    const label = prefix.includes('hoan')
      ? `Hoàn ${formatVnd(amount)}`
      : prefix.includes('voucher') || prefix.includes('phieu') || prefix.includes('ma giam')
        ? `Tặng voucher ${formatVnd(amount)}`
        : `Giảm ${formatVnd(amount)}`;
    return {
      discount_text: label,
      discount_type: 'amount',
      discount_percent: null,
      discount_amount_vnd: amount,
    };
  }

  // 3. Mua X tặng Y / Đi nhóm tặng suất
  const bm = BOGO_RE.exec(text);
  if (bm) {
    let label = sanitizeUserText(bm[0]);
    if (bm[1] && bm[2]) label = `Mua ${bm[1]} tặng ${bm[2]}`;
    else if (bm[3] && bm[4]) label = `Mua ${bm[3]} tặng ${bm[4]}`;
    else if (bm[5] && bm[6]) label = `Đi ${bm[5]} tính tiền ${bm[6]}`;
    else if (bm[7] && bm[8]) label = `Đi ${bm[7]} tặng ${bm[8]}`;
    else if (bm[9] && bm[10]) label = `Nhóm ${bm[9]} tặng ${bm[10]}`;
    return {
      discount_text: label,
      discount_type: 'bogo',
      discount_percent: null,
      discount_amount_vnd: null,
    };
  }

  // 4. Đồng giá / Giá ưu đãi đặc biệt
  FLAT_PRICE_RE.lastIndex = 0;
  let fm;
  while ((fm = FLAT_PRICE_RE.exec(text)) !== null) {
    const amount = parseMoneyVnd(fm[2], fm[3]);
    if (!amount) continue;
    const isFlat = foldVi(fm[1]).includes('dong gia');
    return {
      discount_text: isFlat ? `Đồng giá ${formatVnd(amount)}` : `Giá ưu đãi ${formatVnd(amount)}`,
      discount_type: 'flat_price',
      discount_percent: null,
      discount_amount_vnd: amount,
    };
  }

  // 5. Quà tặng / Miễn phí suất, vé, ly
  const gm = GIFT_RE.exec(text);
  if (gm) {
    const clean = sanitizeUserText(gm[0]);
    const capitalized = clean.charAt(0).toUpperCase() + clean.slice(1);
    return {
      discount_text: capitalized,
      discount_type: 'gift',
      discount_percent: null,
      discount_amount_vnd: null,
    };
  }

  return null;
}

function getVnDateParts(nowInput = new Date()) {
  const nowDate = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const shifted = new Date(nowDate.getTime() + 7 * 3600 * 1000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, iso };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function makeIsoDate(yearRaw, monthRaw, dayRaw) {
  let year = Number.parseInt(String(yearRaw), 10);
  const month = Number.parseInt(String(monthRaw), 10);
  const day = Number.parseInt(String(dayRaw), 10);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year >= 20 && year <= 39) year += 2000;
  if (year < 2020 || year > 2035) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function inferYear(month, nowYear, nowMonth) {
  if (nowMonth === 12 && month <= 2) return nowYear + 1;
  if (nowMonth <= 2 && month >= 11) return nowYear - 1;
  return nowYear;
}

function parseStructuredDate(val, nowParts) {
  if (val == null || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val > 1e12 ? val : val * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return getVnDateParts(d).iso;
    return null;
  }
  const s = String(val).trim();
  const isoM = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoM) return makeIsoDate(isoM[1], isoM[2], isoM[3]);
  const dmyM = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/.exec(s);
  if (dmyM) return makeIsoDate(dmyM[3], dmyM[2], dmyM[1]);
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const iso = getVnDateParts(new Date(parsed)).iso;
    const y = Number.parseInt(iso.slice(0, 4), 10);
    if (y >= 2020 && y <= nowParts.year + 5) return iso;
  }
  return null;
}

const ENDED_TEXT_RE = /\b(?:chuong\s+trinh\s+da\s+ket\s+thuc|uu\s+dai\s+da\s+(?:het\s+han|ket\s+thuc)|da\s+het\s+han|da\s+ngung\s+ap\s+dung|ngung\s+ap\s+dung|het\s+luot\s+su\s+dung|da\s+het\s+suat|da\s+ket\s+thuc\s+(?:ngay\s+)?\d)\b/;
const ONGOING_TEXT_RE = /\b(?:hang\s+tuan|moi\s+thu\s+[2-7]|thu\s+[2-7]\s+hang\s+tuan|thu\s+[2-7]\s+vui\s+ve|cuoi\s+tuan|hang\s+ngay|moi\s+ngay|den\s+khi\s+co\s+thong\s+bao\s+moi|ap\s+dung\s+dai\s+han|quanh\s+nam|khong\s+gioi\s+han\s+thoi\s+gian)\b/;

export function parseExpiry(rawText, { now = new Date(), structuredEndDate = null, publishedAt = null } = {}) {
  const nowParts = getVnDateParts(now);
  // 11/12 M5: ngay trong cau "khong ap dung ngay Le, Tet (01/01, ..., 24/12 - 25/12)" la ngay loai tru, khong phai han
  const text = sanitizeUserText(rawText).replace(/không\s+áp\s+dụng\s+(?:vào\s+)?(?:các\s+)?(?:ngày|dịp)[^.;\n]{0,40}?\([^)]{0,240}\)/giu, ' ');
  const folded = foldVi(text);

  if (ENDED_TEXT_RE.test(folded)) {
    return { valid_until: null, valid_until_raw: 'Đã kết thúc', is_expired: true, status: 'ended_text' };
  }

  const pubIso = parseStructuredDate(publishedAt, nowParts);
  const refParts = pubIso
    ? {
        year: Number.parseInt(pubIso.slice(0, 4), 10),
        month: Number.parseInt(pubIso.slice(5, 7), 10),
      }
    : nowParts;

  const candidates = [];
  const structIso = parseStructuredDate(structuredEndDate, nowParts);
  if (structIso) {
    candidates.push({ iso: structIso, raw: String(structuredEndDate).trim() });
  }

  // Khoảng ngày: 01/12/2026 - 31/12/2026 hoặc từ 01/12 đến hết 15/01
  const rangeRe = /(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\s*(?:-|–|—|đến(?:\s+hết)?(?:\s+ngày)?|tới(?:\s+hết)?(?:\s+ngày)?|to)\s*(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?/giu;
  let m;
  while ((m = rangeRe.exec(text)) !== null) {
    const endDay = Number.parseInt(m[4], 10);
    const endMonth = Number.parseInt(m[5], 10);
    const endYear = m[6] || m[3] || inferYear(endMonth, refParts.year, refParts.month);
    const iso = makeIsoDate(endYear, endMonth, endDay);
    if (iso) candidates.push({ iso, raw: `${m[4]}/${m[5]}${m[6] ? `/${m[6]}` : ''}` });
  }

  // Hạn dùng trực tiếp: đến hết 31/12/2026, HSD: 31.12.2026
  const expRe = /(?:đến\s+hết(?:\s+ngày)?|đến\s+ngày|đến|tới\s+hết(?:\s+ngày)?|tới\s+ngày|hạn\s+(?:sử\s+dụng|áp\s+dụng|cuối)|hsd|hết\s+hạn(?:\s+ngày)?|hiệu\s+lực\s+đến|kết\s+thúc(?:\s+vào)?(?:\s+ngày)?|áp\s+dụng\s+đến)\s*[:\-]?\s*(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?/giu;
  while ((m = expRe.exec(text)) !== null) {
    const day = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const year = m[3] || inferYear(month, refParts.year, refParts.month);
    const iso = makeIsoDate(year, month, day);
    if (iso) candidates.push({ iso, raw: `${m[1]}/${m[2]}${m[3] ? `/${m[3]}` : ''}` });
  }

  // Hạn theo tháng: đến hết tháng 12/2026, trong tháng 12/2026
  const monthExpRe = /(?:đến\s+hết|trong|hết|áp\s+dụng)\s+tháng\s+(\d{1,2})(?:\s*[./-]\s*|\s+năm\s+)?(\d{4})?/giu;
  while ((m = monthExpRe.exec(text)) !== null) {
    const month = Number.parseInt(m[1], 10);
    if (month < 1 || month > 12) continue;
    const year = m[2] ? Number.parseInt(m[2], 10) : inferYear(month, refParts.year, refParts.month);
    const iso = makeIsoDate(year, month, daysInMonth(year, month));
    if (iso) candidates.push({ iso, raw: `Hết tháng ${month}/${year}` });
  }

  // Ngày ISO kèm từ khóa hạn
  const isoExpRe = /(?:đến|hết\s+hạn|hsd|valid\s+until|valid\s+through)\s*[:\-]?\s*(\d{4})-(\d{2})-(\d{2})/giu;
  while ((m = isoExpRe.exec(text)) !== null) {
    const iso = makeIsoDate(m[1], m[2], m[3]);
    if (iso) candidates.push({ iso, raw: iso });
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.iso.localeCompare(b.iso));
    const latest = candidates[candidates.length - 1];
    return {
      valid_until: latest.iso,
      valid_until_raw: sanitizeUserText(latest.raw),
      is_expired: latest.iso < nowParts.iso,
      status: latest.iso < nowParts.iso ? 'expired_date' : 'dated_valid',
    };
  }

  // Không có ngày hết hạn cụ thể: kiểm tra dấu hiệu năm cũ
  const years = [...text.matchAll(/\b(202\d)\b/g)].map((ym) => Number.parseInt(ym[1], 10));
  if (years.length > 0 && Math.max(...years) < nowParts.year) {
    return {
      valid_until: null,
      valid_until_raw: String(Math.max(...years)),
      is_expired: true,
      status: 'past_year_only',
    };
  }

  if (ONGOING_TEXT_RE.test(folded)) {
    return {
      valid_until: null,
      valid_until_raw: 'Định kỳ hoặc đến khi có thông báo mới',
      is_expired: false,
      status: 'ongoing',
    };
  }

  if (pubIso) {
    const pubMs = Date.parse(`${pubIso}T00:00:00Z`);
    const todayMs = Date.parse(`${nowParts.iso}T00:00:00Z`);
    const ageDays = (todayMs - pubMs) / (24 * 3600 * 1000);
    if (ageDays > 90) {
      return {
        valid_until: null,
        valid_until_raw: null,
        is_expired: true,
        status: 'stale_published',
      };
    }
  }

  return {
    valid_until: null,
    valid_until_raw: null,
    is_expired: false,
    status: 'unbounded_active',
  };
}

// 08/12 TĐH: số tiền có dấu chấm (300.000đ) từng bị cắt thành "300" -> khách đọc sai điều kiện.
const CONDITION_PATTERNS = [
  /(?:điều\s+kiện(?:\s+áp\s+dụng)?|lưu\s+ý|thể\s+lệ)\s*[:\-]\s*((?:[^.\n]|(?<=\d)\.(?=\d)){8,160})/iu,
  /(?:cho\s+hóa\s+đơn\s+từ|hóa\s+đơn\s+từ|đơn\s+(?:hàng\s+)?tối\s+thiểu|đơn\s+từ)\s+(?:[^.,;\n]|(?<=\d)[.,](?=\d)){3,60}/iu,
  /(?:nhóm\s+từ|từ\s+\d+\s+(?:người|khách)\s+trở\s+lên)(?:[^.,;\n]|(?<=\d)[.,](?=\d)){0,50}/iu,
  /(?:áp\s+dụng\s+(?:từ\s+)?thứ\s+[2-7]|vào\s+thứ\s+[2-7]|khung\s+giờ\s+\d{1,2}h)(?:[^.,;\n]|(?<=\d)[.,](?=\d)){0,60}/iu,
  /(?:khi\s+thanh\s+toán\s+(?:qua|bằng)|dành\s+cho\s+(?:chủ\s+thẻ|thành\s+viên|khách\s+hàng))(?:[^.,;\n]|(?<=\d)[.,](?=\d)){3,70}/iu,
  /không\s+áp\s+dụng\s+(?:[^.,;\n]|(?<=\d)[.,](?=\d)){5,70}/iu,
];

export function extractCondition(rawText, hint = null) {
  const combined = [hint, rawText].filter(Boolean).join('. ');
  const text = sanitizeUserText(combined);
  if (!text) return null;
  const parts = [];
  const seen = new Set();
  // 12/12 M5: dieu kien co cau truc (truong conditions / mo ta duoi tieu de) dung thang, khong can khop mau
  const h = sanitizeUserText(hint || '');
  if (h.length >= 6) {
    parts.push(h.slice(0, 160));
    seen.add(foldVi(h.slice(0, 160)));
  }
  for (const re of CONDITION_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    const chunk = sanitizeUserText(m[1] || m[0]);
    if (!chunk || chunk.length < 6) continue;
    const key = foldVi(chunk);
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(chunk);
    if (parts.length >= 2) break;
  }
  if (parts.length === 0) return null;
  return parts.join('; ').slice(0, 200);
}

const CODE_STOPWORDS = new Set(['IMAX', '4DX', '365DAYS', 'COVID19', 'HTML5', 'UTF8']);

export function extractPromoCode(rawText, hint = null) {
  const combined = [hint, rawText].filter(Boolean).join(' ');
  const text = sanitizeUserText(combined);
  if (!text) return null;
  const re = /(?:nhập\s+mã|mã\s+(?:giảm\s+giá|ưu\s+đãi|khuyến\s+mãi|voucher)|code)\s*[:：\-]?\s*["'“”]?([A-Z0-9][A-Z0-9_-]{3,19})["'“”]?/giu;
  let m;
  while ((m = re.exec(text)) !== null) {
    const code = m[1].toUpperCase();
    if (!/[A-Z]/.test(code) || !/\d/.test(code)) continue;
    if (/^\d+(?:K|TR|VND|D)$/.test(code)) continue;
    if (CODE_STOPWORDS.has(code)) continue;
    return code;
  }
  return null;
}

const CAT_PATTERNS = {
  phim: /\b(?:xem\s+phim|ve\s+phim|ve\s+xem\s+phim|rap\s+chieu\s+phim|rap\s+phim|cgv|lotte\s+cinema|galaxy\s+cinema|metiz|starlight|bhd\s+star|beta\s+cinemas|bap\s+nuoc|suat\s+chieu|ve\s+2d|ve\s+3d|imax|cinema)\b/,
  buffet: /\b(?:buffet|lau\s+nuong|nuong\s+khong\s+khoi|bbq|hotpot|lau\s+bang\s+chuyen|gogi|kichi|hutong|manwah|isushi|shogun|k-?pub|ashima|sumo\s*(?:bbq|yakiniku)|king\s+bbq|poseidon|dookki|haidilao|lau\s+nam|lau\s+hong\s+kong|xeo\s+xeo)\b/,
  cafe: /\b(?:cafe|ca\s+phe|coffee|tra\s+sua|tra\s+trai\s+cay|matcha|highlands|phuc\s+long|the\s+coffee\s+house|starbucks|katinat|phe\s+la|gong\s+cha|tocotoco|trung\s+nguyen|cong\s+ca\s+phe|koi\s+the|mixue|tiem\s+tra|do\s+uong|ly\s+tra)\b/,
  giai_tri: /\b(?:ba\s+na|sun\s+world|mikazuki|helio|cong\s+vien\s+nuoc|onsen|bowling|karaoke|khu\s+vui\s+choi|giai\s+tri|ve\s+vao\s+cong|cap\s+treo|show\s+dien|du\s+thuyen\s+song\s+han|da\s+nang\s+downtown|asia\s+park)\b/,
  an_uong: /\b(?:nha\s+hang|am\s+thuc|an\s+uong|pizza|ga\s+ran|burger|kfc|lotteria|jollibee|pizza\s+hut|domino|popeyes|mcdonald|the\s+pizza\s+company|hai\s+san|quan\s+an|do\s+an|shopeefood|grabfood|befood|thuc\s+don|mon\s+an|bua\s+trua|bua\s+toi|f&b|com\s+trua|bun|pho|banh\s+mi|mon\s+han|mon\s+nhat)\b/,
};

const MULTI_VERTICAL_SOURCE_CATEGORIES = new Set(['vi_dien_tu', 'ngan_hang', 'dia_phuong']);

export function classifyCategory(source, title, text) {
  const folded = foldVi(`${title ?? ''} ${text ?? ''}`);
  const srcCat = source?.category ?? 'an_uong';

  if (srcCat === 'phim' || srcCat === 'buffet' || srcCat === 'cafe') {
    return srcCat;
  }

  for (const cat of CATEGORY_ORDER) {
    if (CAT_PATTERNS[cat].test(folded)) return cat;
  }

  if (MULTI_VERTICAL_SOURCE_CATEGORIES.has(srcCat)) {
    return null;
  }
  return srcCat === 'giai_tri' ? 'giai_tri' : 'an_uong';
}

const DA_NANG_RE = /\b(?:da\s*nang|hai\s+chau|son\s+tra|ngu\s+hanh\s+son|thanh\s+khe|cam\s+le|lien\s+chieu|hoa\s+xuan|ba\s+na\s+hills?|helio\s+center|metiz|mikazuki|vinh\s+trung\s+plaza|vincom\s+(?:plaza\s+)?(?:ngo\s+quyen|da\s+nang)|lotte\s+mart\s+da\s+nang|co\.?opmart\s+da\s+nang|song\s+han)\b/;
const EXCLUDE_DA_NANG_RE = /\b(?:khong\s+ap\s+dung(?:\s+tai)?|ngoai\s+tru|tru(?:\s+khu\s+vuc)?)\s+(?:[^.,;\n]{0,40}\b)?(?:da\s*nang|mien\s+trung)\b/;
const NATIONWIDE_RE = /\b(?:toan\s+quoc|toan\s+he\s+thong|tat\s+ca\s+(?:cac\s+)?(?:cua\s+hang|chi\s+nhanh|nha\s+hang|rap|diem\s+ban)|moi\s+(?:cua\s+hang|chi\s+nhanh|rap)|mien\s+trung)\b/;
const OTHER_CITY_ONLY_RE = /\b(?:tp\.?\s*hcm|tp\.?\s*ho\s+chi\s+minh|ho\s+chi\s+minh|sai\s+gon|ha\s+noi|can\s+tho|hai\s+phong|binh\s+duong|dong\s+nai|bien\s+hoa|vung\s+tau|nha\s+trang|da\s+lat|phu\s+quoc|quy\s+nhon|thanh\s+hoa|bac\s+ninh|thai\s+nguyen|bac\s+giang|vinh\s+yen|lao\s+cai|mien\s+bac|mien\s+nam|quan\s+(?:1|2|3|4|5|6|7|8|9|10|11|12|binh\s+thanh|tan\s+binh|go\s+vap|phu\s+nhuan|thu\s+duc)|thu\s+duc|cau\s+giay|dong\s+da|hoan\s+kiem|ba\s+dinh|hai\s+ba\s+trung|thanh\s+xuan|ha\s+dong|long\s+bien|my\s+dinh)\b/;

export function evaluateDaNangApplicability(rawText, sourceScope = 'has_da_nang') {
  const folded = foldVi(rawText);
  if (EXCLUDE_DA_NANG_RE.test(folded)) {
    return { applies: false, scope: null, reason: 'excluded_da_nang' };
  }
  if (DA_NANG_RE.test(folded)) {
    return { applies: true, scope: 'da_nang', reason: 'explicit_da_nang' };
  }
  if (sourceScope === 'da_nang') {
    if (OTHER_CITY_ONLY_RE.test(folded) && !NATIONWIDE_RE.test(folded)) {
      return { applies: false, scope: null, reason: 'other_city_only' };
    }
    return { applies: true, scope: 'da_nang', reason: 'source_da_nang' };
  }
  if (sourceScope === 'check_location') {
    return { applies: false, scope: null, reason: 'unverified_branch_in_da_nang' };
  }
  if (NATIONWIDE_RE.test(folded)) {
    return { applies: true, scope: 'toan_quoc', reason: 'explicit_nationwide' };
  }
  if (OTHER_CITY_ONLY_RE.test(folded)) {
    return { applies: false, scope: null, reason: 'other_city_only' };
  }
  return { applies: true, scope: 'toan_quoc', reason: 'default_brand_in_da_nang' };
}

const KNOWN_PARTNER_BRANDS = [
  ['Highlands Coffee', /\bhighlands(?:\s+coffee)?\b/],
  ['Phúc Long', /\bphuc\s+long\b/],
  ['The Coffee House', /\bthe\s+coffee\s+house\b/],
  ['Starbucks', /\bstarbucks\b/],
  ['Katinat', /\bkatinat\b/],
  ['Phê La', /\bphe\s+la\b/],
  ['Gong Cha', /\bgong\s+cha\b/],
  ['TocoToco', /\btocotoco\b/],
  ['Trung Nguyên Legend', /\btrung\s+nguyen\b/],
  ['Cộng Cà Phê', /\bcong\s+ca\s+phe\b/],
  ['CGV Cinemas', /\bcgv\b/],
  ['Lotte Cinema', /\blotte\s+cinema\b/],
  ['Galaxy Cinema', /\bgalaxy\s+cinema\b/],
  ['Metiz Cinema', /\bmetiz\b/],
  ['GoGi House', /\bgogi(?:\s+house)?\b/],
  ['Kichi-Kichi', /\bkichi(?:-kichi)?\b/],
  ['Hutong', /\bhutong\b/],
  ['Manwah', /\bmanwah\b/],
  ['iSushi', /\bisushi\b/],
  ['Pizza Hut', /\bpizza\s+hut\b/],
  ['KFC Việt Nam', /\bkfc\b/],
  ['Jollibee', /\bjollibee\b/],
];

function inferOfferBrand(source, candidate) {
  if (candidate?.brandHint && sanitizeUserText(candidate.brandHint)) {
    return sanitizeUserText(candidate.brandHint);
  }
  const baseBrand = sanitizeUserText(source?.brand || 'Nguồn ưu đãi');
  if (MULTI_VERTICAL_SOURCE_CATEGORIES.has(source?.category)) {
    const folded = foldVi(`${candidate?.title ?? ''} ${candidate?.text ?? ''}`);
    for (const [partner, re] of KNOWN_PARTNER_BRANDS) {
      if (re.test(folded)) {
        return `${partner} (${baseBrand})`;
      }
    }
  }
  return baseBrand;
}

const NON_PROMO_NOISE_RE = /\b(?:tuyen\s+dung|bao\s+cao\s+tai\s+chinh|dai\s+hoi\s+co\s+dong|thong\s+bao\s+nghi\s+le|chinh\s+sach\s+bao\s+mat|dieu\s+khoan\s+su\s+dung)\b/;

const NAV_TITLE_RE = /^(?:trang\s+chu|tin\s+tuc(?:\s+su\s+kien)?|khuyen\s+mai(?:\s*[-–]\s*uu\s+dai)?|uu\s+dai|xem\s+them|tat\s+ca|description|og:[a-z:]+|twitter:[a-z:]+|thong\s+tin\s+bao\s+chi)\s*$/;

export function normalizeCandidateToOffer(candidate, source, { now = new Date(), observedAt = now.toISOString() } = {}) {
  if (!candidate || typeof candidate !== 'object') {
    return { ok: false, reason: 'invalid_candidate' };
  }
  const title = sanitizeUserText(candidate.title || '');
  const body = sanitizeUserText(candidate.text || '');
  const combinedRaw = `${candidate.title || ''}. ${candidate.text || ''}`;

  if (title.length < 6) {
    return { ok: false, reason: 'empty_title' };
  }
  // 12/12 M5: tieu de la nut dieu huong/the meta (vd "Trang chu", "twitter:description") khong phai uu dai
  if (NAV_TITLE_RE.test(foldVi(title))) {
    return { ok: false, reason: 'nav_title' };
  }
  // 12/12 M5: nguon co ca menu gia thuong -> chi giu tieu de dung kieu keo that (cau hinh title_must_match)
  if (source?.title_must_match && !new RegExp(source.title_must_match, 'iu').test(title)) {
    return { ok: false, reason: 'not_promo_title' };
  }
  if (containsCommissionPitch(combinedRaw)) {
    return { ok: false, reason: 'commission_pitch' };
  }
  if (NON_PROMO_NOISE_RE.test(foldVi(title)) && !parseDiscount(title)) {
    return { ok: false, reason: 'non_promo_noise' };
  }

  let sourceUrl = candidate.url ? canonicalizeUrl(candidate.url, source?.url) : null;
  if (candidate.url && !sourceUrl && isBlockedAffiliateOrShortenerUrl(candidate.url)) {
    return { ok: false, reason: 'blocked_affiliate_url' };
  }
  if (!sourceUrl) {
    sourceUrl = canonicalizeUrl(source?.url);
  }
  if (!sourceUrl) {
    return { ok: false, reason: 'blocked_affiliate_url' };
  }

  const discount = parseDiscount(`${title}. ${body}`);
  if (!discount) {
    return { ok: false, reason: 'no_discount' };
  }

  const category = classifyCategory(source, title, body);
  if (!category) {
    return { ok: false, reason: 'off_topic_non_fnb' };
  }

  const expiry = parseExpiry(`${title}. ${body}`, {
    now,
    structuredEndDate: candidate.structuredEndDate ?? null,
    publishedAt: candidate.publishedAt ?? null,
  });
  if (expiry.is_expired) {
    return { ok: false, reason: 'expired' };
  }

  const locationText = `${title}. ${body}. ${candidate.locationHint || ''}`;
  const geo = evaluateDaNangApplicability(locationText, source?.scope || 'has_da_nang');
  if (!geo.applies) {
    return { ok: false, reason: 'not_da_nang' };
  }

  const brand = inferOfferBrand(source, candidate);
  const condition = extractCondition(`${title}. ${body}`, candidate.conditionHint);
  const promoCode = extractPromoCode(`${title}. ${body}`, candidate.codeHint);
  const idSeed = `${foldVi(brand)}|${foldVi(title)}|${sourceUrl}`;
  const id = `fnb_${createHash('sha1').update(idSeed).digest('hex').slice(0, 12)}`;

  return {
    ok: true,
    offer: {
      id,
      brand,
      category,
      title: title.slice(0, 220),
      discount_text: discount.discount_text,
      discount_type: discount.discount_type,
      discount_percent: discount.discount_percent,
      discount_amount_vnd: discount.discount_amount_vnd,
      condition,
      valid_until: expiry.valid_until,
      valid_until_raw: expiry.valid_until_raw,
      applies_da_nang: true,
      location_scope: geo.scope,
      promo_code: promoCode,
      source_id: source?.id || 'unknown',
      source_url: sourceUrl,
      observed_at: observedAt,
    },
  };
}

// --- Tầng 1: RSS / Atom ---
function unwrapCdata(raw) {
  return String(raw ?? '').replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1').trim();
}

function getXmlTag(block, tagName) {
  const m = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i').exec(block);
  return m ? unwrapCdata(m[1]) : '';
}

export function extractOffersFromFeed(xml, baseUrl) {
  const text = String(xml ?? '');
  if (!/<(?:rss|feed|rdf:rdf)\b/i.test(text.slice(0, 2000))) return [];
  const items = [];
  const itemRe = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = itemRe.exec(text)) !== null) {
    const block = m[2];
    const title = getXmlTag(block, 'title');
    let link = getXmlTag(block, 'link');
    if (!link) {
      const atomLink = /<link\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(block);
      if (atomLink) link = atomLink[1];
    }
    const content = getXmlTag(block, 'content:encoded') || getXmlTag(block, 'content') || getXmlTag(block, 'description') || getXmlTag(block, 'summary');
    const pubDate = getXmlTag(block, 'pubDate') || getXmlTag(block, 'published') || getXmlTag(block, 'updated');
    if (!title) continue;
    items.push({
      title,
      text: stripHtml(content),
      url: link ? canonicalizeUrl(link, baseUrl) || link : baseUrl,
      publishedAt: pubDate || null,
      structuredEndDate: null,
      conditionHint: null,
      locationHint: null,
      codeHint: null,
      brandHint: null,
    });
  }
  return items;
}

// --- Tầng 2: JSON-LD ---
export function extractOffersFromJsonLd(html, baseUrl) {
  const results = [];
  const scriptRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRe.exec(String(html ?? ''))) !== null) {
    let parsed;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const stack = [parsed];
    let visited = 0;
    while (stack.length > 0 && visited < 1500) {
      visited += 1;
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (const item of node) stack.push(item);
        continue;
      }
      if (Array.isArray(node['@graph'])) stack.push(...node['@graph']);
      if (Array.isArray(node.itemListElement)) stack.push(...node.itemListElement);
      if (node.item && typeof node.item === 'object') stack.push(node.item);
      if (node.offers) stack.push(node.offers);

      const typeStr = Array.isArray(node['@type']) ? node['@type'].join(',') : String(node['@type'] || '');
      if (/(?:Offer|SaleEvent|Event|Article|NewsArticle|BlogPosting|ListItem)/i.test(typeStr)) {
        const title = node.name || node.headline || '';
        const desc = node.description || node.articleBody || '';
        const url = node.url || node['@id'] || null;
        if (typeof title === 'string' && title.trim().length >= 6) {
          const area = typeof node.areaServed === 'string'
            ? node.areaServed
            : node.areaServed?.name || node.location?.name || node.location?.address?.addressLocality || '';
          results.push({
            title,
            text: typeof desc === 'string' ? stripHtml(desc) : '',
            url: typeof url === 'string' ? url : baseUrl,
            structuredEndDate: node.validThrough || node.endDate || node.priceValidUntil || null,
            publishedAt: node.datePublished || node.startDate || null,
            conditionHint: null,
            locationHint: String(area || ''),
            codeHint: null,
            brandHint: typeof node.seller?.name === 'string' ? node.seller.name : null,
          });
        }
      }
    }
  }
  return results;
}

// --- Tầng 3: JSON nhúng (__NEXT_DATA__ / application/json) ---
const PROMO_HINT_RE = /\b(?:khuyen\s+mai|uu\s+dai|giam|tang|buffet|combo|voucher|dong\s+gia|mien\s+phi|ve\s+phim|hoan\s+tien|mua\s+\d|di\s+\d)\b/;

function firstString(obj, keys) {
  for (const k of keys) {
    if (typeof obj[k] === 'string' && obj[k].trim()) return obj[k].trim();
  }
  return '';
}

function resolveSlugUrl(slugOrUrl, baseUrl) {
  if (!slugOrUrl) return baseUrl;
  if (/^https?:\/\//i.test(slugOrUrl)) return slugOrUrl;
  if (slugOrUrl.startsWith('/')) {
    try {
      return new URL(slugOrUrl, baseUrl).href;
    } catch {
      return baseUrl;
    }
  }
  try {
    const base = new URL(baseUrl);
    const prefix = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`;
    return new URL(`${prefix}${slugOrUrl.replace(/^\/+/, '')}`, base.origin).href;
  } catch {
    return baseUrl;
  }
}

export function extractOffersFromEmbeddedJson(html, baseUrl) {
  const results = [];
  const scripts = [];
  const nextRe = /<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = nextRe.exec(String(html ?? ''))) !== null) scripts.push(m[1]);
  const appJsonRe = /<script\b[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = appJsonRe.exec(String(html ?? ''))) !== null) {
    if (!scripts.includes(m[1])) scripts.push(m[1]);
  }
  // 11/12 M5: Next.js App Router (RSC flight) - du lieu nam trong self.__next_f.push([1,"..."]) (vd The Pizza Company)
  const flightRe = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  const flight = [];
  while ((m = flightRe.exec(String(html ?? ''))) !== null) {
    try { flight.push(JSON.parse(`"${m[1]}"`)); } catch { /* bo doan hong */ }
  }
  if (flight.length) {
    for (const line of flight.join('').split('\n')) {
      const k = line.search(/:[[{]/);
      if (k > 0 && k < 8 && /^[0-9a-z]+$/i.test(line.slice(0, k))) scripts.push(line.slice(k + 1));
    }
  }
  // 11/12 M5: WordPress REST (/wp-json/wp/v2/posts) tra mang JSON, title/excerpt/content dang {rendered}
  const trimmed = String(html ?? '').trim();
  if (trimmed.startsWith('[') && trimmed.includes('"rendered"')) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        scripts.push(JSON.stringify(arr.map((p) => ({
          title: stripHtml(p?.title?.rendered || ''),
          summary: stripHtml(`${p?.excerpt?.rendered || ''} ${p?.content?.rendered || ''}`).slice(0, 4000),
          link: p?.link || '',
          publishedAt: p?.date || null,
        }))));
      }
    } catch { /* khong phai JSON */ }
  }

  for (const rawJson of scripts) {
    let parsed;
    try {
      parsed = JSON.parse(rawJson.trim());
    } catch {
      continue;
    }
    const stack = [{ node: parsed, depth: 0 }];
    let visited = 0;
    while (stack.length > 0 && visited < 60000) {
      visited += 1;
      const { node, depth } = stack.pop();
      if (!node || typeof node !== 'object' || depth > 40) continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i -= 1) {
          stack.push({ node: node[i], depth: depth + 1 });
        }
        continue;
      }
      const title = firstString(node, ['title', 'promotionName', 'promoName', 'headline', 'post_title', 'ten_khuyen_mai', 'name']);
      const desc = firstString(node, ['description', 'shortDescription', 'short_description', 'summary', 'excerpt', 'sapo', 'content', 'body', 'mo_ta', 'detail']);
      const rawUrl = firstString(node, ['url', 'link', 'href', 'permalink', 'path', 'slug', 'alias']);
      const endDate = node.endDate ?? node.end_date ?? node.expiredAt ?? node.expired_at ?? node.validTo ?? node.valid_to ?? node.toDate ?? node.to_date ?? node.dateEnd ?? node.expireDate ?? null;
      const pubDate = node.publishedAt ?? node.published_at ?? node.createdAt ?? node.created_at ?? node.startDate ?? node.start_date ?? null;
      const conditionHint = firstString(node, ['condition', 'conditions', 'terms', 'applicableCondition', 'dieu_kien']);
      const codeHint = firstString(node, ['code', 'promoCode', 'voucherCode', 'couponCode']);
      const locVal = node.location ?? node.locations ?? node.city ?? node.cities ?? node.provinces ?? node.area ?? '';
      const locationHint = Array.isArray(locVal) ? locVal.map((v) => (typeof v === 'string' ? v : v?.name || '')).join(', ') : (typeof locVal === 'string' ? locVal : locVal?.name || '');

      const hasPromoFields = Boolean(desc || endDate || conditionHint || codeHint);
      if (title.length >= 10 && title.length <= 240 && hasPromoFields && PROMO_HINT_RE.test(foldVi(`${title} ${desc}`))) {
        results.push({
          title,
          text: stripHtml(desc),
          url: resolveSlugUrl(rawUrl, baseUrl),
          structuredEndDate: endDate,
          publishedAt: pubDate,
          conditionHint: conditionHint || null,
          locationHint: locationHint || null,
          codeHint: codeHint || null,
          brandHint: firstString(node, ['brandName', 'brand_name', 'merchantName']) || null,
        });
      }
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') {
          stack.push({ node: val, depth: depth + 1 });
        }
      }
    }
  }
  return results;
}

// --- Tầng 4: Thẻ HTML cân bằng + neo tiêu đề ---
const CARD_CLASS_RE = /(?:class|id)\s*=\s*["'][^"']*(?:promo|khuyen[-_]?mai|uu[-_]?dai|voucher|deal|offer|event|news[-_]?item|blog[-_]?item|post[-_]?item|article[-_]?item|card|item[-_]?(?:list|box|promo|post|news))[^"']*["']/i;

function stripLayoutChrome(html) {
  const withoutScripts = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ');
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(withoutScripts);
  if (mainMatch && stripHtml(mainMatch[1]).length > 150) {
    return mainMatch[1];
  }
  const cleaned = withoutScripts.replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, ' ');
  return stripHtml(cleaned).length > 100 ? cleaned : withoutScripts;
}

export function extractTagBlocks(html) {
  const src = String(html ?? '');
  const openRe = /<(article|div|li|section)\b([^>]*)>/gi;
  const spans = [];
  let m;
  while ((m = openRe.exec(src)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = m[2] || '';
    if (attrs.trim().endsWith('/')) continue;
    if (tag !== 'article' && !CARD_CLASS_RE.test(attrs)) continue;

    const start = m.index;
    const openEnd = start + m[0].length;
    const limit = Math.min(src.length, start + 30000);
    const slice = src.slice(openEnd, limit);
    const stepRe = new RegExp(`<(\\/?)${tag}(?=[\\s>/])`, 'gi');
    let depth = 1;
    let end = -1;
    let sm;
    while ((sm = stepRe.exec(slice)) !== null) {
      if (sm[1] === '/') {
        depth -= 1;
        if (depth === 0) {
          const closeGt = slice.indexOf('>', sm.index);
          end = openEnd + (closeGt >= 0 ? closeGt + 1 : sm.index + sm[0].length);
          break;
        }
      } else {
        const tagClose = slice.indexOf('>', sm.index);
        if (tagClose > sm.index && slice[tagClose - 1] !== '/') {
          depth += 1;
        }
      }
    }
    if (end > start) {
      const blockHtml = src.slice(start, end);
      const plainLen = stripHtml(blockHtml).length;
      if (plainLen >= 18 && plainLen <= 6000) {
        spans.push({ start, end, html: blockHtml, plainLen });
      }
    }
  }

  // Loại các khung cha bọc >= 2 thẻ con độc lập
  const leafSpans = spans.filter((outer, idx) => {
    let disjointChildren = 0;
    let lastEnd = -1;
    for (let j = 0; j < spans.length; j += 1) {
      if (j === idx) continue;
      const inner = spans[j];
      if (inner.start > outer.start && inner.end < outer.end && inner.plainLen >= 20) {
        if (inner.start >= lastEnd) {
          disjointChildren += 1;
          lastEnd = inner.end;
          if (disjointChildren >= 2) return false;
        }
      }
    }
    return true;
  });

  return leafSpans.map((s) => s.html);
}

function extractTitleAndLinkFromBlock(blockHtml, baseUrl) {
  let title = '';
  let link = '';

  const headingMatch = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(blockHtml);
  if (headingMatch) {
    title = stripHtml(headingMatch[1]);
    const hLink = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(headingMatch[1]);
    if (hLink) link = hLink[1];
  }

  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let am;
  while ((am = anchorRe.exec(blockHtml)) !== null) {
    const hrefM = /href=["']([^"']+)["']/i.exec(am[1]);
    if (!hrefM) continue;
    const href = hrefM[1];
    if (!href || href.startsWith('#') || /^(?:javascript|mailto|tel):/i.test(href)) continue;
    if (!link) link = href;
    if (!title) {
      const aText = stripHtml(am[2]);
      const titleAttr = /(?:title|aria-label)=["']([^"']+)["']/i.exec(am[1]);
      const candidateTitle = aText.length >= 8 ? aText : (titleAttr ? decodeHtmlEntities(titleAttr[1]) : '');
      if (candidateTitle.length >= 8 && !/^(?:xem thêm|chi tiết|đọc tiếp|mua ngay|đặt ngay)$/i.test(candidateTitle.trim())) {
        title = candidateTitle;
      }
    }
    if (title && link) break;
  }

  if (!title) {
    const imgAlt = /<img\b[^>]*alt=["']([^"']{10,200})["'][^>]*>/i.exec(blockHtml);
    if (imgAlt) title = decodeHtmlEntities(imgAlt[1]);
  }

  const timeMatch = /<time\b[^>]*datetime=["']([^"']+)["'][^>]*>/i.exec(blockHtml);
  const fullText = stripHtml(blockHtml);
  if (!title && fullText.length >= 12) {
    title = fullText.split(/[.|\n]/)[0].trim().slice(0, 140);
  }

  return {
    title: title.trim(),
    url: link ? (canonicalizeUrl(link, baseUrl) || link) : baseUrl,
    text: fullText,
    publishedAt: timeMatch ? timeMatch[1] : null,
  };
}

export function extractOffersFromHtml(html, baseUrl) {
  const cleaned = stripLayoutChrome(html);
  const blocks = extractTagBlocks(cleaned);
  const results = [];

  for (const block of blocks) {
    const parsed = extractTitleAndLinkFromBlock(block, baseUrl);
    if (parsed.title.length >= 6) {
      results.push({
        title: parsed.title,
        text: parsed.text,
        url: parsed.url,
        structuredEndDate: null,
        publishedAt: parsed.publishedAt,
        conditionHint: null,
        locationHint: null,
        codeHint: null,
        brandHint: null,
      });
    }
  }

  // Dự phòng: quét liên kết khuyến mãi có tiêu đề nếu không có khối thẻ rõ ràng
  if (results.length === 0) {
    const aRe = /<a\b([^>]*href=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
    let am;
    while ((am = aRe.exec(cleaned)) !== null) {
      const href = am[2];
      const text = stripHtml(am[3]);
      if (text.length < 12 || text.length > 220) continue;
      if (!/(?:khuyen-mai|uu-dai|promotion|offer|deal|blogs\/news|tin-tuc)/i.test(href) && !PROMO_HINT_RE.test(foldVi(text))) {
        continue;
      }
      results.push({
        title: text,
        text,
        url: canonicalizeUrl(href, baseUrl) || href,
        structuredEndDate: null,
        publishedAt: null,
        conditionHint: null,
        locationHint: null,
        codeHint: null,
        brandHint: null,
      });
    }
  }

  return results;
}

export function extractMainContent(html) {
  const cleaned = stripLayoutChrome(html);
  const articleMatch = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(cleaned);
  const contentHtml = articleMatch && stripHtml(articleMatch[1]).length > 100 ? articleMatch[1] : cleaned;
  return stripHtml(contentHtml).slice(0, 12000);
}

export function extractNextPageUrls(html, currentUrl, maxPages = 3) {
  if (maxPages <= 1) return [];
  let base;
  try {
    base = new URL(currentUrl);
  } catch {
    return [];
  }
  const found = [];
  const seen = new Set([canonicalizeUrl(currentUrl)]);
  const addCandidate = (rawHref) => {
    const resolved = canonicalizeUrl(rawHref, currentUrl);
    if (!resolved || seen.has(resolved)) return;
    let parsed;
    try {
      parsed = new URL(resolved);
    } catch {
      return;
    }
    if (parsed.origin !== base.origin) return;
    const pageNumMatch = /(?:[?&](?:page|p)=(\d+)|\/page\/(\d+)\/?)/i.exec(resolved);
    if (!pageNumMatch) return;
    const pageNum = Number.parseInt(pageNumMatch[1] || pageNumMatch[2], 10);
    if (!Number.isInteger(pageNum) || pageNum < 2 || pageNum > maxPages) return;
    seen.add(resolved);
    found.push({ pageNum, url: resolved });
  };

  const relNextRe = /<(?:link|a)\b[^>]*rel=["'][^"']*next[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = relNextRe.exec(String(html ?? ''))) !== null) addCandidate(m[1]);

  const hrefRe = /<a\b[^>]*href=["']([^"']*(?:[?&](?:page|p)=\d+|\/page\/\d+)[^"']*)["'][^>]*>/gi;
  while ((m = hrefRe.exec(String(html ?? ''))) !== null) addCandidate(m[1]);

  found.sort((a, b) => a.pageNum - b.pageNum);
  return found.slice(0, maxPages - 1).map((x) => x.url);
}

// --- Tải an toàn: chặn host rút gọn tiếp thị ở cả redirect 3xx + tùy chọn Cloudflare Worker relay ---
async function fetchDirectSafe(startUrl, { fetchImpl = fetch, timeoutMs = 20000, maxBytes = 4_000_000, maxRedirects = 5 } = {}) {
  const t0 = Date.now();
  if (isBlockedAffiliateOrShortenerUrl(startUrl)) {
    return {
      ok: false,
      http: 0,
      ms: 0,
      url: startUrl,
      finalUrl: startUrl,
      text: '',
      blocked: false,
      blocked_affiliate: true,
      blocked_ssrf: false,
      via: 'direct',
      error: 'Blocked affiliate or shortener host',
    };
  }
  if (!isSafePublicHttpsUrl(startUrl)) {
    return {
      ok: false,
      http: 0,
      ms: 0,
      url: startUrl,
      finalUrl: startUrl,
      text: '',
      blocked: false,
      blocked_affiliate: false,
      blocked_ssrf: true,
      via: 'direct',
      error: 'Blocked non-HTTPS or private network host',
    };
  }

  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let res;
    try {
      res = await fetchImpl(currentUrl, {
        method: 'GET',
        headers: DEFAULT_HEADERS,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return {
        ok: false,
        http: 'ERR',
        ms: Date.now() - t0,
        url: startUrl,
        finalUrl: currentUrl,
        text: '',
        blocked: false,
        blocked_affiliate: false,
        via: 'direct',
        error: String(err?.message || err).slice(0, 120),
      };
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location');
      if (!loc) break;
      let nextUrl;
      try {
        nextUrl = new URL(loc, currentUrl).href;
      } catch {
        return {
          ok: false,
          http: res.status,
          ms: Date.now() - t0,
          url: startUrl,
          finalUrl: currentUrl,
          text: '',
          blocked: false,
          blocked_affiliate: false,
          via: 'direct',
          error: 'Invalid redirect Location',
        };
      }
      if (isBlockedAffiliateOrShortenerUrl(nextUrl)) {
        return {
          ok: false,
          http: res.status,
          ms: Date.now() - t0,
          url: startUrl,
          finalUrl: nextUrl,
          text: '',
          blocked: false,
          blocked_affiliate: true,
          blocked_ssrf: false,
          via: 'direct',
          error: 'Redirect to blocked affiliate or shortener host',
        };
      }
      if (!isSafePublicHttpsUrl(nextUrl)) {
        return {
          ok: false,
          http: res.status,
          ms: Date.now() - t0,
          url: startUrl,
          finalUrl: nextUrl,
          text: '',
          blocked: false,
          blocked_affiliate: false,
          blocked_ssrf: true,
          via: 'direct',
          error: 'Redirect to non-HTTPS or private network host',
        };
      }
      currentUrl = nextUrl;
      continue;
    }

    let text = '';
    try {
      text = (await res.text()).slice(0, maxBytes);
    } catch (err) {
      return {
        ok: false,
        http: res.status,
        ms: Date.now() - t0,
        url: startUrl,
        finalUrl: currentUrl,
        text: '',
        blocked: false,
        blocked_affiliate: false,
        via: 'direct',
        error: String(err?.message || err).slice(0, 120),
      };
    }

    const blocked = detectBlocked(res.status, text);
    return {
      ok: res.status === 200 && !blocked,
      http: res.status,
      ms: Date.now() - t0,
      url: startUrl,
      finalUrl: currentUrl,
      text,
      blocked,
      blocked_affiliate: false,
      via: 'direct',
      error: null,
    };
  }

  return {
    ok: false,
    http: 'ERR',
    ms: Date.now() - t0,
    url: startUrl,
    finalUrl: currentUrl,
    text: '',
    blocked: false,
    blocked_affiliate: false,
    via: 'direct',
    error: 'Too many redirects',
  };
}

function redactRelaySecret(message, relay) {
  let safe = String(message || 'Relay request failed');
  if (relay?.url) safe = safe.split(String(relay.url)).join('[redacted-relay]');
  if (relay?.token) safe = safe.split(String(relay.token)).join('[redacted-token]');
  return safe.slice(0, 120);
}

async function fetchViaCfRelay(targetUrl, relay, { fetchImpl = fetch, timeoutMs = 20000, maxBytes = 4_000_000 } = {}) {
  const t0 = Date.now();
  const blockedAff = isBlockedAffiliateOrShortenerUrl(targetUrl);
  if (!relay?.url || blockedAff || !isSafePublicHttpsUrl(targetUrl) || !isSafePublicHttpsUrl(relay.url)) {
    return {
      ok: false,
      http: 0,
      ms: 0,
      url: targetUrl,
      finalUrl: targetUrl,
      text: '',
      blocked: false,
      blocked_affiliate: blockedAff,
      blocked_ssrf: !blockedAff && (!isSafePublicHttpsUrl(targetUrl) || (Boolean(relay?.url) && !isSafePublicHttpsUrl(relay.url))),
      via: 'cf_relay',
      error: 'Relay unavailable or blocked host',
    };
  }

  try {
    const endpoint = new URL(relay.url);
    endpoint.searchParams.set('url', targetUrl);
    const headers = { Accept: DEFAULT_HEADERS.Accept, 'User-Agent': USER_AGENT };
    if (relay.token) headers.Authorization = `Bearer ${relay.token}`;

    const res = await fetchImpl(endpoint.href, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = (await res.text()).slice(0, maxBytes);
    const upstreamStatusHeader = res.headers?.get?.('x-relay-upstream-status');
    const upstreamStatus = upstreamStatusHeader ? Number.parseInt(upstreamStatusHeader, 10) : res.status;
    const relayBlocked = res.headers?.get?.('x-relay-blocked') === '1' || res.status === 451;
    const finalUrl = res.headers?.get?.('x-relay-final-url') || targetUrl;
    if (isBlockedAffiliateOrShortenerUrl(finalUrl)) {
      return {
        ok: false,
        http: upstreamStatus,
        ms: Date.now() - t0,
        url: targetUrl,
        finalUrl,
        text: '',
        blocked: false,
        blocked_affiliate: true,
        blocked_ssrf: false,
        via: 'cf_relay',
        error: 'Relay final URL is a blocked affiliate host',
      };
    }
    if (!isSafePublicHttpsUrl(finalUrl)) {
      return {
        ok: false,
        http: upstreamStatus,
        ms: Date.now() - t0,
        url: targetUrl,
        finalUrl,
        text: '',
        blocked: false,
        blocked_affiliate: false,
        blocked_ssrf: true,
        via: 'cf_relay',
        error: 'Relay final URL is non-HTTPS or private host',
      };
    }
    const blocked = relayBlocked || detectBlocked(upstreamStatus, text);
    return {
      ok: res.status === 200 && upstreamStatus === 200 && !blocked,
      http: upstreamStatus,
      ms: Date.now() - t0,
      url: targetUrl,
      finalUrl,
      text,
      blocked,
      blocked_affiliate: false,
      blocked_ssrf: false,
      via: 'cf_relay',
      error: res.status !== 200 && !blocked ? `Relay HTTP ${res.status}` : null,
    };
  } catch (err) {
    return {
      ok: false,
      http: 'ERR',
      ms: Date.now() - t0,
      url: targetUrl,
      finalUrl: targetUrl,
      text: '',
      blocked: false,
      blocked_affiliate: false,
      blocked_ssrf: false,
      via: 'cf_relay',
      error: redactRelaySecret(err?.message || err, relay),
    };
  }
}

// 11/12 M5 lo 2: trang dung uu dai bang JS (GGG, ZaloPay, Grab...) -> mo bang Chromium headless tren runner (PW_ROOT).
// Ton trong robots.txt, gap trang kiem tra/captcha thi bao chan va dung, khong vuot; khong gia trinh duyet.
let _trinhDuyet = null;
const _robotsCache = new Map();

export function robotsChoPhep(robotsTxt, pathname) {
  let apDung = false;
  const cam = [];
  const cho = [];
  for (const raw of String(robotsTxt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase();
    const v = m[2].trim();
    if (k === 'user-agent') apDung = v === '*';
    else if (apDung && k === 'disallow' && v) cam.push(v);
    else if (apDung && k === 'allow' && v) cho.push(v);
  }
  const khop = (rules) => rules.filter((r) => pathname.startsWith(r.replace(/\*.*$/, ''))).reduce((a, r) => Math.max(a, r.length), -1);
  return khop(cho) >= khop(cam);
}

async function renderPage(url, { timeoutMs = 25000 } = {}) {
  const t0 = Date.now();
  const base = { ok: false, http: null, ms: 0, url, finalUrl: url, text: '', blocked: false, via: 'render', error: null };
  if (!process.env.PW_ROOT) return { ...base, error: 'Chua co PW_ROOT (Chromium) tren runner' };
  if (isBlockedAffiliateOrShortenerUrl(url) || !isSafePublicHttpsUrl(url)) return { ...base, blocked_affiliate: true, error: 'URL khong an toan' };
  const u = new URL(url);
  if (!_robotsCache.has(u.origin)) {
    const r = await fetchDirectSafe(`${u.origin}/robots.txt`, { timeoutMs: 10000 });
    _robotsCache.set(u.origin, r.http === 200 ? r.text : '');
  }
  if (!robotsChoPhep(_robotsCache.get(u.origin), u.pathname)) return { ...base, error: 'robots.txt cam duong dan nay' };
  try {
    if (!_trinhDuyet) {
      // 12/12 M5: giu Promise de 4 nguon song song dung chung MOT Chromium
      _trinhDuyet = (async () => {
        const { createRequire } = await import('node:module');
        const req = createRequire(`${process.env.PW_ROOT.replace(/\/$/, '')}/package.json`);
        return req('playwright').chromium.launch({ headless: true });
      })();
    }
    const br = await _trinhDuyet;
    const ctx = await br.newContext({ locale: 'vi-VN' });
    ctx.setDefaultTimeout(timeoutMs);
    const page = await ctx.newPage();
    try {
      const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await page.mouse.wheel(0, 4000).catch(() => {});
      await page.waitForTimeout(1500);
      const text = await page.content();
      const http = res ? res.status() : null;
      const blocked = detectBlocked(http, text);
      return { ...base, ok: http === 200 && !blocked, http, finalUrl: page.url(), text, blocked, ms: Date.now() - t0 };
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch (e) {
    return { ...base, http: 'ERR', error: String(e?.message || e).slice(0, 160), ms: Date.now() - t0 };
  }
}

export async function dongTrinhDuyet() {
  if (_trinhDuyet) await (await _trinhDuyet.catch(() => null))?.close().catch(() => {});
  _trinhDuyet = null;
}

// 12/12 M5: han cung — mot trang treo khong duoc giu ca job (lo 3 bi cat 20 phut)
export function henGio(promise, ms, giaTriKhiHet) {
  let h;
  return Promise.race([promise, new Promise((r) => { h = setTimeout(() => r(giaTriKhiHet), ms); })]).finally(() => clearTimeout(h));
}

export async function safeFetchText(url, opts = {}) {
  if (opts.render) return henGio(renderPage(url, opts), 60000, { ok: false, http: 'ERR', url, finalUrl: url, text: '', blocked: false, via: 'render', error: 'Qua 60 giay, bo trang nay' });
  const direct = await fetchDirectSafe(url, opts);
  if (direct.blocked_affiliate || direct.blocked_ssrf) return direct;
  const shouldTryRelay = Boolean(
    opts.allowCfRelay &&
    opts.relay?.url &&
    !direct.ok &&
    (direct.blocked || direct.http === 403 || direct.http === 429 || direct.http === 503 || direct.http === 526 || direct.http === 'ERR')
  );
  if (shouldTryRelay) {
    return fetchViaCfRelay(url, opts.relay, opts);
  }
  return direct;
}

function dedupeRawCandidates(rawList) {
  const map = new Map();
  for (const item of rawList) {
    const key = `${foldVi(item.title || '').slice(0, 120)}|${canonicalizeUrl(item.url) || ''}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, item);
    } else {
      map.set(key, {
        ...prev,
        text: (item.text?.length || 0) > (prev.text?.length || 0) ? item.text : prev.text,
        structuredEndDate: prev.structuredEndDate || item.structuredEndDate,
        publishedAt: prev.publishedAt || item.publishedAt,
        conditionHint: prev.conditionHint || item.conditionHint,
        locationHint: prev.locationHint || item.locationHint,
        codeHint: prev.codeHint || item.codeHint,
        brandHint: prev.brandHint || item.brandHint,
      });
    }
  }
  return [...map.values()];
}

function extractCandidatesFromDocument(text, pageUrl) {
  const feedItems = extractOffersFromFeed(text, pageUrl);
  if (feedItems.length > 0) return dedupeRawCandidates(feedItems);
  const combined = [
    ...extractOffersFromJsonLd(text, pageUrl),
    ...extractOffersFromEmbeddedJson(text, pageUrl),
    ...extractOffersFromHtml(text, pageUrl),
  ];
  return dedupeRawCandidates(combined);
}

const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export async function crawlSource(source, opts = {}) {
  const {
    fetchImpl = fetch,
    now = new Date(),
    observedAt = now.toISOString(),
    relay = null,
    defaults = {},
    delayMs = defaults.delay_ms ?? 500,
    timeoutMs = defaults.timeout_ms ?? 20000,
    tryBlockedDirect = false,
  } = opts;

  const t0 = Date.now();
  const dropped = {};
  const bump = (reason) => {
    dropped[reason] = (dropped[reason] || 0) + 1;
  };

  const report = {
    id: source.id,
    brand: source.brand,
    url: source.url,
    probe_status: source.probe_status || 'unknown',
    via: 'direct',
    http: null,
    blocked: false,
    pages_scanned: 0,
    detail_pages_scanned: 0,
    candidates: 0,
    kept: 0,
    ms: 0,
    error: null,
  };

  // 11/12 M5: nguon da xac minh khong co uu dai doc duoc -> doc thua (every_hours), khong tinh vao nguon ra 0
  if (source.every_hours > 1 && !tryBlockedDirect && new Date(now).getUTCHours() % source.every_hours !== 0) {
    report.via = 'skipped_low_freq';
    report.error = source.trang_thai_doc || 'doc thua';
    return { offers: [], report, dropped };
  }

  if (source.probe_status === 'blocked_github' && !relay?.url && !tryBlockedDirect) {
    report.via = 'skipped_no_relay';
    report.blocked = true;
    report.error = 'Nguồn bị chặn từ IP GitHub và chưa cấu hình Cloudflare Worker relay';
    return { offers: [], report, dropped };
  }

  const maxPages = source.max_pages ?? defaults.max_pages ?? 3;
  const maxDetailPages = source.max_detail_pages ?? defaults.max_detail_pages ?? 10;

  const firstRes = await safeFetchText(source.url, {
    fetchImpl,
    timeoutMs,
    relay,
    allowCfRelay: Boolean(source.allow_cf_relay), render: Boolean(source.render),
  });
  report.via = firstRes.via;
  report.http = firstRes.http;
  report.blocked = Boolean(firstRes.blocked);
  report.error = firstRes.error;

  const usableFirst =
    (firstRes.ok || (source.allow_404_body && firstRes.http === 404 && !firstRes.blocked && firstRes.text.length > 300)) &&
    !firstRes.blocked_affiliate;

  if (!usableFirst) {
    if (firstRes.blocked_affiliate) bump('blocked_affiliate_url');
    report.ms = Date.now() - t0;
    return { offers: [], report, dropped };
  }

  report.pages_scanned = 1;
  // 11/12 M5: FNB_DUMP_DIR -> luu HTML trang dau cua tung nguon (chay tren runner GitHub, khong dung IP nha) de sua bo doc
  if (process.env.FNB_DUMP_DIR) {
    try { await mkdir(process.env.FNB_DUMP_DIR, { recursive: true }); await writeFile(`${process.env.FNB_DUMP_DIR}/${source.id}.html`, firstRes.text); } catch {}
  }
  let allRaw = extractCandidatesFromDocument(firstRes.text, firstRes.finalUrl || source.url);

  // Quét thêm trang phân trang (nếu có)
  const nextUrls = extractNextPageUrls(firstRes.text, firstRes.finalUrl || source.url, maxPages);
  for (const nextUrl of nextUrls) {
    await sleep(delayMs);
    const pageRes = await safeFetchText(nextUrl, {
      fetchImpl,
      timeoutMs,
      relay,
      allowCfRelay: Boolean(source.allow_cf_relay), render: Boolean(source.render),
    });
    if (!pageRes.ok) continue;
    report.pages_scanned += 1;
    allRaw.push(...extractCandidatesFromDocument(pageRes.text, pageRes.finalUrl || nextUrl));
  }

  allRaw = dedupeRawCandidates(allRaw);
  // 11/12 M5: nguon khong co trang chi tiet cong khai cho tung uu dai -> link ve chinh trang danh sach (khong tu che URL)
  if (source.link_to_listing) for (const c of allRaw) c.url = firstRes.finalUrl || source.url;
  // 12/12 M5: dieu kien nam o mo ta ngay duoi tieu de / o tieu de muc tren trang (vd 'MUA 1 TANG 1 CUOI TUAN') -> chi ghi khi trang con chu do
  if (source.condition_from_text || source.dieu_kien_theo_trang) {
    const trangChu = stripHtml(firstRes.text);
    const them = (source.dieu_kien_theo_trang || []).filter((d) => new RegExp(d.khi, 'iu').test(trangChu)).map((d) => d.ghi);
    for (const c of allRaw) {
      const moTa = source.condition_from_text ? sanitizeUserText(String(c.text || '').replace(c.title || '', '')).slice(0, 200) : '';
      const dk = [...them, moTa].filter(Boolean).join(' ');
      if (dk) c.conditionHint = c.conditionHint ? `${c.conditionHint} ${dk}` : dk;
    }
  }
  report.candidates = allRaw.length;

  // Mở trang chi tiết cùng tên miền cho các mục thiếu mức giảm, hạn dùng hoặc điều kiện
  let baseOrigin = '';
  try {
    baseOrigin = new URL(firstRes.finalUrl || source.url).origin;
  } catch {
    baseOrigin = '';
  }
  const listingCanonical = canonicalizeUrl(firstRes.finalUrl || source.url);
  const visitedDetails = new Set();

  for (const cand of allRaw) {
    if (report.detail_pages_scanned >= maxDetailPages) break;
    if (Date.now() - t0 > (source.render ? 75000 : 120000)) break; // 12/12 M5: tran thoi gian moi nguon, job khong bi cat 15 phut
    const candUrl = canonicalizeUrl(cand.url, firstRes.finalUrl || source.url);
    if (!candUrl || candUrl === listingCanonical || visitedDetails.has(candUrl)) continue;
    let candOrigin = '';
    try {
      candOrigin = new URL(candUrl).origin;
    } catch {
      continue;
    }
    if (candOrigin !== baseOrigin) continue;

    const preview = `${cand.title || ''}. ${cand.text || ''}`;
    const hasDiscount = Boolean(parseDiscount(preview));
    const expPreview = parseExpiry(preview, { now, structuredEndDate: cand.structuredEndDate, publishedAt: cand.publishedAt });
    const hasExpiry = Boolean(expPreview.valid_until || expPreview.status === 'ongoing');
    const hasCondition = Boolean(extractCondition(preview, cand.conditionHint));
    if (hasDiscount && hasExpiry && hasCondition) continue;

    visitedDetails.add(candUrl);
    await sleep(delayMs);
    const detailRes = await safeFetchText(candUrl, {
      fetchImpl,
      timeoutMs,
      relay,
      allowCfRelay: Boolean(source.allow_cf_relay), render: Boolean(source.render),
    });
    if (!detailRes.ok) continue;
    report.detail_pages_scanned += 1;

    const detailMain = extractMainContent(detailRes.text);
    const detailLd = extractOffersFromJsonLd(detailRes.text, candUrl)[0];
    const detailEmbedded = extractOffersFromEmbeddedJson(detailRes.text, candUrl)[0];
    cand.text = `${cand.text || ''}. ${detailMain}`.slice(0, 12000);
    cand.structuredEndDate = cand.structuredEndDate || detailLd?.structuredEndDate || detailEmbedded?.structuredEndDate || null;
    cand.publishedAt = cand.publishedAt || detailLd?.publishedAt || detailEmbedded?.publishedAt || null;
    cand.conditionHint = cand.conditionHint || detailEmbedded?.conditionHint || null;
    cand.locationHint = cand.locationHint || detailLd?.locationHint || detailEmbedded?.locationHint || null;
    cand.codeHint = cand.codeHint || detailEmbedded?.codeHint || null;
  }

  const offers = [];
  for (const cand of allRaw) {
    const res = normalizeCandidateToOffer(cand, source, { now, observedAt });
    if (res.ok) {
      offers.push(res.offer);
    } else {
      bump(res.reason);
    }
  }

  report.kept = offers.length;
  report.dropped = { ...dropped };
  report.ms = Date.now() - t0;
  return { offers, report, dropped };
}

// --- Tái dùng PasGo từ job venue-promos ---
export async function loadPasgoVenuePromos(candidatePaths = [], { now = new Date(), observedAt = now.toISOString() } = {}) {
  const dropped = {};
  const bump = (reason) => {
    dropped[reason] = (dropped[reason] || 0) + 1;
  };
  const paths = [...new Set(candidatePaths.filter((p) => typeof p === 'string' && p.trim()))];

  for (const p of paths) {
    let rawText;
    try {
      rawText = await readFile(p, 'utf8');
    } catch {
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return {
        offers: [],
        dropped,
        meta: { loaded: false, path: p, raw_count: 0, kept_count: 0, error: 'JSON không hợp lệ' },
      };
    }

    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.offers)
        ? parsed.offers
        : Array.isArray(parsed?.promos)
          ? parsed.promos
          : Array.isArray(parsed?.items)
            ? parsed.items
            : Array.isArray(parsed?.venues)
              ? parsed.venues
              : Array.isArray(parsed?.data)
                ? parsed.data
                : [];

    const source = {
      id: 'pasgo_venue_promos',
      brand: 'PasGo Đà Nẵng',
      category: 'an_uong',
      scope: 'da_nang',
      url: 'https://pasgo.vn/',
    };

    const offers = [];
    for (const row of list) {
      if (!row || typeof row !== 'object') continue;
      const venueName = row.venue_name || row.restaurant_name || row.brand || row.name || '';
      const rawTitle = row.title || row.promo_title || row.deal_title || row.offer_title || (venueName && row.discount_text ? `${venueName} - ${row.discount_text}` : venueName);
      const rawBody = [row.discount_text, row.description, row.summary, row.promo_text, row.condition, row.terms]
        .filter((v) => typeof v === 'string' && v.trim())
        .join('. ');
      const locationHint = [row.city, row.province, row.region, row.district, row.location, row.address]
        .filter((v) => typeof v === 'string' && v.trim())
        .join(', ');
      const cand = {
        title: String(rawTitle || ''),
        text: rawBody,
        url: row.source_url || row.url || row.link || row.detail_url || 'https://pasgo.vn/',
        structuredEndDate: row.valid_until || row.end_date || row.expired_at || row.valid_to || null,
        publishedAt: row.observed_at || row.updated_at || null,
        conditionHint: typeof row.condition === 'string' ? row.condition : null,
        locationHint,
        codeHint: typeof row.promo_code === 'string' ? row.promo_code : null,
        brandHint: venueName ? `${venueName} (PasGo)` : 'PasGo Đà Nẵng',
      };
      const norm = normalizeCandidateToOffer(cand, source, { now, observedAt });
      if (norm.ok) offers.push(norm.offer);
      else bump(norm.reason);
    }

    return {
      offers,
      dropped,
      meta: { loaded: true, path: p, raw_count: list.length, kept_count: offers.length, error: null },
    };
  }

  return {
    offers: [],
    dropped,
    meta: { loaded: false, path: null, raw_count: 0, kept_count: 0, error: null },
  };
}

function offerRichness(o) {
  let score = 0;
  if (o.valid_until) score += 3;
  if (o.condition) score += 2;
  if (o.discount_percent != null || o.discount_amount_vnd != null) score += 2;
  if (o.promo_code) score += 1;
  if (o.location_scope === 'da_nang') score += 1;
  return score;
}

export function deduplicateAndSortOffers(offers) {
  const byKey = new Map();
  let duplicates = 0;
  for (const offer of offers) {
    const key = `${foldVi(offer.brand)}|${foldVi(offer.title).replace(/[^a-z0-9]+/g, ' ').trim()}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, offer);
    } else {
      duplicates += 1;
      if (offerRichness(offer) > offerRichness(prev)) {
        byKey.set(key, offer);
      }
    }
  }
  const catRank = (c) => {
    const idx = CATEGORY_ORDER.indexOf(c);
    return idx >= 0 ? idx : 99;
  };
  const deduped = [...byKey.values()].sort((a, b) => {
    const cd = catRank(a.category) - catRank(b.category);
    if (cd !== 0) return cd;
    if (a.location_scope !== b.location_scope) {
      return a.location_scope === 'da_nang' ? -1 : 1;
    }
    const va = a.valid_until || '9999-12-31';
    const vb = b.valid_until || '9999-12-31';
    if (va !== vb) return va.localeCompare(vb);
    const bd = a.brand.localeCompare(b.brand, 'vi');
    if (bd !== 0) return bd;
    return a.title.localeCompare(b.title, 'vi');
  });
  return { offers: deduped, duplicates };
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function runFnbOffersPipeline({
  config,
  fetchImpl = fetch,
  now = new Date(),
  relay = null,
  pasgoPaths = null,
  delayMs = null,
  concurrency = null,
  tryBlockedDirect = false,
} = {}) {
  const safeConfig = config && typeof config === 'object' ? config : {};
  const sources = Array.isArray(safeConfig.sources) ? safeConfig.sources : [];
  const defaults = safeConfig.defaults || {};
  const observedAt = (now instanceof Date ? now : new Date(now)).toISOString();

  const crawlResults = await mapWithConcurrency(
    sources,
    concurrency ?? defaults.concurrency ?? 4,
    async (src) => {
      try {
        return await henGio(crawlSource(src, {
          fetchImpl,
          now,
          observedAt,
          relay,
          defaults,
          delayMs: delayMs ?? defaults.delay_ms ?? 500,
          tryBlockedDirect,
        }), 180000, { offers: [], dropped: {}, report: { id: src?.id || 'unknown', brand: src?.brand || '', url: src?.url || '', via: src?.render ? 'render' : 'direct', http: 'ERR', blocked: false, kept: 0, candidates: 0, pages_scanned: 0, detail_pages_scanned: 0, error: 'Nguon qua 180 giay, bo luot nay' } });
      } catch (err) {
        return {
          offers: [],
          report: {
            id: src?.id || 'unknown',
            brand: src?.brand || '',
            url: src?.url || '',
            probe_status: src?.probe_status || 'unknown',
            via: 'direct',
            http: 'ERR',
            blocked: false,
            pages_scanned: 0,
            detail_pages_scanned: 0,
            candidates: 0,
            kept: 0,
            ms: 0,
            error: redactRelaySecret(err?.message || err, relay),
          },
          dropped: {},
        };
      }
    }
  );

  const allOffers = [];
  const sourcesReport = [];
  const droppedReasons = {};
  const mergeDropped = (d) => {
    for (const [k, v] of Object.entries(d || {})) {
      droppedReasons[k] = (droppedReasons[k] || 0) + v;
    }
  };

  for (const r of crawlResults) {
    allOffers.push(...r.offers);
    sourcesReport.push(r.report);
    mergeDropped(r.dropped);
  }

  const resolvedPasgoPaths = pasgoPaths ?? safeConfig.pasgo_reuse_candidates ?? [];
  const pasgoRes = await loadPasgoVenuePromos(resolvedPasgoPaths, { now, observedAt });
  allOffers.push(...pasgoRes.offers);
  mergeDropped(pasgoRes.dropped);

  const { offers, duplicates } = deduplicateAndSortOffers(allOffers);
  if (duplicates > 0) droppedReasons.duplicate = (droppedReasons.duplicate || 0) + duplicates;

  const byCategory = { phim: 0, buffet: 0, cafe: 0, an_uong: 0, giai_tri: 0 };
  const byLocationScope = { da_nang: 0, toan_quoc: 0 };
  for (const o of offers) {
    if (byCategory[o.category] !== undefined) byCategory[o.category] += 1;
    if (byLocationScope[o.location_scope] !== undefined) byLocationScope[o.location_scope] += 1;
  }

  const targetTotal = safeConfig.kpi?.target_total ?? 40;
  const targetPhim = safeConfig.kpi?.target_phim ?? 5;
  const targetBuffet = safeConfig.kpi?.target_buffet ?? 5;
  const targetCafe = safeConfig.kpi?.target_cafe ?? 10;
  const kpiMet =
    offers.length >= targetTotal &&
    byCategory.phim >= targetPhim &&
    byCategory.buffet >= targetBuffet &&
    byCategory.cafe >= targetCafe;

  const warnings = [];
  if (offers.length < targetTotal) {
    warnings.push(`Tổng số ưu đãi còn hạn hiện có ${offers.length}/${targetTotal}`);
  }
  if (byCategory.phim < targetPhim) {
    warnings.push(`Nhóm xem phim hiện có ${byCategory.phim}/${targetPhim}`);
  }
  if (byCategory.buffet < targetBuffet) {
    warnings.push(`Nhóm buffet hiện có ${byCategory.buffet}/${targetBuffet}`);
  }
  if (byCategory.cafe < targetCafe) {
    warnings.push(`Nhóm cafe hiện có ${byCategory.cafe}/${targetCafe}`);
  }
  if (!pasgoRes.meta.loaded) {
    warnings.push('Chưa tìm thấy tệp dữ liệu PasGo venue-promos để gộp');
  }

  const attempted = sourcesReport.filter((r) => r.via !== 'skipped_no_relay').length;
  const okSources = sourcesReport.filter((r) => !r.blocked && (r.http === 200 || (r.http === 404 && r.pages_scanned > 0))).length;
  const blockedSources = sourcesReport.filter((r) => r.blocked).length;
  const viaCfRelay = sourcesReport.filter((r) => r.via === 'cf_relay').length;

  return {
    schema_version: 1,
    generated_at: observedAt,
    timezone: safeConfig.timezone || 'Asia/Ho_Chi_Minh',
    region: safeConfig.region || 'Da Nang',
    kpi: {
      target_total: targetTotal,
      actual_total: offers.length,
      target_phim: targetPhim,
      actual_phim: byCategory.phim,
      target_buffet: targetBuffet,
      actual_buffet: byCategory.buffet,
      target_cafe: targetCafe,
      actual_cafe: byCategory.cafe,
      met: kpiMet,
    },
    counts: {
      total: offers.length,
      by_category: byCategory,
      by_location_scope: byLocationScope,
    },
    pasgo_reuse: pasgoRes.meta,
    sources_summary: {
      configured: sources.length,
      attempted,
      ok: okSources,
      blocked: blockedSources,
      failed: Math.max(0, attempted - okSources - blockedSources),
      via_cf_relay: viaCfRelay,
      dropped_reasons: droppedReasons,
    },
    sources_report: sourcesReport,
    warnings,
    offers,
  };
}

function parseCliArgs(argv) {
  const args = {
    config: 'config/fnb-sources-danang.json',
    out: 'state/out/fnb-offers-cloud.json',
    pasgo: process.env.PASGO_VENUE_PROMOS_PATH || '',
    now: null,
    delayMs: null,
    tryBlockedDirect: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--config' && argv[i + 1]) args.config = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--pasgo' && argv[i + 1]) args.pasgo = argv[++i];
    else if (a === '--now' && argv[i + 1]) args.now = new Date(argv[++i]);
    else if (a === '--delay-ms' && argv[i + 1]) args.delayMs = Number.parseInt(argv[++i], 10);
    else if (a === '--try-blocked-direct') args.tryBlockedDirect = true;
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = parseCliArgs(process.argv.slice(2));
  const config = JSON.parse(await readFile(cli.config, 'utf8'));
  // 11/12 M5: tham do diem doc moi cua nguon (API/JSON cong khai) tren runner, luu vao FNB_DUMP_DIR; khong doc tu IP nha
  if (process.env.FNB_DUMP_DIR) {
    try {
      const probe = JSON.parse(await readFile('config/fnb-probe.json', 'utf8'));
      await mkdir(process.env.FNB_DUMP_DIR, { recursive: true });
      let n = 0;
      const hostChan = new Set();
      for (const u of (probe.urls || []).slice(0, 30)) {
        n += 1;
        const host = new URL(u).host;
        if (hostChan.has(host)) continue;
        const r = await safeFetchText(u, { timeoutMs: 20000 });
        await writeFile(`${process.env.FNB_DUMP_DIR}/probe-${String(n).padStart(2, '0')}.txt`, `URL ${u}\nHTTP ${r.http} blocked=${Boolean(r.blocked)} via=${r.via}\n\n${r.text || r.error || ''}`);
        if (r.blocked || r.http === 403 || r.http === 429) hostChan.add(host); // chan thi dung host do, khong vuot
        await sleep(1500);
      }
    } catch (e) { console.log('FNB_PROBE bo qua: ' + String(e?.message || e).slice(0, 80)); }
  }
  const relay = process.env.CF_FETCH_RELAY_URL
    ? { url: process.env.CF_FETCH_RELAY_URL, token: process.env.CF_FETCH_RELAY_TOKEN || '' }
    : null;
  const pasgoPaths = cli.pasgo
    ? [cli.pasgo, ...(config.pasgo_reuse_candidates || [])]
    : (config.pasgo_reuse_candidates || []);

  const result = await runFnbOffersPipeline({
    config,
    now: cli.now || new Date(),
    relay,
    pasgoPaths,
    delayMs: cli.delayMs,
    tryBlockedDirect: cli.tryBlockedDirect,
  });
  await dongTrinhDuyet();

  await mkdir(dirname(cli.out), { recursive: true });
  await writeFile(cli.out, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

  console.log(
    'FNB_SUMMARY',
    JSON.stringify({
      total: result.counts.total,
      by_category: result.counts.by_category,
      kpi_met: result.kpi.met,
      pasgo_kept: result.pasgo_reuse.kept_count,
      sources_ok: result.sources_summary.ok,
      sources_blocked: result.sources_summary.blocked,
    })
  );
  for (const w of result.warnings) {
    console.warn(`::warning::${w}`);
  }
  // 11/12 M5 (TĐH, luật 3): nguồn giữ 0 ưu đãi là LỖI, kể cả khi đọc được (200). Ghi tên nguồn để workflow báo vào Issue và đỏ.
  const nguon0 = (result.sources_report || []).filter((r) => !r.kept && r.via !== 'skipped_low_freq').map((r) => `${r.brand || r.id} (${r.via}${r.http ? ' ' + r.http : ''}${r.blocked ? ' chan' : ''})`);
  if (nguon0.length) {
    console.log(`FNB_NGUON_0 ${nguon0.length}/${(result.sources_report || []).length}: ${nguon0.join('; ')}`);
    process.exitCode = 3;
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [
      '## Ưu đãi ăn uống, cafe, xem phim, buffet Đà Nẵng',
      '',
      `- Tổng ưu đãi còn hạn: **${result.counts.total}** (đích ${result.kpi.target_total})`,
      `- Xem phim: **${result.counts.by_category.phim}** (đích ${result.kpi.target_phim})`,
      `- Buffet: **${result.counts.by_category.buffet}** (đích ${result.kpi.target_buffet})`,
      `- Cafe: **${result.counts.by_category.cafe}** (đích ${result.kpi.target_cafe})`,
      `- Ăn uống khác: **${result.counts.by_category.an_uong}**, Giải trí: **${result.counts.by_category.giai_tri}**`,
      `- Nguồn hoạt động: ${result.sources_summary.ok}/${result.sources_summary.configured}, bị chặn: ${result.sources_summary.blocked}, qua Cloudflare relay: ${result.sources_summary.via_cf_relay}`,
      `- Tái dùng PasGo venue-promos: ${result.pasgo_reuse.loaded ? `đã gộp ${result.pasgo_reuse.kept_count} ưu đãi` : 'chưa có tệp'}`,
      '',
    ];
    await writeFile(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`, { flag: 'a' });
  }
}
