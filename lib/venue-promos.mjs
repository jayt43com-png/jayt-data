// B8 Da Nang — Khuyen mai chuoi F&B va quan Da Nang (nguon cong khai, co han that, het han tu go).
// Khong bia uu dai, khong dung chu cam, khong them ke moi.
import {parseVenueOfferConditions} from './venue-offer-conditions.mjs';

export const VENUE_PROMOS_SCHEMA = 'jayt-venue-promos-v1';
export const ALLOWED_PROMO_TYPES = new Set(['bogo', 'free', 'pct', 'vnd', 'combo']);
export const MIN_ACTIVE_PROMOS = 10;
export const MIN_ACTIVE_CHAINS = 5;
export const MAX_HORIZON_DAYS = 540;

const VN_OFFSET_MS = 7 * 3600 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const BANNED_COPY_RE =
  /(?<![\p{L}\p{N}])(?:hoa\s*hồng|hoa\s*hong|tiếp\s+thị(?:\s+liên\s+kết)?|affiliate|đừng\s+bỏ\s+lỡ|cơ\s+hội\s+cuối|cực\s+hot|\bhot\b|sốc|siêu|khủng|chắc\s+chắn|đảm\s+bảo|100%)(?![\p{L}\p{N}])/giu;

const NON_PROMO_RE =
  /(kết\s+quả\s+trúng\s+thưởng|danh\s+sách\s+trúng|thông\s+báo\s+tuyển|tuyển\s+dụng|lịch\s+hoạt\s+động\s+tết|khai\s+trương.*(?:california|texas|hoa\s+kỳ|mỹ)|thiền\s+cà\s+phê|thể\s+lệ\s+cuộc\s+thi)/iu;

const UNANNOUNCED_EXPIRY_RE =
  /chưa\s+(?:công\s+bố|có|rõ|thông\s+báo)\s+(?:ngày\s+|thời\s+gian\s+)?kết\s+thúc/iu;

const EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F\u200D\uFFFC]/gu;

const HTML_ENTITIES = {
  nbsp: ' ',
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  ndash: '–',
  mdash: '—',
  hellip: '...',
  agrave: 'à',
  aacute: 'á',
  atilde: 'ã',
  egrave: 'è',
  eacute: 'é',
  ecirc: 'ê',
  igrave: 'ì',
  iacute: 'í',
  ograve: 'ò',
  oacute: 'ó',
  ocirc: 'ô',
  otilde: 'õ',
  ugrave: 'ù',
  uacute: 'ú',
  yacute: 'ý',
  Agrave: 'À',
  Aacute: 'Á',
  Egrave: 'È',
  Eacute: 'É',
  Oacute: 'Ó',
  Uacute: 'Ú',
  ldquo: '"',
  rdquo: '"',
  lsquo: "'",
  rsquo: "'",
};

export const PROMO_TYPE_LABELS = Object.freeze({
  bogo: 'Mua 1 tặng 1',
  free: 'Ưu đãi 0 đồng',
  pct: 'Giảm phần trăm',
  vnd: 'Giảm tiền trực tiếp',
  combo: 'Combo ưu đãi',
});

// Chi nhanh Da Nang da ghi nhan trong kho jayt-data (cafe_40_argon.json, landmark-photos.json, export-studio-bundle.mjs).
export const DA_NANG_CHAIN_BRANCHES = Object.freeze({
  gogi: {chain_id: 'gogi', chain_name: 'GoGi', category: 'restaurant', match: ['gogi', 'go gi'], branches: []},
  'kichi-kichi': {chain_id: 'kichi-kichi', chain_name: 'Kichi-Kichi', category: 'restaurant', match: ['kichi kichi'], branches: []},
  manwah: {chain_id: 'manwah', chain_name: 'Manwah', category: 'restaurant', match: ['manwah'], branches: []},
  'sumo-bbq': {chain_id: 'sumo-bbq', chain_name: 'Sumo BBQ', category: 'restaurant', match: ['sumo bbq', 'sumo yakiniku'], branches: []},
  highlands: {
    chain_id: 'highlands',
    chain_name: 'Highlands Coffee',
    category: 'drink',
    match: ['highlands coffee', 'highlands'],
    branches: [
      '74 Bạch Đằng, Hải Châu, Đà Nẵng',
      '239 Điện Biên Phủ, Thanh Khê, Đà Nẵng',
      '459 Tôn Đức Thắng, Liên Chiểu, Đà Nẵng',
    ],
  },
  'phuc-long': {
    chain_id: 'phuc-long',
    chain_name: 'Phúc Long Coffee & Tea',
    category: 'drink',
    match: ['phuc long', 'phúc long'],
    branches: [
      '59 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      'Tầng 1 Vincom Plaza, 910A Ngô Quyền, Sơn Trà, Đà Nẵng',
    ],
  },
  katinat: {
    chain_id: 'katinat',
    chain_name: 'Katinat',
    category: 'drink',
    match: ['katinat'],
    branches: [
      '32 Bạch Đằng, Hải Châu, Đà Nẵng',
      'Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
    ],
  },
  'phe-la': {
    chain_id: 'phe-la',
    chain_name: 'Phê La',
    category: 'drink',
    match: ['phe la', 'phê la'],
    branches: [
      '36-38 Bạch Đằng, Hải Châu, Đà Nẵng',
      'Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
    ],
  },
  'cong-ca-phe': {
    chain_id: 'cong-ca-phe',
    chain_name: 'Cộng Cà Phê',
    category: 'drink',
    match: ['cong ca phe', 'cộng cà phê'],
    branches: [
      '96-98 Bạch Đằng, Hải Châu, Đà Nẵng',
      '39-41 Nguyễn Thái Học, Hải Châu, Đà Nẵng',
    ],
  },
  'trung-nguyen': {
    chain_id: 'trung-nguyen',
    chain_name: 'Trung Nguyên E-Coffee',
    category: 'drink',
    match: ['trung nguyen', 'trung nguyên'],
    branches: ['Đà Nẵng (hệ thống Trung Nguyên E-Coffee)'],
  },
  'the-coffee-house': {
    chain_id: 'the-coffee-house',
    chain_name: 'The Coffee House',
    category: 'drink',
    match: ['the coffee house'],
    branches: [
      '80A Nguyễn Chí Thanh, Hải Châu, Đà Nẵng',
      'Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      'Điện Biên Phủ, Thanh Khê, Đà Nẵng',
    ],
  },
  kfc: {
    chain_id: 'kfc',
    chain_name: 'KFC',
    category: 'fast_food',
    match: ['kfc'],
    branches: [
      '148 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      'Tầng 4 Vincom Plaza, 910A Ngô Quyền, Sơn Trà, Đà Nẵng',
    ],
  },
  lotteria: {
    chain_id: 'lotteria',
    chain_name: 'Lotteria',
    category: 'fast_food',
    match: ['lotteria'],
    branches: [
      'Tầng 4 Vincom Plaza, 910A Ngô Quyền, Sơn Trà, Đà Nẵng',
      'Lotte Mart, 06 Nại Nam, Hải Châu, Đà Nẵng',
    ],
  },
  jollibee: {
    chain_id: 'jollibee',
    chain_name: 'Jollibee',
    category: 'fast_food',
    match: ['jollibee'],
    branches: [
      '495 Tôn Đức Thắng, Liên Chiểu, Đà Nẵng',
      'Lotte Mart, 06 Nại Nam, Hải Châu, Đà Nẵng',
    ],
  },
  'pizza-hut': {
    chain_id: 'pizza-hut',
    chain_name: 'Pizza Hut',
    category: 'fast_food',
    match: ['pizza hut'],
    branches: ['Đà Nẵng (hệ thống Pizza Hut)'],
  },
  dominos: {
    chain_id: 'dominos',
    chain_name: "Domino's Pizza",
    category: 'fast_food',
    match: ["domino's", 'dominos', 'domino'],
    branches: [
      'Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      'Ngô Quyền, Sơn Trà, Đà Nẵng',
    ],
  },
  'gong-cha': {
    chain_id: 'gong-cha',
    chain_name: 'Gong Cha',
    category: 'drink',
    match: ['gong cha'],
    branches: ['Nguyễn Văn Linh, Hải Châu, Đà Nẵng'],
  },
  'thai-market': {
    chain_id: 'thai-market',
    chain_name: 'Thai Market Đà Nẵng',
    category: 'restaurant',
    match: ['thai market'],
    branches: [
      '17 Yên Bái, Hải Châu, Đà Nẵng',
      '04 Trần Quốc Toản, Hải Châu, Đà Nẵng',
      '183 Nguyễn Văn Thoại, Sơn Trà, Đà Nẵng',
      '43 Bình Minh 5, Hải Châu, Đà Nẵng',
    ],
  },
  'sushi-world': {
    chain_id: 'sushi-world',
    chain_name: 'Sushi World Đà Nẵng',
    category: 'restaurant',
    match: ['sushi world'],
    branches: ['10 Phan Bội Châu, Hải Châu, Đà Nẵng'],
  },
});

