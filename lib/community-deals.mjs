import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {renderCopy} from './copy-bank.mjs';
import {copyGate} from './copy-gate.mjs';
import {guardRecord} from './truth-and-affiliate-guard.mjs';

export const COMMUNITY_DEALS_SCHEMA = 'jayt-community-deals-v1';
export const DEFAULT_MAX_AGE_MS = 24 * 3600000;
export const DEFAULT_MIN_ITEMS = 10;
export const MAX_PRICE_PREMIUM = 1.05;
export const MIN_PRICE_FLOOR_RATIO = 0.35;

export const COMMUNITY_SOURCES = Object.freeze([
 {id: 'bloggiamgia-deal-posts', host: 'bloggiamgia.vn', kind: 'bloggiamgia', baseUrl: 'https://bloggiamgia.vn/deal-posts', maxPages: 10},
 {id: 'telegram-clubmuare', host: 't.me', kind: 'telegram', url: 'https://t.me/s/clubmuare'},
 {id: 'tinhte-rss', host: 'tinhte.vn', kind: 'rss', url: 'https://tinhte.vn/rss'},
 {id: 'sforum-rss', host: 'cellphones.com.vn', kind: 'rss', url: 'https://cellphones.com.vn/sforum/feed'},
 {id: 'didongviet-wp', host: 'didongviet.vn', kind: 'wp-json', url: 'https://didongviet.vn/dchannel/wp-json/wp/v2/posts?per_page=20'},
 {id: 'hoanghamobile-wp', host: 'hoanghamobile.com', kind: 'wp-json', url: 'https://hoanghamobile.com/tin-tuc/wp-json/wp/v2/posts?per_page=20'},
 {id: 'phongvu-wp', host: 'phongvu.vn', kind: 'wp-json', url: 'https://phongvu.vn/cong-nghe/wp-json/wp/v2/posts?per_page=20'}
]);

const PLATFORM_ALIASES = Object.freeze({
 shopee: 'shopee', 'shopee.vn': 'shopee',
 lazada: 'lazada', 'lazada.vn': 'lazada',
 tiki: 'tiki', 'tiki.vn': 'tiki', tikivn: 'tiki',
 cellphones: 'cellphones', 'cellphones.com.vn': 'cellphones',
 tiktok: 'tiktokshop', tiktokshop: 'tiktokshop', 'tiktok shop': 'tiktokshop', 'tiktok-shop': 'tiktokshop', 'shop.tiktok.com': 'tiktokshop'
});

const STOP_WORDS = new Set([
 'combo', 'bo', 'hop', 'tui', 'chai', 'loc', 'goi', 'san', 'pham', 'hang', 'chinh',
 'cho', 'cua', 'voi', 'va', 'tu', 'den', 'tai', 'tren', 'nha', 'cac', 'sep', 'deal',
 'sale', 'giam', 'gia', 'chi', 'con', 've', 'ap', 'ma', 'phien', 'ban', 'cao', 'cap',
 'moi', 'nhat', '2025', '2026', '2027', 'full', 'size', 'bigsize', 'loai', 'phan',
 'mau', 'sieu', 're', 'hot', 'link', 'list', 'don', 'luot', 'khung', 'mua', 'ngay',
 'them', 'lua', 'chon', 'truoc', 'sau', 'hom', 'nay', 'nguoi', 'dung', 'duoc',
 'trong', 'ngoai', 'khong', 'co', 'la', 'kia', 'oi', 'ne', 'nhe', 'mon',
 'thung', 'cai', 'chiec', 'set', 'pack', 'x2', 'x3', 'x4', 'mini', 'pro', 'plus', 'max',
 'hoi', 'thui', 'thoi', 'le', 'live', 'no', 'ti', 'tiktok', 'shopee', 'lazada', 'tiki',
 'dam', 'bom', 'hon', 'tinh', 'ra', 'ad', 'mom', 'thuong', '3xx', '2xx', '1xx'
]);

const ACCESSORY_WORDS = [
 'op lung', 'cuong luc', 'dan man hinh', 'kinh cuong luc', 'bao da', 'vo boc',
 'day deo', 'phieu dat coc', 'dat coc', 'coc truoc', 'mieng dan', 'tui chong soc',
 'chan de', 'gia do', 'gia treo', 'linh kien', 'thay the', 'bo mach', 'remote'
];

