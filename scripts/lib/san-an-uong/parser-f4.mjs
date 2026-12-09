const VN_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;

const FOOD_KEYWORDS = [
  'pizza',
  'burger',
  'ga ran',
  'ga gion',
  'com',
  'mi y',
  'mi cay',
  'bun',
  'pho',
  'banh mi',
  'banh ngot',
  'banh xeo',
  'banh tart',
  'lau',
  'nuong',
  'buffet',
  'mon an',
  'suat an',
  'bua trua',
  'bua toi',
  'khoai tay',
  'salad',
  'sushi',
  'dimsum',
  'thuc don',
  'combo ga',
];

const DRINK_KEYWORDS = [
  'tra sua',
  'tra dao',
  'tra sen',
  'tra vai',
  'tra chanh',
  'tra o long',
  'ca phe',
  'cafe',
  'coffee',
  'latte',
  'americano',
  'espresso',
  'cappuccino',
  'matcha',
  'sinh to',
  'nuoc ep',
  'freeze',
  'phin',
  'da xay',
  'milk tea',
  'soda',
  'do uong',
  'thuc uong',
  'nuoc uong',
  'ly tra',
  '1 ly',
];

const DRINK_BRANDS = [
  'highlands',
  'phuc long',
  'gong cha',
  'katinat',
  'starbucks',
  'the coffee house',
];

const FOOD_BRANDS = [
  'pizza hut',
  'domino',
  'pizza 4p',
  'lotteria',
  'kfc',
  'jollibee',
  'mcdonald',
  'gogi',
  'kichi',
  'pasgo',
];

const OTHER_CITIES_PATTERN =
  'ha\\s+noi|tp\\.?\\s*hcm|tp\\.?\\s*ho\\s+chi\\s+minh|ho\\s+chi\\s+minh|sai\\s+gon|can\\s+tho|hai\\s+phong|nha\\s+trang|hue|binh\\s+duong|dong\\s+nai|vung\\s+tau|da\\s+lat|phu\\s+quoc';

const CODE_STOPWORDS = new Set([
  'TAI',
  'DE',
  'APP',
  'KHI',
  'CHO',
  'QUA',
  'NGAY',
  'MOI',
  'GIAM',
  'CODE',
  'VOUCHER',
  'TREN',
  'TRONG',
  'THEM',
  'NAY',
  'SAU',
  'TRUOC',
  'SAN',
  'MON',
  'DON',
  'CUA',
  'VAO',
  'TU',
  'DEN',
  'LA',
  'CO',
  'KHONG',
  'UU',
  'DAI',
]);

const LIMIT_UNIT_MAP = {
  lan: 'lần',
  luot: 'lượt',
  suat: 'suất',
  ly: 'ly',
  mon: 'món',
  ma: 'mã',
  phan: 'phần',
  don: 'đơn',
};

const LIMIT_SCOPE_MAP = {
  nguoi: 'người',
  khach: 'khách',
  'khach hang': 'khách',
  'tai khoan': 'tài khoản',
  ngay: 'ngày',
  tuan: 'tuần',
  thang: 'tháng',
  don: 'đơn',
  sdt: 'số điện thoại',
  'so dien thoai': 'số điện thoại',
};