export function vnToday(now = Date.now()) {
  const ms = typeof now === 'number' && Number.isFinite(now) ? now : Date.parse(now);
  return new Date((Number.isFinite(ms) ? ms : Date.now()) + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export function foldText(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function decodeHtml(s) {
  if (typeof s !== 'string' || !s) return '';
  return s
    .replace(/&#(\d+);/g, (_, n) => {
      const c = Number(n);
      return Number.isFinite(c) && c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const c = Number.parseInt(h, 16);
      return Number.isFinite(c) && c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => HTML_ENTITIES[name] ?? HTML_ENTITIES[name.toLowerCase()] ?? full);
}

export function stripHtml(html) {
  if (typeof html !== 'string' || !html) return '';
  return decodeHtml(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizePromoCopy(raw, maxLen = 160) {
  if (typeof raw !== 'string') return '';
  let text = decodeHtml(raw)
    .replace(EMOJI_RE, ' ')
    .replace(/!+/g, '.')
    .replace(BANNED_COPY_RE, ' ')
    .replace(/\bnhé\b|\bnha\b/giu, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/^[.,;:\s\-–—·|]+/, '')
    .replace(/\.\s*\./g, '.')
    .trim();
  if (text.length > maxLen) {
    text = text.slice(0, maxLen - 1).replace(/\s+\S*$/, '').trim() + '…';
  }
  return text;
}

function safeNowMs(now) {
  return typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
}

export function parseIsoDate(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  if (ISO_DATE_RE.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d) return s;
    return null;
  }
  // ISO timestamp -> validate calendar date first (block 2026-02-31 overflow);
  // timezone-less timestamps (e.g. WordPress local p.date) are already Vietnam wall-clock dates.
  const isoTs = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (isoTs) {
    const y = Number(isoTs[1]);
    const m = Number(isoTs[2]);
    const d = Number(isoTs[3]);
    const hh = Number(isoTs[4]);
    const mm = Number(isoTs[5]);
    const ss = isoTs[6] ? Number(isoTs[6]) : 0;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return null;
    if (hh > 23 || mm > 59 || ss > 59) return null;
    if (!isoTs[7]) {
      return `${isoTs[1]}-${isoTs[2]}-${isoTs[3]}`;
    }
    const ms = Date.parse(s);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
  }
  // DD/MM/YYYY or DD.MM.YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

export function diffDaysIso(a, b) {
  if (!ISO_DATE_RE.test(String(a || '')) || !ISO_DATE_RE.test(String(b || ''))) return null;
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function extractDateWindowFromText(text) {
  const s = String(text ?? '');
  if (!s) return { starts_at: null, expires_at: null };

  // Pattern 1: "từ DD/MM/YYYY đến (hết ngày) DD/MM/YYYY" or "DD/MM/YYYY - DD/MM/YYYY"
  const rangeFull =
    /(?:từ(?:\s+ngày)?\s+)?(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4})\s*(?:[-–—]|đến(?:\s+hết)?(?:\s+ngày)?|tới(?:\s+hết)?(?:\s+ngày)?)\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4})/iu.exec(s);
  if (rangeFull) {
    return {
      starts_at: parseIsoDate(rangeFull[1]),
      expires_at: parseIsoDate(rangeFull[2]),
    };
  }

  // Pattern 2: "DD/MM - DD/MM/YYYY"
  const rangeShort =
    /(?:từ(?:\s+ngày)?\s+)?(\d{1,2})[\/.-](\d{1,2})\s*(?:[-–—]|đến(?:\s+hết)?(?:\s+ngày)?|tới(?:\s+hết)?(?:\s+ngày)?)\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/iu.exec(s);
  if (rangeShort) {
    const endYear = Number(rangeShort[5]);
    const sm = Number(rangeShort[2]);
    const em = Number(rangeShort[4]);
    const startYear = sm > em ? endYear - 1 : endYear;
    return {
      starts_at: parseIsoDate(`${rangeShort[1]}/${rangeShort[2]}/${startYear}`),
      expires_at: parseIsoDate(`${rangeShort[3]}/${rangeShort[4]}/${endYear}`),
    };
  }

  // Pattern 3: explicit end date + separate start date
  const endM =
    /(?:đến\s+hết(?:\s+ngày)?|đến\s+ngày|tới\s+hết(?:\s+ngày)?|hết\s+hạn(?:\s+ngày)?|áp\s+dụng\s+hết|kết\s+thúc(?:\s+ngày)?)\s*:?\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4})/iu.exec(s);
  const startM =
    /(?:áp\s+dụng\s+từ(?:\s+ngày)?|mở\s+bán\s+từ(?:\s+ngày)?|bắt\s+đầu\s+từ(?:\s+ngày)?|từ\s+ngày)\s*:?\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4})/iu.exec(s);
  const monthM = /tháng\s+(\d{1,2})[\/.](\d{4})/iu.exec(s);

  let starts_at = startM ? parseIsoDate(startM[1]) : null;
  if (!starts_at && monthM) {
    starts_at = parseIsoDate(`01/${monthM[1]}/${monthM[2]}`);
  }
  const expires_at = endM ? parseIsoDate(endM[1]) : null;
  return { starts_at, expires_at };
}

export function parseVndAmount(numStr, unitStr = '') {
  const unit = String(unitStr || '').toLowerCase().trim();
  let raw = String(numStr || '').trim();
  if (!raw) return null;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) {
    raw = raw.replace(/[.,]/g, '');
  } else {
    raw = raw.replace(',', '.');
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (unit === 'k' || unit === 'nghìn' || unit === 'ngàn') return Math.round(n * 1000);
  if (unit === 'tr' || unit === 'triệu') return Math.round(n * 1000000);
  return Math.round(n);
}

export function extractPromoNumbers(text) {
  const s = String(text ?? '');
  let discount_vnd = null;
  let discount_pct = null;
  let combo_price_vnd = null;
  let per_person_vnd = null;
  let min_spend_vnd = null;

  const pctM = /(?:giảm|hoàn|ưu\s+đãi|−|-)\s*(?:đến|lên\s+đến|tới|ngay)?\s*(\d{1,2})\s*%/iu.exec(s);
  if (pctM) {
    const v = Number(pctM[1]);
    if (v >= 1 && v <= 95) discount_pct = v;
  }

  const vndM =
    /(?:giảm|hoàn(?:\s+tiền)?|tặng|−|tối\s+đa)\s*(?:đến|lên\s+đến|tới|ngay|trực\s+tiếp|tối\s+đa)?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|đ|đồng|vnđ|vnd)(?![\p{L}\p{N}])/iu.exec(s);
  if (vndM) {
    const v = parseVndAmount(vndM[1], vndM[2]);
    if (v && v >= 5000) discount_vnd = v;
  }

  const perPersonM =
    /(?:chỉ(?:\s+từ)?|giá(?:\s+chỉ)?|từ)\s*[^0-9]{0,20}(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|đ|đồng|vnđ|vnd)\s*(?:\/\s*(?:người|khách|pax)|mỗi\s+người)(?![\p{L}\p{N}])/iu.exec(s);
  if (perPersonM) {
    const v = parseVndAmount(perPersonM[1], perPersonM[2]);
    if (v && v >= 10000) per_person_vnd = v;
  }

  const comboRe =
    /(?:combo|đồng\s+giá|chỉ(?:\s+từ)?|giá\s+chỉ|deal\s+\d+\s+[\p{L}\s]{1,18})(?:[^.;,()]{0,24}?)\b(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|đ|đồng|vnđ|vnd)(?![\p{L}\p{N}])(\s*(?:\/\s*(?:người|khách|pax)|mỗi\s+người))?/giu;
  for (const cm of s.matchAll(comboRe)) {
    if (cm[3]) continue; // khong bat gia '/Nguoi' lam gia ca combo
    const v = parseVndAmount(cm[1], cm[2]);
    if (v && v >= 10000) {
      combo_price_vnd = v;
      break;
    }
  }

  const minM =
    /(?:đơn(?:\s+hàng)?|hóa\s+đơn|hoá\s+đơn|giao\s+dịch)\s*(?:từ|tối\s+thiểu|>=)\s*(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|đ|đồng|vnđ|vnd)(?![\p{L}\p{N}])/iu.exec(s);
  if (minM) {
    const v = parseVndAmount(minM[1], minM[2]);
    if (v && v >= 10000) min_spend_vnd = v;
  }

  return { discount_vnd, discount_pct, combo_price_vnd, per_person_vnd, min_spend_vnd };
}

