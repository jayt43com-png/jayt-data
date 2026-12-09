import { formatVnIso } from './time-vn.mjs';
import {
  stripHtmlTags,
  extractAttr,
  resolveUrl,
  extractElementsByClass,
  extractJsonLdObjects,
  extractBestImageUrl,
} from './html-utils.mjs';
import { sanitizeRawCopy, normalizeSpaces, parseVndToken } from './parser-f4.mjs';
import {
  DEFAULT_MAX_PAGES_PER_RUN,
  DEFAULT_PAGE_TIMEOUT_MS,
  RENDER_STATUS,
  createRenderSession,
  isRenderEnabled,
} from '../san-render.mjs';

// Danh ba nguon tu BAO_CAO_DO_NGUON_SAN.md (09/12).
// Chi bat 4 nguon cong khai doc duoc; cac nguon bi 403/JS/404/500 ghi ro, khong vuot chan.
export const SOURCE_REGISTRY = [
  {
    id: 'pasgo_danang',
    name: 'Pasgo Đà Nẵng',
    machine: 'F3',
    status: 'active',
    url: 'https://pasgo.vn/da-nang/nha-hang',
    probeNote: 'HTTP 200 từ máy nhà (10 kèo giảm, 17 lần nhắc Đà Nẵng); cần kiểm chứng thêm từ IP GitHub Actions',
  },
  {
    id: 'pizzahut',
    name: 'Pizza Hut',
    machine: 'F1',
    status: 'active',
    url: 'https://pizzahut.vn/khuyen-mai',
    probeNote: 'HTTP 200 từ máy nhà (3 mua 1 tặng 1, 4 giảm); cần kiểm chứng thêm từ IP GitHub Actions',
  },
  {
    id: 'grabfood',
    name: 'GrabFood',
    machine: 'F2',
    status: 'active',
    url: 'https://food.grab.com/vn/vi/',
    probeNote: 'HTTP 200 từ máy nhà (có kèo 0đ); cần kiểm chứng thêm từ IP GitHub Actions',
  },
  {
    id: 'telegram_shopeefood',
    name: 'Telegram ShopeeFood công khai',
    machine: 'F2',
    status: 'active_when_url_configured',
    urlEnv: 'SAN_TELEGRAM_SHOPEEFOOD_URL',
    url: null,
    probeNote: 'HTTP 200 từ máy nhà (18 kèo giảm); đọc khi cấu hình URL công khai t.me/s/<kenh>',
  },
  {
    id: 'highlands',
    name: 'Highlands Coffee',
    machine: 'F1',
    status: 'blocked_403',
    url: null,
    probeNote: 'HTTP 403 với máy; có hướng Zalo OA công khai, không vượt chặn',
  },
  {
    id: 'mcdonalds',
    name: "McDonald's",
    machine: 'F1',
    status: 'blocked_403',
    url: null,
    probeNote: 'HTTP 403 với máy, không vượt chặn',
  },
  {
    id: 'lotteria',
    name: 'Lotteria',
    machine: 'F1',
    status: 'js_rendered',
    url: null,
    probeNote: 'Trang tải bằng JS, cần API JSON công khai riêng',
  },
  {
    id: 'kfc',
    name: 'KFC',
    machine: 'F1',
    status: 'js_rendered',
    url: null,
    probeNote: 'Trang tải bằng JS, cần API JSON công khai riêng',
  },
  {
    id: 'shopeefood_web',
    name: 'ShopeeFood web',
    machine: 'F2',
    status: 'js_rendered',
    url: null,
    probeNote: 'Trang tải bằng JS, tạm đọc qua nguồn Telegram ShopeeFood công khai',
  },
  {
    id: 'dominos',
    name: "Domino's Pizza",
    machine: 'F1',
    status: 'http_404',
    url: null,
    probeNote: 'HTTP 404 do đường dẫn khuyến mãi chưa đúng',
  },
  {
    id: 'golden_gate',
    name: 'Golden Gate (Gogi, Kichi)',
    machine: 'F1',
    status: 'http_404',
    url: null,
    probeNote: 'HTTP 404 do đường dẫn khuyến mãi chưa đúng',
  },
  {
    id: 'be',
    name: 'Be / BeFood',
    machine: 'F2',
    status: 'http_500',
    url: null,
    probeNote: 'HTTP 500 khi dò nguồn, tạm dừng để tránh kéo lỗi',
  },
  {
    id: 'phuc_long',
    name: 'Phúc Long',
    machine: 'F1',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'starbucks',
    name: 'Starbucks',
    machine: 'F1',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'gong_cha',
    name: 'Gong Cha',
    machine: 'F1',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'the_coffee_house',
    name: 'The Coffee House',
    machine: 'F1',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'jollibee',
    name: 'Jollibee',
    machine: 'F1',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'pizza_4ps',
    name: "Pizza 4P's",
    machine: 'F1',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'katinat',
    name: 'Katinat',
    machine: 'F1',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
];

export function detectBlockOrCaptcha(status, html = '') {
  if (status === 403) return { blocked: true, statusCode: 403, reason: 'blocked_403' };
  if (status === 429) return { blocked: true, statusCode: 429, reason: 'rate_limited_429' };
  if (status === 404) return { blocked: true, statusCode: 404, reason: 'http_404' };
  if (status >= 500) return { blocked: true, statusCode: status, reason: 'http_5xx' };
  if (status < 200 || status >= 300) {
    return { blocked: true, statusCode: status, reason: `http_${status}` };
  }

  const sample = String(html || '').slice(0, 25000).toLowerCase();
  const captchaMarkers = [
    'cf-challenge',
    'challenge-platform',
    'just a moment...',
    'verify you are human',
    'g-recaptcha',
    'h-captcha',
    'cf-turnstile',
    'attention required! | cloudflare',
    'access denied',
  ];
  for (const marker of captchaMarkers) {
    if (sample.includes(marker)) {
      return { blocked: true, statusCode: status, reason: 'captcha_detected', marker };
    }
  }
  return { blocked: false, statusCode: status, reason: null };
}

function parseOptionalNumber(val) {
  if (val === null || val === undefined || val === '') return undefined;
  const n = Number(val);
  if (Number.isFinite(n)) return n;
  const parsed = parseVndToken(String(val), 'd');
  return parsed !== null ? parsed : undefined;
}

function extractCardBlocks(html) {
  if (typeof html !== 'string' || !html) return [];
  const articles = [];
  const articleRe = /<article\b[^>]*>[\s\S]*?<\/article>/gi;
  let m;
  while ((m = articleRe.exec(html)) !== null) {
    articles.push(m[0]);
  }
  if (articles.length > 0) return articles;

  return extractElementsByClass(
    html,
    'div',
    /(?:promo-card|promotion-item|wapitem|deal-card|offer-card|restaurant-item|pasgo-card)/i
  );
}

function extractGenericCards(html, baseUrl) {
  const cards = [];
  const blocks = extractCardBlocks(html);

  for (const block of blocks) {
    const openTag = (/^<[a-z0-9]+\b[^>]*>/i.exec(block) || [''])[0];
    const headingMatch = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(block);
    const linkTagMatch = /<a\b[^>]*>/i.exec(block);
    const imgTagMatch = /<img\b[^>]*>/i.exec(block);

    const rawTitle =
      (headingMatch ? stripHtmlTags(headingMatch[1]) : '') ||
      extractAttr(openTag, 'data-title') ||
      (linkTagMatch ? extractAttr(linkTagMatch[0], 'title') : '') ||
      (imgTagMatch ? extractAttr(imgTagMatch[0], 'alt') : '');

    const title = sanitizeRawCopy(rawTitle);
    const description = sanitizeRawCopy(stripHtmlTags(block));
    if (!title && !description) continue;

    const rawHref = linkTagMatch ? extractAttr(linkTagMatch[0], 'href') : null;
    const href = resolveUrl(rawHref, baseUrl) || baseUrl;
    const imageUrl = extractBestImageUrl(block, baseUrl);

    cards.push({
      title: title || description.slice(0, 120),
      description,
      href,
      imageUrl,
      expiresAt: extractAttr(openTag, 'data-expires') || undefined,
      startsAt: extractAttr(openTag, 'data-starts') || undefined,
      timeWindow: extractAttr(openTag, 'data-window') || undefined,
      voucherCode: extractAttr(openTag, 'data-code') || undefined,
      district: extractAttr(openTag, 'data-district') || undefined,
      dealPrice: parseOptionalNumber(extractAttr(openTag, 'data-price')),
      originalPrice: parseOptionalNumber(extractAttr(openTag, 'data-original-price')),
    });
  }

  if (cards.length === 0) {
    const ldObjects = extractJsonLdObjects(html);
    for (const obj of ldObjects) {
      const list = Array.isArray(obj.itemListElement) ? obj.itemListElement : [obj];
      for (const entry of list) {
        const item = entry?.item || entry;
        if (!item || typeof item !== 'object') continue;
        const typeStr = String(item['@type'] || '').toLowerCase();
        if (!typeStr.includes('offer') && !typeStr.includes('event') && !typeStr.includes('product')) {
          continue;
        }
        const title = sanitizeRawCopy(String(item.name || item.headline || ''));
        const description = sanitizeRawCopy(String(item.description || title));
        if (!title) continue;
        const imageRaw = Array.isArray(item.image) ? item.image[0] : item.image;
        const imageStr = typeof imageRaw === 'string' ? imageRaw : imageRaw?.url || null;
        cards.push({
          title,
          description,
          href: resolveUrl(String(item.url || ''), baseUrl) || baseUrl,
          imageUrl: resolveUrl(String(imageStr || ''), baseUrl),
          expiresAt: item.validThrough || item.priceValidUntil || undefined,
          startsAt: item.validFrom || undefined,
          dealPrice: parseOptionalNumber(item.price ?? item.offers?.price),
        });
      }
    }
  }

  return cards;
}

export function parsePizzaHutHtml(html, meta = {}) {
  const sourceUrl = meta.sourceUrl || 'https://pizzahut.vn/khuyen-mai';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  return extractGenericCards(html, sourceUrl).map((card) => ({
    sourceId: 'pizzahut',
    machine: 'F1',
    brand: 'Pizza Hut',
    deliveryApp: null,
    itemKind: 'food',
    title: card.title,
    description: card.description,
    sourceUrl,
    destinationUrl: card.href || sourceUrl,
    imageUrl: card.imageUrl || '',
    expiresAt: card.expiresAt,
    startsAt: card.startsAt,
    timeWindow: card.timeWindow,
    voucherCode: card.voucherCode,
    district: card.district,
    dealPrice: card.dealPrice,
    originalPrice: card.originalPrice,
    checkedAt,
  }));
}

export function parseGrabFoodHtml(html, meta = {}) {
  const sourceUrl = meta.sourceUrl || 'https://food.grab.com/vn/vi/';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  return extractGenericCards(html, sourceUrl).map((card) => ({
    sourceId: 'grabfood',
    machine: 'F2',
    brand: 'GrabFood',
    deliveryApp: 'GrabFood',
    title: card.title,
    description: card.description,
    sourceUrl,
    destinationUrl: card.href || sourceUrl,
    imageUrl: card.imageUrl || '',
    expiresAt: card.expiresAt,
    startsAt: card.startsAt,
    timeWindow: card.timeWindow,
    voucherCode: card.voucherCode,
    district: card.district,
    dealPrice: card.dealPrice,
    originalPrice: card.originalPrice,
    checkedAt,
  }));
}

export function parsePasgoDanangHtml(html, meta = {}) {
  const sourceUrl = meta.sourceUrl || 'https://pasgo.vn/da-nang/nha-hang';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  return extractGenericCards(html, sourceUrl).map((card) => ({
    sourceId: 'pasgo_danang',
    machine: 'F3',
    brand: 'Pasgo',
    deliveryApp: 'Pasgo',
    locationScope: 'danang',
    itemKind: 'food',
    title: card.title,
    description: card.description,
    sourceUrl,
    destinationUrl: card.href || sourceUrl,
    imageUrl: card.imageUrl || '',
    expiresAt: card.expiresAt,
    startsAt: card.startsAt,
    timeWindow: card.timeWindow,
    voucherCode: card.voucherCode,
    district: card.district,
    dealPrice: card.dealPrice,
    originalPrice: card.originalPrice,
    checkedAt,
  }));
}

export function parseTelegramShopeeFoodHtml(html, meta = {}) {
  const baseUrl = meta.sourceUrl || 'https://t.me/s/';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  if (typeof html !== 'string' || !html) return [];

  let blocks = extractElementsByClass(html, 'div', /\btgme_widget_message_wrap\b/i);
  if (blocks.length === 0) {
    blocks = extractElementsByClass(html, 'div', /\btgme_widget_message\b/i);
  }

  const results = [];
  for (const block of blocks) {
    const textMatch =
      /<div[^>]*class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block);
    if (!textMatch) continue;
    const textHtml = textMatch[1] || '';
    const plain = stripHtmlTags(textHtml);
    const lines = plain
      .split('\n')
      .map((line) => sanitizeRawCopy(line))
      .filter(Boolean);
    if (lines.length === 0) continue;

    const title = lines[0].slice(0, 160);
    const description = normalizeSpaces(lines.join(' '));
    const imageUrl = extractBestImageUrl(block, baseUrl) || '';

    const dateLinkMatch =
      /<a[^>]*class="[^"]*tgme_widget_message_date[^"]*"[^>]*>/i.exec(block);
    const postUrl =
      (dateLinkMatch && resolveUrl(extractAttr(dateLinkMatch[0], 'href'), baseUrl)) || baseUrl;

    let destinationUrl = null;
    const aTagRe = /<a\b[^>]*>/gi;
    let am;
    while ((am = aTagRe.exec(textHtml)) !== null) {
      const href = resolveUrl(extractAttr(am[0], 'href'), baseUrl);
      if (!href) continue;
      try {
        const host = new URL(href).hostname.toLowerCase();
        if (host !== 't.me' && host !== 'telegram.me') {
          destinationUrl = href;
          break;
        }
      } catch {
        // Skip invalid URLs
      }
    }

    results.push({
      sourceId: 'telegram_shopeefood',
      machine: 'F2',
      brand: 'ShopeeFood',
      deliveryApp: 'ShopeeFood',
      title,
      description,
      sourceUrl: postUrl,
      destinationUrl: destinationUrl || postUrl,
      imageUrl,
      checkedAt,
    });
  }

  return results;
}