export function stripDiacritics(input) {
  if (typeof input !== 'string') return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function hasVietnameseDiacritics(input) {
  if (typeof input !== 'string' || !input.trim()) return false;
  return VN_DIACRITIC_RE.test(input);
}

export function normalizeSpaces(input) {
  if (typeof input !== 'string') return '';
  return input.replace(/\s+/g, ' ').trim();
}

export function formatVnd(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return '';
  const rounded = Math.round(amount);
  return `${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

export function parseVndToken(numStr, unitStr = '') {
  if (numStr === null || numStr === undefined || numStr === '') return null;
  const rawNum = String(numStr).trim();
  const unit = stripDiacritics(String(unitStr || '')).toLowerCase().trim();

  if (unit === 'k') {
    const val = Number.parseFloat(rawNum.replace(',', '.'));
    if (!Number.isFinite(val) || val < 0) return null;
    return Math.round(val * 1000);
  }

  if (unit === 'd' || unit === 'dong' || unit === 'vnd') {
    if (/^\d{1,3}([.,]\d{3})+$/.test(rawNum)) {
      return Number.parseInt(rawNum.replace(/[.,]/g, ''), 10);
    }
    if (/^\d+$/.test(rawNum)) {
      return Number.parseInt(rawNum, 10);
    }
    return null;
  }

  // Without an explicit currency unit, only accept unambiguous thousands notation (>= 1.000)
  if (/^\d{1,3}([.,]\d{3})+$/.test(rawNum)) {
    return Number.parseInt(rawNum.replace(/[.,]/g, ''), 10);
  }
  return null;
}

export function inferItemKind({ itemKind, title = '', description = '', brand = '' } = {}) {
  if (itemKind === 'drink' || itemKind === 'food') return itemKind;
  const textNorm = stripDiacritics(`${title} ${description}`).toLowerCase();
  const brandNorm = stripDiacritics(brand).toLowerCase();

  for (const kw of DRINK_KEYWORDS) {
    if (textNorm.includes(kw)) return 'drink';
  }
  for (const kw of FOOD_KEYWORDS) {
    if (textNorm.includes(kw)) return 'food';
  }
  for (const b of DRINK_BRANDS) {
    if (brandNorm.includes(b)) return 'drink';
  }
  for (const b of FOOD_BRANDS) {
    if (brandNorm.includes(b)) return 'food';
  }
  return 'unknown';
}

export function classifyDealType(input = {}, gateCfg = {}) {
  const minDiscountPct = Number.isFinite(gateCfg.minDiscountPct) ? gateCfg.minDiscountPct : 40;
  const maxDrinkVnd = Number.isFinite(gateCfg.flatPriceMaxDrinkVnd)
    ? gateCfg.flatPriceMaxDrinkVnd
    : 30000;
  const maxFoodVnd = Number.isFinite(gateCfg.flatPriceMaxFoodVnd)
    ? gateCfg.flatPriceMaxFoodVnd
    : 50000;
  const acceptedBogo = new Set(
    Array.isArray(gateCfg.bogoAcceptedRatios) ? gateCfg.bogoAcceptedRatios : ['1+1', '2+1']
  );

  const fullText = [input.title, input.description].filter(Boolean).join(' ');
  const norm = stripDiacritics(fullText).toLowerCase();
  const itemKind = inferItemKind(input);

  const origPrice =
    typeof input.originalPrice === 'number' &&
    Number.isFinite(input.originalPrice) &&
    input.originalPrice > 0
      ? input.originalPrice
      : null;
  const dPrice =
    typeof input.dealPrice === 'number' &&
    Number.isFinite(input.dealPrice) &&
    input.dealPrice >= 0
      ? input.dealPrice
      : null;

  if (origPrice !== null && dPrice !== null && dPrice > origPrice) {
    return { matched: false, reason: 'invalid_price_order', itemKind };
  }

  const hasBothPrices = origPrice !== null && dPrice !== null;
  const realPct = hasBothPrices ? ((origPrice - dPrice) * 100) / origPrice : null;

  // 1. BOGO detection (checked before free_or_gift so "mua 1 tang 1 ly" classifies as bogo,
  //    and "mua 3 tang 1" is explicitly rejected instead of leaking into "tang 1").
  let unsupportedBogo = false;
  let matchedBogoRatio = null;

  const multiBuyMatch =
    /\bmua\s+(\d+)\s+tang\s+(\d+)\b/i.exec(norm) ||
    /\bbuy\s+(\d+)\s+get\s+(\d+)\b/i.exec(norm);

  if (multiBuyMatch) {
    const ratio = `${multiBuyMatch[1]}+${multiBuyMatch[2]}`;
    if (acceptedBogo.has(ratio)) {
      matchedBogoRatio = ratio;
    } else {
      unsupportedBogo = true;
    }
  } else if (/\b(?:m1t1|bogo|mua\s+mot\s+tang\s+mot|1\s+tang\s+1)\b/i.test(norm)) {
    if (acceptedBogo.has('1+1')) matchedBogoRatio = '1+1';
  } else if (/\b(?:m2t1|mua\s+hai\s+tang\s+mot|2\s+tang\s+1)\b/i.test(norm)) {
    if (acceptedBogo.has('2+1')) matchedBogoRatio = '2+1';
  } else if (input.dealType === 'bogo') {
    matchedBogoRatio = '1+1';
  }

  if (matchedBogoRatio) {
    return {
      matched: true,
      dealType: 'bogo',
      bogoRatio: matchedBogoRatio,
      dealLabel: matchedBogoRatio === '2+1' ? 'Mua 2 tặng 1' : 'Mua 1 tặng 1',
      discountPct: realPct !== null ? Math.floor(realPct) : null,
      originalPrice: origPrice,
      dealPrice: dPrice,
      itemKind,
    };
  }

  // 2. 0 dong or tang mon (exclude freeship-only 0d promos)
  const shipZeroRe =
    /(?:(?:freeship|free\s+ship|mien\s+phi\s+(?:giao\s+hang|van\s+chuyen|ship)|phi\s+(?:giao\s+hang|ship|van\s+chuyen)|giao\s+hang)\s*(?:chi\s*)?0\s*(?:d|dong|vnd)|0\s*(?:d|dong|vnd)\s*(?:phi\s+)?(?:giao\s+hang|ship|van\s+chuyen)|(?:freeship|free\s+ship|mien\s+phi\s+(?:giao\s+hang|van\s+chuyen|ship)))/gi;
  const normNoShip = norm.replace(shipZeroRe, ' ');

  const hasZeroVndDeal =
    dPrice === 0 ||
    /(?:^|[^0-9.,])0\s*(?:d|dong|vnd)\b/i.test(normNoShip) ||
    /\bmien\s+phi\s+(?:\d+\s+)?(?:mon|ly|coc|banh|tra|ca\s+phe|cafe|ga|pizza|burger|nuoc|suat|phan|kem|khoai|mi)\b/i.test(
      normNoShip
    );

  const hasFreeGiftItem =
    !unsupportedBogo &&
    /\btang\s+(?:ngay\s+|kem\s+|them\s+)?(?:\d+\s+)?(?:mon|ly|coc|banh|tra|ca\s+phe|cafe|ga|pizza|burger|nuoc|suat|phan|kem|khoai|mi|salad|nuoc\s+ngot|pepsi|coca|trai\s+cay|trang\s+mieng)\b/i.test(
      normNoShip
    );

  if (
    hasZeroVndDeal ||
    hasFreeGiftItem ||
    (input.dealType === 'free_or_gift' && (dPrice === null || dPrice === 0) && !unsupportedBogo)
  ) {
    return {
      matched: true,
      dealType: 'free_or_gift',
      dealLabel: hasZeroVndDeal ? '0 đồng' : 'Tặng món',
      discountPct: hasZeroVndDeal ? 100 : null,
      originalPrice: origPrice,
      dealPrice: hasZeroVndDeal ? 0 : dPrice,
      itemKind,
    };
  }

  // 3. Discount >= minDiscountPct (40%)
  let parsedTextPct = null;
  const pctRe =
    /(?:(?:giam(?:\s+gia|\s+ngay|\s+den|\s+toi|\s+sau)?|uu\s+dai|sale|off|khuyen\s+mai)\s*(?:den\s+|toi\s+|len\s+den\s+)?(\d{1,3}(?:[.,]\d+)?)\s*%|-\s*(\d{1,3}(?:[.,]\d+)?)\s*%)/gi;
  let pm;
  while ((pm = pctRe.exec(norm)) !== null) {
    const rawPct = (pm[1] || pm[2] || '').replace(',', '.');
    const val = Number.parseFloat(rawPct);
    if (Number.isFinite(val) && val > 0 && val <= 100) {
      if (parsedTextPct === null || val > parsedTextPct) {
        parsedTextPct = val;
      }
    }
  }

  const explicitPct =
    typeof input.discountPct === 'number' &&
    Number.isFinite(input.discountPct) &&
    input.discountPct > 0 &&
    input.discountPct <= 100
      ? input.discountPct
      : null;

  // Ground truth integrity: when both real prices exist, never let an inflated headline override them.
  let seenPct = null;
  let pctPasses = false;
  if (hasBothPrices) {
    seenPct = realPct;
    pctPasses = (origPrice - dPrice) * 100 >= minDiscountPct * origPrice;
  } else {
    seenPct = explicitPct !== null ? explicitPct : parsedTextPct;
    pctPasses = seenPct !== null && seenPct >= minDiscountPct && seenPct <= 100;
  }

  if (pctPasses) {
    const floored = Math.floor(seenPct);
    return {
      matched: true,
      dealType: 'discount_pct',
      discountPct: floored,
      dealLabel: `Giảm ${floored}%`,
      originalPrice: origPrice,
      dealPrice: dPrice,
      itemKind,
    };
  }

  // 4. Flat cheap price (dong gia re: drink <= 30.000d, food <= 50.000d)
  let flatPrice = null;
  const flatMatch =
    /(?:dong\s+gia|chi\s+con|gia\s+chi|chi\s+tu)\s*(\d+(?:[.,]\d+)?)\s*(k|d|dong|vnd)?(?![a-z0-9%])/i.exec(
      norm
    );
  if (flatMatch) {
    flatPrice = parseVndToken(flatMatch[1], flatMatch[2] || '');
  } else if (
    dPrice !== null &&
    dPrice > 0 &&
    (input.dealType === 'flat_price' ||
      /(?:dong\s+gia|chi\s+con|gia\s+chi|chi\s+tu|deal|keo|uu\s+dai|khuyen\s+mai|combo)/i.test(norm))
  ) {
    flatPrice = dPrice;
  }

  if (flatPrice !== null && flatPrice > 0) {
    const maxAllowed =
      itemKind === 'food'
        ? maxFoodVnd
        : itemKind === 'drink'
          ? maxDrinkVnd
          : Math.min(maxDrinkVnd, maxFoodVnd);

    if (flatPrice <= maxAllowed) {
      return {
        matched: true,
        dealType: 'flat_price',
        dealPrice: flatPrice,
        dealLabel: `Đồng giá ${formatVnd(flatPrice)}`,
        discountPct: realPct !== null && realPct > 0 ? Math.floor(realPct) : null,
        originalPrice: origPrice,
        itemKind,
      };
    }

    return {
      matched: false,
      reason:
        itemKind === 'food' ? 'flat_price_above_food_limit' : 'flat_price_above_drink_limit',
      dealPrice: flatPrice,
      itemKind,
    };
  }

  if (seenPct !== null && seenPct < minDiscountPct) {
    return { matched: false, reason: 'discount_below_min', discountPct: seenPct, itemKind };
  }
  if (unsupportedBogo) {
    return { matched: false, reason: 'unsupported_bogo_ratio', itemKind };
  }
  return { matched: false, reason: 'deal_type_not_qualified', itemKind };
}

export function evaluateDanangScope(input = {}, gateCfg = {}) {
  const districts = Array.isArray(gateCfg.danangDistricts)
    ? gateCfg.danangDistricts
    : ['Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ', 'Hòa Vang'];
  const chains = Array.isArray(gateCfg.danangChains) ? gateCfg.danangChains : [];
  const apps = Array.isArray(gateCfg.danangDeliveryApps) ? gateCfg.danangDeliveryApps : [];

  const fullText = [
    input.title,
    input.description,
    input.address,
    input.location,
    input.city,
    input.district,
    input.brand,
    input.deliveryApp,
  ]
    .filter(Boolean)
    .join(' ');
  const norm = stripDiacritics(fullText).toLowerCase();

  // 1. Explicit exclusion of Da Nang
  if (/\b(?:khong\s+ap\s+dung|ngoai\s+tru|tru)\s+(?:tai\s+|o\s+|khu\s+vuc\s+)?da\s*nang\b/i.test(norm)) {
    return { eligible: false, reason: 'danang_explicitly_excluded', district: null };
  }

  // 2. Find district & explicit Da Nang mention
  let matchedDistrict = null;
  for (const dist of districts) {
    const distNorm = stripDiacritics(dist).toLowerCase();
    if (distNorm && norm.includes(distNorm)) {
      matchedDistrict = dist;
      break;
    }
  }
  const hasExplicitDanang = Boolean(matchedDistrict) || /\bda\s*nang\b/i.test(norm);
  const hasNationwide = /\b(?:toan\s+quoc|toan\s+he\s+thong)\b/i.test(norm);

  // 3. Explicit restriction to another city only
  const otherCityOnlyRe = new RegExp(
    `(?:chi(?:\\s+ap\\s+dung)?|duy\\s+nhat|rieng(?:\\s+khu\\s+vuc)?|ap\\s+dung\\s+rieng)(?:\\s+tai|\\s+o|\\s+cho)?\\s+(?:khu\\s+vuc\\s+)?(?:${OTHER_CITIES_PATTERN})\\b`,
    'i'
  );
  if (!hasExplicitDanang && !hasNationwide && otherCityOnlyRe.test(norm)) {
    return { eligible: false, reason: 'other_city_only', district: null };
  }

  if (typeof input.city === 'string' && input.city.trim()) {
    const cityNorm = stripDiacritics(input.city).toLowerCase().trim();
    if (
      cityNorm !== 'da nang' &&
      cityNorm !== 'danang' &&
      cityNorm !== 'toan quoc' &&
      !hasExplicitDanang
    ) {
      return { eligible: false, reason: 'other_city_only', district: null };
    }
  }

  // 4. Positive Da Nang confirmation
  if (hasExplicitDanang) {
    return { eligible: true, reason: 'explicit_danang', district: matchedDistrict };
  }
  if (input.locationScope === 'danang') {
    return { eligible: true, reason: 'source_danang', district: matchedDistrict };
  }

  const brandAndTitleNorm = stripDiacritics(`${input.brand || ''} ${input.title || ''}`).toLowerCase();
  for (const chain of chains) {
    const cNorm = stripDiacritics(chain).toLowerCase().trim();
    if (cNorm && brandAndTitleNorm.includes(cNorm)) {
      return { eligible: true, reason: 'danang_chain', district: matchedDistrict };
    }
  }

  const appAndSourceNorm = stripDiacritics(
    `${input.deliveryApp || ''} ${input.brand || ''} ${input.sourceId || ''}`
  ).toLowerCase();
  for (const app of apps) {
    const aNorm = stripDiacritics(app).toLowerCase().trim();
    if (aNorm && appAndSourceNorm.includes(aNorm)) {
      return { eligible: true, reason: 'danang_app', district: matchedDistrict };
    }
  }

  return { eligible: false, reason: 'not_confirmed_danang', district: null };
}

export function extractVoucherCode(text = '', explicitCode = null) {
  if (typeof explicitCode === 'string' && explicitCode.trim()) {
    const clean = explicitCode.trim().toUpperCase();
    if (/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(clean) && !CODE_STOPWORDS.has(clean)) {
      return { voucherCode: clean, codeRequired: true };
    }
  }

  if (typeof text !== 'string' || !text.trim()) {
    return { voucherCode: null, codeRequired: false };
  }

  const norm = stripDiacritics(text).toLowerCase();
  const saysNoCode = /khong\s+can\s+(?:nhap\s+|dung\s+)?ma/i.test(norm);
  const codeRequired =
    !saysNoCode &&
    /\b(?:nhap\s+ma|dung\s+ma|su\s+dung\s+ma|ap\s+dung\s+ma|can\s+nhap\s+code)\b/i.test(norm);

  const prefixRe =
    /(?:nhập\s+mã|dùng\s+mã|sử\s+dụng\s+mã|áp\s+dụng\s+mã|nhap\s+ma|dung\s+ma|mã\s+(?:ưu\s+đãi|giảm\s+giá|khuyến\s+mãi|code)|mã|code)\s*[:：]?\s*["'«“]?([A-Za-z0-9][A-Za-z0-9_-]{2,23})["'»”]?(?![\p{L}\p{N}])/giu;

  let m;
  while ((m = prefixRe.exec(text)) !== null) {
    const rawToken = m[1];
    if (!rawToken) continue;
    const upper = rawToken.toUpperCase();
    if (CODE_STOPWORDS.has(upper)) continue;
    const hasDigit = /\d/.test(rawToken);
    const isAllUpper = rawToken === upper && /[A-Z]/.test(rawToken);
    if (!hasDigit && !isAllUpper) continue;
    return { voucherCode: upper, codeRequired: true };
  }

  return { voucherCode: null, codeRequired };
}

export function extractHiddenConditions(
  text = '',
  explicitConditions = [],
  hasUnreadableFlag = false
) {
  const conditions = [];
  const seen = new Set();
  const unreadableReasons = [];

  const addCondition = (label) => {
    const clean = normalizeSpaces(label);
    if (!clean) return;
    const key = stripDiacritics(clean).toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      conditions.push(clean);
    }
  };

  const combinedText = [
    typeof text === 'string' ? text : '',
    ...(Array.isArray(explicitConditions) ? explicitConditions : []),
  ]
    .filter(Boolean)
    .join('. ');
  const norm = stripDiacritics(combinedText).toLowerCase();

  // 1. Minimum order amount
  const minOrderRe =
    /(?:(?:don(?:\s+hang)?|hoa\s+don|bill)\s*(?:toi\s+thieu|tu|tren|dat\s+tu)?|toi\s+thieu|min(?:\s+order)?)\s*(\d+(?:[.,]\d+)?)\s*(k|d|dong|vnd)?(?![a-z0-9%])/i;
  const minMatch = minOrderRe.exec(norm);
  let minAmount = null;
  if (minMatch) {
    minAmount = parseVndToken(minMatch[1], minMatch[2] || '');
    if (minAmount !== null && minAmount > 0) {
      addCondition(`Đơn tối thiểu ${formatVnd(minAmount)}`);
    }
  }
  const minOrderMentioned = /\b(?:don(?:\s+hang)?|hoa\s+don)\s+toi\s+thieu\b/i.test(norm);
  if (minOrderMentioned && minAmount === null) {
    unreadableReasons.push('unreadable_min_order');
  }

  // 2. New account only
  if (
    /(?:chi\s+(?:ap\s+dung\s+(?:cho\s+)?)?|danh\s+cho\s+)?(?:tai\s+khoan\s+moi|khach\s+hang\s+moi|nguoi\s+dung\s+moi|thanh\s+vien\s+moi|ban\s+moi|new\s+user)|chi\s+ap\s+dung\s+(?:cho\s+)?(?:don\s+dau\s+tien|lan\s+dau(?:\s+dat)?)/i.test(
      norm
    )
  ) {
    addCondition('Chỉ áp dụng tài khoản mới');
  }

  // 3. Per-person / per-account limit
  const limitRe1 =
    /(?:gioi\s+han|toi\s+da|chi(?:\s+ap\s+dung)?)\s*(\d+)\s*(lan|luot|suat|ly|mon|ma|phan|don)(?:\s*(?:\/|moi|cho\s+moi|tren)\s*(nguoi|khach(?:\s+hang)?|tai\s+khoan|ngay|tuan|thang|don|sdt|so\s+dien\s+thoai))?/i;
  const limitRe2 =
    /moi\s+(nguoi|khach(?:\s+hang)?|tai\s+khoan|sdt|so\s+dien\s+thoai)\s*(?:toi\s+da\s+|chi\s+)?(\d+)\s*(lan|luot|suat|ly|mon|ma|phan|don)/i;
  const lm1 = limitRe1.exec(norm);
  const lm2 = limitRe2.exec(norm);
  if (lm1) {
    const unit = LIMIT_UNIT_MAP[lm1[2]] || lm1[2];
    const scopeKey = lm1[3] ? lm1[3].replace(/\s+/g, ' ').trim() : 'tai khoan';
    const scope = LIMIT_SCOPE_MAP[scopeKey] || 'tài khoản';
    addCondition(`Giới hạn ${lm1[1]} ${unit} mỗi ${scope}`);
  } else if (lm2) {
    const scopeKey = lm2[1].replace(/\s+/g, ' ').trim();
    const scope = LIMIT_SCOPE_MAP[scopeKey] || 'tài khoản';
    const unit = LIMIT_UNIT_MAP[lm2[3]] || lm2[3];
    addCondition(`Giới hạn ${lm2[2]} ${unit} mỗi ${scope}`);
  } else if (/\bgioi\s+han\s+moi\s+(?:nguoi|khach|tai\s+khoan)\b/i.test(norm)) {
    addCondition('Giới hạn mỗi tài khoản');
  }

  // 4. Usage channel: dine-in / delivery / takeaway / booking
  if (
    /(?:chi\s+(?:ap\s+dung\s+)?(?:di\s+)?(?:an|dung)\s+tai\s+(?:quan|cho|cua\s+hang|nha\s+hang)|chi\s+ap\s+dung\s+tai\s+(?:quan|cua\s+hang|nha\s+hang)|khong\s+ap\s+dung\s+(?:giao\s+hang|mang\s+ve)|chi\s+dine[\s-]?in)/i.test(
      norm
    )
  ) {
    addCondition('Chỉ áp dụng ăn tại quán');
  }
  if (
    /(?:chi\s+(?:ap\s+dung\s+)?(?:dat\s+)?giao(?:\s+hang|\s+tan\s+noi)?|chi\s+dat\s+giao|khong\s+ap\s+dung\s+(?:an\s+)?tai\s+quan|chi\s+delivery|only\s+delivery)/i.test(
      norm
    )
  ) {
    addCondition('Chỉ áp dụng giao hàng');
  }
  if (/(?:chi\s+(?:ap\s+dung\s+)?(?:mua\s+)?mang\s+(?:ve|di)|chi\s+take[\s-]?away)/i.test(norm)) {
    addCondition('Chỉ áp dụng mang về');
  }
  if (/(?:can|phai|yeu\s+cau|chi\s+ap\s+dung\s+khi)\s+dat\s+ban\s+truoc/i.test(norm)) {
    addCondition('Cần đặt bàn trước');
  }

  // 5. Preserve additional explicit readable conditions supplied by caller
  if (Array.isArray(explicitConditions)) {
    for (const item of explicitConditions) {
      if (typeof item === 'string' && item.trim()) {
        addCondition(item);
      }
    }
  }

  // 6. Detect unreadable / opaque hidden conditions (Section 2.2: must reject)
  const opaquePatterns = [
    /\bco\s+dieu\s+kien\s+(?:kem\s+theo|rieng|an|khac)\b/i,
    /\bdieu\s+kien\s+(?:chi\s+tiet\s+)?(?:xem|hoi|lien\s+he|tham\s+khao)\s+(?:tai\s+(?:quan|cua\s+hang)|trong\s+app|nhan\s+vien|fanpage|website)\b/i,
    /\bap\s+dung\s+(?:kem\s+)?dieu\s+kien\s+(?:rieng|khac|chi\s+tiet\s+tai)\b/i,
    /\btuy\s+dieu\s+kien(?:\s+tung\s+(?:chi\s+nhanh|cua\s+hang))?\b/i,
    /\bdieu\s+kien\s+(?:an|khong\s+cong\s+(?:khai|bo)|chua\s+cong\s+bo)\b/i,
    /\blien\s+he\s+(?:nhan\s+vien|quan|cua\s+hang)\s+de\s+biet\s+dieu\s+kien\b/i,
    /\bxem\s+(?:them\s+)?dieu\s+kien\s+(?:trong\s+app|tai\s+quan|tai\s+cua\s+hang)\b/i,
  ];
  const hasOpaquePhrase = opaquePatterns.some((re) => re.test(norm));
  if (hasOpaquePhrase || hasUnreadableFlag === true) {
    unreadableReasons.push('opaque_hidden_conditions');
  }

  return {
    conditions,
    unreadableReasons: Array.from(new Set(unreadableReasons)),
  };
}

export function sanitizeRawCopy(input) {
  if (typeof input !== 'string') return '';
  return normalizeSpaces(
    input
      .replace(/!+/g, '')
      .replace(
        /(?<![\p{L}\p{N}])(?:cực\s+sốc|siêu\s+sốc|sốc|siêu\s+khủng|khủng)(?![\p{L}\p{N}])/giu,
        ''
      )
      .replace(/\s+([,.;:])/g, '$1')
  );
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function checkCopyGate(card = {}, copyCfg = {}) {
  const forbidExclamation = copyCfg.forbidExclamation !== false;
  const requireDiacritics = copyCfg.requireVietnameseDiacritics !== false;
  const forbiddenList = Array.isArray(copyCfg.forbiddenExactPatterns)
    ? copyCfg.forbiddenExactPatterns
    : ['hoa hồng', 'hoa hong', 'sốc', 'khủng', 'giá gốc giả', 'cam kết rẻ nhất'];

  const violations = [];
  const fieldsToCheck = [
    ['title', card.title, true],
    ['verdictText', card.verdictText, true],
    ['howToClaim', card.howToClaim, true],
    ['dealLabel', card.dealLabel, Boolean(card.dealLabel)],
  ];

  if (Array.isArray(card.hiddenConditions)) {
    card.hiddenConditions.forEach((cond, idx) => {
      fieldsToCheck.push([`hiddenConditions[${idx}]`, cond, true]);
    });
  }

  for (const [field, value, mustHaveDiacritics] of fieldsToCheck) {
    if (typeof value !== 'string' || !value.trim()) {
      if (field === 'title' || field === 'verdictText' || field === 'howToClaim') {
        violations.push(`${field}:empty`);
      }
      continue;
    }

    if (forbidExclamation && value.includes('!')) {
      violations.push(`${field}:exclamation_forbidden`);
    }

    if (requireDiacritics && mustHaveDiacritics && !hasVietnameseDiacritics(value)) {
      violations.push(`${field}:missing_vietnamese_diacritics`);
    }

    for (const phrase of forbiddenList) {
      if (!phrase) continue;
      // Preserve Vietnamese diacritics when matching so "khủng" never collides with "khung giờ".
      const pattern = escapeRegex(phrase.trim()).replace(/\s+/g, '\\s+');
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'iu');
      if (re.test(value)) {
        violations.push(`${field}:forbidden_phrase:${phrase}`);
      }
    }
  }

  return {
    passed: violations.length === 0,
    violations,
  };
}

export function buildJaytVerdict({ dealLabel, brand, deliveryApp, timeWindow, district }) {
  const label = dealLabel || 'Ưu đãi ăn uống';
  const where = district ? `khu vực ${district}, Đà Nẵng` : 'Đà Nẵng';
  const provider = brand || deliveryApp || 'nguồn công khai';
  const windowText = timeWindow ? `trong khung giờ ${timeWindow} hôm nay` : 'còn hạn hôm nay';
  return normalizeSpaces(`${label} từ ${provider}, dùng được tại ${where}, ${windowText}`);
}

export function buildJaytHowToClaim({ voucherCode, deliveryApp, brand }) {
  if (voucherCode) {
    return `Bấm mở ưu đãi qua liên kết JayT, sao chép và nhập mã ${voucherCode} khi đặt món`;
  }
  if (deliveryApp && stripDiacritics(deliveryApp).toLowerCase() === 'pasgo') {
    return 'Bấm mở ưu đãi qua liên kết JayT và đặt bàn trước trên Pasgo để áp dụng tại quán';
  }
  if (deliveryApp) {
    return `Bấm mở ưu đãi qua liên kết JayT trên ${deliveryApp} và chọn món trong mục khuyến mãi`;
  }
  const target = brand || 'trang khuyến mãi';
  return `Bấm mở ưu đãi qua liên kết JayT tại ${target} và áp dụng trực tiếp theo khung giờ công bố`;
}
