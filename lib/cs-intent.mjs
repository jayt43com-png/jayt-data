// Bộ nhận diện 10 ý định B5 + khuôn trả lời giọng JayT. Không mạng, không gói ngoài (Node.js >= 20).

export const INTENTS = Object.freeze([
  'TINH_GIA',
  'BAO_MA_CHET',
  'MA_SAN',
  'QUAN_DN',
  'CANH_GIA',
  'DON_HANG',
  'PHIM',
  'DI_CHOI',
  'CHAO',
  'KHONG_RO',
]);

export const RULE_META = Object.freeze({
  TINH_GIA:    Object.freeze({ intent: 'TINH_GIA',    rule: 'a' }),
  MA_SAN:      Object.freeze({ intent: 'MA_SAN',      rule: 'b' }),
  QUAN_DN:     Object.freeze({ intent: 'QUAN_DN',     rule: 'c' }),
  CANH_GIA:    Object.freeze({ intent: 'CANH_GIA',    rule: 'd' }),
  BAO_MA_CHET: Object.freeze({ intent: 'BAO_MA_CHET', rule: 'e' }),
  DON_HANG:    Object.freeze({ intent: 'DON_HANG',    rule: 'f' }),
  PHIM:        Object.freeze({ intent: 'PHIM',        rule: 'g' }),
  DI_CHOI:     Object.freeze({ intent: 'DI_CHOI',     rule: 'h' }),
  CHAO:        Object.freeze({ intent: 'CHAO',        rule: 'i' }),
  KHONG_RO:    Object.freeze({ intent: 'KHONG_RO',    rule: 'j' }),
});

// Tách riêng thứ tự luật trong config để dễ đảo mà không sửa từng luật.
// Sửa lỗi 01/12: BAO_MA_CHET (e) đứng trước MA_SAN (b) để "mã Shopee không dùng được" vào đúng BAO_MA_CHET.
export const RULE_CONFIG = Object.freeze({
  maxLength: 2000,
  sanHosts: Object.freeze([
    'shopee.vn',
    'shope.ee',
    'lazada.vn',
    'tiktok.com',
    'tiki.vn',
    'ti.ki',
    'cellphones.com.vn',
  ]),
  ruleOrder: Object.freeze([
    'TINH_GIA',
    'BAO_MA_CHET',
    'MA_SAN',
    'QUAN_DN',
    'CANH_GIA',
    'DON_HANG',
    'PHIM',
    'DI_CHOI',
    'CHAO',
  ]),
  fallbackIntent: 'KHONG_RO',
});

// Chữ thường, bỏ dấu tiếng Việt, đ -> d. URL ASCII giữ nguyên.
export function normalize(text, maxLength = RULE_CONFIG.maxLength) {
  if (typeof text !== 'string') return '';
  return text
    .slice(0, maxLength)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/đ/g, 'd');
}