const SOURCE_DEAL_DEFAULTS = {
  pizzahut: { sourceId: 'pizzahut', machine: 'F1', brand: 'Pizza Hut', deliveryApp: null, itemKind: 'food' },
  grabfood: { sourceId: 'grabfood', machine: 'F2', brand: 'GrabFood', deliveryApp: 'GrabFood' },
  pasgo_danang: {
    sourceId: 'pasgo_danang',
    machine: 'F3',
    brand: 'Pasgo',
    deliveryApp: 'Pasgo',
    locationScope: 'danang',
    itemKind: 'food',
  },
};

const DEAL_TEXT_SIGNAL_RE =
  /(?:giảm|ưu\s*đãi|khuyến\s*mãi|mua\s*\d+\s*tặng|tặng|combo|voucher|freeship|miễn\s*phí|0\s*[đd]|\d+\s*%|deal|promo|offer|buffet)/i;

function pickFirstNonEmptyString(obj, keys) {
  for (const key of keys) {
    const val = obj?.[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function pickVoucherCode(obj) {
  const raw = pickFirstNonEmptyString(obj, ['voucherCode', 'promoCode', 'couponCode', 'maGiamGia']);
  if (raw && /^[A-Za-z0-9_-]{3,32}$/.test(raw)) {
    return raw;
  }
  return undefined;
}

function hasDealJsonSignal(obj, title, description) {
  if (!obj || typeof obj !== 'object') return false;
  const signalKeys = [
    'discount',
    'discountPercent',
    'discountAmount',
    'discountText',
    'promoDescription',
    'promotionDescription',
    'offerDescription',
    'voucherCode',
    'promoCode',
    'couponCode',
    'maGiamGia',
    'uuDai',
    'khuyenMai',
    'giamGia',
    'dealPrice',
    'salePrice',
    'promoPrice',
    'originalPrice',
    'minSpend',
    'validUntil',
    'validThrough',
    'expiresAt',
    'expiredAt',
    'endDate',
  ];
  for (const key of signalKeys) {
    const val = obj[key];
    if (val !== undefined && val !== null && val !== '' && val !== false) {
      return true;
    }
  }
  if (obj.hasPromo === true || obj.promo?.hasPromo === true) return true;
  return DEAL_TEXT_SIGNAL_RE.test(`${title} ${description}`);
}

export function extractDealsFromJsonResponses(jsonResponses, src = {}, meta = {}) {
  if (!Array.isArray(jsonResponses) || jsonResponses.length === 0) return [];
  const sourceId = src?.id || 'unknown';
  const sourceUrl = meta.sourceUrl || src?.url || '';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  const defaults = SOURCE_DEAL_DEFAULTS[sourceId] || {
    sourceId,
    machine: src?.machine || 'F1',
    brand: src?.name || sourceId,
    deliveryApp: null,
  };

  const results = [];
  const seen = new Set();
  const skipNodes = new WeakSet();
  const maxItems = 80;

  function addDeal(deal) {
    if (results.length >= maxItems || !deal?.title) return;
    const key = `${deal.title.toLowerCase()}|${(deal.destinationUrl || '').toLowerCase()}|${deal.voucherCode || ''}|${deal.dealPrice ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({
      ...defaults,
      ...deal,
      sourceUrl,
      destinationUrl: deal.destinationUrl || sourceUrl,
      imageUrl: deal.imageUrl || '',
      checkedAt,
    });
  }

  function walk(node, depth, budget) {
    if (
      !node ||
      typeof node !== 'object' ||
      depth > 8 ||
      budget.visited >= 3000 ||
      results.length >= maxItems ||
      skipNodes.has(node)
    ) {
      return;
    }
    budget.visited += 1;

    if (Array.isArray(node)) {
      for (const child of node) {
        walk(child, depth + 1, budget);
        if (budget.visited >= 3000 || results.length >= maxItems) return;
      }
      return;
    }

    if (node.merchantBrief && typeof node.merchantBrief === 'object') {
      const brief = node.merchantBrief;
      const promoText =
        typeof brief.promo?.description === 'string'
          ? brief.promo.description
          : typeof brief.promo?.title === 'string'
            ? brief.promo.title
            : '';
      const hasPromo = brief.promo?.hasPromo === true || Boolean(promoText);
      if (hasPromo) {
        const title = sanitizeRawCopy(
          String(brief.displayName || node.address?.name || node.name || '')
        );
        const description = sanitizeRawCopy([title, promoText].filter(Boolean).join(' - '));
        if (title) {
          const rawHref = pickFirstNonEmptyString(node, ['url', 'webUrl', 'deepLink', 'link']) ||
            pickFirstNonEmptyString(brief, ['url', 'webUrl']);
          const rawImg = pickFirstNonEmptyString(brief, ['photoHref', 'smallPhotoHref', 'imageUrl']);
          addDeal({
            title,
            description: description || title,
            destinationUrl: resolveUrl(rawHref, sourceUrl) || sourceUrl,
            imageUrl: resolveUrl(rawImg, sourceUrl) || '',
            district: pickFirstNonEmptyString(node, ['district', 'districtName']) || undefined,
          });
          skipNodes.add(brief);
          if (brief.promo && typeof brief.promo === 'object') {
            skipNodes.add(brief.promo);
          }
        }
      }
    }

    const rawTitle = pickFirstNonEmptyString(node, [
      'promoTitle',
      'promotionTitle',
      'dealTitle',
      'offerTitle',
      'campaignName',
      'tieuDe',
      'tenChuongTrinh',
      'tenNhaHang',
      'restaurantName',
      'merchantName',
      'title',
      'name',
    ]);

    if (rawTitle && rawTitle.length >= 3 && rawTitle.length <= 240) {
      const rawDesc =
        pickFirstNonEmptyString(node, [
          'promoDescription',
          'promotionDescription',
          'offerDescription',
          'description',
          'shortDescription',
          'summary',
          'subTitle',
          'subtitle',
          'uuDai',
          'khuyenMai',
          'discountText',
        ]) ||
        (typeof node.promo?.description === 'string' ? node.promo.description.trim() : '');
      const extraDiscount = pickFirstNonEmptyString(node, ['discountText', 'uuDai', 'giamGia']);
      const mergedDesc =
        extraDiscount && rawDesc && !rawDesc.includes(extraDiscount)
          ? `${rawDesc} ${extraDiscount}`
          : rawDesc || extraDiscount || rawTitle;

      const title = sanitizeRawCopy(rawTitle);
      const description = sanitizeRawCopy(mergedDesc);

      if (title && title.length >= 3 && hasDealJsonSignal(node, title, description)) {
        const slugUrl = typeof node.slug === 'string' && node.slug.startsWith('/') ? node.slug : '';
        const rawHref =
          pickFirstNonEmptyString(node, ['url', 'link', 'href', 'deepLink', 'webUrl', 'detailUrl']) ||
          slugUrl;
        const firstImage = Array.isArray(node.images) && typeof node.images[0] === 'string' ? node.images[0] : '';
        const rawImg =
          pickFirstNonEmptyString(node, [
            'imageUrl',
            'image',
            'photoUrl',
            'photoHref',
            'thumbnail',
            'bannerUrl',
            'coverImage',
            'imgUrl',
          ]) || firstImage;

        addDeal({
          title,
          description: description || title,
          destinationUrl: resolveUrl(rawHref, sourceUrl) || sourceUrl,
          imageUrl: resolveUrl(rawImg, sourceUrl) || '',
          expiresAt:
            pickFirstNonEmptyString(node, [
              'expiresAt',
              'expiredAt',
              'endDate',
              'endTime',
              'validThrough',
              'validUntil',
            ]) || undefined,
          startsAt:
            pickFirstNonEmptyString(node, ['startsAt', 'startDate', 'startTime', 'validFrom']) || undefined,
          timeWindow: pickFirstNonEmptyString(node, ['timeWindow', 'khungGio']) || undefined,
          voucherCode: pickVoucherCode(node),
          district: pickFirstNonEmptyString(node, ['district', 'districtName', 'quan', 'area']) || undefined,
          dealPrice: parseOptionalNumber(
            node.dealPrice ?? node.salePrice ?? node.promoPrice ?? node.discountPrice ?? node.price
          ),
          originalPrice: parseOptionalNumber(
            node.originalPrice ?? node.oldPrice ?? node.listPrice ?? node.basePrice ?? node.regularPrice
          ),
        });
      }
    }

    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') {
        walk(val, depth + 1, budget);
        if (budget.visited >= 3000 || results.length >= maxItems) return;
      }
    }
  }

  for (const entry of jsonResponses) {
    if (!entry || results.length >= maxItems) continue;
    let payload = entry && typeof entry === 'object' && 'data' in entry ? entry.data : entry;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        continue;
      }
    }
    if (!payload || typeof payload !== 'object') continue;
    walk(payload, 0, { visited: 0 });
  }

  return results;
}

const PARSERS_BY_SOURCE_ID = {
  pasgo_danang: parsePasgoDanangHtml,
  pizzahut: parsePizzaHutHtml,
  grabfood: parseGrabFoodHtml,
  telegram_shopeefood: parseTelegramShopeeFoodHtml,
};

export async function harvestSources(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const nowDate = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const checkedAt = formatVnIso(nowDate);
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 15000;
  const env = options.env || process.env;
  const sourceList = Array.isArray(options.sources) ? options.sources : SOURCE_REGISTRY;

  const renderEnabled = options.render === true || (options.render !== false && isRenderEnabled(env));
  const renderTimeoutMs = Number.isFinite(options.renderTimeoutMs)
    ? options.renderTimeoutMs
    : DEFAULT_PAGE_TIMEOUT_MS;
  const maxRenderPages = Number.isFinite(options.maxRenderPages)
    ? options.maxRenderPages
    : DEFAULT_MAX_PAGES_PER_RUN;
  const createSession =
    typeof options.createRenderSession === 'function' ? options.createRenderSession : createRenderSession;
  let renderSession = options.renderSession || null;
  let ownsRenderSession = false;

  const rawDeals = [];
  const sourceReports = [];

  try {
    for (const src of sourceList) {
      if (!src || typeof src !== 'object') continue;
      const resolvedUrl = src.url || (src.urlEnv && env ? env[src.urlEnv] : null) || null;

      if (src.status !== 'active' && src.status !== 'active_when_url_configured') {
        sourceReports.push({
          id: src.id,
          name: src.name,
          machine: src.machine,
          status: 'skipped_known_issue',
          knownIssue: src.status,
          note: src.probeNote || '',
          httpCode: null,
          rawCount: 0,
          checkedAt,
        });
        continue;
      }

      if (!resolvedUrl) {
        sourceReports.push({
          id: src.id,
          name: src.name,
          machine: src.machine,
          status: 'skipped_missing_url',
          knownIssue: 'url_not_configured',
          note: src.probeNote || 'Chưa cấu hình URL công khai',
          httpCode: null,
          rawCount: 0,
          checkedAt,
        });
        continue;
      }

      const parser = typeof src.parser === 'function' ? src.parser : PARSERS_BY_SOURCE_ID[src.id];
      if (typeof parser !== 'function') {
        sourceReports.push({
          id: src.id,
          name: src.name,
          machine: src.machine,
          status: 'error_no_parser',
          httpCode: null,
          rawCount: 0,
          checkedAt,
        });
        continue;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(resolvedUrl, {
          method: 'GET',
          headers: {
            'user-agent': 'JayT-SanAnUong-Bot/1.0 (+https://jayt43.com/san; public-feed-reader)',
            accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
            'accept-language': 'vi-VN,vi;q=0.9,en;q=0.5',
          },
          signal: controller.signal,
        });
        const httpCode = Number(response?.status || 0);
        const html = typeof response?.text === 'function' ? await response.text() : '';
        clearTimeout(timer);
        const blockCheck = detectBlockOrCaptcha(httpCode, html);

        if (blockCheck.blocked) {
          sourceReports.push({
            id: src.id,
            name: src.name,
            machine: src.machine,
            url: resolvedUrl,
            status: blockCheck.reason,
            httpCode,
            rawCount: 0,
            marker: blockCheck.marker || null,
            note: 'Dừng đọc nguồn theo quy tắc không vượt chặn IP hay captcha',
            checkedAt,
          });
          continue;
        }

        let parsed = parser(html, { sourceUrl: resolvedUrl, checkedAt, now: nowDate }) || [];
        let finalStatus = parsed.length > 0 ? 'ok' : 'empty_200';
        let finalHttpCode = httpCode;
        let renderUsed = false;
        let renderStatus = null;
        let renderSource = null;
        let blockMarker = null;
        let blockType = null;
        let extraNote = null;

        const shouldRender =
          renderEnabled &&
          parsed.length === 0 &&
          src.id !== 'telegram_shopeefood' &&
          src.skipRender !== true;

        if (shouldRender) {
          if (!renderSession) {
            renderSession = createSession({
              maxPages: maxRenderPages,
              pageTimeoutMs: renderTimeoutMs,
              env,
            });
            ownsRenderSession = true;
          }
          const rendered = await renderSession.renderPage(resolvedUrl, { pageTimeoutMs: renderTimeoutMs });
          renderStatus = rendered?.status || null;

          if (rendered?.status === RENDER_STATUS.BLOCKED || rendered?.blocked) {
            renderUsed = true;
            finalStatus = 'blocked';
            finalHttpCode = rendered.httpStatus || httpCode;
            blockType = rendered.blockType || null;
            blockMarker = rendered.marker || null;
            extraNote =
              rendered.reason || 'Dừng đọc nguồn do gặp captcha hoặc yêu cầu đăng nhập khi dựng trang';
          } else if (rendered?.status === RENDER_STATUS.TIMEOUT) {
            renderUsed = true;
            finalStatus = 'render_timeout';
            finalHttpCode = rendered.httpStatus || httpCode;
            extraNote = rendered.reason || `Quá trần thời gian dựng trang (${renderTimeoutMs} ms)`;
          } else if (rendered?.ok) {
            renderUsed = true;
            finalHttpCode = rendered.httpStatus || httpCode;
            const fromJson = extractDealsFromJsonResponses(rendered.jsonResponses, src, {
              sourceUrl: resolvedUrl,
              checkedAt,
              now: nowDate,
            });
            if (fromJson.length > 0) {
              parsed = fromJson;
              finalStatus = 'ok';
              renderSource = 'xhr_json';
            } else {
              const domBlock = detectBlockOrCaptcha(finalHttpCode, rendered.html);
              if (domBlock.blocked) {
                finalStatus = 'blocked';
                blockMarker = domBlock.marker || domBlock.reason;
                extraNote = 'Dừng đọc nguồn theo quy tắc không vượt chặn IP hay captcha';
              } else {
                const fromDom =
                  parser(rendered.html, { sourceUrl: resolvedUrl, checkedAt, now: nowDate }) || [];
                parsed = fromDom;
                finalStatus = parsed.length > 0 ? 'ok' : 'empty_200';
                renderSource = parsed.length > 0 ? 'dom' : 'none';
              }
            }
          } else if (rendered?.reason) {
            extraNote = rendered.reason;
          }
        }

        for (const item of parsed) {
          rawDeals.push(item);
        }

        sourceReports.push({
          id: src.id,
          name: src.name,
          machine: src.machine,
          url: resolvedUrl,
          status: finalStatus,
          httpCode: finalHttpCode,
          rawCount: parsed.length,
          ...(blockMarker ? { marker: blockMarker } : {}),
          ...(blockType ? { blockType } : {}),
          ...(extraNote ? { note: extraNote } : {}),
          ...(renderEnabled ? { renderUsed, renderStatus, renderSource } : {}),
          checkedAt,
        });
      } catch (err) {
        sourceReports.push({
          id: src.id,
          name: src.name,
          machine: src.machine,
          url: resolvedUrl,
          status: 'fetch_error',
          httpCode: null,
          rawCount: 0,
          error: err instanceof Error ? err.message : String(err),
          checkedAt,
        });
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    if (ownsRenderSession && renderSession && typeof renderSession.close === 'function') {
      await renderSession.close();
    }
  }

  return { rawDeals, sourceReports, checkedAt };
}
