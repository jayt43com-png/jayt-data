// B8 Da Nang — Bo meo san ma co can cu theo loai (skill jayt-meo + jayt-giong).
// Moi meo bat buoc: >= 1 so that tu du lieu, hanh dong ro, <= 22 tu, giong JayT,
// go_path affiliate hop le (/go/...), han that (het han tu roi), khong them ke moi.

import { copyGate, lengthGate, toneGate, viGate } from './copy-gate.mjs';

export const MEO_SAN_MA_SCHEMA = 'jayt-meo-san-ma-v1';
export const MEO_CATEGORIES = Object.freeze(['ca-phe', 'do-an', 'sach', 'cong-nghe', 'thoi-trang']);
export const MEO_MIN_PER_CATEGORY = 3;
export const MEO_MAX_WORDS = 22;

const VN_OFFSET_MS = 7 * 3600 * 1000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;
const GO_PATH_RE = /^\/go\/[A-Za-z0-9_-]{3,160}$/;
const SNAPSHOT_GO_RE = /^\/go\/snapshot-[0-9a-f]{24}$/;
const ACTION_RE = /(?<![\p{L}\p{N}])(?:mở|chép|chọn|lấy|ghé|dùng|bớt|chốt|gom|áp|so|xem|nhập|quét|dán|mua|đi)(?![\p{L}\p{N}])/iu;

const COFFEE_CHAIN_RE =
  /highland|phúc\s*long|phuc\s*long|katinat|phê\s*la|phe\s*la|coffee\s*house|cộng\s*cà\s*phê|trung\s*nguyên|gong\s*cha|ding\s*tea|cà\s*phê|cafe|coffee|trà\s*sữa/iu;
const FOOD_CHAIN_RE =
  /jollibee|kfc|lotteria|gogi|manwah|kichi|dookki|domino|pizza|sushi|thai\s*market|buffet|lẩu|nướng|gà\s*rán|mì\s*cay|cơm|bánh\s*canh|shopeefood|grabfood|befood|nhà\s*hàng|quán\s*ăn/iu;
const BOOK_RE =
  /nhà\s*sách|nxb|sách|book|fahasa|kim\s*đồng|nhã\s*nam|hocmai|newshop|lao\s*động|alphabooks|mcbooks|thaihabooks|đinh\s*tị|truyện/iu;
const TECH_RE =
  /cellphones|iphone|ipad|macbook|apple|samsung|xiaomi|belkin|rockspace|ugreen|anker|baseus|smartwatch|laptop|tai\s*nghe|cáp\s*sạc|sạc\s*nhanh|loa\s*bluetooth|chuột|bàn\s*phím|camera|ssd|màn\s*hình|điện\s*thoại|công\s*nghệ|sky_tools|phụ\s*kiện\s*điện\s*thoại/iu;
const FASHION_RE =
  /pty\s*house|gosfly|lovito|mark\s*ryden|áo\s*dài|đồ\s*lót|thời\s*trang|giày|dép|balo|túi\s*xách|quần\s*áo|váy|đầm|coolmate|yody|routine|canifa|bitis|adidas|nike|shoes|nali|mian/iu;
const COSMETIC_EXCLUDE_RE =
  /pinkflash|son\s*môi|phấn\s*phủ|sữa\s*rửa\s*mặt|sữa\s*tắm|che\s*hình\s*xăm|che\s*sẹo|mỹ\s*phẩm|skincare|serum|kem\s*chống\s*nắng|bạch\s*phiến\s*pets/iu;
const WALLET_NOT_OFFER_RE = /(danh\s*sách|công\s*bố|thông\s*báo|trúng\s*thưởng|kết\s*quả)/iu;

const PLATFORM_LABELS = Object.freeze({
  shopee: 'Shopee',
  tiki: 'Tiki',
  lazada: 'Lazada',
  tiktokshop: 'TikTok Shop',
  cellphones: 'CellphoneS',
});

const WALLET_LABELS = Object.freeze({
  vnpay_qr: 'VNPAY-QR',
  'vnpay-qr': 'VNPAY-QR',
  vnpay: 'VNPAY-QR',
  momo: 'MoMo',
  zalopay: 'ZaloPay',
});

function safeNowMs(now) {
  return typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
}

