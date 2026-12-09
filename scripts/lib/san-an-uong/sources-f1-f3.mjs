import fs from 'node:fs/promises';
import path from 'node:path';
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

// Danh bạ nguồn Săn ăn uống cập nhật sau run 48345007709 (09/12).
// F1 = tệp ưu đãi Đà Nẵng có sẵn trong jayt-data; F2 = trang khuyến mãi chuỗi lớn tại Đà Nẵng; F3 = t.me/s/<kenh> và Pasgo. Bỏ GrabFood do bị chặn.
export const SOURCE_REGISTRY = [
  {
    id: 'danang_local_deals',
    name: 'Ưu đãi Đà Nẵng trong jayt-data (Highlands và quán)',
    machine: 'F1',
    kind: 'local_file',
    status: 'active',
    fileEnv: 'SAN_F1_LOCAL_FILE',
    searchDirs: ['data', 'state'],
    url: null,
    probeNote: 'Đọc tệp ưu đãi Đà Nẵng sẵn có trong data/ hoặc state/ (nguồn 3 kèo Highlands trên /san)',
  },
  {
    id: 'telegram_shopeefood',
    name: 'Telegram kênh ưu đãi ăn uống công khai',
    machine: 'F3',
    status: 'active_when_url_configured',
    urlEnv: 'SAN_TELEGRAM_F3_URLS',
    fallbackUrlEnv: 'SAN_TELEGRAM_SHOPEEFOOD_URL',
    url: null,
    skipRender: true,
    probeNote: 'HTTP 200 từ máy nhà (18 kèo giảm); đọc một hoặc nhiều URL công khai t.me/s/<kenh>',
  },
  {
    id: 'pizzahut',
    name: 'Pizza Hut',
    machine: 'F2',
    status: 'active',
    urlEnv: 'SAN_F2_PIZZAHUT_URL',
    url: 'https://pizzahut.vn/order/deals',
    candidateUrls: [
      'https://pizzahut.vn/order/deals',
      'https://pizzahut.vn/promotions',
      'https://pizzahut.vn/promotion',
    ],
    itemKind: 'food',
    probeNote: 'Run 48345007709: /khuyen-mai trả HTTP 404 trên GitHub; chuyển sang thử các URL khuyến mãi công khai mới',
  },
  {
    id: 'dominos',
    name: "Domino's Pizza",
    machine: 'F2',
    status: 'active',
    urlEnv: 'SAN_F2_DOMINOS_URL',
    url: 'https://dominos.vn/voucher',
    candidateUrls: [
      'https://dominos.vn/voucher',
      'https://dominos.vn/promotions',
      'https://dominos.vn/khuyen-mai',
    ],
    itemKind: 'food',
    probeNote: 'Đường dẫn cũ HTTP 404; thử các URL ưu đãi công khai mới kèm Playwright nếu là trang JS',
  },
  {
    id: 'kfc',
    name: 'KFC',
    machine: 'F2',
    status: 'active',
    urlEnv: 'SAN_F2_KFC_URL',
    url: 'https://kfcvietnam.com.vn/menu/hot-deal',
    candidateUrls: [
      'https://kfcvietnam.com.vn/menu/hot-deal',
      'https://kfcvietnam.com.vn/khuyen-mai',
    ],
    itemKind: 'food',
    probeNote: 'HTTP 200 trang JS từ máy nhà; bật đọc qua Playwright bắt JSON/DOM công khai',
  },
  {
    id: 'lotteria',
    name: 'Lotteria',
    machine: 'F2',
    status: 'active',
    urlEnv: 'SAN_F2_LOTTERIA_URL',
    url: 'https://www.lotteria.vn/promotion',
    candidateUrls: [
      'https://www.lotteria.vn/promotion',
      'https://www.lotteria.vn/khuyen-mai',
    ],
    itemKind: 'food',
    probeNote: 'HTTP 200 trang JS từ máy nhà; bật đọc qua Playwright bắt JSON/DOM công khai',
  },
  {
    id: 'phuc_long',
    name: 'Phúc Long',
    machine: 'F2',
    status: 'active',
    urlEnv: 'SAN_F2_PHUCLONG_URL',
    url: 'https://phuclong.com.vn/khuyen-mai',
    candidateUrls: [
      'https://phuclong.com.vn/khuyen-mai',
      'https://phuclong.com.vn/tin-tuc',
    ],
    itemKind: 'drink',
    probeNote: 'Trang chủ 200 không có dấu hiệu; chuyển sang URL trang khuyến mãi và tin tức công khai',
  },
  {
    id: 'jollibee',
    name: 'Jollibee',
    machine: 'F2',
    status: 'active',
    urlEnv: 'SAN_F2_JOLLIBEE_URL',
    url: 'https://jollibee.com.vn/khuyen-mai',
    candidateUrls: [
      'https://jollibee.com.vn/khuyen-mai',
      'https://jollibee.com.vn/tin-tuc',
    ],
    itemKind: 'food',
    probeNote: 'Trang chủ 200 không có dấu hiệu; chuyển sang URL trang khuyến mãi và tin tức công khai',
  },
  {
    id: 'pasgo_danang',
    name: 'Pasgo Đà Nẵng',
    machine: 'F3',
    status: 'active',
    url: 'https://pasgo.vn/da-nang/nha-hang',
    probeNote: 'Máy nhà HTTP 200 (10 kèo giảm); run 48345007709 trên GitHub trả empty_200, đã bổ sung tách thẻ nhà hàng và JSON-LD',
  },
  {
    id: 'highlands',
    name: 'Highlands Coffee',
    machine: 'F2',
    status: 'blocked_403',
    urlEnv: 'SAN_F2_HIGHLANDS_URL',
    url: null,
    candidateUrls: ['https://www.highlandscoffee.com.vn/vn/tin-tuc.html'],
    itemKind: 'drink',
    probeNote: 'Web chính HTTP 403 với máy, không vượt chặn; ưu đãi Highlands đọc qua F1 (tệp jayt-data)',
  },
  {
    id: 'grabfood',
    name: 'GrabFood',
    machine: 'F2',
    status: 'blocked_github',
    url: null,
    probeNote: 'Đã bỏ nguồn: run 48345007709 trên GitHub Actions bị chặn (blocked), không vượt chặn',
  },
  {
    id: 'mcdonalds',
    name: "McDonald's",
    machine: 'F2',
    status: 'blocked_403',
    url: null,
    probeNote: 'HTTP 403 với máy, không vượt chặn',
  },
  {
    id: 'shopeefood_web',
    name: 'ShopeeFood web',
    machine: 'F3',
    status: 'js_rendered',
    url: null,
    probeNote: 'Trang tải bằng JS, tạm đọc qua nguồn Telegram công khai F3',
  },
  {
    id: 'golden_gate',
    name: 'Golden Gate (Gogi, Kichi)',
    machine: 'F2',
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
    id: 'starbucks',
    name: 'Starbucks',
    machine: 'F2',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'gong_cha',
    name: 'Gong Cha',
    machine: 'F2',
    status: 'no_signal_on_home',
    url: null,
    probeNote: 'Trang chủ 200 chưa có dấu hiệu khuyến mãi, cần URL trang khuyến mãi đúng',
  },
  {
    id: 'the_coffee_house',
    name: 'The Coffee House',
    machine: 'F2',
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

  const cardClassRe =
    /(?:promo-card|promo-item|promotion-item|promotion-card|wapitem|deal-card|deal-item|offer-card|offer-item|restaurant-item|pasgo-card|pasgo-item|news-item|post-item|voucher-item|voucher-card|combo-item|hot-deal|khuyen-mai-item|card-promo)/i;
  const divBlocks = extractElementsByClass(html, 'div', cardClassRe);
  if (divBlocks.length > 0) return divBlocks;
  return extractElementsByClass(html, 'li', cardClassRe);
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
        const isDirectOffer =
          typeStr.includes('offer') || typeStr.includes('event') || typeStr.includes('product');
        const isEditorialOrVenue =
          typeStr.includes('restaurant') ||
          typeStr.includes('foodestablishment') ||
          typeStr.includes('localbusiness') ||
          typeStr.includes('newsarticle') ||
          typeStr.includes('blogposting') ||
          typeStr === 'article';
        if (!isDirectOffer && !isEditorialOrVenue) {
          continue;
        }
        const title = sanitizeRawCopy(String(item.name || item.headline || ''));
        const description = sanitizeRawCopy(String(item.description || title));
        if (!title) continue;
        if (!isDirectOffer && !DEAL_TEXT_SIGNAL_RE.test(`${title} ${description}`)) {
          continue;
        }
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

const GENERIC_NAV_LINK_RE =
  /^(?:xem\s+thêm|xem\s+tất\s+cả|khuyến\s*mãi|ưu\s*đãi|tin\s+tức|trang\s+chủ|thực\s+đơn|menu|đặt\s+ngay|tìm\s+hiểu\s+thêm|chi\s+tiết|hot\s*deal|voucher|promo|promotions?)$/i;

function extractBalancedJsonSnippet(text, startIndex, maxChars = 500000) {
  if (typeof text !== 'string' || startIndex < 0 || startIndex >= text.length) return null;
  const openChar = text[startIndex];
  const closeChar = openChar === '{' ? '}' : openChar === '[' ? ']' : null;
  if (!closeChar) return null;

  const limit = Math.min(text.length, startIndex + maxChars);
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < limit; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(startIndex, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function extractEmbeddedJsonPayloads(html) {
  if (typeof html !== 'string' || !html) return [];
  const payloads = [];
  const scriptRe =
    /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRe.exec(html)) !== null) {
    if (payloads.length >= 12) break;
    const attrs = match[1] || '';
    const body = (match[2] || '').trim();
    if (!body || body.length > 500000) continue;
    const isJsonTag =
      /id=["'](?:__NEXT_DATA__|__NUXT_DATA__)["']/i.test(attrs) ||
      (/type=["']application\/json["']/i.test(attrs) && !/ld\+json/i.test(attrs));
    if (isJsonTag) {
      try {
        payloads.push(JSON.parse(body));
      } catch {
        // Bỏ qua khối JSON nhúng không hợp lệ
      }
    }
  }

  const varMarkers = [
    /window\.__INITIAL_STATE__\s*=\s*/g,
    /window\.__NEXT_DATA__\s*=\s*/g,
    /window\.__NUXT__\s*=\s*/g,
  ];
  for (const marker of varMarkers) {
    let m;
    while ((m = marker.exec(html)) !== null) {
      if (payloads.length >= 16) break;
      const startIdx = m.index + m[0].length;
      const parsed = extractBalancedJsonSnippet(html, startIdx);
      if (parsed && typeof parsed === 'object') {
        payloads.push(parsed);
      }
    }
  }
  return payloads;
}

function extractPromoAnchorCards(html, baseUrl, options = {}) {
  if (typeof html !== 'string' || !html) return [];
  const hrefFilter = options.hrefFilter instanceof RegExp ? options.hrefFilter : null;
  const maxItems = Number.isFinite(options.maxItems) ? options.maxItems : 30;
  const cards = [];
  const seen = new Set();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;

  while ((m = anchorRe.exec(html)) !== null && cards.length < maxItems) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const rawHref = extractAttr(`<a ${attrs}>`, 'href');
    const href = resolveUrl(rawHref, baseUrl);
    if (!href || !/^https?:\/\//i.test(href)) continue;
    if (hrefFilter && !hrefFilter.test(href)) continue;

    const attrTitle = extractAttr(`<a ${attrs}>`, 'title') || '';
    const innerText = stripHtmlTags(inner);
    const title = sanitizeRawCopy(attrTitle || innerText);
    const description = sanitizeRawCopy(innerText || attrTitle);
    const combined = `${title} ${description}`.trim();

    if (title.length < 12 || title.length > 220) continue;
    if (GENERIC_NAV_LINK_RE.test(title)) continue;
    if (!DEAL_TEXT_SIGNAL_RE.test(combined)) continue;

    const dedupeKey = `${title.toLowerCase()}|${href.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    cards.push({
      title,
      description: description || title,
      href,
      imageUrl: extractBestImageUrl(inner, baseUrl) || '',
    });
  }

  return cards;
}

export function parseChainPromoHtml(html, meta = {}) {
  const sourceId = meta.sourceId || 'chain_f2';
  const machine = meta.machine || 'F2';
  const brand = meta.brand || sourceId;
  const itemKind = meta.itemKind || 'food';
  const deliveryApp = meta.deliveryApp ?? null;
  const sourceUrl = meta.sourceUrl || '';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  if (typeof html !== 'string' || !html.trim()) return [];

  let cards = extractGenericCards(html, sourceUrl);
  if (cards.length > 0) {
    return cards.map((card) => ({
      sourceId,
      machine,
      brand,
      deliveryApp,
      itemKind,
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

  const embedded = extractEmbeddedJsonPayloads(html);
  if (embedded.length > 0) {
    const fromEmbedded = extractDealsFromJsonResponses(
      embedded,
      { id: sourceId, machine, name: brand, url: sourceUrl },
      { sourceUrl, checkedAt, now: meta.now }
    );
    if (fromEmbedded.length > 0) return fromEmbedded;
  }

  cards = extractPromoAnchorCards(html, sourceUrl);
  return cards.map((card) => ({
    sourceId,
    machine,
    brand,
    deliveryApp,
    itemKind,
    title: card.title,
    description: card.description,
    sourceUrl,
    destinationUrl: card.href || sourceUrl,
    imageUrl: card.imageUrl || '',
    checkedAt,
  }));
}

export function parsePizzaHutHtml(html, meta = {}) {
  return parseChainPromoHtml(html, {
    ...meta,
    sourceId: meta.sourceId || 'pizzahut',
    machine: meta.machine || 'F2',
    brand: meta.brand || 'Pizza Hut',
    deliveryApp: null,
    itemKind: 'food',
    sourceUrl: meta.sourceUrl || 'https://pizzahut.vn/order/deals',
  });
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

const KNOWN_FOOD_BRAND_RULES = [
  { re: /highlands/i, brand: 'Highlands Coffee', itemKind: 'drink' },
  { re: /ph[uú]c\s*long/i, brand: 'Phúc Long', itemKind: 'drink' },
  { re: /\bkfc\b/i, brand: 'KFC', itemKind: 'food' },
  { re: /lotteria/i, brand: 'Lotteria', itemKind: 'food' },
  { re: /pizza\s*hut/i, brand: 'Pizza Hut', itemKind: 'food' },
  { re: /domino(?:'?s)?/i, brand: "Domino's Pizza", itemKind: 'food' },
  { re: /jollibee/i, brand: 'Jollibee', itemKind: 'food' },
  { re: /starbucks/i, brand: 'Starbucks', itemKind: 'drink' },
  { re: /gong\s*cha/i, brand: 'Gong Cha', itemKind: 'drink' },
  { re: /katinat/i, brand: 'Katinat', itemKind: 'drink' },
  { re: /the\s*coffee\s*house/i, brand: 'The Coffee House', itemKind: 'drink' },
  { re: /pizza\s*4p'?s/i, brand: "Pizza 4P's", itemKind: 'food' },
  { re: /shopeefood|now\.vn/i, brand: 'ShopeeFood', itemKind: 'food' },
];

const DRINK_KEYWORD_RE =
  /(?:cà\s*phê|ca\s*phe|cafe|coffee|trà\s*sữa|tra\s*sua|trà\s*đào|freeze|phin|matcha|latte|espresso|đồ\s*uống|do\s*uong|highlands|phúc\s*long|starbucks|gong\s*cha|katinat)/i;

const FOOD_DRINK_CONTEXT_RE =
  /(?:highlands|phúc\s*long|phuc\s*long|kfc|lotteria|pizza|domino|jollibee|starbucks|gong\s*cha|katinat|coffee\s*house|pasgo|shopeefood|cà\s*phê|ca\s*phe|cafe|trà\s*sữa|tra\s*sua|freeze|phin|gà\s*rán|buffet|lẩu|nướng|nhà\s*hàng|quán\s*ăn|quán|ăn\s*uống|đồ\s*uống|món\s*ăn|bánh|bún|phở|mì)/i;

const LOCAL_FILE_NAME_HINT_RE =
  /(?:highlands|danang|da[-_]?nang|an[-_]?uong|fnb|food|drink|cafe|coffee|quan|uu[-_]?dai|uudai|khuyen[-_]?mai|zalo)/i;

const LOCAL_FILE_EXCLUDE_RE =
  /(?:^|[\\/])(?:package(?:-lock)?|tsconfig|live[-_]?schedule|live[-_]?sessions|deal[-_]?floor|deal[-_]?history|price[-_]?history|san[-_]?probe[-_]?f2[-_]?m1[-_]?report)[^\\/]*\.json$/i;

const INACTIVE_STATUS_RE = /^(?:expired|inactive|disabled|deleted|archived|draft|closed)$/i;

function detectKnownFoodBrand(text) {
  if (typeof text !== 'string' || !text) return null;
  for (const rule of KNOWN_FOOD_BRAND_RULES) {
    if (rule.re.test(text)) return rule;
  }
  return null;
}

function inferFoodItemKind(rawKind, text) {
  if (typeof rawKind === 'string' && rawKind.trim()) {
    const k = rawKind.trim().toLowerCase();
    if (k === 'drink' || k === 'beverage' || k === 'coffee' || k === 'tea') return 'drink';
    if (k === 'food' || k === 'meal' || k === 'restaurant') return 'food';
  }
  return DRINK_KEYWORD_RE.test(String(text || '')) ? 'drink' : 'food';
}

export function isPublicTelegramChannelUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== 't.me' && host !== 'telegram.me') return false;
    return /^\/s\/[A-Za-z0-9_]{3,}\/?$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isLocalDanangFoodDeal(normalized, rawItem, relPath = '') {
  if (!normalized || !normalized.title) return false;
  if (rawItem?.room_url || rawItem?.roomUrl || rawItem?.session_id || rawItem?.sessionId) {
    return false;
  }
  const platformStr = String(rawItem?.platform || '').trim().toLowerCase();
  // Tên mặc định "Quán Đà Nẵng" do mình gán không phải bằng chứng là kèo ăn uống.
  const brandForMatch = normalized.brand === 'Quán Đà Nẵng' ? '' : normalized.brand || '';
  const combined = `${brandForMatch} ${normalized.title || ''} ${normalized.description || ''} ${normalized.district || ''} ${rawItem?.category || ''}`;
  if ((platformStr === 'shopee' || platformStr === 'lazada' || platformStr === 'tiktok') && !FOOD_DRINK_CONTEXT_RE.test(combined)) {
    return false;
  }
  if (detectKnownFoodBrand(combined)) return true;
  if (FOOD_DRINK_CONTEXT_RE.test(combined) && (DEAL_TEXT_SIGNAL_RE.test(combined) || Boolean(normalized.voucherCode) || normalized.dealPrice !== undefined)) {
    return true;
  }
  if (LOCAL_FILE_NAME_HINT_RE.test(relPath) && (DEAL_TEXT_SIGNAL_RE.test(combined) || FOOD_DRINK_CONTEXT_RE.test(combined) || Boolean(normalized.voucherCode))) {
    return true;
  }
  return false;
}

export function parseLocalDanangDealsJson(input, meta = {}) {
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  const relPath = typeof meta.relPath === 'string' ? meta.relPath : '';
  const strictFilter = meta.strictFilter !== false;

  let data = input;
  if (typeof data === 'string') {
    if (!data.trim()) return [];
    try {
      data = JSON.parse(data);
    } catch {
      return [];
    }
  }
  if (!data || typeof data !== 'object') return [];

  if (
    !Array.isArray(data) &&
    Array.isArray(data.sourceReports) &&
    Array.isArray(data.rawDeals) &&
    data.rawDeals.length > 0 &&
    data.rawDeals.every((item) => item?.sourceId === 'danang_local_deals')
  ) {
    return [];
  }

  const rawRows = [];
  const pushRows = (arr, brandHint = '') => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        rawRows.push({ item: entry, brandHint });
      }
    }
  };

  if (Array.isArray(data)) {
    pushRows(data);
  } else {
    const arrayKeys = ['deals', 'items', 'offers', 'promotions', 'vouchers', 'records', 'list', 'results', 'entries', 'posts', 'data'];
    let matchedContainer = false;
    for (const key of arrayKeys) {
      if (Array.isArray(data[key])) {
        pushRows(data[key]);
        matchedContainer = true;
      }
    }
    if (!matchedContainer && data.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
      for (const key of arrayKeys) {
        if (Array.isArray(data.data[key])) {
          pushRows(data.data[key]);
          matchedContainer = true;
        }
      }
    }
    if (!matchedContainer) {
      for (const [key, val] of Object.entries(data)) {
        if (Array.isArray(val) && val.some((x) => x && typeof x === 'object' && !Array.isArray(x))) {
          pushRows(val, key);
        }
      }
    }
  }

  const results = [];
  const seen = new Set();

  for (const { item, brandHint } of rawRows) {
    if (
      item.active === false ||
      item.enabled === false ||
      item.disabled === true ||
      item.hidden === true ||
      INACTIVE_STATUS_RE.test(String(item.status || '').trim())
    ) {
      continue;
    }

    const rawTitle = pickFirstNonEmptyString(item, [
      'title',
      'name',
      'headline',
      'tieuDe',
      'ten',
      'offerTitle',
      'promoTitle',
      'dealTitle',
      'offer',
    ]);
    const rawDesc = pickFirstNonEmptyString(item, [
      'description',
      'summary',
      'detail',
      'details',
      'moTa',
      'noiDung',
      'uuDai',
      'discountText',
      'promoDescription',
      'content',
      'note',
    ]);

    const title = sanitizeRawCopy(rawTitle || rawDesc.slice(0, 140));
    const description = sanitizeRawCopy(rawDesc || rawTitle);
    if (!title || title.length < 3) continue;

    const detectedBrand = detectKnownFoodBrand(`${item.brand || ''} ${item.merchant || ''} ${brandHint} ${title} ${description}`);
    const explicitBrand = pickFirstNonEmptyString(item, [
      'brand',
      'merchant',
      'shopName',
      'shop_name',
      'shop',
      'store',
      'storeName',
      'chuoi',
      'provider',
      'sourceName',
    ]);
    const brand = sanitizeRawCopy(explicitBrand || detectedBrand?.brand || brandHint || 'Quán Đà Nẵng');

    const rawDestUrl = pickFirstNonEmptyString(item, [
      'destinationUrl',
      'destination_url',
      'url',
      'link',
      'href',
      'dealUrl',
      'promoUrl',
      'sourceUrl',
      'source_url',
      'postUrl',
    ]);
    const rawSourceUrl = pickFirstNonEmptyString(item, ['sourceUrl', 'source_url', 'postUrl']) || rawDestUrl;
    const localRef = relPath ? `local://${relPath.replace(/\\/g, '/')}` : 'local://jayt-data';

    const voucherCode =
      pickVoucherCode(item) ||
      (typeof item.code === 'string' && /^[A-Za-z0-9_-]{3,32}$/.test(item.code.trim()) ? item.code.trim() : undefined);

    const normalized = {
      sourceId: 'danang_local_deals',
      machine: 'F1',
      brand,
      deliveryApp: pickFirstNonEmptyString(item, ['deliveryApp', 'delivery_app']) || null,
      locationScope: pickFirstNonEmptyString(item, ['locationScope', 'location_scope']) || 'danang',
      itemKind: inferFoodItemKind(item.itemKind || item.item_kind || item.kind || item.category, `${brand} ${title} ${description}`),
      title,
      description: description || title,
      sourceUrl: rawSourceUrl || localRef,
      destinationUrl: rawDestUrl || '',
      imageUrl: pickFirstNonEmptyString(item, ['imageUrl', 'image_url', 'image', 'img', 'thumbnail', 'banner', 'photo']) || '',
      expiresAt: pickFirstNonEmptyString(item, ['expiresAt', 'expires_at', 'validUntil', 'validThrough', 'endDate', 'expiredAt']) || undefined,
      startsAt: pickFirstNonEmptyString(item, ['startsAt', 'starts_at', 'validFrom', 'startDate']) || undefined,
      timeWindow: pickFirstNonEmptyString(item, ['timeWindow', 'time_window', 'khungGio']) || undefined,
      voucherCode,
      district: pickFirstNonEmptyString(item, ['district', 'quan', 'area', 'address', 'location']) || undefined,
      dealPrice: parseOptionalNumber(item.dealPrice ?? item.deal_price ?? item.salePrice ?? item.promoPrice ?? item.price),
      originalPrice: parseOptionalNumber(item.originalPrice ?? item.original_price ?? item.oldPrice ?? item.listPrice),
      checkedAt,
    };

    if (strictFilter && !isLocalDanangFoodDeal(normalized, item, relPath)) {
      continue;
    }

    const dedupeKey = `${normalized.brand.toLowerCase()}|${normalized.title.toLowerCase()}|${normalized.voucherCode || ''}|${normalized.destinationUrl.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push(normalized);
  }

  return results;
}

async function listJsonFilesInDir(dirPath, fsImpl, depth = 0, maxDepth = 2) {
  if (depth > maxDepth) return [];
  let entries;
  try {
    entries = await fsImpl.readdir(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    if (!entry || !entry.name || entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const nested = await listJsonFilesInDir(full, fsImpl, depth + 1, maxDepth);
      files.push(...nested);
    } else if (entry.isFile() && /\.json$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

export async function discoverLocalDanangDeals(options = {}) {
  const checkedAt = options.checkedAt || formatVnIso(options.now || new Date());
  const dataRoot = options.dataRoot || process.cwd();
  const fsImpl = options.fsImpl || fs;
  const searchDirs = Array.isArray(options.searchDirs) && options.searchDirs.length > 0 ? options.searchDirs : ['data', 'state'];

  const allDeals = [];
  const seen = new Set();
  const matchedFiles = [];
  const errors = [];
  let scannedFileCount = 0;

  const mergeDeals = (items, relPath) => {
    let added = 0;
    for (const deal of items) {
      const key = `${deal.brand.toLowerCase()}|${deal.title.toLowerCase()}|${deal.voucherCode || ''}|${deal.destinationUrl.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      allDeals.push(deal);
      added += 1;
    }
    if (added > 0 && relPath) {
      matchedFiles.push(relPath);
    }
  };

  if (Array.isArray(options.localFiles)) {
    for (const fileEntry of options.localFiles) {
      if (!fileEntry || typeof fileEntry !== 'object') continue;
      scannedFileCount += 1;
      const relPath = String(fileEntry.path || `memory-${scannedFileCount}.json`);
      const parsed = parseLocalDanangDealsJson(fileEntry.data, {
        relPath,
        checkedAt,
        now: options.now,
        strictFilter: fileEntry.strictFilter !== undefined ? fileEntry.strictFilter : true,
      });
      mergeDeals(parsed, relPath);
    }
    return {
      deals: allDeals,
      matchedFiles,
      scannedFileCount,
      errors,
      status: allDeals.length > 0 ? 'ok' : 'empty_local_file',
    };
  }

  const rawExplicit =
    typeof options.explicitFiles === 'string'
      ? options.explicitFiles
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : Array.isArray(options.explicitFiles)
        ? options.explicitFiles.map((s) => String(s || '').trim()).filter(Boolean)
        : [];

  if (rawExplicit.length > 0) {
    for (const relOrAbs of rawExplicit) {
      const absPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(dataRoot, relOrAbs);
      const relPath = path.relative(dataRoot, absPath).replace(/\\/g, '/');
      scannedFileCount += 1;
      try {
        const rawText = await fsImpl.readFile(absPath, 'utf8');
        const jsonObj = JSON.parse(rawText);
        const parsed = parseLocalDanangDealsJson(jsonObj, {
          relPath,
          checkedAt,
          now: options.now,
          strictFilter: false,
        });
        mergeDeals(parsed, relPath);
      } catch (err) {
        errors.push(`${relOrAbs}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return {
      deals: allDeals,
      matchedFiles,
      scannedFileCount,
      errors,
      status: allDeals.length > 0 ? 'ok' : errors.length > 0 ? 'local_file_error' : 'empty_local_file',
    };
  }

  const candidatePaths = [];
  for (const subDir of searchDirs) {
    const absDir = path.resolve(dataRoot, subDir);
    const found = await listJsonFilesInDir(absDir, fsImpl, 0, 2);
    candidatePaths.push(...found);
  }
  candidatePaths.sort();

  for (const absPath of candidatePaths) {
    const relPath = path.relative(dataRoot, absPath).replace(/\\/g, '/');
    if (LOCAL_FILE_EXCLUDE_RE.test(relPath)) continue;
    scannedFileCount += 1;
    try {
      if (typeof fsImpl.stat === 'function') {
        const st = await fsImpl.stat(absPath);
        if (st && Number(st.size) > 5 * 1024 * 1024) continue;
      }
      const rawText = await fsImpl.readFile(absPath, 'utf8');
      const parsed = parseLocalDanangDealsJson(rawText, {
        relPath,
        checkedAt,
        now: options.now,
        strictFilter: true,
      });
      mergeDeals(parsed, relPath);
    } catch {
      // Bỏ qua tệp JSON không đọc được khi tự dò thư mục
    }
  }

  return {
    deals: allDeals,
    matchedFiles,
    scannedFileCount,
    errors,
    status: allDeals.length > 0 ? 'ok' : 'empty_local_file',
  };
}

export function parsePasgoDanangHtml(html, meta = {}) {
  const sourceUrl = meta.sourceUrl || 'https://pasgo.vn/da-nang/nha-hang';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  if (typeof html !== 'string' || !html.trim()) return [];

  const genericCards = extractGenericCards(html, sourceUrl);
  if (genericCards.length > 0) {
    return genericCards.map((card) => ({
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

  const embedded = extractEmbeddedJsonPayloads(html);
  if (embedded.length > 0) {
    const fromEmbedded = extractDealsFromJsonResponses(
      embedded,
      { id: 'pasgo_danang', machine: 'F3', name: 'Pasgo', url: sourceUrl },
      { sourceUrl, checkedAt, now: meta.now }
    );
    if (fromEmbedded.length > 0) return fromEmbedded;
  }

  return extractPromoAnchorCards(html, sourceUrl, {
    hrefFilter: /\/(?:nha-hang|da-nang)\//i,
  }).map((card) => ({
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
    checkedAt,
  }));
}

export function parseTelegramShopeeFoodHtml(html, meta = {}) {
  const baseUrl = meta.sourceUrl || 'https://t.me/s/';
  const checkedAt = meta.checkedAt || formatVnIso(meta.now || new Date());
  const machine = meta.machine || 'F3';
  const sourceId = meta.sourceId || 'telegram_shopeefood';
  if (typeof html !== 'string' || !html) return [];

  let blocks = extractElementsByClass(html, 'div', /\btgme_widget_message_wrap\b/i);
  if (blocks.length === 0) {
    blocks = extractElementsByClass(html, 'div', /\btgme_widget_message\b/i);
  }

  const results = [];
  for (const block of blocks) {
    const textMatch =
      /<div[^>]*class=["'][^"']*tgme_widget_message_text[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(block);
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
      /<a[^>]*class=["'][^"']*tgme_widget_message_date[^"']*["'][^>]*>/i.exec(block);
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
        // Bỏ qua URL không hợp lệ
      }
    }

    const detectedBrand = detectKnownFoodBrand(`${title} ${description}`);
    const brand = detectedBrand?.brand || meta.brand || 'ShopeeFood';
    const deliveryApp =
      /shopeefood/i.test(`${title} ${description} ${destinationUrl || ''}`)
        ? 'ShopeeFood'
        : meta.deliveryApp !== undefined
          ? meta.deliveryApp
          : detectedBrand && detectedBrand.brand !== 'ShopeeFood'
            ? null
            : 'ShopeeFood';

    results.push({
      sourceId,
      machine,
      brand,
      deliveryApp,
      itemKind: detectedBrand?.itemKind || inferFoodItemKind(null, `${title} ${description}`),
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
  danang_local_deals: {
    sourceId: 'danang_local_deals',
    machine: 'F1',
    brand: 'Quán Đà Nẵng',
    deliveryApp: null,
    locationScope: 'danang',
    itemKind: 'food',
  },
  pizzahut: { sourceId: 'pizzahut', machine: 'F2', brand: 'Pizza Hut', deliveryApp: null, itemKind: 'food' },
  dominos: { sourceId: 'dominos', machine: 'F2', brand: "Domino's Pizza", deliveryApp: null, itemKind: 'food' },
  kfc: { sourceId: 'kfc', machine: 'F2', brand: 'KFC', deliveryApp: null, itemKind: 'food' },
  lotteria: { sourceId: 'lotteria', machine: 'F2', brand: 'Lotteria', deliveryApp: null, itemKind: 'food' },
  jollibee: { sourceId: 'jollibee', machine: 'F2', brand: 'Jollibee', deliveryApp: null, itemKind: 'food' },
  phuc_long: { sourceId: 'phuc_long', machine: 'F2', brand: 'Phúc Long', deliveryApp: null, itemKind: 'drink' },
  highlands: { sourceId: 'highlands', machine: 'F2', brand: 'Highlands Coffee', deliveryApp: null, itemKind: 'drink' },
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

function createChainParser(sourceId, brand, itemKind = 'food', defaultUrl = '') {
  return function parseChain(html, meta = {}) {
    return parseChainPromoHtml(html, {
      ...meta,
      sourceId: meta.sourceId || sourceId,
      machine: meta.machine || 'F2',
      brand: meta.brand || brand,
      deliveryApp: null,
      itemKind,
      sourceUrl: meta.sourceUrl || defaultUrl,
    });
  };
}

const PARSERS_BY_SOURCE_ID = {
  pasgo_danang: parsePasgoDanangHtml,
  pizzahut: parsePizzaHutHtml,
  dominos: createChainParser('dominos', "Domino's Pizza", 'food', 'https://dominos.vn/voucher'),
  kfc: createChainParser('kfc', 'KFC', 'food', 'https://kfcvietnam.com.vn/menu/hot-deal'),
  lotteria: createChainParser('lotteria', 'Lotteria', 'food', 'https://www.lotteria.vn/promotion'),
  jollibee: createChainParser('jollibee', 'Jollibee', 'food', 'https://jollibee.com.vn/khuyen-mai'),
  phuc_long: createChainParser('phuc_long', 'Phúc Long', 'drink', 'https://phuclong.com.vn/khuyen-mai'),
  highlands: createChainParser('highlands', 'Highlands Coffee', 'drink', 'https://www.highlandscoffee.com.vn/vn/tin-tuc.html'),
  grabfood: parseGrabFoodHtml,
  telegram_shopeefood: parseTelegramShopeeFoodHtml,
};

function resolveSourceUrls(src, env) {
  const isTelegram = src.id === 'telegram_shopeefood';
  const envVal =
    (src.urlEnv && env && env[src.urlEnv]) ||
    (src.fallbackUrlEnv && env && env[src.fallbackUrlEnv]) ||
    '';

  if (isTelegram) {
    const rawList = typeof envVal === 'string' && envVal.trim() ? envVal : typeof src.url === 'string' ? src.url : '';
    const tokens = rawList
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const valid = [];
    const invalid = [];
    for (const token of tokens) {
      let host = '';
      try {
        host = new URL(token).hostname.toLowerCase();
      } catch {
        invalid.push(token);
        continue;
      }
      if (host === 't.me' || host === 'telegram.me') {
        if (isPublicTelegramChannelUrl(token)) {
          valid.push(token);
        } else {
          invalid.push(token);
        }
      } else if (src.url && token === src.url) {
        valid.push(token);
      } else {
        invalid.push(token);
      }
    }
    return { urls: [...new Set(valid)], invalidUrls: invalid, isMultiChannel: true };
  }

  if (typeof envVal === 'string' && envVal.trim()) {
    const overridden = envVal
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter((item) => /^https?:\/\//i.test(item));
    return { urls: [...new Set(overridden)], invalidUrls: [], isMultiChannel: false };
  }

  const candidates = [];
  if (Array.isArray(src.candidateUrls)) {
    for (const u of src.candidateUrls) {
      if (typeof u === 'string' && u.trim()) candidates.push(u.trim());
    }
  }
  if (typeof src.url === 'string' && src.url.trim()) {
    candidates.push(src.url.trim());
  }
  return { urls: [...new Set(candidates)], invalidUrls: [], isMultiChannel: false };
}

export async function harvestSources(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const nowDate = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const checkedAt = formatVnIso(nowDate);
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 15000;
  const env = options.env || process.env;
  const sourceList = Array.isArray(options.sources) ? options.sources : SOURCE_REGISTRY;
  const dataRoot = options.dataRoot || (env && env.SAN_DATA_ROOT) || process.cwd();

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

      if (src.kind === 'local_file') {
        const explicitFiles =
          options.localDealsFile || (src.fileEnv && env ? env[src.fileEnv] : '') || '';
        const localRes = await discoverLocalDanangDeals({
          dataRoot,
          explicitFiles,
          searchDirs: src.searchDirs,
          localFiles: options.localFiles,
          fsImpl: options.fsImpl,
          now: nowDate,
          checkedAt,
        });
        for (const item of localRes.deals) {
          rawDeals.push(item);
        }
        sourceReports.push({
          id: src.id,
          name: src.name,
          machine: src.machine,
          status: localRes.status,
          httpCode: null,
          rawCount: localRes.deals.length,
          matchedFiles: localRes.matchedFiles,
          scannedFileCount: localRes.scannedFileCount,
          ...(localRes.errors.length > 0 ? { note: localRes.errors.join('; ') } : {}),
          ...(localRes.status === 'empty_local_file'
            ? { note: 'Không tìm thấy tệp ưu đãi Đà Nẵng phù hợp trong data/ hoặc state/' }
            : {}),
          checkedAt,
        });
        continue;
      }

      const { urls: urlsToTry, invalidUrls, isMultiChannel } = resolveSourceUrls(src, env);

      if (urlsToTry.length === 0) {
        if (invalidUrls.length > 0) {
          sourceReports.push({
            id: src.id,
            name: src.name,
            machine: src.machine,
            status: 'invalid_telegram_url',
            knownIssue: 'invalid_public_channel_url',
            note: `URL không phải kênh công khai t.me/s/<kenh>: ${invalidUrls.join(', ')}`,
            httpCode: null,
            rawCount: 0,
            checkedAt,
          });
        } else {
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
        }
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

      const triedUrls = [];
      const sourceParsedDeals = [];
      let activeUrl = urlsToTry[0];
      let finalStatus = 'empty_200';
      let finalHttpCode = null;
      let renderUsed = false;
      let renderStatus = null;
      let renderSource = null;
      let blockMarker = null;
      let blockType = null;
      let extraNote =
        invalidUrls.length > 0
          ? `Đã bỏ qua URL không hợp lệ: ${invalidUrls.join(', ')}`
          : null;
      let lastError = null;

      for (const candidateUrl of urlsToTry) {
        activeUrl = candidateUrl;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = await fetchImpl(candidateUrl, {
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
            finalHttpCode = httpCode;
            finalStatus = blockCheck.reason;
            blockMarker = blockCheck.marker || null;
            triedUrls.push({
              url: candidateUrl,
              httpCode,
              status: blockCheck.reason,
              rawCount: 0,
              renderUsed: false,
            });

            if (blockCheck.reason === 'http_404' && !isMultiChannel) {
              continue;
            }
            extraNote = 'Dừng đọc nguồn theo quy tắc không vượt chặn IP hay captcha';
            if (!isMultiChannel) {
              break;
            }
            continue;
          }

          let parsed = parser(html, { sourceUrl: candidateUrl, checkedAt, now: nowDate, machine: src.machine }) || [];
          let attemptStatus = parsed.length > 0 ? 'ok' : 'empty_200';
          let attemptHttpCode = httpCode;
          let attemptRenderUsed = false;
          let attemptRenderStatus = null;
          let attemptRenderSource = null;

          if (parsed.length === 0 && src.id !== 'telegram_shopeefood') {
            const embedded = extractEmbeddedJsonPayloads(html);
            if (embedded.length > 0) {
              const fromEmbedded = extractDealsFromJsonResponses(embedded, src, {
                sourceUrl: candidateUrl,
                checkedAt,
                now: nowDate,
              });
              if (fromEmbedded.length > 0) {
                parsed = fromEmbedded;
                attemptStatus = 'ok';
                attemptRenderSource = 'embedded_json';
              }
            }
          }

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
            const rendered = await renderSession.renderPage(candidateUrl, { pageTimeoutMs: renderTimeoutMs });
            attemptRenderStatus = rendered?.status || null;

            if (rendered?.status === RENDER_STATUS.BLOCKED || rendered?.blocked) {
              attemptRenderUsed = true;
              attemptStatus = 'blocked';
              attemptHttpCode = rendered.httpStatus || httpCode;
              blockType = rendered.blockType || null;
              blockMarker = rendered.marker || null;
              extraNote =
                rendered.reason || 'Dừng đọc nguồn do gặp captcha hoặc yêu cầu đăng nhập khi dựng trang';
            } else if (rendered?.status === RENDER_STATUS.TIMEOUT) {
              attemptRenderUsed = true;
              attemptStatus = 'render_timeout';
              attemptHttpCode = rendered.httpStatus || httpCode;
              extraNote = rendered.reason || `Quá trần thời gian dựng trang (${renderTimeoutMs} ms)`;
            } else if (rendered?.ok) {
              attemptRenderUsed = true;
              attemptHttpCode = rendered.httpStatus || httpCode;
              const fromJson = extractDealsFromJsonResponses(rendered.jsonResponses, src, {
                sourceUrl: candidateUrl,
                checkedAt,
                now: nowDate,
              });
              if (fromJson.length > 0) {
                parsed = fromJson;
                attemptStatus = 'ok';
                attemptRenderSource = 'xhr_json';
              } else {
                const domBlock = detectBlockOrCaptcha(attemptHttpCode, rendered.html);
                if (domBlock.blocked) {
                  attemptStatus = 'blocked';
                  blockMarker = domBlock.marker || domBlock.reason;
                  extraNote = 'Dừng đọc nguồn theo quy tắc không vượt chặn IP hay captcha';
                } else {
                  const fromDom =
                    parser(rendered.html, {
                      sourceUrl: candidateUrl,
                      checkedAt,
                      now: nowDate,
                      machine: src.machine,
                    }) || [];
                  parsed = fromDom;
                  attemptStatus = parsed.length > 0 ? 'ok' : 'empty_200';
                  attemptRenderSource = parsed.length > 0 ? 'dom' : 'none';
                }
              }
            } else if (rendered?.reason) {
              extraNote = rendered.reason;
            }
          }

          triedUrls.push({
            url: candidateUrl,
            httpCode: attemptHttpCode,
            status: attemptStatus,
            rawCount: parsed.length,
            renderUsed: attemptRenderUsed,
          });

          renderUsed = renderUsed || attemptRenderUsed;
          renderStatus = attemptRenderStatus || renderStatus;
          renderSource = attemptRenderSource || renderSource;
          finalHttpCode = attemptHttpCode;
          finalStatus = attemptStatus;

          for (const item of parsed) {
            sourceParsedDeals.push(item);
          }

          if (attemptStatus === 'blocked' && !isMultiChannel) {
            break;
          }
          if (parsed.length > 0 && !isMultiChannel) {
            break;
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          finalStatus = 'fetch_error';
          finalHttpCode = null;
          triedUrls.push({
            url: candidateUrl,
            httpCode: null,
            status: 'fetch_error',
            rawCount: 0,
            renderUsed: false,
            error: lastError,
          });
          if (!isMultiChannel) {
            break;
          }
        } finally {
          clearTimeout(timer);
        }
      }

      if (sourceParsedDeals.length > 0) {
        finalStatus = 'ok';
        for (const item of sourceParsedDeals) {
          rawDeals.push(item);
        }
      }

      sourceReports.push({
        id: src.id,
        name: src.name,
        machine: src.machine,
        url: activeUrl,
        status: finalStatus,
        httpCode: finalHttpCode,
        rawCount: sourceParsedDeals.length,
        triedUrls,
        ...(blockMarker ? { marker: blockMarker } : {}),
        ...(blockType ? { blockType } : {}),
        ...(extraNote ? { note: extraNote } : {}),
        ...(lastError && sourceParsedDeals.length === 0 ? { error: lastError } : {}),
        ...(renderEnabled ? { renderUsed, renderStatus, renderSource } : {}),
        checkedAt,
      });
    }
  } finally {
    if (ownsRenderSession && renderSession && typeof renderSession.close === 'function') {
      await renderSession.close();
    }
  }

  return { rawDeals, sourceReports, checkedAt };
}