const URL_HOST_RE = /(?<![a-z0-9@._-])(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(?:[/?#]\S*)?/g;

// Host phải là host sàn hoặc subdomain trực tiếp của nó (s.shopee.vn, vt.tiktok.com).
// shopee.vn.evil.com, fake-shopee.vn, support@shopee.vn không khớp.
export function hasSanUrl(norm, sanHosts = RULE_CONFIG.sanHosts) {
  if (typeof norm !== 'string' || norm.length === 0) return false;
  const hosts = Array.isArray(sanHosts) && sanHosts.length > 0 ? sanHosts : RULE_CONFIG.sanHosts;
  for (const m of norm.matchAll(URL_HOST_RE)) {
    const host = m[1];
    if (hosts.some((h) => host === h || host.endsWith('.' + h))) return true;
  }
  return false;
}

const SAN   = /\b(shopee|shope|lazada|tiktok|tiki|cellphones|cps)\b/;
const CODE  = /\b(ma|voucher|code)\b/;
const FOOD  = /\b(an|quan|ca phe|cafe|trua)\b/;
const AREA  = /\b(gan|hai chau|thanh khe|son tra|ngu hanh son|lien chieu|cam le|hoa vang)\b/;
const WATCH = /\b(bao|nhac|canh)\b/;
const MONEY = /\d[\d.,]*\s*(k|nghin|ngan|tr|trieu|cu|d|vnd)\b|\b\d{1,3}([.,]\d{3})+\b|\b\d{4,}\b/;
const DEAD  = /\b(khong dung duoc|ko dung duoc|k dung duoc|khong xai duoc|khong ap duoc|khong ap dung duoc|loi ma|loi voucher|loi code|het ma|het voucher|het code|het luot|ma chet|ma die)\b|\b(ma|voucher|code)\b[^\n]{0,24}\b(bi loi|het han|chet|die)\b/;
const ORDER = /\b(don(?!\s+gian\b)|giao|hoan tien|khieu nai)\b/;
const FILM  = /\b(phim|rap|suat)\b/;
const GOING = /\b(su kien|cuoi tuan|hoi an|ve xe)\b/;
const HELLO = /(?:^|\s)\/start\b|\b(chao|giup)\b/;

// "tối" (buổi tối) khác "tôi": kiểm trên chữ có dấu chuẩn NFC.
const TOI_RE = /(?<![\p{L}])tối(?![\p{L}])/u;
const hasToi = (raw) => TOI_RE.test(raw);

const RULE_MATCHERS = Object.freeze({
  TINH_GIA:    ({ norm, sanHosts }) => hasSanUrl(norm, sanHosts),
  BAO_MA_CHET: ({ norm }) => DEAD.test(norm),
  MA_SAN:      ({ norm }) => CODE.test(norm) && SAN.test(norm),
  QUAN_DN:     ({ raw, norm }) => (FOOD.test(norm) || hasToi(raw)) && AREA.test(norm),
  CANH_GIA:    ({ norm }) => WATCH.test(norm) && MONEY.test(norm),
  DON_HANG:    ({ norm }) => ORDER.test(norm),
  PHIM:        ({ norm }) => FILM.test(norm),
  DI_CHOI:     ({ norm }) => GOING.test(norm),
  CHAO:        ({ norm }) => HELLO.test(norm),
});

export function classify(text, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const maxLength = Number.isInteger(opts.maxLength) && opts.maxLength > 0
    ? opts.maxLength
    : RULE_CONFIG.maxLength;
  const sanHosts = Array.isArray(opts.sanHosts) && opts.sanHosts.length > 0
    ? opts.sanHosts
    : RULE_CONFIG.sanHosts;
  const ruleOrder = Array.isArray(opts.ruleOrder)
    ? opts.ruleOrder
    : RULE_CONFIG.ruleOrder;

  const input = typeof text === 'string' ? text.slice(0, maxLength) : '';
  const raw = input.toLowerCase().normalize('NFC');
  const norm = normalize(input, maxLength);
  const ctx = { raw, norm, sanHosts };

  for (const intentKey of ruleOrder) {
    const matcher = RULE_MATCHERS[intentKey];
    if (!matcher) {
      throw new RangeError(`Unknown intent rule in ruleOrder: ${String(intentKey)}`);
    }
    if (matcher(ctx)) {
      const meta = RULE_META[intentKey];
      return { intent: meta.intent, rule: meta.rule };
    }
  }

  const fb = RULE_META[RULE_CONFIG.fallbackIntent];
  return { intent: fb.intent, rule: fb.rule };
}

export function createClassifier(config = {}) {
  return (text) => classify(text, config);
}

// --- Copy-gate giọng JayT ---
// Cấm: dấu chấm than, "nhé", "hot", "sốc", "siêu", "hoa hồng".
export const FORBIDDEN_PATTERNS = Object.freeze([
  Object.freeze({ id: 'exclamation', label: 'dấu chấm than', pattern: /[!！]/ }),
  Object.freeze({ id: 'nhe', label: 'nhé', pattern: /(?<![\p{L}\p{N}_])(?:nhé|nhe)(?![\p{L}\p{N}_])/iu }),
  Object.freeze({ id: 'hot', label: 'hot', pattern: /(?<![\p{L}\p{N}_])hot(?![\p{L}\p{N}_])/iu }),
  Object.freeze({ id: 'soc', label: 'sốc', pattern: /(?<![\p{L}\p{N}_])(?:sốc|soc)(?![\p{L}\p{N}_])/iu }),
  Object.freeze({ id: 'sieu', label: 'siêu', pattern: /(?<![\p{L}\p{N}_])(?:siêu|sieu)(?![\p{L}\p{N}_])/iu }),
  Object.freeze({ id: 'hoa_hong', label: 'hoa hồng', pattern: /(?<![\p{L}\p{N}_])hoa\s+(?:hồng|hong)(?![\p{L}\p{N}_])/iu }),
]);

export function checkCopyGate(text) {
  const s = typeof text === 'string' ? text : '';
  const violations = [];
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(s)) violations.push(rule.id);
  }
  return { ok: violations.length === 0, violations };
}

export function assertCopyGate(text) {
  const res = checkCopyGate(text);
  if (!res.ok) {
    throw new Error(`Copy-gate violation: ${res.violations.join(', ')}`);
  }
  return text;
}

// --- Định dạng dữ liệu (không tự bịa số hay mã) ---
function cleanStr(val) {
  return typeof val === 'string' && val.trim() !== '' ? val.trim() : '';
}

export function formatVnd(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return `${Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
  }
  return cleanStr(val);
}

function formatPercent(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return `${val}%`;
  }
  const s = cleanStr(val);
  if (!s) return '';
  return s.endsWith('%') ? s : `${s}%`;
}

// --- Khuôn trả lời cho 10 ý định + trạng thái đặc biệt ---
const DEFAULT_MENU_BUTTONS = Object.freeze([
  'Dán link món',
  'Mã hôm nay',
  'Trưa nay ăn gì',
  'Canh giá',
]);

export const SPECIAL_REPLIES = Object.freeze({
  ANH: Object.freeze({
    kind: 'ANH',
    text: 'JayT đọc link nhanh hơn ảnh. Bạn gửi link món.',
    buttons: Object.freeze([]),
  }),
  QUA_NGUONG: Object.freeze({
    kind: 'QUA_NGUONG',
    text: 'JayT trả lời tiếp sau ít phút.',
    buttons: Object.freeze([]),
  }),
});

export function renderSpecialReply(kind) {
  const tpl = SPECIAL_REPLIES[kind];
  if (!tpl) {
    throw new RangeError(`Unknown special reply kind: ${String(kind)}`);
  }
  return { kind: tpl.kind, text: tpl.text, buttons: [...tpl.buttons] };
}

function renderTinhGia(d) {
  const platform = cleanStr(d.platform) || 'sàn';
  if (d.outOfStock === true || d.inStock === false) {
    return {
      intent: 'TINH_GIA',
      text: `Món này đang hết hàng trên ${platform}. JayT canh và nhắn khi có lại?`,
      buttons: ['Canh giá', 'Thôi'],
    };
  }

  const time = cleanStr(d.time);
  if (d.stale === true || (typeof d.ageMinutes === 'number' && d.ageMinutes > 120)) {
    return {
      intent: 'TINH_GIA',
      text: time ? `Giá lúc ${time}.` : 'Giá đã quá 2 giờ.',
      buttons: ['Tính lại'],
    };
  }

  const listPriceText = formatVnd(d.listPrice);
  const finalPriceText = formatVnd(d.finalPrice);
  if (d.unreadable === true || !listPriceText || !finalPriceText) {
    return {
      intent: 'TINH_GIA',
      text: 'Link này JayT chưa đọc được giá. Bạn gửi lại link món trên Shopee, Lazada, Tiki, TikTok Shop hoặc CellphoneS.',
      buttons: [],
    };
  }

  const lines = [];
  const name = cleanStr(d.name);
  const variant = cleanStr(d.variant);
  if (variant && name) {
    lines.push(`Giá mẫu ${variant} · ${name}`);
  } else if (variant) {
    lines.push(`Giá mẫu ${variant}`);
  } else if (name) {
    lines.push(name);
  }

  lines.push(`Giá ${platform} đang treo: ${listPriceText}`);

  let savedText = formatVnd(d.saved);
  if (!savedText && typeof d.listPrice === 'number' && typeof d.finalPrice === 'number' && d.listPrice > d.finalPrice) {
    savedText = formatVnd(d.listPrice - d.finalPrice);
  }
  lines.push(savedText ? `Qua JayT: ${finalPriceText}, bớt ${savedText}` : `Qua JayT: ${finalPriceText}`);

  const couponCode = cleanStr(d.couponCode);
  const couponCondition = cleanStr(d.couponCondition);
  const walletOffer = cleanStr(d.walletOffer);
  if (couponCode) {
    const couponPart = couponCondition ? `${couponCode} (${couponCondition})` : couponCode;
    lines.push(`Cách bớt: ${walletOffer ? `${couponPart} + ${walletOffer}` : couponPart}`);
  } else if (walletOffer) {
    lines.push(`Cách bớt: ${walletOffer}`);
  }

  const min30dText = formatVnd(d.min30dPrice);
  if (d.isLowest30d === true) {
    lines.push('Giá đang thấp nhất 30 ngày');
  } else if (min30dText) {
    let diffText = formatVnd(d.aboveMin30d);
    if (!diffText && typeof d.finalPrice === 'number' && typeof d.min30dPrice === 'number' && d.finalPrice > d.min30dPrice) {
      diffText = formatVnd(d.finalPrice - d.min30dPrice);
    }
    lines.push(
      diffText
        ? `Giá 30 ngày qua thấp nhất ${min30dText}, hiện cao hơn ${diffText}`
        : `Giá 30 ngày qua thấp nhất ${min30dText}`
    );
  }

  if (time) {
    lines.push(`Tính lúc ${time}`);
  }

  return {
    intent: 'TINH_GIA',
    text: lines.join('\n'),
    buttons: ['Mua qua JayT', 'Canh giá', 'Mã khác'],
  };
}

function renderMaSan(d) {
  const platform = cleanStr(d.platform) || 'sàn';
  const time = cleanStr(d.time);
  const coupons = Array.isArray(d.coupons)
    ? d.coupons.filter((c) => c && cleanStr(c.code)).slice(0, 3)
    : [];

  if (coupons.length === 0) {
    return {
      intent: 'MA_SAN',
      text: `Hiện JayT chưa có mã ${platform} còn dùng được.`,
      buttons: ['Mã sàn khác'],
    };
  }

  const header = coupons.length < 3
    ? (time
      ? `JayT chỉ có ${coupons.length} mã ${platform} còn dùng được lúc ${time}.`
      : `JayT chỉ có ${coupons.length} mã ${platform} còn dùng được.`)
    : (time
      ? `Mã ${platform} đáng chép lúc ${time}`
      : `Mã ${platform} đáng chép`);

  const lines = [header];
  const buttons = [];

  for (let i = 0; i < coupons.length; i += 1) {
    const c = coupons[i];
    const code = cleanStr(c.code);
    const details = [];

    // Tiền ghi trước, phần trăm ghi sau.
    const amount = formatVnd(c.discountAmount);
    const percent = formatPercent(c.discountPercent);
    if (amount && percent) {
      details.push(`giảm ${amount}, tức ${percent}`);
    } else if (amount) {
      details.push(`giảm ${amount}`);
    } else if (percent) {
      details.push(`giảm ${percent}`);
    }

    const minOrder = formatVnd(c.minOrder);
    if (minOrder) details.push(`đơn từ ${minOrder}`);

    const expiry = cleanStr(c.expiry);
    if (expiry) details.push(`hạn ${expiry}`);

    lines.push(`${i + 1}. ${code}${details.length > 0 ? `: ${details.join(', ')}` : ''}`);
    buttons.push(`Chép ${code}`);
  }

  return { intent: 'MA_SAN', text: lines.join('\n'), buttons };
}

function renderQuanDn(d) {
  const district = cleanStr(d.district) || 'Đà Nẵng';
  const budget = cleanStr(d.budget) || formatVnd(d.budgetVnd);
  const time = cleanStr(d.time);
  const places = Array.isArray(d.places)
    ? d.places.filter((p) => p && cleanStr(p.name)).slice(0, 3)
    : [];

  if (places.length === 0) {
    const budgetPart = budget ? ` khớp túi tiền ${budget}` : '';
    return {
      intent: 'QUAN_DN',
      text: `Giờ này JayT chưa thấy quán ${district} đang mở${budgetPart}. Bạn thử quận bên cạnh hoặc nâng túi tiền.`,
      buttons: ['Quán khác', 'Đổi túi tiền'],
    };
  }

  let header = `${places.length} quán ${district} đang mở`;
  if (time) header += ` lúc ${time}`;
  if (budget) header += `, túi tiền ${budget}`;

  const lines = [header];
  for (let i = 0; i < places.length; i += 1) {
    const p = places[i];
    const name = cleanStr(p.name);
    const dish = cleanStr(p.dish);
    const price = formatVnd(p.price);
    const closeAt = cleanStr(p.closeAt);

    const dishPart = [dish, price].filter(Boolean).join(' ');
    const tail = [dishPart, closeAt ? `đóng cửa ${closeAt}` : ''].filter(Boolean).join(', ');
    lines.push(`${i + 1}. ${name}${tail ? `: ${tail}` : ''}`);
  }

  const deliveryOffer = cleanStr(d.deliveryOffer);
  if (deliveryOffer) {
    lines.push(`Giao đồ ăn: ${deliveryOffer}`);
  }

  return {
    intent: 'QUAN_DN',
    text: lines.join('\n'),
    buttons: ['Quán khác', 'Đổi quận'],
  };
}

function renderCanhGia(d) {
  if (d.limitReached === true || (typeof d.activeCount === 'number' && d.activeCount >= 20)) {
    return {
      intent: 'CANH_GIA',
      text: 'Bạn đang canh đủ 20 món. Bỏ một món rồi thêm món mới.',
      buttons: ['Danh sách canh'],
    };
  }

  const item = cleanStr(d.item);
  const targetPrice = formatVnd(d.targetPrice);

  if (d.triggered === true) {
    const currentPrice = formatVnd(d.currentPrice);
    const platform = cleanStr(d.platform) || 'sàn';
    const label = item || 'Món bạn canh';
    const text = currentPrice && targetPrice
      ? `${label} đã xuống ${currentPrice} trên ${platform}, thấp hơn mức ${targetPrice} bạn đặt.`
      : `${label} trên ${platform} đã về mức giá bạn đặt.`;
    return { intent: 'CANH_GIA', text, buttons: ['Mua qua JayT'] };
  }

  if (item && targetPrice) {
    return {
      intent: 'CANH_GIA',
      text: `JayT canh ${item} cho bạn. Xuống dưới ${targetPrice} là JayT nhắn.`,
      buttons: [],
    };
  }

  return {
    intent: 'CANH_GIA',
    text: 'Bạn gửi tên hoặc link món kèm mức giá muốn canh để JayT theo dõi.',
    buttons: [],
  };
}

function renderBaoMaChet(d) {
  const altCode = cleanStr(d.alternativeCode);
  if (altCode) {
    return {
      intent: 'BAO_MA_CHET',
      text: `Cảm ơn bạn báo. JayT xem lại mã này trong 1 giờ. Mã khác còn dùng được: ${altCode}.`,
      buttons: [`Chép ${altCode}`],
    };
  }
  return {
    intent: 'BAO_MA_CHET',
    text: 'Cảm ơn bạn báo. JayT xem lại mã này trong 1 giờ. Hiện chưa có mã thay thế.',
    buttons: ['Mã sàn khác'],
  };
}

function renderDonHang(d) {
  const platform = cleanStr(d.platform);
  const helpUrl = cleanStr(d.helpUrl);
  let text;
  if (platform && helpUrl) {
    text = `Đơn do ${platform} giao và xử lý. Bạn mở mục Hỗ trợ trong app ${platform}: ${helpUrl}.`;
  } else if (platform) {
    text = `Đơn do ${platform} giao và xử lý. Bạn mở mục Hỗ trợ trong app ${platform}.`;
  } else {
    text = 'Đơn do sàn giao và xử lý. Bạn mở mục Hỗ trợ trong app sàn đã đặt đơn.';
  }
  return { intent: 'DON_HANG', text, buttons: [] };
}

function renderPhim(d) {
  const time = cleanStr(d.time);
  const films = Array.isArray(d.films)
    ? d.films.filter((f) => f && cleanStr(f.title))
    : [];

  if (films.length === 0) {
    return {
      intent: 'PHIM',
      text: time
        ? `Hiện JayT chưa có lịch chiếu phim ở Đà Nẵng lúc ${time}.`
        : 'Hiện JayT chưa có lịch chiếu phim ở Đà Nẵng.',
      buttons: [],
    };
  }

  const lines = [time ? `Phim đang chiếu ở Đà Nẵng lúc ${time}` : 'Phim đang chiếu ở Đà Nẵng'];
  for (let i = 0; i < films.length; i += 1) {
    const f = films[i];
    const parts = [cleanStr(f.title)];
    const cinema = cleanStr(f.cinema);
    if (cinema) parts.push(cinema);

    const nextShow = cleanStr(f.nextShow);
    const ticketPrice = formatVnd(f.ticketPrice);
    if (nextShow && ticketPrice) {
      parts.push(`suất gần nhất ${nextShow}, vé ${ticketPrice}`);
    } else if (nextShow) {
      parts.push(`suất gần nhất ${nextShow}`);
    } else if (ticketPrice) {
      parts.push(`vé ${ticketPrice}`);
    }

    lines.push(`${i + 1}. ${parts.join(' · ')}`);
  }

  return { intent: 'PHIM', text: lines.join('\n'), buttons: [] };
}

function renderDiChoi(d) {
  const period = cleanStr(d.period) || 'thời gian này';
  const events = Array.isArray(d.events)
    ? d.events.filter((e) => e && cleanStr(e.name))
    : [];

  if (events.length === 0) {
    return {
      intent: 'DI_CHOI',
      text: `JayT chưa có sự kiện nào đã xác nhận cho ${period}. Có sự kiện mới JayT nhắn bạn?`,
      buttons: ['Nhắn khi có'],
    };
  }

  const lines = [`${events.length} sự kiện ${period}`];
  for (let i = 0; i < events.length; i += 1) {
    const e = events[i];
    const parts = [cleanStr(e.name)];
    const datetime = cleanStr(e.datetime);
    const venue = cleanStr(e.venue);
    if (datetime) parts.push(datetime);
    if (venue) parts.push(venue);

    const priceText = e.isFree === true ? 'Miễn phí' : formatVnd(e.price);
    if (priceText) parts.push(priceText);

    lines.push(`${i + 1}. ${parts.join(' · ')}`);
  }

  return { intent: 'DI_CHOI', text: lines.join('\n'), buttons: [] };
}

function renderChao() {
  return {
    intent: 'CHAO',
    text: 'JayT đây. Dán link món để biết giá cuối, hoặc chọn một việc bên dưới.',
    buttons: [...DEFAULT_MENU_BUTTONS],
  };
}

function renderKhongRo() {
  return {
    intent: 'KHONG_RO',
    text: 'JayT chưa chắc câu này. Bạn thử một trong các việc sau',
    buttons: [...DEFAULT_MENU_BUTTONS],
  };
}

const RENDERERS = Object.freeze({
  TINH_GIA: renderTinhGia,
  MA_SAN: renderMaSan,
  QUAN_DN: renderQuanDn,
  CANH_GIA: renderCanhGia,
  BAO_MA_CHET: renderBaoMaChet,
  DON_HANG: renderDonHang,
  PHIM: renderPhim,
  DI_CHOI: renderDiChoi,
  CHAO: renderChao,
  KHONG_RO: renderKhongRo,
});

export function renderReply(intent, data = {}, options = {}) {
  const key = intent == null || intent === '' ? 'KHONG_RO' : intent;
  const renderer = RENDERERS[key];
  if (!renderer) {
    throw new RangeError(`Unknown intent for renderReply: ${String(intent)}`);
  }
  const safeData = data && typeof data === 'object' ? data : {};
  const result = renderer(safeData);

  if (options && options.enforceCopyGate === true) {
    assertCopyGate(result.text);
    for (const btn of result.buttons) {
      assertCopyGate(btn);
    }
  }
  return result;
}