function vnToday(now = Date.now()) {
  return new Date(safeNowMs(now) + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function foldText(value) {
  return String(value ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function countWords(text) {
  if (typeof text !== 'string') return 0;
  return text.trim().split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function formatVnd(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v) || v <= 0) return '';
  return `${v.toLocaleString('vi-VN')}đ`;
}

function formatExpiryDdMm(isoDate) {
  const m = ISO_DATE_RE.exec(String(isoDate || '').slice(0, 10));
  if (!m) return '';
  return `${m[3]}/${m[2]}`;
}

function validateCalendarDate(y, m, d) {
  if (y < 2024 || y >= 2037 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

export function parseExpiryInfo(raw, now = Date.now()) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const safeNow = safeNowMs(now);
  const todayVn = vnToday(safeNow);

  const dOnly = ISO_DATE_RE.exec(s);
  if (dOnly) {
    const [y, m, d] = [Number(dOnly[1]), Number(dOnly[2]), Number(dOnly[3])];
    if (!validateCalendarDate(y, m, d)) return null;
    const endMs = Date.parse(`${s}T23:59:59.999+07:00`);
    if (!Number.isFinite(endMs) || s < todayVn || endMs <= safeNow) return null;
    return { expires_at: s, dateVn: s, expiryMs: endMs, ddmm: `${dOnly[3]}/${dOnly[2]}` };
  }

  const ts = ISO_TS_RE.exec(s);
  if (ts) {
    const [y, m, d, hh, mm, ss] = [
      Number(ts[1]),
      Number(ts[2]),
      Number(ts[3]),
      Number(ts[4]),
      Number(ts[5]),
      ts[6] ? Number(ts[6]) : 0,
    ];
    if (!validateCalendarDate(y, m, d) || hh > 23 || mm > 59 || ss > 59) return null;
    const isoWithTz = ts[7] ? s : `${s}+07:00`;
    const expiryMs = Date.parse(isoWithTz);
    if (!Number.isFinite(expiryMs) || expiryMs <= safeNow) return null;
    const dateVn = new Date(expiryMs + VN_OFFSET_MS).toISOString().slice(0, 10);
    return { expires_at: s, dateVn, expiryMs, ddmm: formatExpiryDdMm(dateVn) };
  }

  return null;
}

export function isValidGoPath(goPath, allowedSnapshotRoutes = null) {
  if (typeof goPath !== 'string') return false;
  const trimmed = goPath.trim();
  if (!GO_PATH_RE.test(trimmed)) return false;
  if (allowedSnapshotRoutes instanceof Set && SNAPSHOT_GO_RE.test(trimmed)) {
    return allowedSnapshotRoutes.has(trimmed);
  }
  return true;
}

const KNOWN_BRAND_SHORT = Object.freeze([
  [/^jollibee\b/iu, 'Jollibee'],
  [/^kfc\b/iu, 'KFC'],
  [/^lotteria\b/iu, 'Lotteria'],
  [/^gogi\s*house\b/iu, 'GoGi House'],
  [/^manwah\b/iu, 'Manwah'],
  [/^kichi[\s-]*kichi\b/iu, 'Kichi-Kichi'],
  [/^dookki\b/iu, 'Dookki'],
  [/^highlands\b/iu, 'Highlands'],
  [/^katinat\b/iu, 'Katinat'],
  [/^phúc\s*long\b/iu, 'Phúc Long'],
  [/^phê\s*la\b/iu, 'Phê La'],
  [/^domino'?s\b/iu, "Domino's"],
  [/^sushi\s*world\b/iu, 'Sushi World'],
  [/^thai\s*market\b/iu, 'Thai Market'],
]);

const BANK_DISPLAY = Object.freeze({
  techcombank: 'Techcombank',
  pvcombank: 'PVcomBank',
  vib: 'VIB',
  vpbank: 'VPBank',
  hsbc: 'HSBC',
  sacombank: 'Sacombank',
  vietcombank: 'Vietcombank',
  bidv: 'BIDV',
  acb: 'ACB',
  'mb bank': 'MB Bank',
  mbbank: 'MB Bank',
  tpbank: 'TPBank',
  shinhan: 'Shinhan',
  ocb: 'OCB',
  kredivo: 'Kredivo',
  vnpay: 'VNPAY',
  momo: 'MoMo',
});

function cleanLabel(raw, maxWords = 4) {
  const rawStr = String(raw ?? '').trim();
  for (const [re, shortName] of KNOWN_BRAND_SHORT) {
    if (re.test(rawStr)) return shortName;
  }
  let s = rawStr
    .replace(/[\[\]()]/g, ' ')
    .replace(/_/g, ' ')
    .replace(/[!]+/g, ' ')
    .replace(/\b(?:official\s*store|official\s*shop|offical\s*shop|việt\s*nam|viet\s*nam|online|giá\s*sỉ|gian\s*hàng\s*chính\s*hãng|saigon\s*kafe|coffee\s*&\s*tea|coffee|restaurant)\b/giu, ' ')
    .replace(/\s*[—–-]\s*.*$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  const words = s.split(' ').filter(Boolean);
  return words.slice(0, maxWords).join(' ');
}

function extractShopNameFromTitle(title) {
  const m = /^\[([^\]]+)\]/.exec(String(title || '').trim());
  if (!m) return '';
  return cleanLabel(m[1], 4);
}

function formatVndRange(minVnd, maxVnd) {
  const lo = Math.round(Number(minVnd));
  const hi = Math.round(Number(maxVnd));
  if (!Number.isFinite(lo) || lo <= 0) return '';
  if (!Number.isFinite(hi) || hi <= lo) return formatVnd(lo);
  return `${lo.toLocaleString('vi-VN')}–${hi.toLocaleString('vi-VN')}đ`;
}

function parseNumUnit(numStr, unitStr) {
  let s = String(numStr || '');
  const u = String(unitStr || '').toLowerCase();
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  const v = Number(s);
  if (!Number.isFinite(v) || v <= 0) return null;
  if (u === 'triệu' || u === 'tr') return Math.round(v * 1000000);
  if (u === 'k' || u === 'nghìn' || u === 'ngàn') return Math.round(v * 1000);
  return Math.round(v);
}

function extractDiscountRange(raw) {
  const s = String(raw ?? '');
  // Khoang VND sau tu giam/bot/hoan: "giảm 20K–35K", "giảm 15.000đ - 25.000đ"
  const vndRangeRe =
    /(?:giảm|bớt|hoàn(?:\s+tiền)?)\s*(?:từ|đến|tới)?\s*(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|nghìn|ngàn|vnđ|vnd|đồng|đ)?\s*[-–—]\s*(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu;
  const vr = vndRangeRe.exec(s);
  if (vr) {
    const unit2 = vr[4];
    const unit1 = vr[2] || unit2;
    const min = parseNumUnit(vr[1], unit1);
    const max = parseNumUnit(vr[3], unit2);
    if (min && max && max > min) {
      return { kind: 'vnd_range', min, max, label: formatVndRange(min, max) };
    }
  }
  // Khoang % sau tu giam/bot: "giảm 15%–20%"
  const pctRangeRe = /(?:giảm|bớt)\s*(?:từ|đến|tới)?\s*(\d{1,2})\s*%?\s*[-–—]\s*(\d{1,2})\s*%/iu;
  const pr = pctRangeRe.exec(s);
  if (pr) {
    const lo = Number(pr[1]);
    const hi = Number(pr[2]);
    if (lo >= 1 && hi > lo && hi <= 95) {
      return { kind: 'pct_range', min: lo, max: hi, label: `${lo}%–${hi}%` };
    }
  }
  // So VND don sau tu giam/bot/hoan
  const vndSingleRe =
    /(?:giảm|bớt|hoàn(?:\s+tiền)?)\s*(?:đến|tới|ngay)?\s*(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(triệu|tr|k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu;
  const vs = vndSingleRe.exec(s);
  if (vs) {
    const val = parseNumUnit(vs[1], vs[2]);
    if (val && val >= 5000) return { kind: 'vnd', min: val, max: val, label: formatVnd(val) };
  }
  // % don sau tu giam/bot
  const pctSingleRe = /(?:giảm|bớt)\s*(?:đến|tới|ngay)?\s*(\d{1,2})\s*%/iu;
  const ps = pctSingleRe.exec(s);
  if (ps) {
    const val = Number(ps[1]);
    if (val >= 1 && val <= 95) return { kind: 'pct', min: val, max: val, label: `${val}%` };
  }
  return null;
}

function extractShortCondition(badge) {
  const s = String(badge ?? '');
  const groupTimeM = /đơn\s+nhóm\s+sáng\s*(?:&|và|,)\s*chiều/iu.exec(s);
  if (groupTimeM) return 'đơn nhóm sáng, chiều';
  const groupM = /đơn\s+nhóm\s+(sáng|trưa|chiều|tối)/iu.exec(s);
  if (groupM) return `đơn nhóm ${groupM[1].toLowerCase()}`;
  const minM = /đơn(?:\s+hàng)?\s+từ\s+(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu.exec(s);
  if (minM) {
    const v = parseNumUnit(minM[1], minM[2]);
    if (v && v >= 10000) return `đơn từ ${formatVnd(v)}`;
  }
  if (/trưa\s*t2\s*[-–—]\s*t6/iu.test(s)) return 'trưa T2–T6';
  if (/trưa\s+hssv/iu.test(s)) return 'trưa HSSV';
  if (/khung\s+chiều/iu.test(s)) return 'buổi chiều';
  if (/khung\s+sáng/iu.test(s)) return 'buổi sáng';
  if (/khung\s+trưa/iu.test(s)) return 'buổi trưa';
  if (/thứ\s*4/iu.test(s)) return 'Thứ 4';
  if (/tổng\s+hóa\s+đơn/iu.test(s)) return 'tổng hóa đơn';
  return '';
}

function isSyntheticTtlExpiry(expInfo, snapshotGeneratedAt) {
  if (!expInfo || !snapshotGeneratedAt) return false;
  const genMs = Date.parse(snapshotGeneratedAt);
  if (!Number.isFinite(genMs)) return false;
  const delta = expInfo.expiryMs - genMs;
  const h72 = 72 * 3600 * 1000;
  const h48 = 48 * 3600 * 1000;
  return Math.abs(delta - h72) <= 60000 || Math.abs(delta - h48) <= 60000;
}

function parseVndFromText(raw) {
  const s = String(raw ?? '');
  const m = /(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(triệu|tr|k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu.exec(s);
  if (!m) return null;
  let numStr = m[1];
  const unit = m[2].toLowerCase();
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(numStr)) numStr = numStr.replace(/[.,]/g, '');
  else numStr = numStr.replace(',', '.');
  const v = Number(numStr);
  if (!Number.isFinite(v) || v <= 0) return null;
  if (unit === 'triệu' || unit === 'tr') return Math.round(v * 1000000);
  if (unit === 'k' || unit === 'nghìn' || unit === 'ngàn') return Math.round(v * 1000);
  return Math.round(v);
}

function parseCouponNumbers(it) {
  const title = String(it?.title || '');
  const reason = String(it?.reason || '');
  const terms = String(it?.terms || '');
  const blob = `${title} ${reason} ${terms}`;

  let discountVnd = Number.isSafeInteger(it?.discount_vnd) && it.discount_vnd > 0 ? it.discount_vnd
    : Number.isSafeInteger(it?.discountVnd) && it.discountVnd > 0 ? it.discountVnd
    : Number.isSafeInteger(it?.max_discount) && it.max_discount > 0 ? it.max_discount
    : null;
  let discountPct = Number.isSafeInteger(it?.discount_pct) && it.discount_pct >= 1 && it.discount_pct <= 95 ? it.discount_pct
    : Number.isSafeInteger(it?.discountPct) && it.discountPct >= 1 && it.discountPct <= 95 ? it.discountPct
    : null;

  if (it?.kind === 'PERCENT' && Number.isSafeInteger(it?.value) && it.value >= 1 && it.value <= 95) {
    discountPct = discountPct ?? it.value;
  } else if (Number.isSafeInteger(it?.value) && it.value >= 1000) {
    discountVnd = discountVnd ?? it.value;
  }

  if (!discountVnd) {
    const offM = /(?:giảm|bớt|tối\s+đa)\s*(?:đến|lên\s+đến|tới)?\s*(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(triệu|tr|k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu.exec(blob);
    if (offM) discountVnd = parseVndFromText(`${offM[1]} ${offM[2]}`);
  }
  if (!discountPct) {
    const pctM = /(?:giảm|bớt)\s*(?:đến|tới)?\s*(\d{1,2})\s*%/iu.exec(blob);
    if (pctM) discountPct = Number(pctM[1]);
  }

  let minSpend = Number.isSafeInteger(it?.min_spend) && it.min_spend >= 0 ? it.min_spend
    : Number.isSafeInteger(it?.minSpend) && it.minSpend >= 0 ? it.minSpend
    : null;
  if (minSpend === null) {
    const minM = /(?:đơn(?:\s+hàng)?\s+(?:từ|tối\s+thiểu)|tối\s+thiểu)\s*(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(triệu|tr|k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu.exec(blob);
    if (minM) {
      const parsedMin = parseVndFromText(`${minM[1]} ${minM[2]}`);
      minSpend = parsedMin ?? 0;
    }
  }

  return { discountVnd, discountPct, minSpend };
}

export function validateMeoEntry(entry, { now = Date.now(), allowedSnapshotRoutes = null } = {}) {
  if (!entry || typeof entry !== 'object') return { ok: false, reason: 'invalid_entry' };
  if (!MEO_CATEGORIES.includes(entry.category)) return { ok: false, reason: 'invalid_category' };
  if (typeof entry.id !== 'string' || !entry.id.trim()) return { ok: false, reason: 'missing_id' };
  if (typeof entry.source_field !== 'string' || !entry.source_field.trim()) return { ok: false, reason: 'missing_source_field' };
  if (typeof entry.trigger !== 'string' || !entry.trigger.trim()) return { ok: false, reason: 'missing_trigger' };
  if (!entry.fields || typeof entry.fields !== 'object' || Object.keys(entry.fields).length === 0) {
    return { ok: false, reason: 'missing_fields' };
  }
  if (!isValidGoPath(entry.go_path, allowedSnapshotRoutes)) {
    return { ok: false, reason: 'invalid_go_path' };
  }
  const exp = parseExpiryInfo(entry.expires_at, now);
  if (!exp) return { ok: false, reason: 'expired_or_invalid_expiry' };

  const text = typeof entry.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim() : '';
  if (!text) return { ok: false, reason: 'empty_text' };
  if (!/\d/.test(text)) return { ok: false, reason: 'missing_number' };
  if (!ACTION_RE.test(text)) return { ok: false, reason: 'missing_action' };
  if (!viGate(text)) return { ok: false, reason: 'vi_gate_failed' };
  if (!copyGate(text)) return { ok: false, reason: 'copy_gate_failed' };
  if (!toneGate(text)) return { ok: false, reason: 'tone_gate_failed' };
  if (!lengthGate(text, 'tip') || countWords(text) > MEO_MAX_WORDS) {
    return { ok: false, reason: 'too_long' };
  }
  // Nguon khong co han that (chi co TTL tu dat de roi meo) KHONG duoc in 'den' hay ngay dd/mm gia trong chuoi.
  if (entry.has_real_expiry === false) {
    if (/(?<![\p{L}\p{N}])đến(?![\p{L}\p{N}])/iu.test(text) || /\b\d{1,2}\/\d{1,2}\b/.test(text)) {
      return { ok: false, reason: 'synthetic_expiry_in_text' };
    }
  }
  return { ok: true, exp };
}

function pickShelfItems(snapshot, shelfId) {
  const shelves = Array.isArray(snapshot?.shelves) ? snapshot.shelves : [];
  const found = shelves.find((s) => s && s.id === shelfId);
  return Array.isArray(found?.items) ? found.items : [];
}

function buildVenueRouteMap(snapshot, allowedSnapshotRoutes) {
  const map = [];
  const pools = [
    ...pickShelfItems(snapshot, 'danang-coffee'),
    ...pickShelfItems(snapshot, 'danang-places'),
    ...(Array.isArray(snapshot?.danangMenu) ? snapshot.danangMenu : []),
  ];
  for (const v of pools) {
    if (!v || typeof v !== 'object') continue;
    const name = String(v.name_vi || v.name || v.title || '').trim();
    const go = String(v.evoucher_go || v.goPath || '').trim();
    if (name && isValidGoPath(go, allowedSnapshotRoutes)) {
      map.push({ folded: foldText(name), goPath: go, name });
    }
  }
  return map;
}

function resolveVenueGoPath(promo, venueRoutes, allowedSnapshotRoutes) {
  const chainName = foldText(promo?.chain_name || '');
  const chainId = foldText(String(promo?.chain_id || '').replace(/-/g, ' '));
  const shortKeys = [chainId, chainName.split(' ').slice(0, 2).join(' ')].filter((k) => k.length >= 3);

  // Uu tien tuyen evoucher /go/snapshot-* da xac thuc tren ke Da Nang (tranh /go/brand-* 503 khi data cu)
  for (const vr of venueRoutes) {
    if (SNAPSHOT_GO_RE.test(vr.goPath) && shortKeys.some((k) => vr.folded.includes(k))) {
      return vr.goPath;
    }
  }
  const direct = String(promo?.go_path || promo?.goPath || '').trim();
  if (isValidGoPath(direct, allowedSnapshotRoutes)) return direct;
  for (const vr of venueRoutes) {
    if (shortKeys.some((k) => vr.folded.includes(k))) return vr.goPath;
  }
  return null;
}

function buildCoffeeTips({ snapshot, venuePromos, venueRoutes, allowedSnapshotRoutes, now }) {
  const out = [];
  const activeVps = Array.isArray(venuePromos) ? venuePromos : [];

  // 1. Tu venue-promos (Highlands, Phuc Long, Katinat, Phe La...)
  const drinkPromos = activeVps.filter((p) => {
    if (!p || typeof p !== 'object') return false;
    const hay = `${p.chain_id || ''} ${p.chain_name || ''} ${p.category || ''} ${p.title || ''}`;
    return p.category === 'drink' || COFFEE_CHAIN_RE.test(hay);
  });

  // Da dang chuoi truoc: moi chuoi lay 1 meo tot nhat, sau do lay them bac Highlands khac nhau
  const byChain = new Map();
  for (const p of drinkPromos) {
    const cid = p.chain_id || foldText(p.chain_name);
    if (!byChain.has(cid)) byChain.set(cid, []);
    byChain.get(cid).push(p);
  }
  const ordered = [];
  for (const list of byChain.values()) {
    // uu tien bogo/vnd lon/cashback
    list.sort((a, b) => {
      const sa = (a.promo_type === 'bogo' ? 1000000 : 0) + (Number(a.discount_vnd) || 0);
      const sb = (b.promo_type === 'bogo' ? 1000000 : 0) + (Number(b.discount_vnd) || 0);
      return sb - sa;
    });
    ordered.push(list[0]);
  }
  for (const list of byChain.values()) {
    for (const p of list.slice(1)) ordered.push(p);
  }

  const seenSignature = new Set();
  for (const p of ordered) {
    const exp = parseExpiryInfo(p.expires_at, now);
    if (!exp) continue;
    const goPath = resolveVenueGoPath(p, venueRoutes, allowedSnapshotRoutes);
    if (!goPath) continue;
    const chain = cleanLabel(p.chain_name, 2) || 'quán';
    const cond = `${p.title || ''} ${p.conditions || ''}`;
    const isMomo = /momo/iu.test(cond);
    const isVib = /\bvib\b/iu.test(cond);
    const isApplePay = /apple\s*pay/iu.test(cond);
    const isCashback = /hoàn(?:\s+tiền)?/iu.test(cond);

    let text = '';
    let trigger = '';
    let fields = { chain, expires_at: exp.expires_at };
    if (p.promo_type === 'bogo') {
      const label = p.promo_label || 'Mua 1 tặng 1';
      text = isMomo
        ? `${label} ${chain} qua MoMo đến ${exp.ddmm}; mở e-voucher trước khi gọi món.`
        : `${label} tại ${chain} đến ${exp.ddmm}; mở e-voucher lấy mã trước khi gọi.`;
      trigger = 'venue_promo.promo_type == "bogo" && expires_at >= today_vn && go_path != null';
      fields = { ...fields, promo_label: label };
    } else if (p.promo_type === 'vnd' && p.discount_vnd) {
      const vndTxt = formatVnd(p.discount_vnd);
      if (isCashback) {
        text = isApplePay
          ? `${chain} hoàn đến ${vndTxt} qua Apple Pay đến ${exp.ddmm}; mở e-voucher xem điều kiện.`
          : `${chain} hoàn đến ${vndTxt} đến ${exp.ddmm}; mở e-voucher xem điều kiện trước khi gọi.`;
      } else if (p.min_spend_vnd) {
        const minTxt = formatVnd(p.min_spend_vnd);
        text = isVib
          ? `${chain} đơn từ ${minTxt} bớt ${vndTxt} thẻ VIB đến ${exp.ddmm}; mở e-voucher trước.`
          : `Đơn ${chain} từ ${minTxt} bớt ${vndTxt} đến ${exp.ddmm}; mở e-voucher trước khi gọi.`;
      } else {
        text = `${chain} bớt ${vndTxt} đến ${exp.ddmm}; mở e-voucher trước khi thanh toán tại quầy.`;
      }
      trigger = 'venue_promo.discount_vnd > 0 && expires_at >= today_vn && go_path != null';
      fields = { ...fields, discount_vnd: p.discount_vnd, ...(p.min_spend_vnd ? { min_spend_vnd: p.min_spend_vnd } : {}) };
    } else if (p.promo_type === 'pct' && p.discount_pct) {
      const capTxt = p.discount_vnd ? `tối đa ${formatVnd(p.discount_vnd)} (${p.discount_pct}%)` : `${p.discount_pct}%`;
      text = `${chain} bớt ${capTxt} đến ${exp.ddmm}; mở e-voucher kiểm điều kiện thẻ.`;
      trigger = 'venue_promo.discount_pct > 0 && expires_at >= today_vn && go_path != null';
      fields = { ...fields, discount_pct: p.discount_pct, ...(p.discount_vnd ? { discount_vnd: p.discount_vnd } : {}) };
    } else {
      continue;
    }

    const sig = `${p.chain_id}|${p.promo_type}|${p.discount_vnd || p.discount_pct || p.promo_label}`;
    if (seenSignature.has(sig)) continue;
    seenSignature.add(sig);

    out.push({
      id: `meo:ca-phe:${p.id || sig}`.replace(/[^a-z0-9:_-]+/gi, '-').toLowerCase(),
      category: 'ca-phe',
      text,
      go_path: goPath,
      expires_at: exp.expires_at,
      has_real_expiry: true,
      source_kind: 'venue_promo',
      source_field: 'venuePromos[].promo_badge+expires_at+evoucher_go',
      fields,
      trigger,
      chain_id: p.chain_id,
      ...(p.discount_vnd ? { discount_vnd: p.discount_vnd } : {}),
      ...(p.min_spend_vnd ? { min_spend_vnd: p.min_spend_vnd } : {}),
    });
  }

  // 2. Bo sung tu ke danang-coffee co evoucher_go + so trong deal_badge.
  // Nguon evoucherDeals43 / danang-coffee co expiresAt = generatedAt + 72h (TTL ky thuat, KHONG phai han thật cua quan)
  // -> dung expires_at chi de tu roi meo, TUYET DOI KHONG in 'den dd/mm' va giu nguyen khoang muc bot + dieu kien ngan.
  const genAt = snapshot?.generatedAt || null;
  for (const it of pickShelfItems(snapshot, 'danang-coffee')) {
    const realExpStr = it?.venue_promo?.expires_at || null;
    const rawExp = realExpStr || it?.expiresAt || it?.expires_at;
    const exp = parseExpiryInfo(rawExp, now);
    const goPath = String(it?.evoucher_go || '').trim();
    const badge = String(it?.deal_badge || '').trim();
    if (!exp || !isValidGoPath(goPath, allowedSnapshotRoutes) || !badge) continue;
    const hasRealExpiry = Boolean(realExpStr) && !isSyntheticTtlExpiry(exp, genAt);
    const disc = extractDiscountRange(badge);
    if (!disc) continue;
    const name = cleanLabel(it.name_vi || it.title, 2);
    if (!name) continue;
    const sig = `shelf|${foldText(name)}`;
    if (seenSignature.has(sig) || out.some((x) => foldText(x.text).includes(foldText(name)))) continue;
    seenSignature.add(sig);

    const condShort = extractShortCondition(badge);
    const condPart = condShort ? ` ${condShort}` : '';
    const expPart = hasRealExpiry ? ` đến ${exp.ddmm}` : '';
    const text = `${name} bớt ${disc.label}${condPart}${expPart}; mở e-voucher trước khi ghé.`;

    out.push({
      id: `meo:ca-phe:shelf-${foldText(name).replace(/\s+/g, '-')}`,
      category: 'ca-phe',
      text,
      go_path: goPath,
      expires_at: exp.expires_at,
      has_real_expiry: hasRealExpiry,
      source_kind: 'danang_evoucher',
      source_field: 'shelves[danang-coffee].deal_badge+evoucher_go',
      fields: {
        venue: name,
        discount_label: disc.label,
        ...(condShort ? { condition: condShort } : {}),
        ...(hasRealExpiry ? { expires_at: exp.expires_at } : { ttl_expires_at: exp.expires_at }),
      },
      trigger: 'danang_coffee.evoucher_go != null && danang_coffee.deal_badge_has_discount && ttl > now',
      ...(disc.kind === 'vnd' || disc.kind === 'vnd_range' ? { discount_vnd: disc.min } : {}),
    });
  }

  return out;
}

function buildFoodTips({ snapshot, venuePromos, venueRoutes, allowedSnapshotRoutes, now }) {
  const out = [];
  const seen = new Set();

  // 1. Tu venue-promos cho chuoi do an (Domino's, Sushi World, Thai Market, ShopeeFood/GrabFood neu co go_path that)
  for (const p of Array.isArray(venuePromos) ? venuePromos : []) {
    if (!p || typeof p !== 'object') continue;
    const hay = `${p.chain_id || ''} ${p.chain_name || ''} ${p.category || ''} ${p.title || ''}`;
    if (p.category === 'drink' || (COFFEE_CHAIN_RE.test(hay) && !FOOD_CHAIN_RE.test(hay))) continue;
    const exp = parseExpiryInfo(p.expires_at, now);
    if (!exp) continue;
    const goPath = resolveVenueGoPath(p, venueRoutes, allowedSnapshotRoutes);
    if (!goPath) continue;
    const chain = cleanLabel(p.chain_name, 2) || 'quán ăn';
    let text = '';
    let fields = { chain, expires_at: exp.expires_at };
    if (p.promo_type === 'combo' && p.combo_price_vnd) {
      text = `${chain} Đà Nẵng có combo ${formatVnd(p.combo_price_vnd)} đến ${exp.ddmm}; mở xem điều kiện đặt.`;
      fields.combo_price_vnd = p.combo_price_vnd;
    } else if (p.promo_type === 'vnd' && p.discount_vnd) {
      text = p.min_spend_vnd
        ? `${chain} đơn từ ${formatVnd(p.min_spend_vnd)} bớt ${formatVnd(p.discount_vnd)} đến ${exp.ddmm}; mở lấy mã.`
        : `${chain} bớt ${formatVnd(p.discount_vnd)} đến ${exp.ddmm}; mở lấy ưu đãi trước khi đặt.`;
      fields.discount_vnd = p.discount_vnd;
    } else if (p.promo_type === 'pct' && p.discount_pct) {
      text = `${chain} Đà Nẵng bớt ${p.discount_pct}% thực đơn đến ${exp.ddmm}; mở xem điều kiện đặt bàn.`;
      fields.discount_pct = p.discount_pct;
    } else {
      continue;
    }
    const key = foldText(chain);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `meo:do-an:${p.id || key}`.replace(/[^a-z0-9:_-]+/gi, '-').toLowerCase(),
      category: 'do-an',
      text,
      go_path: goPath,
      expires_at: exp.expires_at,
      has_real_expiry: true,
      source_kind: 'venue_promo',
      source_field: 'venuePromos[].promo_badge+expires_at+go_path',
      fields,
      trigger: 'venue_promo.category != "drink" && expires_at >= today_vn && go_path != null',
      chain_id: p.chain_id,
      ...(p.combo_price_vnd ? { combo_price_vnd: p.combo_price_vnd } : {}),
      ...(p.discount_vnd ? { discount_vnd: p.discount_vnd } : {}),
    });
  }

  // 2. Tu ke danang-places co evoucher_go (/go/snapshot-*) + so that trong deal_badge.
  // Khong in 'den dd/mm' khi han chi la TTL 72h tu dat cua goi; giu nguyen khoang muc bot va dieu kien goc.
  const genAt = snapshot?.generatedAt || null;
  for (const it of pickShelfItems(snapshot, 'danang-places')) {
    const realExpStr = it?.venue_promo?.expires_at || null;
    const rawExp = realExpStr || it?.expiresAt || it?.expires_at;
    const exp = parseExpiryInfo(rawExp, now);
    const goPath = String(it?.evoucher_go || '').trim();
    const badge = String(it?.deal_badge || '').trim();
    if (!exp || !isValidGoPath(goPath, allowedSnapshotRoutes) || !badge) continue;
    const hasRealExpiry = Boolean(realExpStr) && !isSyntheticTtlExpiry(exp, genAt);
    const name = cleanLabel(it.name_vi || it.title, 2);
    if (!name) continue;
    const key = foldText(name);
    if (seen.has(key)) continue;

    const disc = extractDiscountRange(badge);
    const condShort = extractShortCondition(badge);
    const condPart = condShort ? ` ${condShort}` : '';
    const expPart = hasRealExpiry ? ` đến ${exp.ddmm}` : '';
    const isGoldenGate = /golden\s*gate/iu.test(badge);
    const evLabel = isGoldenGate ? 'e-voucher Golden Gate' : 'e-voucher';

    const comboM = /combo[^.;·]{0,28}?(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu.exec(badge);
    const comboAmt = comboM ? parseNumUnit(comboM[1], comboM[2]) : null;
    const buffetM = /buffet[^.;·]{0,28}?(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|nghìn|ngàn|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/iu.exec(badge);
    const buffetAmt = buffetM ? parseNumUnit(buffetM[1], buffetM[2]) : null;
    const group43 = /đi\s*4\s*tính\s*tiền\s*3/iu.test(badge);

    let text = '';
    let fields = {
      venue: name,
      ...(condShort ? { condition: condShort } : {}),
      ...(hasRealExpiry ? { expires_at: exp.expires_at } : { ttl_expires_at: exp.expires_at }),
    };
    let comboPriceVnd = null;
    let discountVnd = null;

    if (comboAmt && disc) {
      text = `${name} Đà Nẵng combo ${formatVnd(comboAmt)}, ${evLabel} bớt ${disc.label}${expPart}; mở lấy mã.`;
      fields.combo_price_vnd = comboAmt;
      fields.discount_label = disc.label;
      comboPriceVnd = comboAmt;
      if (disc.kind === 'vnd' || disc.kind === 'vnd_range') discountVnd = disc.min;
    } else if (comboAmt) {
      text = `${name} Đà Nẵng combo${condPart} ${formatVnd(comboAmt)}${expPart}; mở ${evLabel} trước khi ghé.`;
      fields.combo_price_vnd = comboAmt;
      comboPriceVnd = comboAmt;
    } else if (buffetAmt) {
      text = `${name} Đà Nẵng buffet${condPart} ${formatVnd(buffetAmt)}${expPart}; mở ${evLabel} bớt thêm.`;
      fields.buffet_price_vnd = buffetAmt;
      comboPriceVnd = buffetAmt;
    } else if (group43) {
      text = `${name} Đà Nẵng kèo đi 4 tính tiền 3${condPart}${expPart}; mở ${evLabel}.`;
      fields.group_deal = '4-tinh-3';
    } else if (disc) {
      text = `${name} Đà Nẵng ${evLabel} bớt ${disc.label}${condPart}${expPart}; mở lấy mã.`;
      fields.discount_label = disc.label;
      if (disc.kind === 'vnd' || disc.kind === 'vnd_range') discountVnd = disc.min;
    } else {
      continue;
    }
    seen.add(key);
    out.push({
      id: `meo:do-an:${key.replace(/\s+/g, '-')}`,
      category: 'do-an',
      text,
      go_path: goPath,
      expires_at: exp.expires_at,
      has_real_expiry: hasRealExpiry,
      source_kind: 'danang_evoucher',
      source_field: 'shelves[danang-places].deal_badge+evoucher_go',
      fields,
      trigger: 'danang_places.evoucher_go != null && danang_places.deal_badge_has_number && ttl > now',
      ...(comboPriceVnd ? { combo_price_vnd: comboPriceVnd } : {}),
      ...(discountVnd ? { discount_vnd: discountVnd } : {}),
    });
  }

  return out;
}

function buildCouponTipsForCategory({ snapshot, category, matchRe, excludeRe, allowedSnapshotRoutes, now }) {
  const out = [];
  const seenShop = new Set();
  const shelfIds =
    category === 'cong-nghe'
      ? ['vouchers-cellphones', 'vouchers-shopee', 'vouchers-tiki', 'vouchers-lazada']
      : category === 'sach'
        ? ['vouchers-tiki', 'vouchers-shopee', 'vouchers-lazada']
        : ['vouchers-shopee', 'vouchers-tiki', 'vouchers-tiktokshop', 'vouchers-lazada'];

  const candidates = [];
  for (const sid of shelfIds) {
    for (const it of pickShelfItems(snapshot, sid)) {
      if (!it || typeof it !== 'object') continue;
      const hay = `${it.title || ''} ${it.reason || ''} ${it.terms || ''} ${it.platform || ''}`;
      if (excludeRe && excludeRe.test(hay)) continue;
      if (sid !== 'vouchers-cellphones' && !matchRe.test(hay)) continue;
      if (sid === 'vouchers-cellphones' && category !== 'cong-nghe') continue;
      const exp = parseExpiryInfo(it.expiresAt || it.expires_at, now);
      if (!exp) continue;
      const goPath = String(it.goPath || it.go_path || it.source?.goPath || '').trim();
      if (!isValidGoPath(goPath, allowedSnapshotRoutes)) continue;
      const nums = parseCouponNumbers(it);
      if (!nums.discountVnd && !nums.discountPct) continue;
      candidates.push({ it, sid, exp, goPath, nums });
    }
  }

  // Sap xep uu tien ma giam nhieu, da dang san & shop
  candidates.sort((a, b) => (b.nums.discountVnd || 0) - (a.nums.discountVnd || 0));

  const genAt = snapshot?.generatedAt || null;
  for (const c of candidates) {
    const { it, sid, exp, goPath, nums } = c;
    const hasRealExpiry = !isSyntheticTtlExpiry(exp, genAt);
    const expPart = hasRealExpiry ? ` đến ${exp.ddmm}` : '';
    const platKey = String(it.platform || sid.replace('vouchers-', '')).toLowerCase();
    const plat = PLATFORM_LABELS[platKey] || it.platform || 'sàn';
    const shop = extractShopNameFromTitle(it.title);
    const code = typeof it.code === 'string' && it.code.trim() ? it.code.trim() : null;

    // Tranh lap cung 1 shop hoac cung muc giam/ngan hang tren CellphoneS
    const dedupeKey = sid === 'vouchers-cellphones'
      ? `cps|${nums.discountVnd}|${(it.title || '').slice(0, 32).toLowerCase()}`
      : `${platKey}|${foldText(shop || code || it.id)}`;
    if (seenShop.has(dedupeKey)) continue;

    let text = '';
    const fields = {
      platform: plat,
      ...(hasRealExpiry ? { expires_at: exp.expires_at } : { ttl_expires_at: exp.expires_at }),
      ...(code ? { code } : {}),
      ...(nums.discountVnd ? { discount_vnd: nums.discountVnd } : {}),
      ...(nums.discountPct ? { discount_pct: nums.discountPct } : {}),
      ...(nums.minSpend && nums.minSpend > 0 ? { min_spend_vnd: nums.minSpend } : {}),
    };

    if (sid === 'vouchers-cellphones') {
      const bankM = /(techcombank|pvcombank|vib|vpbank|hsbc|sacombank|vietcombank|bidv|acb|mb\s*bank|mbbank|tpbank|shinhan|ocb|kredivo|vnpay|momo)/iu.exec(it.title || '');
      const bankKey = bankM ? bankM[1].replace(/\s+/g, ' ').toLowerCase() : '';
      const bank = BANK_DISPLAY[bankKey] || 'thẻ ngân hàng';
      const vndTxt = formatVnd(nums.discountVnd);
      text = `CellphoneS bớt ${vndTxt} khi trả ${bank}${expPart}; mở xem mẫu máy áp dụng.`;
    } else if (code && nums.discountVnd) {
      const vndTxt = formatVnd(nums.discountVnd);
      const target = shop ? `${shop} ${plat}` : plat;
      text = nums.minSpend && nums.minSpend > 0
        ? `Chép mã ${code} ${target}: bớt ${vndTxt} đơn từ ${formatVnd(nums.minSpend)}${expPart}.`
        : `Chép mã ${code} ${target}: bớt ${vndTxt}${expPart}; xem điều kiện trên sàn.`;
    } else if (code && nums.discountPct) {
      const target = shop ? `${shop} ${plat}` : plat;
      text = nums.minSpend && nums.minSpend > 0
        ? `Chép mã ${code} ${target}: bớt ${nums.discountPct}% đơn từ ${formatVnd(nums.minSpend)}${expPart}.`
        : `Chép mã ${code} ${target}: bớt ${nums.discountPct}%${expPart}; mở áp khi chốt.`;
    } else {
      continue;
    }

    seenShop.add(dedupeKey);
    out.push({
      id: `meo:${category}:${it.id || dedupeKey}`.replace(/[^a-z0-9:_-]+/gi, '-').toLowerCase(),
      category,
      text,
      go_path: goPath,
      expires_at: exp.expires_at,
      has_real_expiry: hasRealExpiry,
      source_kind: 'coupon',
      source_field: `shelves[${sid}].${code ? 'code+' : ''}discount+expiresAt+goPath`,
      fields,
      trigger: `${sid}.expiresAt > now && goPath != null && (discount_vnd > 0 || discount_pct > 0)`,
      platform: plat,
      ...(code ? { code } : {}),
      ...(nums.discountVnd ? { discount_vnd: nums.discountVnd } : {}),
      ...(nums.minSpend && nums.minSpend > 0 ? { min_spend_vnd: nums.minSpend } : {}),
    });
  }

  return out;
}

function collectWalletRows(walletPromos, walletSources) {
  const rows = [];
  if (Array.isArray(walletPromos)) rows.push(...walletPromos);
  for (const src of Array.isArray(walletSources) ? walletSources : []) {
    const arr = Array.isArray(src?.items) ? src.items : Array.isArray(src?.offers) ? src.offers : [];
    rows.push(...arr);
  }
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const rawWallet = String(r.wallet || r.vi || '').toLowerCase().trim();
    const wallet = WALLET_LABELS[rawWallet] || (typeof r.wallet === 'string' ? r.wallet.trim() : '');
    const ten = String(r.ten || r.title || '').trim();
    const san = String(r.san || '').trim();
    const han = String(r.han || r.expires_at || '').trim();
    const vnd = Number(r.giam_vnd || r.toi_da || 0);
    if (!wallet || !ten || !han || !Number.isFinite(vnd) || vnd <= 0) continue;
    if (WALLET_NOT_OFFER_RE.test(ten)) continue;
    const k = `${wallet}|${foldText(san)}|${vnd}|${han}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      wallet,
      san,
      ten,
      han,
      giam_vnd: Math.round(vnd),
      toi_da: Number(r.toi_da) > 0 ? Math.round(Number(r.toi_da)) : Math.round(vnd),
      don_toi_thieu: Number(r.don_toi_thieu) > 0 ? Math.round(Number(r.don_toi_thieu)) : null,
      pham_vi: String(r.pham_vi || r.ngu_canh || '').trim(),
      dieu_kien: String(r.dieu_kien || '').trim(),
      go_path: typeof r.go_path === 'string' ? r.go_path.trim() : null,
    });
  }
  return out;
}

function buildWalletTipForCategory({ category, walletRows, fallbackGoPath, allowedSnapshotRoutes, now }) {
  const out = [];
  for (const w of walletRows) {
    const exp = parseExpiryInfo(w.han, now);
    if (!exp) continue;
    const hay = `${w.san} ${w.ten} ${w.pham_vi} ${w.dieu_kien}`;
    const isShopeeWallet = /shopee/iu.test(hay) && /san_tmdt|hoàn\s*tiền|mua\s*sắm/iu.test(hay);
    const isFoodWallet = /shopeefood|grabfood|befood|ăn\s*uống|đồ\s*ăn/iu.test(hay);
    const isCoffeeWallet = /highland|phúc\s*long|katinat|cà\s*phê|cafe/iu.test(hay);
    const isTechWallet = /fpt|điện\s*máy|cellphones|công\s*nghệ|google\s*play/iu.test(hay);

    let matched = false;
    let text = '';
    const amount = w.toi_da || w.giam_vnd;
    const amtTxt = formatVnd(amount);

    if (category === 'ca-phe' && isCoffeeWallet) {
      matched = true;
      text = `Thanh toán ${w.san} bằng ${w.wallet} bớt đến ${amtTxt} đến ${exp.ddmm}; mở xem điều kiện.`;
    } else if (category === 'do-an' && isFoodWallet) {
      matched = true;
      text = `Đặt món ${w.san} qua ${w.wallet} bớt đến ${amtTxt} đến ${exp.ddmm}; mở áp trước khi trả.`;
    } else if ((category === 'sach' || category === 'thoi-trang') && isShopeeWallet) {
      matched = true;
      const scopeLabel = category === 'sach' ? 'sách Shopee' : 'thời trang Shopee';
      text = `Mua ${scopeLabel} dán link ${w.wallet} hoàn đến ${amtTxt} đến ${exp.ddmm}; mở xem ưu đãi.`;
    } else if (category === 'cong-nghe' && (isShopeeWallet || isTechWallet)) {
      matched = true;
      text = isShopeeWallet
        ? `Mua phụ kiện Shopee dán link ${w.wallet} hoàn đến ${amtTxt} đến ${exp.ddmm}; mở xem ưu đãi.`
        : `Trả ${w.san} qua ${w.wallet} bớt đến ${amtTxt} đến ${exp.ddmm}; xem điều kiện áp dụng.`;
    }

    if (!matched) continue;
    const goPath = w.go_path && isValidGoPath(w.go_path, allowedSnapshotRoutes) ? w.go_path : fallbackGoPath;
    if (!isValidGoPath(goPath, allowedSnapshotRoutes)) continue;

    out.push({
      id: `meo:${category}:wallet-${foldText(w.wallet)}-${foldText(w.san).replace(/\s+/g, '-')}`,
      category,
      text,
      go_path: goPath,
      expires_at: exp.expires_at,
      has_real_expiry: true,
      source_kind: 'wallet_promo',
      source_field: 'walletPromos[].giam_vnd+han+wallet',
      fields: { wallet: w.wallet, san: w.san, discount_vnd: amount, expires_at: exp.expires_at },
      trigger: 'wallet_promo.han >= today_vn && wallet_promo.giam_vnd > 0 && go_path != null',
      wallet: w.wallet,
      discount_vnd: amount,
    });
  }
  return out;
}

function buildBookFallbackTips({ snapshot, allowedSnapshotRoutes, now }) {
  const out = [];
  for (const b of pickShelfItems(snapshot, 'books')) {
    if (!b || typeof b !== 'object') continue;
    const exp = parseExpiryInfo(b.expiresAt || b.expires_at, now);
    const goPath = String(b.goPath || b.go_path || '').trim();
    const price = Number(b.priceVnd);
    const bandMin = Number(b.category_price_band?.min);
    if (!exp || !isValidGoPath(goPath, allowedSnapshotRoutes) || !Number.isFinite(price) || price <= 0) continue;
    const title = cleanLabel(b.title_short || b.title, 4);
    if (!title) continue;
    const text = Number.isFinite(bandMin) && price <= bandMin
      ? `${title} đang ở mức ${formatVnd(price)} (thấp trong nhóm sách); mở xem ngay.`
      : `${title} trên Tiki giá ${formatVnd(price)}; mở so mã trước khi chốt.`;
    out.push({
      id: `meo:sach:book-${String(b.id || foldText(title)).replace(/[^a-z0-9_-]+/gi, '-')}`,
      category: 'sach',
      text,
      go_path: goPath,
      expires_at: exp.expires_at,
      has_real_expiry: false,
      source_kind: 'book_deal',
      source_field: 'shelves[books].priceVnd+goPath',
      fields: { title, price_vnd: price, ttl_expires_at: exp.expires_at },
      trigger: 'books.priceVnd > 0 && books.expiresAt > now && books.goPath != null',
      platform: 'Tiki',
    });
  }
  return out;
}

function selectValidUnique(rawList, { now, allowedSnapshotRoutes, limit }) {
  const kept = [];
  const seenText = new Set();
  for (const item of rawList) {
    if (kept.length >= limit) break;
    const check = validateMeoEntry(item, { now, allowedSnapshotRoutes });
    if (!check.ok) continue;
    const key = foldText(item.text);
    if (seenText.has(key)) continue;
    seenText.add(key);
    kept.push(item);
  }
  return kept;
}

export function buildMeoTheoLoai({
  snapshot = {},
  venuePromos = [],
  walletPromos = [],
  walletSources = [],
  allowedSnapshotRoutes = null,
  now = Date.now(),
  limitPerCategory = 4,
} = {}) {
  const safeNow = safeNowMs(now);
  const limit = Number.isSafeInteger(limitPerCategory) && limitPerCategory >= 1 ? limitPerCategory : 4;
  const venueRoutes = buildVenueRouteMap(snapshot, allowedSnapshotRoutes);
  const walletRows = collectWalletRows(walletPromos, walletSources);

  const caPheRaw = buildCoffeeTips({ snapshot, venuePromos, venueRoutes, allowedSnapshotRoutes, now: safeNow });
  const caPheWallet = buildWalletTipForCategory({
    category: 'ca-phe',
    walletRows,
    fallbackGoPath: caPheRaw[0]?.go_path || null,
    allowedSnapshotRoutes,
    now: safeNow,
  });

  const doAnRaw = buildFoodTips({ snapshot, venuePromos, venueRoutes, allowedSnapshotRoutes, now: safeNow });
  const doAnWallet = buildWalletTipForCategory({
    category: 'do-an',
    walletRows,
    fallbackGoPath: doAnRaw[0]?.go_path || null,
    allowedSnapshotRoutes,
    now: safeNow,
  });

  const sachCoupons = buildCouponTipsForCategory({
    snapshot,
    category: 'sach',
    matchRe: BOOK_RE,
    excludeRe: COSMETIC_EXCLUDE_RE,
    allowedSnapshotRoutes,
    now: safeNow,
  });
  const sachShopeeGo = sachCoupons.find((x) => x.platform === 'Shopee')?.go_path || sachCoupons[0]?.go_path || null;
  const sachWallet = buildWalletTipForCategory({
    category: 'sach',
    walletRows,
    fallbackGoPath: sachShopeeGo,
    allowedSnapshotRoutes,
    now: safeNow,
  });
  const sachFallback = sachCoupons.length + sachWallet.length < MEO_MIN_PER_CATEGORY
    ? buildBookFallbackTips({ snapshot, allowedSnapshotRoutes, now: safeNow })
    : [];

  const techCoupons = buildCouponTipsForCategory({
    snapshot,
    category: 'cong-nghe',
    matchRe: TECH_RE,
    excludeRe: COSMETIC_EXCLUDE_RE,
    allowedSnapshotRoutes,
    now: safeNow,
  });
  const techShopeeGo = techCoupons.find((x) => x.platform === 'Shopee')?.go_path || techCoupons[0]?.go_path || null;
  const techWallet = buildWalletTipForCategory({
    category: 'cong-nghe',
    walletRows,
    fallbackGoPath: techShopeeGo,
    allowedSnapshotRoutes,
    now: safeNow,
  });

  // Da dang san cho cong-nghe: uu tien 1-2 CellphoneS + 1 Shopee/Tiki + 1 vi
  const techMixed = [];
  const cpsList = techCoupons.filter((x) => x.platform === 'CellphoneS');
  const otherTech = techCoupons.filter((x) => x.platform !== 'CellphoneS');
  techMixed.push(...cpsList.slice(0, 2), ...otherTech.slice(0, 2), ...techWallet.slice(0, 1), ...cpsList.slice(2), ...otherTech.slice(2));

  const fashionCoupons = buildCouponTipsForCategory({
    snapshot,
    category: 'thoi-trang',
    matchRe: FASHION_RE,
    excludeRe: COSMETIC_EXCLUDE_RE,
    allowedSnapshotRoutes,
    now: safeNow,
  });
  const fashionShopeeGo = fashionCoupons.find((x) => x.platform === 'Shopee')?.go_path || fashionCoupons[0]?.go_path || null;
  const fashionWallet = buildWalletTipForCategory({
    category: 'thoi-trang',
    walletRows,
    fallbackGoPath: fashionShopeeGo,
    allowedSnapshotRoutes,
    now: safeNow,
  });

  return {
    'ca-phe': selectValidUnique([...caPheRaw, ...caPheWallet], { now: safeNow, allowedSnapshotRoutes, limit }),
    'do-an': selectValidUnique([...doAnRaw, ...doAnWallet], { now: safeNow, allowedSnapshotRoutes, limit }),
    sach: selectValidUnique([...sachCoupons, ...sachWallet, ...sachFallback], { now: safeNow, allowedSnapshotRoutes, limit }),
    'cong-nghe': selectValidUnique(techMixed, { now: safeNow, allowedSnapshotRoutes, limit }),
    'thoi-trang': selectValidUnique([...fashionCoupons, ...fashionWallet], { now: safeNow, allowedSnapshotRoutes, limit }),
  };
}

// 11/12 TĐH (/ma): mẹo có hạn phải tự ẩn ĐÚNG GIỜ ở phía khách -> mỗi mẹo kèm het_han_luc (cuối ngày giờ VN, ISO đầy đủ).
export function hetHanLuc(expiresAt) {
  const s = String(expiresAt || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T23:59:59.999+07:00`;
  return Number.isFinite(Date.parse(s)) ? new Date(Date.parse(s)).toISOString() : null;
}
// Lọc lại lúc phục vụ (Worker/giao diện/ghi kv): mẹo quá het_han_luc thì bỏ.
export function meoConHan(list, now = Date.now()) {
  return (Array.isArray(list) ? list : []).filter((m) => { const h = m?.het_han_luc || hetHanLuc(m?.expires_at || m?.ttl_expires_at); return !h || Date.parse(h) > now; });
}

export function attachMeoTheoLoai(snapshot, options = {}) {
  const meo_theo_loai = buildMeoTheoLoai({ ...options, snapshot });
  for (const cat of MEO_CATEGORIES) for (const m of meo_theo_loai[cat] || []) { const h = hetHanLuc(m?.expires_at || m?.ttl_expires_at); if (h) m.het_han_luc = h; }
  if (snapshot && typeof snapshot === 'object') {
    snapshot.meo_theo_loai = meo_theo_loai;
  }
  const counts = {};
  let total = 0;
  for (const cat of MEO_CATEGORIES) {
    counts[cat] = meo_theo_loai[cat].length;
    total += counts[cat];
  }
  return { meo_theo_loai, counts, total };
}