export function classifyPromoType(title, conditions = '', explicitType = null) {
  if (explicitType && ALLOWED_PROMO_TYPES.has(explicitType)) return explicitType;
  const hay = `${title || ''} ${conditions || ''}`;
  if (/(?:mua\s*[12]\s*tặng\s*1|mua\s*2\s*tính\s*tiền\s*1|buy\s*1\s*get\s*1|\b1\s*\+\s*1\b|mua\s*1\s+[^.;]{1,65}\s+tặng\s*1|mua\s*2\s+[^.;]{1,65}\s+tặng\s*1)/iu.test(hay)) {
    return 'bogo';
  }
  if (/(?:(?<!\d)0\s*(?:đ|đồng|vnd|vnđ)(?![\p{L}\p{N}])|miễn\s+phí\s+(?:1\s+)?(?:ly|món|bánh|phần|topping)|tặng\s+miễn\s+phí|quán\s+0\s*đ)/iu.test(hay)) {
    return 'free';
  }
  if (/(?:\bcombo\b|đồng\s+giá|deal\s+đôi|set\s+ăn)/iu.test(title || '')) {
    return 'combo';
  }
  if (/(?:giảm|hoàn|−|-)\s*(?:đến|lên\s+đến|tới|ngay)?\s*\d{1,2}\s*%/iu.test(title || '')) {
    return 'pct';
  }
  if (/(?:giảm|hoàn(?:\s+tiền)?|−)\s*(?:đến|lên\s+đến|tới|ngay)?\s*\d+(?:[.,]\d{3})*\s*(?:k|đ|đồng|vnd|vnđ)/iu.test(title || '')) {
    return 'vnd';
  }
  if (/(?:giảm|hoàn|−|-)\s*\d{1,2}\s*%/iu.test(hay)) return 'pct';
  if (/(?:giảm|hoàn(?:\s+tiền)?)\s*(?:đến\s+)?\d+(?:[.,]\d{3})*\s*(?:k|đ|đồng|vnd|vnđ)/iu.test(hay)) return 'vnd';
  if (/(?:\bcombo\b|đồng\s+giá|ưu\s+đãi\s+đặc\s+biệt)/iu.test(hay)) return 'combo';
  return null;
}

export function resolveChainInfo(rawChainId, rawName = '') {
  if (rawChainId && DA_NANG_CHAIN_BRANCHES[rawChainId]) return DA_NANG_CHAIN_BRANCHES[rawChainId];
  const folded = foldText(`${rawChainId || ''} ${rawName || ''}`);
  for (const chain of Object.values(DA_NANG_CHAIN_BRANCHES)) {
    if (chain.match.some((kw) => folded.includes(foldText(kw)))) return chain;
  }
  return null;
}

function formatVndShort(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${n.toLocaleString('vi-VN')}đ`;
}

function formatExpiryShort(isoDate) {
  if (!ISO_DATE_RE.test(String(isoDate || ''))) return '';
  const [, m, d] = isoDate.split('-');
  return `${d}/${m}`;
}

function resolveBogoLabel(title, conditions = '') {
  const t = String(title || '');
  const hay = `${t} ${conditions || ''}`;
  const isBuy1 = /(?:mua\s*1\s*(?:[^.;]{0,65}\s+)?tặng\s*1|\b1\s*\+\s*1\b|buy\s*1\s*get\s*1)/iu.test(t);
  if (isBuy1) return 'Mua 1 tặng 1';
  if (/mua\s*2\s*(?:[^.;]{0,65}\s+)?tặng\s*1/iu.test(hay)) return 'Mua 2 tặng 1';
  if (/mua\s*2\s*tính\s*tiền\s*1/iu.test(hay)) return 'Mua 2 tính tiền 1';
  return 'Mua 1 tặng 1';
}

function isCashbackPromo(title, conditions = '') {
  const t = String(title || '');
  const hay = `${t} ${conditions || ''}`;
  return /hoàn(?:\s+tiền)?/iu.test(hay) && !/\bgiảm\s+(?:ngay\s+|đến\s+)?\d/iu.test(t);
}

// 06/12 TĐH (Chủ tịch: khách phải thấy lợi ích, và tin được): nhãn phải nói ai được hưởng / trả bằng gì. Trước: Katinat "Giảm 40.000đ đơn từ
// 120.000đ" không nói thẻ VIB, Highlands "Mua 1 tặng 1" không nói khách mới -> khách tới quán không được giảm. Tối đa MỘT điều kiện, ngân hàng trước ví.
const PROMO_BANKS = ['Vietcombank', 'VietinBank', 'Techcombank', 'TPBank', 'VPBank', 'MB Bank', 'MBBank', 'ACB', 'Sacombank', 'HSBC', 'Shinhan', 'BIDV', 'Agribank', 'OCB', 'SHB', 'HDBank', 'MSB', 'SeABank', 'VIB', 'UOB', 'Eximbank', 'LPBank', 'PVcomBank', 'Standard Chartered', 'Citibank', 'Nam A Bank', 'Bac A Bank', 'ABBANK', 'Kienlongbank', 'NCB', 'BVBank', 'VietBank', 'Saigonbank', 'VCB'];
const PROMO_BANK_NAME = { MBBank: 'MB Bank', VCB: 'Vietcombank' };
const PROMO_WALLETS = ['MoMo', 'ZaloPay', 'ShopeePay', 'VNPAY', 'Viettel Money', 'Apple Pay', 'Samsung Pay', 'Google Pay'];
const promoWordRe = (name) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${name.replace(/\s+/g, '\\s*')}(?=$|[^\\p{L}\\p{N}])`, 'iu');
const PROMO_BANK_RES = PROMO_BANKS.map((b) => [b, promoWordRe(b)]);
const PROMO_WALLET_RES = PROMO_WALLETS.map((w) => [w, promoWordRe(w)]);
// Ngân hàng/ví chỉ tính khi CÙNG CÂU có chữ trả tiền (câu "áp dụng song song với ưu đãi của VIB" không phải điều kiện);
// "thành viên" chỉ khi câu nói rõ dành/áp dụng cho thành viên (câu tích điểm "hạng thành viên" của Kichi-Kichi thì không).
const PROMO_PAY_RE =
  /(?<![\p{L}\p{N}])(?:thẻ|the\s+(?:tin\s+dung|ghi\s+no|ngan\s+hang)|thanh\s*to[aá]n|tr[aả]\s+(?:b[aằ]ng|qua)|chạm|quét|nh[aậ]p\s+m[aã]|m[oở]\s+t[aà]i\s+kho[aả]n|(?:apple|samsung|google)\s*pay)(?![\p{L}\p{N}])/iu;