const KNOWN_BRANDS = [
 'deli', 'thien long', 'omo', 'ariel', 'downy', 'cocoon', 'dutch lady', 'molfix', 'huu nghi', 'tipo',
 'unilever', 'sunlight', 'comfort', 'lifebuoy', 'dove', 'clear', 'ponds', 'loreal', 'laroche',
 'la roche-posay', 'cerave', 'cetaphil', 'bioderma', 'anessa', 'senka', 'hadalabo', 'innisfree',
 'vaseline', 'nivea', 'simple', 'torriden', 'carslan', 'roppy', 'cosrx', 'klairs', 'skin1004',
 'romand', '3ce', 'maybelline', 'black rouge', 'colorkey', 'focallure', 'judydoll', 'meiji',
 'huggies', 'pampers', 'bobby', 'merries', 'moony', 'vinamilk', 'th true milk', 'milo',
 'ensure', 'pediasure', 'abbott', 'nestle', 'nescafe', 'trung nguyen', 'highlands',
 'locknlock', 'lock&lock', 'elmich', 'sunhouse', 'philips', 'panasonic', 'sharp', 'toshiba',
 'electrolux', 'xiaomi', 'redmi', 'poco', 'samsung', 'galaxy', 'apple', 'iphone', 'ipad',
 'airpods', 'macbook', 'oppo', 'vivo', 'realme', 'honor', 'huawei', 'asus', 'acer', 'dell',
 'lenovo', 'hp', 'msi', 'lg', 'sony', 'jbl', 'marshall', 'anker', 'ugreen', 'baseus',
 'logitech', 'razer', 'corsair', 'kingston', 'sandisk', 'wd', 'seagate', 'tp-link',
 'insta360', 'garmin', 'casio', 'nike', 'adidas', 'uniqlo', 'colgate', 'oral-b', 'closeup',
 'gia gia', 'fujihome', 'pgytech', 'bluestone', 'tefal', 'kangaroo', 'bear', 'gaabor', 'simplus',
 'deerma', 'dreame', 'roborock', 'ecovacs', 'chicutom'
];

export function normalizePlatformName(raw) {
 const key = String(raw || '').trim().toLowerCase();
 return PLATFORM_ALIASES[key] || null;
}

export function foldVietnamese(value) {
 return String(value || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/[^a-z0-9\s.-]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();
}

export function decodeHtmlEntities(str) {
 return String(str || '')
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>');
}

export function parseVndPrices(line) {
 const cleaned = String(line || '')
  .replace(/giá\s*gốc[^.,;\n]*/giu, ' ')
  .replace(/đơn\s*từ\s*\d[\d.,\s]*(?:k|tr|triệu|đ|₫|vnđ|vnd)?/giu, ' ')
  .replace(/tối\s*đa\s*\d[\d.,\s]*(?:k|tr|triệu|đ|₫|vnđ|vnd)?/giu, ' ')
  .replace(/mã\s*(?:giảm)?\s*\d[\d.,\s]*(?:k|%|tr|triệu|đ|₫|vnđ|vnd)?/giu, ' ')
  .replace(/voucher\s*(?:giảm)?\s*\d[\d.,\s]*(?:k|%|tr|triệu|đ|₫|vnđ|vnd)?/giu, ' ')
  .replace(/hoàn\s*(?:tối\s*đa|tới)?\s*\d[\d.,\s]*(?:k|xu|tr|triệu|đ|₫)?/giu, ' ')
  .replace(/từ\s*1\s*k\b/giu, ' ');

 const prices = [];
 // Range like (1K - 27K) or 50K - 120K -> take upper bound as realistic item price
 for (const m of cleaned.matchAll(/(\d+(?:[.,]\d+)?)\s*k\s*[-–~]\s*(\d+(?:[.,]\d+)?)\s*k\b/gi)) {
  const hi = Math.round(parseFloat(m[2].replace(',', '.')) * 1000);
  if (hi >= 10000 && hi <= 100000000) prices.push(hi);
 }
 // Decimal million: 12,5 triệu / 12.5tr
 for (const m of cleaned.matchAll(/(?<![\d.,])(\d{1,2}[.,]\d{1,2})\s*(?:tr|triệu)\b/giu)) {
  const v = Math.round(parseFloat(m[1].replace(',', '.')) * 1000000);
  if (v >= 1000000 && v <= 100000000) prices.push(v);
 }
 // Shorthand million: 12tr5 / 6tr2 / 15 triệu
 for (const m of cleaned.matchAll(/(?<![\d.,])(\d{1,2})\s*(?:tr|triệu)(?:\s*(\d{1,2}))?\b/giu)) {
  const whole = parseInt(m[1], 10) * 1000000;
  const frac = m[2] ? parseInt(m[2].padEnd(2, '0').slice(0, 2), 10) * 10000 : 0;
  const v = whole + frac;
  if (v >= 1000000 && v <= 100000000) prices.push(v);
 }
 // Dotted full VND: 389.000đ / 1.290.000 VNĐ
 for (const m of cleaned.matchAll(/(?<!\d)(\d{1,3}(?:[.,]\d{3})+)\s*(?:đ|₫|vnđ|vnd)?\b/giu)) {
  const v = parseInt(m[1].replace(/[.,]/g, ''), 10);
  if (v >= 10000 && v <= 100000000) prices.push(v);
 }
 // Thousands shorthand: 389K / 79k / 23K
 for (const m of cleaned.matchAll(/(?<!\d)(\d{2,4})\s*k\b/gi)) {
  const v = parseInt(m[1], 10) * 1000;
  if (v >= 10000 && v <= 50000000) prices.push(v);
 }
 return [...new Set(prices)];
}

export function cleanProductPhrase(line) {
 return String(line || '')
  .replace(/https?:\/\/\S+/gi, ' ')
  .replace(/>>+|=>|►|▪️|🔸|🔹|💥|🎀|📢|🏷️|⚡|🔥|👇|😍|😡|🤣|‼️|💊|🎟️|📉/gu, ' ')
  .replace(/\([^)]*\d+\s*k[^)]*\)/gi, ' ')
  .replace(/^(?:mới\s*bơm\s*hàng|tiktok\s*sale\s*đậm|shopee\s*sale\s*đậm|lẹ\s*(?:tay\s*)?(?:\d+\s*)?|deal\s*(?:ngon|hời)\s*)/iu, ' ')
  .replace(/(?:^|\s)(?:chỉ\s*còn|chỉ\s*hơn|chỉ\s*#?\d+|còn\s*#?\d+|sale\s*(?:chỉ\s*)?(?:hơn\s*)?#?\d+|giảm\s*còn|về\s*tay|về\s*(?:chỉ\s*)?#?\d+|áp\s*được\s*\d|giá\s*chỉ|giá\s*gốc|tại\s*live|kìa\s*sếp|sếp\s*ơi|các\s*sếp|các\s*bác|các\s*mom|mn\s*ơi|hời\s*nè|\d{2,4}\s*k\b)[\s\S]*$/iu, ' ')
  .replace(/^[*\-•\d.\s]+/, '')
  .replace(/\s+/g, ' ')
  .trim();
}

export function detectBrand(text) {
 const folded = ` ${foldVietnamese(text)} `;
 for (const brand of KNOWN_BRANDS) {
  const b = foldVietnamese(brand);
  if (b.length >= 2 && folded.includes(` ${b} `)) return b;
 }
 return null;
}

const SERIES_PREFIXES = new Set([
 'pro', 'plus', 'max', 'ultra', 'mini', 'air', 'fold', 'flip', 'watch', 'pad', 'tab',
 'note', 'iphone', 'ipad', 'airpods', 'galaxy', 'redmi', 'reno', 'find', 'pixel',
 'ace', 'fit', 'buds', 'band', 'hero', 'gen', 'mark', 'series', 'mi', 'poco', 'honor', 'realme', 'vivo', 'oppo'
]);

export function extractModelTokens(phrase) {
 const folded = foldVietnamese(phrase);
 const rawWords = folded.split(/[\s-]+/).map(t => t.replace(/^\.+|\.+$/g, '')).filter(Boolean);
 const tokens = rawWords.filter(t => t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+k$/.test(t) && !/^\d{1,2}h\d{0,2}$/.test(t));
 const alphaNumModels = tokens.filter(t => /[a-z]/.test(t) && /\d/.test(t) && !/^\d+(?:ml|kg|gr|g|l|gb|tb|mah|cm|mm|w|inch)$/.test(t));
 const specs = tokens.filter(t => /^\d+(?:[.,]\d+)?(?:ml|kg|gr|g|l|gb|tb|mah|w|inch)$/.test(t));
 // Capture real product generation pairs like "pro 3", "airpods 4", "watch 8", "iphone 17", "fit 4"
 const seriesPairs = [];
 for (let i = 1; i < rawWords.length; i++) {
  const prev = rawWords[i - 1], cur = rawWords[i];
  if (SERIES_PREFIXES.has(prev) && /^(?:[1-9]|1[0-9]|2[0-9])$/.test(cur)) {
   seriesPairs.push(`${prev} ${cur}`);
  }
 }
 return {
  brand: detectBrand(phrase),
  tokens: [...new Set(tokens)],
  alphaNumModels: [...new Set(alphaNumModels)],
  seriesPairs: [...new Set(seriesPairs)],
  specs: [...new Set(specs)]
 };
}

export function buildModelKey(phrase) {
 const {brand, tokens, alphaNumModels} = extractModelTokens(phrase);
 const core = [...new Set([brand, ...alphaNumModels, ...tokens.slice(0, 4)].filter(Boolean))].slice(0, 5);
 return core.join(' ').trim();
}

function isVoucherOrChatterLine(line) {
 const trimmed = String(line || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
 if (/^(?:►|lưu\s*banner|mã\s*(?:giảm|\d+%)|voucher|khung\s*\d|b\d\s*\.|check\s*lẹ|lẹ\s*back|back\s*\d|vào\s*momo|nhập\s*mã|chọn\s*từ\s*3\s*món|mọi\s*người\s*mua|một\s*đơn\s*được\s*hoàn|giá\s*trị\s*đơn\s*hàng|mã\s*dùng\s*1\s*lượt|vào\s*lựa|lựa\s*(?:thêm\s*)?list|list\s*áp\s*dụng|link\s*\+\s*list|ký\s*tự\s*mã|lấy\s*\d+k\s*xu|mở\s*hộp\s*quà|quét\s*(?:qr|viet)|nhận\s*ngẫu\s*nhiên|lưu\s*ý\s*:|chỉ\s*cần\s*\d+\s*giây|sếp\s*(?:hãy|chưa\s*biết)|bạn\s*nào\s*chưa\s*biết|tính\s*ra\s*có|deal\s*(?:này\s*(?:sếp|ad)|flashsale)|h\s*[:.]\s*(?:list|sinhnhat)|h\s*sẽ\s*mở\s*lưu|áp\s*mã\s*live|k\/0đ|chứ\s*rạo\s*rực|đá\s*ly\s*cà\s*phê)/iu.test(trimmed)) return true;
 if (/(?:shopeevip|lọc\s*tài\s*khoản|back\s*lượt|mã\s*\d+%|hoàn\s*tối\s*đa.*xu|nhận\s*(?:đến\s*)?\d+k\s*xu|\d+k\s*xu\s*shopee|chuyển\s*tối\s*thiểu|săn\s*deal\s*1k|siêu\s*hội\s*nhả\s*lọc|toàn\s*sàn|đơn\s*0đ)/iu.test(trimmed) && !/(?:>>|=>|https?:\/\/(?:shp\.ee|nghien\.co|s\.shopee|s\.lazada|tiki\.vn))/i.test(line)) return true;
 return false;
}

export function inferPlatformHint(text) {
 const lower = String(text || '').toLowerCase();
 if (/tiktok|nghien\.co/.test(lower)) return 'tiktokshop';
 if (/shopee|shp\.ee|s\.shopee/.test(lower)) return 'shopee';
 if (/lazada|s\.lazada/.test(lower)) return 'lazada';
 if (/tiki\.vn|\btiki\b/.test(lower)) return 'tiki';
 if (/cellphones/.test(lower)) return 'cellphones';
 return null;
}

export function parseBlogGiamGiaListHtml(html) {
 const urls = [];
 const seen = new Set();
 for (const m of String(html || '').matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
  try {
   const parsed = JSON.parse(m[1]);
   const nodes = Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed];
   for (const node of nodes) {
    if (node?.['@type'] === 'ItemList' && Array.isArray(node.itemListElement)) {
     for (const entry of node.itemListElement) {
      const u = typeof entry?.url === 'string' ? entry.url.trim() : '';
      if (u && /^https:\/\/bloggiamgia\.vn\/deal-posts\/\d+/.test(u) && !seen.has(u)) {
       seen.add(u);
       urls.push(u);
      }
     }
    }
   }
  } catch { /* ignore malformed JSON-LD */ }
 }
 return urls;
}

function extractMentionsFromHtmlFragment(fragmentHtml, postUrl, observedAt) {
 const text = decodeHtmlEntities(
  String(fragmentHtml || '')
   .replace(/<br\s*\/?>/gi, '\n')
   .replace(/<\/(?:p|li|div|h\d)>/gi, '\n')
   .replace(/<[^>]+>/g, ' ')
 );

 const postPlatformHint = inferPlatformHint(text);
 const mentions = [];

 for (const rawLine of text.split(/\r?\n/)) {
  const line = rawLine.replace(/\s+/g, ' ').trim();
  if (line.length < 10 || line.length > 260) continue;
  if (isVoucherOrChatterLine(line)) continue;
  const prices = parseVndPrices(line);
  if (!prices.length) continue;
  const phrase = cleanProductPhrase(line);
  const {tokens, brand} = extractModelTokens(phrase);
  if (tokens.length < 2 || (!brand && tokens.length < 3)) continue;
  mentions.push({
   phrase: phrase.slice(0, 120),
   model_key: buildModelKey(phrase),
   price_vnd: prices[0],
   platform_hint: inferPlatformHint(line) || postPlatformHint,
   source_host: 'bloggiamgia.vn',
   source_url: postUrl,
   observed_at: observedAt
  });
 }
 return mentions;
}

export function parseBlogGiamGiaListPostsHtml(html, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const rawHtml = String(html || '');
 const chunks = [];
 for (const m of rawHtml.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)) {
  try { chunks.push(JSON.parse(`"${m[1]}"`)); } catch { /* ignore malformed chunk */ }
 }
 if (!chunks.length) return {postsFound: 0, allStale: false, mentions: []};

 const joined = chunks.join('');
 const textMap = new Map();
 const buf = Buffer.from(joined, 'utf8');
 let i = 0;
 while (i < buf.length) {
  const colon = buf.indexOf(0x3a, i);
  if (colon === -1) break;
  const id = buf.subarray(i, colon).toString('utf8');
  if (/^[0-9a-f]+$/i.test(id) && buf[colon + 1] === 0x54) {
   const comma = buf.indexOf(0x2c, colon + 2);
   if (comma > colon + 2) {
    const byteLen = parseInt(buf.subarray(colon + 2, comma).toString('utf8'), 16);
    if (Number.isFinite(byteLen) && byteLen >= 0 && comma + 1 + byteLen <= buf.length) {
     textMap.set(`$${id}`, buf.subarray(comma + 1, comma + 1 + byteLen).toString('utf8'));
     i = comma + 1 + byteLen;
     continue;
    }
   }
  }
  const nl = buf.indexOf(0x0a, i);
  if (nl === -1) break;
  i = nl + 1;
 }

 const mentions = [];
 let postsFound = 0;
 let freshPosts = 0;
 for (const m of joined.matchAll(/\{"id":(\d+),"createdAt":"([^"]+)","content":("(?:\\.|[^"\\])*")/g)) {
  postsFound += 1;
  const postId = m[1];
  const pubMs = Date.parse(m[2]);
  if (!Number.isFinite(pubMs) || pubMs > now + 300000 || now - pubMs > maxAgeMs) continue;
  freshPosts += 1;
  let content = '';
  try { content = JSON.parse(m[3]); } catch { continue; }
  if (typeof content !== 'string') continue;
  if (content.startsWith('$') && textMap.has(content)) content = textMap.get(content);
  const postUrl = `https://bloggiamgia.vn/deal-posts/${postId}`;
  mentions.push(...extractMentionsFromHtmlFragment(content, postUrl, new Date(pubMs).toISOString()));
 }
 return {postsFound, allStale: postsFound > 0 && freshPosts === 0, mentions};
}