const PROMO_SENTENCE_SPLIT_RE = /[;\n…]+|\.+(?=\s|$)/;
const PROMO_NEG_TAIL_RE =
  /(?:[,–—(]\s*(?:nh[uư]ng\s+)?|\s-\s*(?:nh[uư]ng\s+)?|(?<![\p{L}\p{N}])nh[uư]ng\s+)kh[oô]ng\s+(?:[dđ][uư][oợ]c\s+)?(?:[aá]p\s+d[uụ]ng|d[uù]ng|h[oỗ]\s*tr[oợ]|d[aà]nh\s+cho)[\s\S]*$/iu;
const PROMO_NEG_RE =
  /(?<![\p{L}\p{N}])kh[oô]ng\s+(?:[dđ][uư][oợ]c\s+)?(?:[aá]p\s+d[uụ]ng|d[uù]ng|h[oỗ]\s*tr[oợ]|d[aà]nh\s+cho)(?![\p{L}\p{N}])/iu;
const PROMO_MEMBER_RE = /(?:d[aà]nh\s+cho|[aá]p\s+d[uụ]ng\s+cho|ch[ỉi]\s+cho)\s+(?:(?:c[aá]c\s+)?kh[aá]ch(?:\s+h[aà]ng)?\s+(?:l[aà]\s+)?)?(?:th[aà]nh|h[oộ]i)\s+vi[eê]n/iu;
const PROMO_NEW_USER_RE = /kh[aá]ch\s+(?:h[aà]ng\s+)?m[oớ]i|ng[uư][oờ]i\s+d[uù]ng\s+m[oớ]i/iu;
const PROMO_BOTH_OLD_NEW_RE =
  /kh[aá]ch\s+(?:h[aà]ng\s+)?c[uũ]\s+(?:v[aà]|l[aẫ]n|ho[aặ]c|\/)\s+(?:kh[aá]ch\s+(?:h[aà]ng\s+)?)?m[oớ]i|kh[aá]ch\s+(?:h[aà]ng\s+)?m[oớ]i\s+(?:v[aà]|l[aẫ]n|ho[aặ]c|\/)\s+(?:kh[aá]ch\s+(?:h[aà]ng\s+)?)?c[uũ]/iu;
const PROMO_STUDENT_RE = /(?:^|[^\p{L}\p{N}])HSSV(?=$|[^\p{L}\p{N}])|h[oọ]c\s+sinh|sinh\s+vi[eê]n/iu;
export function promoWhoShort(title, conditions) {
  // câu loại trừ ("Không áp dụng cho thẻ X") không phải điều kiện hưởng; câu ghép giữ vế điều kiện trước dấu phẩy
  const ss = [title, conditions]
    .flatMap((part) => String(part ?? '').split(PROMO_SENTENCE_SPLIT_RE))
    .map((s) => s.replace(PROMO_NEG_TAIL_RE, '').trim())
    .filter((s) => s && !PROMO_NEG_RE.test(s));
  if (!ss.length) return '';
  const paySs = ss.filter((s) => PROMO_PAY_RE.test(s));
  const bank = PROMO_BANK_RES.find(([, re]) => paySs.some((s) => re.test(s)));
  if (bank) return `thẻ ${PROMO_BANK_NAME[bank[0]] || bank[0]}`;
  const wallet = PROMO_WALLET_RES.find(([, re]) => paySs.some((s) => re.test(s)));
  if (wallet) return `trả qua ${wallet[0]}`;
  const t = ss.join('. ');
  if (PROMO_NEW_USER_RE.test(t) && !PROMO_BOTH_OLD_NEW_RE.test(t)) return 'khách mới';
  if (PROMO_STUDENT_RE.test(t)) return 'học sinh, sinh viên';
  const rawTitle = String(title ?? '');
  if (PROMO_MEMBER_RE.test(t) || (!PROMO_NEG_RE.test(rawTitle) && /^\s*\[?\s*(?:member|th[aà]nh\s+vi[eê]n|h[oộ]i\s+vi[eê]n)/iu.test(rawTitle))) return 'thành viên';
  return '';
}

function promoBadgeHead(promo) {
  if (promo.badge_text) return promo.badge_text;
  if (promo.promo_type === 'bogo') return promo.promo_label || resolveBogoLabel(promo.title, promo.conditions);
  if (promo.promo_type === 'free') return 'Món 0đ';
  if (promo.promo_type === 'vnd' && promo.discount_vnd) {
    const minPart = promo.min_spend_vnd ? ` đơn từ ${formatVndShort(promo.min_spend_vnd)}` : '';
    const verb = isCashbackPromo(promo.title, promo.conditions) ? 'Hoàn đến' : 'Giảm';
    return `${verb} ${formatVndShort(promo.discount_vnd)}${minPart}`;
  }
  if (promo.promo_type === 'pct' && promo.discount_pct) {
    const vndPart = promo.discount_vnd ? `tối đa ${formatVndShort(promo.discount_vnd)} (${promo.discount_pct}%)` : `${promo.discount_pct}%`;
    return `Giảm ${vndPart}`;
  }
  if (promo.promo_type === 'combo') {
    if (promo.combo_price_vnd) return `Combo ${formatVndShort(promo.combo_price_vnd)}`;
    if (promo.per_person_vnd) return `Từ ${formatVndShort(promo.per_person_vnd)}/người`;
  }
  return PROMO_TYPE_LABELS[promo.promo_type] || 'Ưu đãi quán';
}

function badgeHasWho(head, who) {
  const h = String(head || '');
  if (!h || !who) return false;
  if (who.startsWith('thẻ ')) {
    const bank = who.replace(/^thẻ\s+/, '');
    if (promoWordRe(bank).test(h)) return true;
    return Object.entries(PROMO_BANK_NAME).some(([alias, canon]) => canon === bank && promoWordRe(alias).test(h));
  }
  if (who.startsWith('trả qua ')) return promoWordRe(who.replace(/^trả qua\s+/, '')).test(h);
  if (who === 'khách mới') return PROMO_NEW_USER_RE.test(h);
  if (who === 'học sinh, sinh viên') return PROMO_STUDENT_RE.test(h);
  if (who === 'thành viên') return /(?:^|[^\p{L}\p{N}])(?:member|th[aà]nh\s+vi[eê]n|h[oộ]i\s+vi[eê]n)(?=$|[^\p{L}\p{N}])/iu.test(h);
  return foldText(h).includes(foldText(who));
}

export function buildPromoBadge(promo) {
  if (!promo || typeof promo !== 'object') return 'Ưu đãi quán';
  const head = promoBadgeHead(promo);
  const who = promoWhoShort(promo.title, promo.conditions);
  const whoPart = who && !badgeHasWho(head, who) ? ` · ${who}` : '';
  if (promo.recheck_daily) {
    return `${head}${whoPart} · JayT xem lại mỗi ngày`;
  }
  const exp = formatExpiryShort(promo.expires_at);
  const suffix = exp ? ` · hạn ${exp}` : '';
  return `${head}${whoPart}${suffix}`;
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host.startsWith('[') || host.includes(':')) return true; // block IPv6 literals
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function isValidHttpsUrl(url) {
  if (typeof url !== 'string' || !/^https:\/\/[^\s<>"'\\]+$/i.test(url.trim())) return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:' || !parsed.hostname) return false;
    if (parsed.username || parsed.password) return false;
    if (isPrivateOrLocalHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

const GO_PATH_RE = /^\/go\/[A-Za-z0-9_-]+$/;

function cleanGoPath(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  return GO_PATH_RE.test(s) ? s : '';
}

function extractGoPath(promo) {
  return cleanGoPath(promo?.go_path) || cleanGoPath(promo?.goPath);
}

export function resolvePromoClaimLink(promo) {
  if (!promo || typeof promo !== 'object') {
    return {
      claim_url: null,
      claim_mode: 'in_store_only',
      claim_label: 'Xem tại quán',
      in_store_only: true,
    };
  }
  const goPath = extractGoPath(promo);
  if (goPath) {
    return {
      claim_url: goPath,
      claim_mode: 'jayt_go',
      claim_label: 'Lấy mã',
      in_store_only: false,
    };
  }
  const sourceUrl = typeof promo.source_url === 'string' ? promo.source_url.trim() : '';
  if (isValidHttpsUrl(sourceUrl)) {
    return {
      claim_url: sourceUrl,
      claim_mode: 'source_url',
      claim_label: 'Xem ưu đãi',
      in_store_only: false,
    };
  }
  return {
    claim_url: null,
    claim_mode: 'in_store_only',
    claim_label: 'Xem tại quán',
    in_store_only: true,
  };
}

export function preservePromoGoPaths(items, prevItems) {
  if (!Array.isArray(items)) return [];
  const goByUrl = new Map();
  for (const prev of Array.isArray(prevItems) ? prevItems : []) {
    const gp = extractGoPath(prev);
    const su = typeof prev?.source_url === 'string' ? prev.source_url.trim() : '';
    if (gp && isValidHttpsUrl(su)) goByUrl.set(su, gp);
  }
  if (!goByUrl.size) return items;
  return items.map((item) => {
    if (!item || typeof item !== 'object') return item;
    if (extractGoPath(item)) return item;
    const su = typeof item.source_url === 'string' ? item.source_url.trim() : '';
    const gp = goByUrl.get(su);
    if (!gp) return item;
    const next = { ...item, go_path: gp };
    return { ...next, ...resolvePromoClaimLink(next) };
  });
}

export function normalizePromo(raw, { now = Date.now(), todayVn } = {}) {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'invalid_record' };
  const safeNow = safeNowMs(now);
  const resolvedTodayVn = typeof todayVn === 'string' && ISO_DATE_RE.test(todayVn) ? todayVn : vnToday(safeNow);

  const rawTitle = String(raw.title ?? '').trim();
  const rawCond = String(raw.conditions ?? '').trim();
  if (NON_PROMO_RE.test(rawTitle)) return { ok: false, reason: 'non_promo_notice' };
  if (UNANNOUNCED_EXPIRY_RE.test(`${rawTitle} ${rawCond}`)) return { ok: false, reason: 'unannounced_expiry' };

  const sourceUrl = typeof raw.source_url === 'string' ? raw.source_url.trim() : '';
  if (!isValidHttpsUrl(sourceUrl)) return { ok: false, reason: 'missing_source_url' };

  const startsAt = parseIsoDate(raw.starts_at);
  const expiresAt = parseIsoDate(raw.expires_at);
  if (!expiresAt) return { ok: false, reason: 'missing_expiry' };
  if (!startsAt) return { ok: false, reason: 'missing_start_date' };
  if (expiresAt < startsAt) return { ok: false, reason: 'invalid_date_range' };
  if (expiresAt < resolvedTodayVn) return { ok: false, reason: 'expired' };
  if (startsAt > resolvedTodayVn) return { ok: false, reason: 'not_started_yet' };
  const horizon = diffDaysIso(resolvedTodayVn, expiresAt);
  if (horizon !== null && horizon > MAX_HORIZON_DAYS) return { ok: false, reason: 'expiry_too_far' };

  const title = sanitizePromoCopy(rawTitle, 110);
  const conditions = sanitizePromoCopy(rawCond, /^(gogi|kichi-kichi|manwah|sumo-bbq)$/.test(raw.chain_id) ? 2000 : 220);
  if (title.length < 6) return { ok: false, reason: 'missing_title' };
  if (conditions.length < 8) return { ok: false, reason: 'missing_conditions' };

  const promoType = classifyPromoType(title, conditions, raw.promo_type);
  if (!promoType || !ALLOWED_PROMO_TYPES.has(promoType)) return { ok: false, reason: 'unknown_promo_type' };

  const chain = resolveChainInfo(raw.chain_id, `${raw.chain_name || ''} ${title}`);
  const chainId = chain?.chain_id || foldText(raw.chain_id || raw.chain_name || '').replace(/\s+/g, '-');
  const chainName = sanitizePromoCopy(chain?.chain_name || raw.chain_name || '', 60);
  if (!chainId || !chainName) return { ok: false, reason: 'missing_chain' };

  const parsedNums = extractPromoNumbers(`${title} ${conditions}`);
  const discountVnd = raw.discount_vnd === null
    ? null
    : (Number.isSafeInteger(raw.discount_vnd) && raw.discount_vnd > 0 ? raw.discount_vnd : parsedNums.discount_vnd);
  const discountPct = Number.isSafeInteger(raw.discount_pct) && raw.discount_pct >= 1 && raw.discount_pct <= 95 ? raw.discount_pct : parsedNums.discount_pct;
  const comboPriceVnd = Number.isSafeInteger(raw.combo_price_vnd) && raw.combo_price_vnd > 0 ? raw.combo_price_vnd : parsedNums.combo_price_vnd;
  const perPersonVnd = Number.isSafeInteger(raw.per_person_vnd) && raw.per_person_vnd > 0 ? raw.per_person_vnd : parsedNums.per_person_vnd;
  const minSpendVnd = Number.isSafeInteger(raw.min_spend_vnd) && raw.min_spend_vnd > 0 ? raw.min_spend_vnd : parsedNums.min_spend_vnd;

  const rawBranches = Array.isArray(raw.da_nang_branches) && raw.da_nang_branches.length
    ? raw.da_nang_branches
    : (chain?.branches ?? []);
  const daNangBranches = [...new Set(rawBranches.map((b) => sanitizePromoCopy(String(b), 120)).filter(Boolean))];

  const rawExcluded = Array.isArray(raw.da_nang_excluded) ? raw.da_nang_excluded : [];
  const daNangExcluded = [...new Set(rawExcluded.map((b) => sanitizePromoCopy(String(b), 120)).filter(Boolean))];

  const observedMs = Date.parse(raw.observed_at || '');
  const observedAt = Number.isFinite(observedMs) && observedMs <= safeNow + 60000
    ? new Date(observedMs).toISOString()
    : new Date(safeNow).toISOString();

  let sourceHost = '';
  try {
    sourceHost = new URL(sourceUrl).hostname.replace(/^www\./, '');
  } catch {
    sourceHost = 'unknown';
  }
  const source = sanitizePromoCopy(raw.source || sourceHost, 60) || sourceHost;

  const slugTitle = foldText(title).split(' ').slice(0, 7).join('-');
  const id = String(raw.id || `vp:${chainId}:${promoType}:${slugTitle}:${expiresAt}`)
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '-')
    .slice(0, 96);

  const promoLabel = promoType === 'bogo' ? resolveBogoLabel(title, conditions) : PROMO_TYPE_LABELS[promoType];

  const item = {
    id,
    chain_id: chainId,
    chain_name: chainName,
    category: chain?.category || raw.category || 'restaurant',
    title,
    promo_type: promoType,
    promo_label: promoLabel,
    promo_badge: '',
    ...(discountVnd ? { discount_vnd: discountVnd } : {}),
    ...(discountPct ? { discount_pct: discountPct } : {}),
    ...(comboPriceVnd ? { combo_price_vnd: comboPriceVnd } : {}),
    ...(perPersonVnd ? { per_person_vnd: perPersonVnd } : {}),
    ...(minSpendVnd ? { min_spend_vnd: minSpendVnd } : {}),
    conditions,
    offer_conditions: parseVenueOfferConditions({...raw, title, conditions, expires_at: expiresAt}, {now: safeNow}),
    da_nang_branches: daNangBranches,
    ...(daNangExcluded.length ? { da_nang_excluded: daNangExcluded } : {}),
    starts_at: startsAt,
    expires_at: expiresAt,
    source,
    source_url: sourceUrl,
    ...(extractGoPath(raw) ? { go_path: extractGoPath(raw) } : {}),
    observed_at: observedAt,
    official_source: raw.official_source === true,
    ...(raw.recheck_daily === true ? { recheck_daily: true } : {}),
    ...(raw.official_source === true && raw.badge_text ? { badge_text: sanitizePromoCopy(String(raw.badge_text), 48) } : {}),
  };
  Object.assign(item, resolvePromoClaimLink(item));
  item.promo_badge = buildPromoBadge(item);
  return { ok: true, item };
}

export function promoDedupeKey(item) {
  const titleKey = foldText(item.title)
    .replace(new RegExp(`^${foldText(item.chain_name)}\\s*`, 'i'), '')
    .replace(/\b(chuong trinh|uu dai|khuyen mai|tai|cua|cho|voi|khi|tu|den)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 56);
  return `${item.chain_id}|${item.promo_type}|${titleKey}|${item.expires_at}`;
}

export function collectVenuePromos(rawItems, { now = Date.now(), sourceReports = [] } = {}) {
  const safeNow = safeNowMs(now);
  const todayVn = vnToday(safeNow);
  const dropped = {};
  const incDrop = (reason) => {
    dropped[reason] = (dropped[reason] || 0) + 1;
  };

  const deduped = new Map();
  const seenUrls = new Set();

  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    const res = normalizePromo(raw, { now: safeNow, todayVn });
    if (!res.ok) {
      incDrop(res.reason);
      continue;
    }
    const item = res.item;
    const urlTitleKey = `${item.source_url}|${foldText(item.title)}`;
    if (seenUrls.has(urlTitleKey)) {
      incDrop('duplicate');
      continue;
    }
    seenUrls.add(urlTitleKey);

    const key = promoDedupeKey(item);
    const prev = deduped.get(key);
    if (prev) {
      incDrop('duplicate');
      // Prefer official brand domain over aggregator; tie-break by richer conditions/branches.
      const prevScore = (prev.official_source ? 10 : 0) + prev.da_nang_branches.length + (prev.conditions.length > 60 ? 2 : 0);
      const nextScore = (item.official_source ? 10 : 0) + item.da_nang_branches.length + (item.conditions.length > 60 ? 2 : 0);
      if (nextScore > prevScore) deduped.set(key, item);
      continue;
    }
    deduped.set(key, item);
  }

  const typePriority = { free: 0, bogo: 1, vnd: 2, pct: 3, combo: 4 };
  const items = [...deduped.values()].sort(
    (a, b) =>
      (typePriority[a.promo_type] ?? 9) - (typePriority[b.promo_type] ?? 9) ||
      a.expires_at.localeCompare(b.expires_at) ||
      a.chain_id.localeCompare(b.chain_id) ||
      a.id.localeCompare(b.id)
  );

  const chains = [...new Set(items.map((x) => x.chain_id))].sort();
  const byType = { bogo: 0, free: 0, pct: 0, vnd: 0, combo: 0 };
  for (const it of items) byType[it.promo_type] = (byType[it.promo_type] || 0) + 1;
  const conditionComplete = items.filter((it) => it.offer_conditions?.condition_coverage_pct === 100).length;

  let status = 'READY';
  let reason = null;
  if (items.length === 0) {
    status = 'ERROR';
    reason = 'ZERO_ACTIVE_PROMOS';
  } else if (items.length < MIN_ACTIVE_PROMOS || chains.length < MIN_ACTIVE_CHAINS) {
    status = 'HELD';
    reason = items.length < MIN_ACTIVE_PROMOS ? 'BELOW_MIN_PROMOS' : 'BELOW_MIN_CHAINS';
  }

  return {
    schema: VENUE_PROMOS_SCHEMA,
    generated_at: new Date(now).toISOString(),
    as_of_vn: todayVn,
    status,
    ...(reason ? { reason } : {}),
    summary: {
      active_count: items.length,
      chain_count: chains.length,
      chains,
      by_type: byType,
      conditions_complete_count: conditionComplete,
      conditions_complete_pct: items.length ? Math.round(conditionComplete / items.length * 100) : 0,
      dropped,
    },
    sources: sourceReports,
    items,
  };
}

// --- Public source parsers (pure functions, offline-testable) ---

export function parse2lyOffers(html, { pageUrl, chainId = null, defaultStartsAt = null, now = Date.now() } = {}) {
  if (typeof html !== 'string' || !html) return [];
  const observedAt = new Date(now).toISOString();
  const out = [];
  const ldMatches = [...html.matchAll(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldMatches) {
    let parsed;
    try {
      parsed = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const list = parsed?.['@type'] === 'ItemList' && Array.isArray(parsed.itemListElement) ? parsed.itemListElement : [];
    for (const entry of list) {
      const offer = entry?.item || entry;
      if (!offer || offer['@type'] !== 'Offer') continue;
      const rawName = String(offer.name || '').trim();
      const rawDesc = String(offer.description || '').trim();
      const offerUrl = isValidHttpsUrl(offer.url) ? offer.url.trim() : pageUrl;
      const expiresAt = parseIsoDate(offer.validThrough);
      const fromDesc = extractDateWindowFromText(rawDesc);
      const startsAt = parseIsoDate(offer.validFrom) || fromDesc.starts_at || parseIsoDate(defaultStartsAt);

      // Extract excluded Da Nang stores if mentioned in description
      const daNangExcluded = [];
      const dnMatch = /([^.;()]{3,80}\(Đà Nẵng\))/iu.exec(rawDesc);
      if (dnMatch) {
        const trimmed = dnMatch[1].replace(/^.*?:\s*/, '').replace(/^.*?\),\s*/, '').trim();
        if (trimmed) daNangExcluded.push(trimmed);
      }
      if (/Bà Nà Hills/i.test(rawDesc)) daNangExcluded.push('Bà Nà Hills (Đà Nẵng)');

      const brandName = offer.offeredBy?.name || '';
      const cleanTitle = rawName.replace(new RegExp(`^${brandName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`, 'i'), '').trim();

      out.push({
        chain_id: chainId || undefined,
        chain_name: brandName,
        title: cleanTitle || rawName,
        conditions: rawDesc,
        starts_at: startsAt,
        expires_at: expiresAt,
        da_nang_excluded: daNangExcluded,
        source: '2ly.vn',
        source_url: offerUrl,
        observed_at: observedAt,
        official_source: false,
      });
    }
  }
  return out;
}

export function parsePhucLongDetail(html, { pageUrl, now = Date.now() } = {}) {
  if (typeof html !== 'string' || !html) return null;
  const ndM = /<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!ndM) return null;
  let nd;
  try {
    nd = JSON.parse(ndM[1]);
  } catch {
    return null;
  }
  const d = nd?.props?.pageProps?.data;
  if (!d || typeof d !== 'object') return null;

  const title = stripHtml(d.originTitle || d.title || '');
  const bodyParts = [
    stripHtml(d.sapo || ''),
    stripHtml(d.description || ''),
    ...(Array.isArray(d.boxContents) ? d.boxContents.map((b) => stripHtml(b?.content || b?.description || '')) : []),
  ].filter(Boolean);
  const fullText = bodyParts.join(' ');
  const win = extractDateWindowFromText(fullText);

  // Fallback start date from official article publish timestamp encoded in originId (YYYYMMDDHHMMSS)
  let originStart = null;
  const oid = String(d.originId || '');
  if (/^202\d{11}$/.test(oid)) {
    originStart = parseIsoDate(`${oid.slice(0, 4)}-${oid.slice(4, 6)}-${oid.slice(6, 8)}`);
  }

  const condIdx = fullText.search(/(?:hóa\s+đơn|hoá\s+đơn|hoàn\s+tiền|áp\s+dụng|thời\s+gian\s+áp\s+dụng|điều\s+kiện)/iu);
  let conditionsText = condIdx >= 0 ? fullText.slice(condIdx, condIdx + 260) : fullText.slice(0, 260);
  if (conditionsText) conditionsText = conditionsText.charAt(0).toUpperCase() + conditionsText.slice(1);
  const safeNow = safeNowMs(now);

  return {
    chain_id: 'phuc-long',
    chain_name: 'Phúc Long Coffee & Tea',
    title,
    conditions: conditionsText,
    starts_at: win.starts_at || originStart,
    expires_at: win.expires_at,
    source: 'phuclong.com.vn',
    source_url: pageUrl,
    observed_at: new Date(safeNow).toISOString(),
    official_source: true,
  };
}

export function parseDominosPromos(html, { pageUrl = 'https://dominos.vn/khuyen-mai', now = Date.now() } = {}) {
  if (typeof html !== 'string' || !html) return [];
  const ndM = /<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!ndM) return [];
  let nd;
  try {
    nd = JSON.parse(ndM[1]);
  } catch {
    return [];
  }
  const list = nd?.props?.pageProps?.promotions?.data;
  if (!Array.isArray(list)) return [];

  const observedAt = new Date(safeNowMs(now)).toISOString();
  const out = [];
  for (const p of list) {
    if (!p || p.active === false) continue;
    const title = stripHtml(p.title || '');
    const body = stripHtml(p.blog_content || p.seo_description || '');
    const win = extractDateWindowFromText(body);
    const slug = typeof p.seo_name === 'string' && p.seo_name.trim() ? p.seo_name.trim() : '';
    const url = slug ? `https://dominos.vn/promotion-listing/${slug}` : pageUrl;
    out.push({
      chain_id: 'dominos',
      chain_name: "Domino's Pizza",
      title,
      conditions: body.slice(0, 260),
      starts_at: win.starts_at,
      expires_at: win.expires_at,
      source: 'dominos.vn',
      source_url: url,
      observed_at: observedAt,
      official_source: true,
    });
  }
  return out;
}

// Pizza Hut homepage sections carry live promos without an announced end date.
// Chairman 03/12: show them with a daily-recheck label; expiry = tomorrow (VN), re-fetched every run.
const PIZZA_HUT_SECTIONS = [
  { id: 'BUYONEGETONE', type: 'bogo', badge: 'Mua 1 tặng 1 pizza', max: 2 },
  { id: 'DEALNONG70', type: 'pct', badge: 'Giảm 70% pizza thứ 2', max: 1 },
  { id: 'MEMBERPRICE', type: 'pct', badge: 'Thành viên giảm 50% pizza nhỏ', max: 1, need: /giảm\s+50%/iu },
];

function addDaysIso(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function parsePizzaHutHomePromos(html, { pageUrl = 'https://pizzahut.vn/', now = Date.now() } = {}) {
  if (typeof html !== 'string' || !html) return [];
  const safeNow = safeNowMs(now);
  const today = vnToday(safeNow);
  const observedAt = new Date(safeNow).toISOString();
  const out = [];
  for (const sec of PIZZA_HUT_SECTIONS) {
    const start = html.indexOf(`id="${sec.id}"`);
    if (start < 0) continue;
    const next = html.indexOf(' class="mt-4"><section', start + sec.id.length + 6);
    const seg = html.slice(start, next > start ? next : start + 40000);
    const parts = decodeHtml(seg.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, '|'))
      .split('|')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const names = [...seg.matchAll(/style_textNameProduct__\w+">([^<]+)<\/p>/g)].map((m) => decodeHtml(m[1]).trim());
    let taken = 0;
    for (const name of names) {
      if (taken >= sec.max) break;
      const idx = parts.indexOf(name);
      if (idx < 0) continue;
      const tail = parts.slice(idx + 1, idx + 6);
      const priceIdx = tail.findIndex((p) => /^\d{1,3}(?:\.\d{3})+\s*₫$/.test(p));
      const desc = tail.find((p) => p.length >= 30 && !/^\d/.test(p)) || '';
      if (sec.need && !sec.need.test(`${desc} ${tail.join(' ')}`)) continue;
      const fromPrice = priceIdx >= 0 ? parseVndAmount(tail[priceIdx].replace(/[^\d.]/g, '')) : null;
      const conditions = `${desc}${fromPrice ? ` Chỉ từ ${tail[priceIdx].replace(/\s*₫$/, 'đ')}.` : ''} Đặt qua pizzahut.vn hoặc cửa hàng Pizza Hut.`;
      out.push({
        chain_id: 'pizza-hut',
        chain_name: 'Pizza Hut',
        title: name === name.toUpperCase()
          ? name.charAt(0) + name.slice(1).toLowerCase()
          : `${sec.badge}: ${name}`,
        promo_type: sec.type,
        ...(sec.type === 'bogo' ? {} : { discount_pct: Number(/(\d{2})%/.exec(sec.badge)?.[1]) || undefined }),
        discount_vnd: null,
        badge_text: sec.badge,
        recheck_daily: true,
        conditions,
        starts_at: today,
        expires_at: addDaysIso(today, 1),
        source: 'pizzahut.vn',
        source_url: pageUrl,
        observed_at: observedAt,
        official_source: true,
      });
      taken++;
    }
  }
  return out;
}

// Lotteria promotion pages (lotteria.vn/promotion/*) rendered by qa/fnb-promos-harvest.cjs in a normal browser.
// pages: [{ url, title, text }]. Only pages with a real date window survive normalizePromo.
export function parseLotteriaPromoPages(pages, { now = Date.now() } = {}) {
  if (!Array.isArray(pages)) return [];
  const observedAt = new Date(safeNowMs(now)).toISOString();
  const out = [];
  for (const pg of pages) {
    if (!pg || !isValidHttpsUrl(pg.url) || !/^https:\/\/www\.lotteria\.vn\/promotion\//.test(pg.url)) continue;
    let title = String(pg.title || '').replace(/\s+/g, ' ').replace(/\s*\d{1,2}\/\d{1,2}\/?\d{0,4}\s*(?:xem\s+thêm)?\s*$/iu, '').trim();
    if (title && title === title.toUpperCase()) title = title.charAt(0) + title.slice(1).toLowerCase();
    const text = String(pg.text || '').replace(/\s+/g, ' ').trim();
    const body = text.split(/Quay lại Chọn khu vực/)[0];
    const win = extractDateWindowFromText(body);
    const cut = body.search(/(?:thời\s+gian|diễn\s+ra|áp\s+dụng|lưu\s+ý|thứ\s+\d\s+hàng\s+tuần)/iu);
    const conditions = (cut >= 0 ? body.slice(cut, cut + 260) : body.slice(-260)).trim();
    const pcts = [...`${title} ${body}`.matchAll(/giảm\s+(?:đến\s+)?(\d{1,2})\s*[%&]/giu)].map((m) => Number(m[1])).filter((n) => n >= 5 && n <= 90);
    const member = /member|thành\s+viên|vip/iu.test(title);
    let badgeText = null;
    if (pcts.length >= 2 && member) {
      const lo = Math.min(...pcts.slice(0, 2));
      const hi = Math.max(...pcts.slice(0, 2));
      badgeText = `Thành viên giảm ${lo === hi ? lo : `${lo}–${hi}`}%${/thứ\s*4/iu.test(title) ? ' thứ 4' : ''}`;
    }
    out.push({
      chain_id: 'lotteria',
      chain_name: 'Lotteria',
      title: title.replace(/(\d)&/g, '$1%'),
      conditions,
      ...(badgeText ? { badge_text: badgeText } : {}),
      starts_at: win.starts_at,
      expires_at: win.expires_at,
      source: 'lotteria.vn',
      source_url: pg.url,
      observed_at: observedAt,
      official_source: true,
    });
  }
  return out;
}

export function parseWordPressPromos(posts, { chainId, chainName, sourceHost, now = Date.now() } = {}) {
  if (!Array.isArray(posts)) return [];
  const observedAt = new Date(safeNowMs(now)).toISOString();
  const out = [];
  for (const p of posts) {
    if (!p || typeof p !== 'object') continue;
    const title = stripHtml(p.title?.rendered || '');
    const body = stripHtml(p.content?.rendered || p.excerpt?.rendered || '');
    const win = extractDateWindowFromText(`${title} ${body}`);
    const pubDate = parseIsoDate(p.date || p.date_gmt || '');
    out.push({
      chain_id: chainId,
      chain_name: chainName,
      title,
      conditions: body.slice(0, 260),
      starts_at: win.starts_at || pubDate,
      expires_at: win.expires_at,
      source: sourceHost,
      source_url: String(p.link || '').trim(),
      observed_at: observedAt,
      official_source: true,
    });
  }
  return out;
}

// 15/12 M5 (S44): bảng ưu đãi PasGo chia theo thứ (Thai Market: thứ 2 −15%, thứ 3–5 −10%, thứ 6–CN −5%).
// Trước đây chỉ lấy số % đầu tiên rồi ghi "thực đơn tại Đà Nẵng" -> thứ 3 vẫn hứa 15%. Mỗi dòng của bảng "với mọi khách hàng" thành một ưu đãi có ngày áp dụng.
const thuPasgo = (s) => (/CN|chủ/iu.test(s) ? 'chủ nhật' : 'thứ ' + /\d/.exec(s)[0]);
export function pasgoTheoThu(text) {
  const t = String(text || ''), i = t.search(/Ưu\s+đãi\s+tặng\s+kèm/i); if (i < 0) return [];
  const khoi = t.slice(i, i + 900).split(/\*\s*Ưu đãi 2|III?\.\s*Lưu ý|>>\s*Ghi chú/iu)[0], out = [];
  const NGAY = '(?:T\\s?[2-7]|Thứ\\s*[2-7]|CN|Chủ nhật)', re = new RegExp('-\\s*(\\d{1,2})\\s*%\\s*(' + NGAY + ')(?:\\s*-\\s*(' + NGAY + '))?', 'giu');
  let cuoi = 0;
  for (const m of khoi.matchAll(re)) {
    const truoc = khoi.slice(cuoi, m.index); cuoi = m.index + m[0].length;
    const mon = /set lunch/iu.test(truoc) && /không bao gồm/iu.test(truoc) ? 'mọi món trừ set trưa' : /thực đơn chính/iu.test(truoc) ? 'thực đơn chính' : /tất cả menu/iu.test(truoc) ? 'mọi món' : '';
    if (!mon) return [];
    out.push({pct: Number(m[1]), mon, ngay: thuPasgo(m[2]) + (m[3] ? ' đến ' + thuPasgo(m[3]) : '')});
  }
  return out;
}
export function pasgoNgayTru(text) {
  const t = String(text || ''), i = t.search(/Ưu\s+đãi\s+không\s+được/iu); if (i < 0) return [];
  return [...t.slice(i, i + 500).matchAll(/Tháng\s*(\d{1,2})\s*\(\s*Ngày\s*([\d,&\s]+)\)/giu)].flatMap((m) => (m[2].match(/\d+/g) || []).map((d) => d + '/' + m[1]));
}
export function parsePasgoDaNangPromos(html, opt = {}) {
  const goc = parsePasgoDaNangPromo(html, opt); if (!goc) return [];
  const chu = stripHtml(html), bac = pasgoTheoThu(chu); if (!bac.length) return [goc];
  const tru = pasgoNgayTru(chu), gio = Number(/Đặt\s+(?:chỗ|bàn)\s+trước\s+ít nhất\s+0?(\d+)\s*tiếng/iu.exec(chu)?.[1] || 0);
  const dk = `Đặt bàn qua PasGo${gio ? ` trước ${gio} giờ` : ' trước khi đến'}.${tru.length ? ` Không áp dụng ngày ${tru.join(', ')}.` : ''}`;
  return bac.map((b) => ({...goc, title: `${goc.chain_name} giảm ${b.pct}% ${b.mon}, ${b.ngay}, đặt bàn trước${gio ? ` ${gio} giờ` : ''}`, discount_pct: b.pct, conditions: dk}));
}

export function parsePasgoDaNangPromo(html, { pageUrl, now = Date.now() } = {}) {
  if (typeof html !== 'string' || !html) return null;
  const safeNow = safeNowMs(now);
  const titleM = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const venueName = stripHtml(titleM ? titleM[1] : '');
  if (!venueName) return null;

  const clean = stripHtml(html);
  const idx = clean.search(/Ưu\s+đãi\s+tặng\s+kèm/i);
  if (idx < 0) return null;
  const section = clean.slice(idx, idx + 900);

  const endM = /Áp\s+dụng\s+(?:đến\s+)?hết\s+(\d{1,2}\/\d{1,2}\/\d{4})/iu.exec(section);
  const expiresAt = endM ? parseIsoDate(endM[1]) : null;
  if (!expiresAt) return null;

  // Start date: explicit range in section OR PasGo booking widget active start date (sfDateFrom) <= today
  const todayVn = vnToday(safeNow);
  const win = extractDateWindowFromText(section);
  const sfFromM = /name="sfDateFrom"[^>]*value="(\d{1,2}\/\d{1,2}\/\d{4})"/i.exec(html);
  const sfDate = sfFromM ? parseIsoDate(sfFromM[1]) : null;
  const pageDates = [...new Set(clean.match(/\b\d{1,2}\/\d{1,2}\/202[567]\b/g) || [])]
    .map(parseIsoDate)
    .filter((d) => d && d <= todayVn && d <= expiresAt)
    .sort();
  const startsAt = win.starts_at || (sfDate && sfDate <= todayVn && sfDate <= expiresAt ? sfDate : null) || pageDates[0] || null;

  const pctM = /-\s*(\d{1,2})\s*%/i.exec(section);
  const discountPct = pctM ? Number(pctM[1]) : null;
  if (!discountPct) return null;

  const streetRe = /(Yên Bái|Trần Quốc Toản|Nguyễn Văn Thoại|Bình Minh|Phan Bội Châu|Bạch Đằng|Trần Phú|Võ Văn Kiệt|Nguyễn Tất Thành|Hoàng Văn Thụ)/iu;
  const streetM = streetRe.exec(venueName);
  const branch = `${venueName}, Đà Nẵng`;

  const chain = resolveChainInfo(null, venueName);
  const chainId = chain?.chain_id || foldText(venueName.split('-')[0]).replace(/\s+/g, '-');
  const chainName = chain?.chain_name || venueName.split('-')[0].trim();

  // Khi trang PasGo chi cua 1 co so cu the (co ten duong trong h1), chi gan dung co so do, khong gan cheo 4 chi nhanh.
  let branches = [branch];
  if (streetM && chain?.branches?.length) {
    const streetFold = foldText(streetM[1]);
    const matched = chain.branches.filter((b) => foldText(b).includes(streetFold));
    branches = matched.length ? matched : [branch];
  } else if (!streetM && chain?.branches?.length) {
    branches = chain.branches;
  }

  // Tranh co /i tren [^I] lam cat cut chu 'i' thuong trong 'Uu dai'.
  const condMatch = /(?:Áp\s+dụng[\s\S]{10,240}?)(?=\s*(?:\bII\.|\bIII\.|\bLưu\s+ý\b|\bQuy\s+định\b|Điểm\s+nổi\s+bật|$))/u.exec(section);
  const bookingM = /(Đặt\s+(?:chỗ|bàn)\s+trước[^.;]{4,90})/iu.exec(section);
  let conditions = condMatch
    ? condMatch[0].replace(/\s+/g, ' ').trim()
    : `Đặt bàn trước qua PasGo, áp dụng đến hết ${endM[1]}`;
  if (bookingM && !/đặt\s+(?:chỗ|bàn)\s+trước/iu.test(conditions)) {
    conditions = `${conditions}. ${bookingM[1].replace(/\s+/g, ' ').trim()}`;
  } else if (!/đặt\s+(?:chỗ|bàn)/iu.test(conditions)) {
    conditions = `Đặt bàn trước qua PasGo. ${conditions}`;
  }

  return {
    chain_id: chainId,
    chain_name: chainName,
    category: 'restaurant',
    title: `${chainName} giảm ${discountPct}% thực đơn tại Đà Nẵng`,
    promo_type: 'pct',
    discount_pct: discountPct,
    discount_vnd: null,
    conditions,
    da_nang_branches: branches,
    starts_at: startsAt,
    expires_at: expiresAt,
    source: 'pasgo.vn',
    source_url: pageUrl,
    observed_at: new Date(safeNow).toISOString(),
    official_source: false,
  };
}

// --- Wiring helper into existing Da Nang block (khong them ke moi) ---

export function selectActiveVenuePromos(promoDoc, { now = Date.now() } = {}) {
  const safeNow = safeNowMs(now);
  const raw = Array.isArray(promoDoc?.items) ? promoDoc.items : Array.isArray(promoDoc) ? promoDoc : [];
  // 04/12: collectVenuePromos dựng lại từng ưu đãi -> gắn lại ảnh tờ khuyến mãi (promo-images-job) theo id / chuỗi + tiêu đề
  const key = (p) => String(p?.chain_id || '') + '|' + String(p?.title || '');
  const img = new Map();
  for (const r of raw) if (r?.promo_image) { if (r.id) img.set(r.id, r.promo_image); img.set(key(r), r.promo_image); }
  const active = preservePromoGoPaths(collectVenuePromos(raw, { now: safeNow }).items, raw);
  return active.map((p) => {
    const pi = p.promo_image || img.get(p.id) || img.get(key(p));
    return pi && !p.promo_image ? { ...p, promo_image: pi } : p;
  });
}

function bestPromoForVenueName(venueName, activePromos) {
  const vn = foldText(venueName);
  if (!vn) return null;
  for (const promo of activePromos) {
    const chain = DA_NANG_CHAIN_BRANCHES[promo.chain_id];
    const keywords = chain?.match?.length ? chain.match : [promo.chain_name];
    if (keywords.some((kw) => {
      const f = foldText(kw);
      return f.length >= 3 && vn.includes(f);
    })) {
      return promo;
    }
  }
  return null;
}

export function compactPromoSummary(p) {
  if (!p || typeof p !== 'object') return null;
  const goPath = extractGoPath(p);
  const claim = resolvePromoClaimLink(p);
  return {
    id: p.id,
    chain_id: p.chain_id,
    chain_name: p.chain_name,
    title: p.title,
    promo_type: p.promo_type,
    promo_label: p.promo_label,
    promo_badge: p.promo_badge,
    conditions: p.conditions,
    offer_conditions: p.offer_conditions,
    starts_at: p.starts_at,
    expires_at: p.expires_at,
    da_nang_branches: p.da_nang_branches,
    source: p.source,
    source_url: isValidHttpsUrl(p.source_url) ? p.source_url.trim() : null,
    observed_at: p.observed_at,
    ...claim,
    // 04/12: ảnh tờ khuyến mãi chính thức (promo-images-job, đã khớp chữ trong ảnh)
    ...(p.promo_image && /^\/img\/[0-9a-f]{10}\.webp$/.test(String(p.promo_image.src || '')) ? { promo_image: p.promo_image } : {}),
    ...(goPath ? { goPath } : {}),
  };
}

/**
 * Noi uu dai quan con han vao khoi Da Nang da co (danangMenu + shelves danang-places/danang-coffee + danangContextDeals).
 * KHONG them ke moi vao snapshot.shelves.
 */
const UNSOURCED_DEAL = /giảm|e-voucher|mua \d+\s*(tặng|tính)|tính tiền|thứ \d|hssv|upsize|ưu đãi/iu;
const PROMO_RANK = { bogo: 0, vnd: 1, pct: 2, combo: 3, free: 4 };
// Tối đa 3 ưu đãi khác nhau của một chuỗi, mua 1 tặng 1 trước, rồi giảm tiền.
export function chainPromosFor(chainId, active, max = 3) {
  const seen = new Set();
  return (Array.isArray(active) ? active : []).filter((p) => p && p.chain_id === chainId)
    .sort((a, b) => (PROMO_RANK[a.promo_type] ?? 9) - (PROMO_RANK[b.promo_type] ?? 9))
    .filter((p) => { const k = String(p.title || '').toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, max);
}

function applyVenuePromoFields(target, hit, active) {
  const compactHit = compactPromoSummary(hit);
  const chainPromos = chainPromosFor(hit.chain_id, active);
  const compactList = chainPromos.map(compactPromoSummary);
  target.venue_promo = compactHit;
  target.deal_badge = hit.promo_badge;
  // 03/12 Chủ tịch: khách phải thấy đủ ưu đãi của chuỗi (không chỉ 1 dòng) và bấm lấy mã được.
  target.venue_promos = compactList;

  const existingGo = cleanGoPath(target.evoucher_go);
  const promoGo = extractGoPath(hit) || chainPromos.map(extractGoPath).find(Boolean) || '';
  if (!existingGo && promoGo) {
    target.evoucher_go = promoGo;
    target.evoucher_label = 'Lấy mã';
  }

  const effectiveGo = existingGo || promoGo;
  if (effectiveGo) {
    target.promo_claim_url = effectiveGo;
    target.promo_claim_mode = 'jayt_go';
    target.promo_claim_label = target.evoucher_label || 'Lấy mã';
    target.promo_in_store_only = false;
    return;
  }

  const fallbackUrl = compactHit?.claim_url || compactList.map((p) => p?.claim_url).find(Boolean) || null;
  if (fallbackUrl) {
    target.promo_claim_url = fallbackUrl;
    target.promo_claim_mode = 'source_url';
    target.promo_claim_label = 'Xem ưu đãi';
    target.promo_in_store_only = false;
  } else {
    target.promo_claim_url = null;
    target.promo_claim_mode = 'in_store_only';
    target.promo_claim_label = 'Xem tại quán';
    target.promo_in_store_only = true;
  }
}

export function attachVenuePromosToDanang(snapshot, promoDoc, { now = Date.now() } = {}) {
  const active = selectActiveVenuePromos(promoDoc, { now });
  if (!snapshot || typeof snapshot !== 'object') return { matchedMenu: 0, matchedShelfItems: 0, activePromos: active };

  let matchedMenu = 0;
  let matchedShelfItems = 0;

  if (Array.isArray(snapshot.danangMenu)) {
    for (const m of snapshot.danangMenu) {
      if (!m || typeof m !== 'object') continue;
      // 04/12: quán PasGo đã có ưu đãi riêng từng chi nhánh (pasgo-venues.json), không đè bằng ưu đãi chuỗi gộp
      if (/^pasgo:/.test(String(m.id || ''))) continue;
      const hit = bestPromoForVenueName(m.name || m.title, active);
      if (hit) {
        applyVenuePromoFields(m, hit, active);
        matchedMenu++;
      } else if (typeof m.deal_badge === 'string' && UNSOURCED_DEAL.test(m.deal_badge)) {
        // Câu ưu đãi không có nguồn còn hạn (viết tay) thì không in: chỉ hiện ưu đãi thật.
        delete m.deal_badge;
      }
    }
  }

  if (Array.isArray(snapshot.shelves)) {
    for (const sh of snapshot.shelves) {
      if (!sh || (sh.id !== 'danang-places' && sh.id !== 'danang-coffee') || !Array.isArray(sh.items)) continue;
      for (const it of sh.items) {
        if (!it || typeof it !== 'object') continue;
        if (/^pasgo:/.test(String(it.venueId || ''))) continue;
        const hit = bestPromoForVenueName(it.title || it.name_vi || it.name, active);
        if (hit) {
          applyVenuePromoFields(it, hit, active);
          matchedShelfItems++;
        }
      }
    }
  }

  if (snapshot.danangContextDeals && typeof snapshot.danangContextDeals === 'object') {
    snapshot.danangContextDeals.venuePromos = active.map(compactPromoSummary);
  }

  return { matchedMenu, matchedShelfItems, activePromos: active };
}