export function parseBlogGiamGiaPostHtml(html, postUrl, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const rawHtml = String(html || '');
 const pubMatch = rawHtml.match(/article:published_time"\s*content="([^"]+)"/i) ||
  rawHtml.match(/"datePublished"\s*:\s*"([^"]+)"/i);
 const pubMs = pubMatch ? Date.parse(pubMatch[1]) : NaN;
 if (!Number.isFinite(pubMs) || pubMs > now + 300000 || now - pubMs > maxAgeMs) return [];

 const proseMatch = rawHtml.match(/<div[^>]+class="[^"]*prose[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
 if (!proseMatch) return [];

 return extractMentionsFromHtmlFragment(proseMatch[1], postUrl, new Date(pubMs).toISOString());
}

export function parseTelegramPublicHtml(html, channelUrl, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const mentions = [];
 const blocks = String(html || '').split(/<div class="tgme_widget_message_wrap/i).slice(1);
 for (const blk of blocks) {
  const dtMatch = blk.match(/datetime="([^"]+)"/i);
  const pubMs = dtMatch ? Date.parse(dtMatch[1]) : NaN;
  if (!Number.isFinite(pubMs) || pubMs > now + 300000 || now - pubMs > maxAgeMs) continue;
  const msgLinkMatch = blk.match(/href="(https:\/\/t\.me\/[^"/?#]+\/\d+)"/i);
  const sourceUrl = msgLinkMatch ? msgLinkMatch[1] : channelUrl;
  const txtMatch = blk.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (!txtMatch) continue;
  const text = decodeHtmlEntities(txtMatch[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '));
  const hint = inferPlatformHint(text);
  for (const rawLine of text.split(/\r?\n/)) {
   const line = rawLine.replace(/\s+/g, ' ').trim();
   if (line.length < 10 || line.length > 240 || isVoucherOrChatterLine(line)) continue;
   const prices = parseVndPrices(line);
   if (!prices.length) continue;
   const phrase = cleanProductPhrase(line);
   const {tokens, brand} = extractModelTokens(phrase);
   if (tokens.length < 2 || (!brand && tokens.length < 3)) continue;
   mentions.push({
    phrase: phrase.slice(0, 120),
    model_key: buildModelKey(phrase),
    price_vnd: prices[0],
    platform_hint: inferPlatformHint(line) || hint,
    source_host: 't.me',
    source_url: sourceUrl,
    observed_at: new Date(pubMs).toISOString()
   });
  }
 }
 return mentions;
}

export function parseRssXml(xml, sourceUrl, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const mentions = [];
 const host = (() => { try { return new URL(sourceUrl).hostname.replace(/^www\./, ''); } catch { return ''; } })();
 for (const m of String(xml || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
  const blk = m[1];
  const get = tag => {
   const mm = blk.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i'));
   return mm ? decodeHtmlEntities(mm[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
  };
  const title = get('title');
  const link = get('link') || sourceUrl;
  const pubDate = get('pubDate');
  const desc = get('description').slice(0, 400);
  const pubMs = Date.parse(pubDate);
  if (!Number.isFinite(pubMs) || pubMs > now + 300000 || now - pubMs > maxAgeMs) continue;
  const combined = `${title} ${desc}`;
  const prices = parseVndPrices(combined);
  if (!prices.length) continue;
  const phrase = cleanProductPhrase(title);
  const {tokens, brand} = extractModelTokens(phrase);
  if (!brand || tokens.length < 2) continue;
  mentions.push({
   phrase: phrase.slice(0, 120),
   model_key: buildModelKey(phrase),
   price_vnd: prices[0],
   platform_hint: inferPlatformHint(combined),
   source_host: host,
   source_url: link,
   observed_at: new Date(pubMs).toISOString()
  });
 }
 return mentions;
}

export function parseWpPostsJson(posts, sourceUrl, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const mentions = [];
 const host = (() => { try { return new URL(sourceUrl).hostname.replace(/^www\./, ''); } catch { return ''; } })();
 for (const post of Array.isArray(posts) ? posts : []) {
  const dateStr = post?.date_gmt ? `${post.date_gmt}Z` : (post?.date || '');
  const pubMs = Date.parse(dateStr);
  if (!Number.isFinite(pubMs) || pubMs > now + 300000 || now - pubMs > maxAgeMs) continue;
  const title = decodeHtmlEntities(String(post?.title?.rendered || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const excerpt = decodeHtmlEntities(String(post?.excerpt?.rendered || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const content = decodeHtmlEntities(String(post?.content?.rendered || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').slice(0, 1200);
  const prices = parseVndPrices(`${title} ${excerpt} ${content}`);
  if (!prices.length) continue;
  const phrase = cleanProductPhrase(title);
  const {tokens, brand} = extractModelTokens(phrase);
  if (!brand || tokens.length < 2) continue;
  mentions.push({
   phrase: phrase.slice(0, 120),
   model_key: buildModelKey(phrase),
   price_vnd: prices[0],
   platform_hint: inferPlatformHint(`${title} ${excerpt}`),
   source_host: host,
   source_url: typeof post?.link === 'string' && post.link.startsWith('https://') ? post.link : sourceUrl,
   observed_at: new Date(pubMs).toISOString()
  });
 }
 return mentions;
}

export function aggregateCommunityMentions(rawMentions, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const groups = new Map();
 for (const m of Array.isArray(rawMentions) ? rawMentions : []) {
  if (!m || !m.model_key || !(Number(m.price_vnd) > 0)) continue;
  const obsMs = Date.parse(m.observed_at);
  if (!Number.isFinite(obsMs) || obsMs > now + 300000 || now - obsMs > maxAgeMs) continue;
  const key = m.model_key;
  const prev = groups.get(key);
  if (!prev) {
   groups.set(key, {
    ...m,
    mentions_24h: 1,
    _prices: [Number(m.price_vnd)],
    _urls: new Set([m.source_url]),
    _latestMs: obsMs
   });
  } else {
   if (!prev._urls.has(m.source_url)) {
    prev._urls.add(m.source_url);
    prev.mentions_24h += 1;
   }
   prev._prices.push(Number(m.price_vnd));
   if (obsMs > prev._latestMs) {
    prev._latestMs = obsMs;
    prev.observed_at = m.observed_at;
    prev.source_url = m.source_url;
    prev.source_host = m.source_host;
   }
  }
 }
 return [...groups.values()]
  .map(({_prices, _urls, _latestMs, ...rest}) => {
   const sorted = [..._prices].sort((a, b) => a - b);
   const medianPrice = sorted[Math.floor(sorted.length / 2)];
   return {...rest, price_vnd: medianPrice};
  })
  .sort((a, b) => b.mentions_24h - a.mentions_24h || Date.parse(b.observed_at) - Date.parse(a.observed_at));
}

export function wrapAffiliateUrl(destinationUrl, platform, existingAffUrl = null, config = permissions) {
 const plat = normalizePlatformName(platform);
 const policy = plat ? config.channels?.[plat] : null;
 if (!policy || policy.campaign !== 'APPROVED') return null;

 if (existingAffUrl && typeof existingAffUrl === 'string') {
  const checkExisting = guardRecord({platform: plat, product_url: destinationUrl || undefined, aff_link: existingAffUrl}, {config});
  if (checkExisting.status === 'AVAILABLE') return existingAffUrl;
 }
 if (!destinationUrl || typeof destinationUrl !== 'string') return null;
 let parsedDest;
 try { parsedDest = new URL(destinationUrl); } catch { return null; }
 if (parsedDest.protocol !== 'https:' || parsedDest.username || parsedDest.password || parsedDest.port) return null;
 parsedDest.hash = '';
 const cleanDest = parsedDest.href;
 const wrapped = `https://go.isclix.com/deep_link/${config.publisherId}/${policy.campaignId}?url=${encodeURIComponent(cleanDest)}`;
 const check = guardRecord({platform: plat, product_url: cleanDest, aff_link: wrapped}, {config});
 return check.status === 'AVAILABLE' ? wrapped : null;
}

function hasAccessoryMismatch(mentionPhrase, candidateTitle) {
 const mFold = ` ${foldVietnamese(mentionPhrase)} `;
 const cFold = ` ${foldVietnamese(candidateTitle)} `;
 for (const acc of ACCESSORY_WORDS) {
  if (cFold.includes(` ${acc} `) && !mFold.includes(` ${acc} `)) return true;
 }
 return false;
}

export function matchMentionToCandidates(mention, candidates, {config = permissions} = {}) {
 if (!mention || !Array.isArray(candidates) || !candidates.length) return null;
 const commPrice = Number(mention.price_vnd);
 if (!Number.isFinite(commPrice) || commPrice <= 0) return null;

 const maxAllowed = Math.round(commPrice * MAX_PRICE_PREMIUM);
 const minAllowed = Math.round(commPrice * MIN_PRICE_FLOOR_RATIO);
 const mInfo = extractModelTokens(mention.phrase || mention.model_key);
 if (mInfo.tokens.length < 2) return null;

 let best = null;
 for (const cand of candidates) {
  if (!cand || typeof cand !== 'object') continue;
  if (cand.in_stock === false || cand.has_inventory === false) continue;
  const plat = normalizePlatformName(cand.platform);
  if (!plat) continue;
  const title = String(cand.title || cand.name || '').trim();
  if (!title) continue;
  const priceVnd = Math.round(Number(cand.price_vnd ?? cand.priceVnd ?? cand.price ?? 0));
  if (!Number.isFinite(priceVnd) || priceVnd <= 0) continue;
  if (priceVnd > maxAllowed || priceVnd < minAllowed) continue;
  if (hasAccessoryMismatch(mention.phrase, title)) continue;

  const cFold = ` ${foldVietnamese(title)} `;
  // Brand gate: if mention specifies a known brand, candidate MUST carry the same brand.
  if (mInfo.brand && !cFold.includes(` ${mInfo.brand} `)) continue;

  // Alphanumeric model boundary gate: if mention specifies an exact model code (e.g., A17, LHC6180), candidate must match it.
  if (mInfo.alphaNumModels.length > 0) {
   const anyModelHit = mInfo.alphaNumModels.some(code => {
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s|-)${escaped}(?:$|\\s|-)`, 'i').test(cFold);
   });
   if (!anyModelHit) continue;
  }

  // Series/generation boundary gate: e.g. "pro 3" must NOT match "pro 2", "airpods 4" must NOT match "airpods 3".
  if (mInfo.seriesPairs.length > 0) {
   const allSeriesMatch = mInfo.seriesPairs.every(pair => {
    const escaped = pair.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
    return new RegExp(`(?:^|\\s|-)${escaped}(?:$|\\s|-)`, 'i').test(cFold);
   });
   if (!allSeriesMatch) continue;
  }

  // Token overlap score
  const hitTokens = mInfo.tokens.filter(t => cFold.includes(` ${t} `) || (t.length >= 4 && cFold.includes(t)));
  const minRequired = mInfo.brand ? 2 : Math.min(3, mInfo.tokens.length);
  const ratio = hitTokens.length / Math.min(mInfo.tokens.length, 4);
  if (hitTokens.length < minRequired || ratio < 0.5) continue;

  const productId = String(cand.product_id ?? cand.id ?? cand.sku ?? '').trim();
  if (!productId) continue;

  const destUrl = String(cand.product_url ?? cand.detail_link ?? cand.url ?? cand.source_url ?? '').trim();
  const affUrl = wrapAffiliateUrl(destUrl, plat, cand.affiliate_url ?? cand.aff_link ?? null, config);
  if (!affUrl) continue;

  const score = hitTokens.length * 10 + (mention.platform_hint === plat ? 3 : 0) - Math.abs(priceVnd - commPrice) / commPrice;
  if (!best || score > best.score) {
   best = {
    score,
    platform: plat,
    product_id: productId,
    title,
    price_vnd: priceVnd,
    affiliate_url: affUrl,
    product_url: destUrl || null
   };
  }
 }
 return best;
}

export function buildCommunityCopyLabel(mentions24h) {
 const count = Math.max(1, Math.round(Number(mentions24h) || 1));
 const label = renderCopy('community:hot', 0, {mentions: String(count)});
 return label && copyGate(label) ? label : null;
}

export function formatCommunityDealItem(mention, matched, {now = Date.now()} = {}) {
 const copyLabel = buildCommunityCopyLabel(mention.mentions_24h);
 return {
  title: matched.title,
  platform: matched.platform,
  product_id: matched.product_id,
  price_vnd: matched.price_vnd,
  community_price_vnd: Math.round(Number(mention.price_vnd)),
  mentions_24h: Math.max(1, Math.round(Number(mention.mentions_24h) || 1)),
  source: mention.source_host,
  source_host: mention.source_host,
  source_url: mention.source_url,
  affiliate_url: matched.affiliate_url,
  ...(copyLabel ? {copy_label: copyLabel} : {}),
  observed_at: mention.observed_at || new Date(now).toISOString()
 };
}

export function attachCommunityHot(dealItems, communityDeals, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 if (!Array.isArray(dealItems) || !dealItems.length) return dealItems;
 if (!communityDeals || !Array.isArray(communityDeals.items) || !communityDeals.items.length) return dealItems;
 const genMs = Date.parse(communityDeals.generated_at);
 if (!Number.isFinite(genMs) || now - genMs > maxAgeMs) return dealItems;

 const byPlatPid = new Map();
 const byBrandKey = [];
 for (const entry of communityDeals.items) {
  const obsMs = Date.parse(entry?.observed_at);
  if (!Number.isFinite(obsMs) || now - obsMs > maxAgeMs) continue;
  const plat = normalizePlatformName(entry.platform);
  const pid = String(entry.product_id || '').trim();
  if (plat && pid) byPlatPid.set(`${plat}:${pid}`, entry);
  const info = extractModelTokens(entry.title || '');
  if (info.brand && info.tokens.length >= 2) byBrandKey.push({entry, plat, info});
 }

 return dealItems.map(item => {
  if (!item || typeof item !== 'object') return item;
  const plat = normalizePlatformName(item.platform);
  const rawId = String(item.id || '');
  const tailId = rawId.includes(':') ? rawId.split(':').pop() : rawId;
  const bareNum = tailId.includes('_') ? tailId.split('_').pop() : tailId;

  let hit = (plat && (byPlatPid.get(`${plat}:${rawId}`) || byPlatPid.get(`${plat}:${tailId}`) || byPlatPid.get(`${plat}:${bareNum}`))) || null;
  if (!hit && plat) {
   const itemFold = ` ${foldVietnamese(item.title || item.name || '')} `;
   const itemPrice = Number(item.priceVnd ?? item.price_vnd ?? 0);
   for (const c of byBrandKey) {
    if (c.plat !== plat) continue;
    if (!itemFold.includes(` ${c.info.brand} `)) continue;
    const hits = c.info.tokens.filter(t => itemFold.includes(` ${t} `));
    if (hits.length >= 3 && itemPrice > 0 && itemPrice <= Math.round(Number(c.entry.price_vnd) * MAX_PRICE_PREMIUM)) {
     hit = c.entry;
     break;
    }
   }
  }
  if (!hit) return item;
  const label = buildCommunityCopyLabel(hit.mentions_24h);
  return {
   ...item,
   community_hot: true,
   ...(label ? {community_hot_label: label} : {})
  };
 });
}
