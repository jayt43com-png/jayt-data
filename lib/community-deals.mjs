import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {renderCopy} from './copy-bank.mjs';
import {copyGate} from './copy-gate.mjs';
import {guardRecord} from './truth-and-affiliate-guard.mjs';

export const COMMUNITY_DEALS_SCHEMA = 'jayt-community-deals-v1';
export const DEFAULT_MAX_AGE_MS = 24 * 3600000;
export const FLASH_SLOT_DURATION_MS = 2 * 3600000;
export const FLASH_SLOT_PRE_OPEN_MS = 2 * 3600000;
export const DEFAULT_MIN_ITEMS = 10;
export const DEFAULT_MIN_MENTIONS = 2;
export const DEFAULT_MIN_HOSTS = 2;
export const MIN_COMMUNITY_PRICE_VND = 10000;
export const MAX_PRICE_PREMIUM = 1.05;
export const MIN_PRICE_FLOOR_RATIO = 0.35;
export const DEFAULT_MAX_TELEGRAM_REQUESTS = 50;
export const DEFAULT_TELEGRAM_DELAY_MS = 350;
export const MAX_REDIRECT_HTML_BYTES = 65536;
export const MAX_REDIRECT_HOPS = 4;

export const COMMUNITY_SOURCES = Object.freeze([
 // 1. Public Vietnamese forums (HTTP 200 RSS, no login, no Cloudflare bypass)
 {id: 'voz-rss', host: 'voz.vn', source_kind: 'forum', kind: 'rss', url: 'https://voz.vn/forums/-/index.rss'},
 {id: 'tinhte-rss', host: 'tinhte.vn', source_kind: 'forum', kind: 'rss', url: 'https://tinhte.vn/rss'},
 {id: 'otofun-rss', host: 'otofun.net', source_kind: 'forum', kind: 'rss', url: 'https://otofun.net/forums/-/index.rss'},
 {id: 'otofun-chogioi-rss', host: 'otofun.net', source_kind: 'forum', kind: 'rss', url: 'https://otofun.net/forums/cho-gioi.131/index.rss'},
 {id: 'vnz-rss', host: 'vn-z.vn', source_kind: 'forum', kind: 'rss', url: 'https://vn-z.vn/forums/-/index.rss'},
 {id: 'otosaigon-raovat-rss', host: 'otosaigon.com', source_kind: 'forum', kind: 'rss', url: 'https://www.otosaigon.com/forums/mua-ban-rao-vat.169/index.rss'},
 {id: 'handheld-rss', host: 'handheld.com.vn', source_kind: 'forum', kind: 'rss', url: 'https://www.handheld.com.vn/forums/-/index.rss'},
 {id: '5giay-rss', host: '5giay.vn', source_kind: 'forum', kind: 'rss', url: 'https://www.5giay.vn/forums/-/index.rss'},
 // 2. Public Vietnamese Telegram săn sale communities (paginated back 24h via ?before=, each mapped to its true independent org; mirrors collapsed)
 {id: 'telegram-hoisanma1', host: 'hoisanma.vn', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/hoisanma1', maxPages: 6},
 {id: 'telegram-nhomsansale', host: 'nhomsansale.com', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/nhomsansale', maxPages: 6},
 {id: 'telegram-clubmuare', host: '1review.vn', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/clubmuare', maxPages: 6},
 {id: 'telegram-thanhsansale', host: 'thanhsansale.com', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/thanhsansaleshopeelazada', maxPages: 6},
 {id: 'telegram-magiamgiashopee', host: 'magiamgiashopee.vn', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/magiamgiashopee', maxPages: 4},
 {id: 'telegram-groupsansalelazada', host: 'groupgiamgia.com', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/groupsansalelazada', maxPages: 5},
 {id: 'telegram-mekoupon', host: 'mekoupon.com', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/mekoupon', maxPages: 5},
 {id: 'telegram-nghiensandeal', host: 'bloggiamgia.vn', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/nghiensandeal', maxPages: 6},
 {id: 'telegram-sandealcongnghe', host: 't.me/sandealcongnghe', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/sandealcongnghe', maxPages: 2},
 {id: 'telegram-sansaletiktok', host: 't.me/sansaletiktok', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/sansaletiktok', maxPages: 2},
 // 3. Public flash-sale boards (tracked separately in flash_items; NEVER counted toward >=10 community threshold)
 {
  id: 'dealflashsale-board',
  host: 'dealflashsale.com',
  source_kind: 'flash_board',
  kind: 'dealflashsale',
  urls: [
   'https://dealflashsale.com/',
   'https://dealflashsale.com/deal-1k',
   'https://dealflashsale.com/deal-9k',
   'https://dealflashsale.com/deal-29k'
  ]
 },
 {id: 'addlivetag-board', host: 'addlivetag.com', source_kind: 'flash_board', kind: 'addlivetag', url: 'https://addlivetag.com'},
 // 4. Public deal/tech communities (bloggiamgia.vn + noti.sale + t.me/nghiensandeal strictly collapsed to 1 host)
 {id: 'bloggiamgia-deal-posts', host: 'bloggiamgia.vn', source_kind: 'community_board', kind: 'bloggiamgia', baseUrl: 'https://bloggiamgia.vn/deal-posts', maxPages: 8},
 {id: 'sforum-rss', host: 'cellphones.com.vn', source_kind: 'community_board', kind: 'rss', url: 'https://cellphones.com.vn/sforum/feed'},
 {id: 'didongviet-wp', host: 'didongviet.vn', source_kind: 'community_board', kind: 'wp-json', url: 'https://didongviet.vn/dchannel/wp-json/wp/v2/posts?per_page=20'},
 {id: 'hoanghamobile-wp', host: 'hoanghamobile.com', source_kind: 'community_board', kind: 'wp-json', url: 'https://hoanghamobile.com/tin-tuc/wp-json/wp/v2/posts?per_page=20'},
 {id: 'phongvu-wp', host: 'phongvu.vn', source_kind: 'community_board', kind: 'wp-json', url: 'https://phongvu.vn/cong-nghe/wp-json/wp/v2/posts?per_page=20'},
 {id: 'genk-rss', host: 'genk.vn', source_kind: 'community_board', kind: 'rss', url: 'https://genk.vn/rss/home.rss'},
 {id: 'soha-rss', host: 'soha.vn', source_kind: 'community_board', kind: 'rss', url: 'https://soha.vn/rss/cong-nghe.rss'},
 {id: 'kenh14-rss', host: 'kenh14.vn', source_kind: 'community_board', kind: 'rss', url: 'https://kenh14.vn/rss/tek-life.rss'}
]);

const TELEGRAM_ORG_BY_CHANNEL = Object.freeze({
 nghiensandeal: 'bloggiamgia.vn',
 hoisanma1: 'hoisanma.vn',
 nhomsansale: 'nhomsansale.com',
 clubmuare: '1review.vn',
 muareclub: '1review.vn',
 thanhsansaleshopeelazada: 'thanhsansale.com',
 magiamgiashopee: 'magiamgiashopee.vn',
 groupsansalelazada: 'groupgiamgia.com',
 mekoupon: 'mekoupon.com'
});

const HOST_SOURCE_KIND = Object.freeze({
 'voz.vn': 'forum',
 'tinhte.vn': 'forum',
 'otofun.net': 'forum',
 'vn-z.vn': 'forum',
 'otosaigon.com': 'forum',
 'handheld.com.vn': 'forum',
 '5giay.vn': 'forum',
 't.me': 'telegram',
 'hoisanma.vn': 'telegram',
 'nhomsansale.com': 'telegram',
 '1review.vn': 'telegram',
 'thanhsansale.com': 'telegram',
 'magiamgiashopee.vn': 'telegram',
 'groupgiamgia.com': 'telegram',
 'mekoupon.com': 'telegram',
 't.me/sandealcongnghe': 'telegram',
 't.me/sansaletiktok': 'telegram',
 'dealflashsale.com': 'flash_board',
 'addlivetag.com': 'flash_board',
 'bloggiamgia.vn': 'community_board',
 'cellphones.com.vn': 'community_board',
 'didongviet.vn': 'community_board',
 'hoanghamobile.com': 'community_board',
 'phongvu.vn': 'community_board',
 'genk.vn': 'community_board',
 'soha.vn': 'community_board',
 'kenh14.vn': 'community_board'
});

const PLATFORM_ALIASES = Object.freeze({
 shopee: 'shopee', 'shopee.vn': 'shopee',
 lazada: 'lazada', 'lazada.vn': 'lazada',
 tiki: 'tiki', 'tiki.vn': 'tiki', tikivn: 'tiki',
 cellphones: 'cellphones', 'cellphones.com.vn': 'cellphones',
 tiktok: 'tiktokshop', tiktokshop: 'tiktokshop', 'tiktok shop': 'tiktokshop', 'tiktok-shop': 'tiktokshop', 'shop.tiktok.com': 'tiktokshop'
});

const STOP_WORDS = new Set([
 'combo', 'hop', 'chai', 'loc', 'goi', 'san', 'pham', 'hang', 'chinh',
 'cho', 'cua', 'voi', 'va', 'tu', 'tai', 'tren', 'nha', 'cac', 'sep', 'deal',
 'sale', 'giam', 'gia', 'chi', 'con', 've', 'ap', 'ma', 'phien', 'ban', 'cao', 'cap',
 'moi', 'nhat', '2025', '2026', '2027', 'full', 'size', 'bigsize', 'loai', 'phan',
 'mau', 'sieu', 're', 'hot', 'link', 'list', 'don', 'luot', 'khung', 'mua', 'ngay',
 'them', 'lua', 'chon', 'truoc', 'sau', 'hom', 'nay', 'nguoi', 'dung', 'duoc',
 'trong', 'ngoai', 'co', 'la', 'kia', 'oi', 'ne', 'nhe', 'mon',
 'thung', 'cai', 'chiec', 'set', 'pack', 'x2', 'x3', 'x4', 'mini', 'pro', 'plus', 'max',
 'hoi', 'thui', 'thoi', 'le', 'live', 'no', 'ti', 'tiktok', 'shopee', 'lazada', 'tiki',
 'dam', 'bom', 'hon', 'tinh', 'ra', 'ad', 'mom', 'thuong', '3xx', '2xx', '1xx', 'tuy', 'acc', 'tot'
]);

const ACCESSORY_WORDS = [
 'op lung', 'cuong luc', 'dan man hinh', 'kinh cuong luc', 'bao da', 'vo boc',
 'day deo', 'phieu dat coc', 'dat coc', 'coc truoc', 'mieng dan', 'tui chong soc',
 'chan de', 'gia do', 'gia treo', 'linh kien', 'thay the', 'bo mach', 'remote'
];

// Junk trinkets & cheap accessories excluded from community_hot regardless of price.
const JUNK_ACCESSORY_WORDS = [
 ...ACCESSORY_WORDS,
 'bang do', 'kep tam', 'kep toc', 'bong tai', 'khuyen tai', 'vong co', 'vong tay',
 'decal', 'no nen', 'moc treo', 'lot giay', 'tat da', 'tat nu', 'day cot toc',
 'day buoc toc', 'sticker', 'hinh dan', 'bong nhua', 'khan da nang', 'charm',
 'moc khoa', 'qua tang kem'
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
 'deerma', 'dreame', 'roborock', 'ecovacs', 'chicutom', 'flydigi', 'tranyoo', 'shinsen', 'gomtat',
 'tipono', 'bebechic', 'arganmidas', 'diana', 'topgia', 'tm clean', 'cow kitty', 'mercusys', 'rapoo',
 'kotex', 'laurier', 'skintific', 'biore', 'garnier', 'eucerin', 'sunsilk', 'pantene', 'tresemme',
 'tsubaki', 'sensodyne', 'listerine', 'remax', 'hoco', 'pisen', 'orico', 'akko', 'keychron',
 'tenda', 'amazfit', 'edifier', 'soundpeats', 'qcy', 'haylou', 'dareu', 'muji'
];

const SERIES_PREFIXES = new Set([
 'pro', 'plus', 'max', 'ultra', 'mini', 'air', 'fold', 'flip', 'watch', 'pad', 'tab',
 'note', 'iphone', 'ipad', 'airpods', 'galaxy', 'redmi', 'reno', 'find', 'pixel',
 'ace', 'fit', 'buds', 'band', 'hero', 'gen', 'mark', 'series', 'mi', 'poco', 'honor', 'realme', 'vivo', 'oppo'
]);

const SHORT_PRODUCT_HOST_RE = /^(?:s\.shopee\.vn|(?:[a-z]{2}\.)?shp\.ee|shope\.ee|s\.lazada\.vn|c\.lazada\.vn|nghien\.co|(?:vt|vm)\.tiktok\.com)$/i;

export function normalizeSourceHost(rawHost, sourceUrl = '') {
 let host = String(rawHost || '').trim().toLowerCase().replace(/^www\./, '');
 if (!host && sourceUrl) {
  try { host = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch { host = ''; }
 }
 if (!host) return '';
 if (host === 'bloggiamgia.vn' || host.endsWith('.bloggiamgia.vn') || host === 'noti.sale') return 'bloggiamgia.vn';
 if (host === '1magiamgia.com' || host === '1review.vn') return '1review.vn';
 if (host === 'thanhsansale.vn' || host === 'thanhsansale.com') return 'thanhsansale.com';
 if (host === 'nhomsansale.com') return 'nhomsansale.com';
 if (host === 'hoisanma.vn') return 'hoisanma.vn';
 if (host === 'magiamgiashopee.vn') return 'magiamgiashopee.vn';
 if (host === 'groupgiamgia.com') return 'groupgiamgia.com';
 if (host === 'mekoupon.com') return 'mekoupon.com';
 if (host === 't.me' || host === 'telegram.me') {
  const chM = String(sourceUrl || '').match(/(?:t\.me|telegram\.me)\/(?:s\/)?([a-z0-9_]+)/i);
  if (chM) {
   const ch = chM[1].toLowerCase();
   if (TELEGRAM_ORG_BY_CHANNEL[ch]) return TELEGRAM_ORG_BY_CHANNEL[ch];
   return `t.me/${ch}`;
  }
  return 't.me';
 }
 return host;
}

export function classifySourceKind(host, explicitKind = '') {
 if (explicitKind && ['forum', 'telegram', 'community_board', 'flash_board'].includes(explicitKind)) return explicitKind;
 const norm = normalizeSourceHost(host);
 if (norm.startsWith('t.me/')) return 'telegram';
 return HOST_SOURCE_KIND[norm] || 'community_board';
}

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

export function isJunkAccessoryTitle(title) {
 // Ignore bracketed free-gift add-ons like "[Tặng Charm Ngẫu Nhiên]" on real footwear/consumer items.
 const withoutGiftTags = String(title || '').replace(/[\[(]\s*tặng\s+[^\])]{1,40}[\])]/giu, ' ');
 const folded = ` ${foldVietnamese(withoutGiftTags)} `;
 for (const w of JUNK_ACCESSORY_WORDS) {
  if (folded.includes(` ${w} `)) return true;
 }
 return false;
}

export function extractCanonicalProductFromUrl(rawUrl) {
 const input = String(rawUrl || '').trim();
 if (!input || !/^https?:\/\//i.test(input)) return null;
 const matchTarget = target => {
  let m = target.match(/https?:\/\/(?:(?:www|m)\.)?shopee\.vn\/(?:opaanlp|product)\/(\d+)\/(\d+)/i);
  if (m) {
   const pid = `${m[1]}_${m[2]}`;
   return {
    canonical_platform: 'shopee',
    canonical_product_id: pid,
    canonical_key: `shopee:${pid}`,
    canonical_product_url: `https://shopee.vn/product/${m[1]}/${m[2]}`
   };
  }
  m = target.match(/https?:\/\/(?:(?:www|m)\.)?shopee\.vn\/(?!universal-link\/)[^?#]+-i\.(\d+)\.(\d+)/i);
  if (m) {
   const pid = `${m[1]}_${m[2]}`;
   return {
    canonical_platform: 'shopee',
    canonical_product_id: pid,
    canonical_key: `shopee:${pid}`,
    canonical_product_url: `https://shopee.vn/product/${m[1]}/${m[2]}`
   };
  }
  m = target.match(/(https?:\/\/(?:(?:www|m)\.)?lazada\.vn\/products\/(?:[^?#]+-)?i(\d+)(?:-s\d+)?\.html)/i);
  if (m) {
   return {
    canonical_platform: 'lazada',
    canonical_product_id: m[2],
    canonical_key: `lazada:${m[2]}`,
    canonical_product_url: m[1].replace(/^http:/i, 'https:').replace(/^https:\/\/m\.lazada\.vn\//i, 'https://www.lazada.vn/')
   };
  }
  m = target.match(/https?:\/\/(?:(?:www|m|shop|shop-vn)\.)?tiktok\.com\/(?:view\/product|shop\/(?:[a-z]{2}\/)?pdp\/[^/?#]+|pdp)\/(\d+)/i);
  if (m) {
   return {
    canonical_platform: 'tiktokshop',
    canonical_product_id: m[1],
    canonical_key: `tiktokshop:${m[1]}`,
    canonical_product_url: `https://shop.tiktok.com/view/product/${m[1]}?region=VN`
   };
  }
  return null;
 };
 let parsed;
 try {
  parsed = new URL(input);
 } catch {
  return null;
 }
 const direct = matchTarget(input);
 if (direct) return direct;
 for (const key of ['origin_link', 'url', 'redir', 'next', 'dl_redirect']) {
  const unwrapped = parsed.searchParams.get(key);
  if (unwrapped && /^https?:\/\//i.test(unwrapped)) {
   const hit = matchTarget(unwrapped);
   if (hit) return hit;
  }
 }
 return null;
}

export function isResolvableProductShortUrl(rawUrl) {
 try {
  const u = new URL(String(rawUrl || '').trim());
  if (!SHORT_PRODUCT_HOST_RE.test(u.hostname)) return false;
  if (/^\/an_redir/i.test(u.pathname)) return false;
  return u.pathname.length > 1;
 } catch {
  return false;
 }
}

const FOLLOWABLE_REDIRECT_HOST_RE = /^(?:(?:www\.|m\.)?shopee\.vn|(?:www\.|m\.|pages\.)?lazada\.vn|(?:www\.|m\.|shop|shop-vn|vt|vm)\.tiktok\.com|(?:www\.)?tiki\.vn)$/i;

export function isFollowableRedirectUrl(rawUrl) {
 const input = String(rawUrl || '').trim();
 if (!input) return false;
 if (extractCanonicalProductFromUrl(input) || isResolvableProductShortUrl(input)) return true;
 try {
  const u = new URL(input);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (u.username || u.password || u.port) return false;
  if (!FOLLOWABLE_REDIRECT_HOST_RE.test(u.hostname)) return false;
  return u.pathname.length > 1;
 } catch {
  return false;
 }
}

function isAllowedRedirectTarget(rawUrl) {
 return Boolean(
  extractCanonicalProductFromUrl(rawUrl) ||
  isFollowableRedirectUrl(rawUrl) ||
  isResolvableProductShortUrl(rawUrl)
 );
}

function normalizeRedirectCandidateUrl(raw, baseUrl = '') {
 let cleaned = decodeHtmlEntities(String(raw || '')).trim().replace(/\\\//g, '/');
 while (
  (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
  (cleaned.startsWith("'") && cleaned.endsWith("'"))
 ) {
  cleaned = cleaned.slice(1, -1).trim();
 }
 if (!cleaned) return null;
 let resolved;
 try {
  resolved = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
 } catch {
  return null;
 }
 if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
 if (resolved.username || resolved.password || resolved.port) return null;
 const href = resolved.href;
 if (baseUrl) {
  try {
   if (href === new URL(baseUrl).href) return null;
  } catch { /* ignore invalid baseUrl */ }
 }
 return href;
}

function readHtmlAttr(tag, attrName) {
 const re = new RegExp('(?:^|\\s)' + attrName + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s"\'=<>`]+))', 'i');
 const m = String(tag || '').match(re);
 if (!m) return null;
 return m[1] ?? m[2] ?? m[3] ?? '';
}

function stripJsComments(code) {
 return String(code || '').replace(
  /'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
  match => (match.startsWith('/*') || match.startsWith('//')) ? ' ' : match
 );
}

const JS_LOCATION_NAV_RE = /(?<![.$\w])(?:(?:window|self|top|document)\s*\.\s*)?location\s*(?:(?:\.\s*href\s*)?=\s*|\.\s*(?:replace|assign)\s*\(\s*)(?:'((?:\\.|[^'\\\r\n])+)'|"((?:\\.|[^"\\\r\n])+)"|`([^`\\\r\n${}]+)`)/g;

export function extractRedirectUrlFromHtml(html, baseUrl = '') {
 const slice = String(html || '').slice(0, MAX_REDIRECT_HTML_BYTES);
 if (!slice) return null;

 // 1. <meta http-equiv="refresh" content="...; url=..."> (both attribute orders, allowlisted)
 for (const m of slice.matchAll(/<meta\b[^>]*>/gi)) {
  const tag = m[0];
  const equiv = readHtmlAttr(tag, 'http-equiv');
  if (!equiv || equiv.trim().toLowerCase() !== 'refresh') continue;
  const content = readHtmlAttr(tag, 'content');
  if (!content) continue;
  const decodedContent = decodeHtmlEntities(content).trim();
  const urlM = decodedContent.match(/(?:^|;)\s*url\s*=\s*(.+)$/i);
  if (!urlM) continue;
  let rawTarget = urlM[1].trim();
  if (rawTarget.startsWith("'") || rawTarget.startsWith('"')) {
   const q = rawTarget[0];
   const endIdx = rawTarget.indexOf(q, 1);
   rawTarget = endIdx > 0 ? rawTarget.slice(1, endIdx) : rawTarget.slice(1);
  } else {
   rawTarget = rawTarget.replace(/\s*;+\s*$/, '').trim();
  }
  const url = normalizeRedirectCandidateUrl(rawTarget, baseUrl);
  if (url && isAllowedRedirectTarget(url)) return url;
 }

 // 2. Real navigation inside inline <script> without src (skipping JSON/non-JS types and JS comments)
 for (const m of slice.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  const attrs = m[1] || '';
  if (/(?:^|\s)src(?:\s*=|\s|$)/i.test(attrs)) continue;
  const rawType = readHtmlAttr(attrs, 'type');
  if (rawType !== null) {
   const mime = rawType.trim().toLowerCase().split(';')[0].trim();
   if (mime && !['text/javascript', 'application/javascript', 'module', 'text/ecmascript', 'application/ecmascript'].includes(mime)) {
    continue;
   }
  }
  const cleanedScript = stripJsComments(m[2] || '');
  for (const nav of cleanedScript.matchAll(JS_LOCATION_NAV_RE)) {
   const rawTarget = nav[1] ?? nav[2] ?? nav[3] ?? '';
   const url = normalizeRedirectCandidateUrl(rawTarget, baseUrl);
   if (url && isAllowedRedirectTarget(url)) return url;
  }
 }

 // 3. <link rel="canonical"> (both attribute orders, strictly canonical product URLs only)
 for (const m of slice.matchAll(/<link\b[^>]*>/gi)) {
  const tag = m[0];
  const rel = readHtmlAttr(tag, 'rel');
  if (!rel) continue;
  const relTokens = rel.trim().toLowerCase().split(/\s+/);
  if (!relTokens.includes('canonical')) continue;
  const href = readHtmlAttr(tag, 'href');
  const url = normalizeRedirectCandidateUrl(href, baseUrl);
  if (url && extractCanonicalProductFromUrl(url)) return url;
 }

 // 4. <meta property="og:url"> (strictly canonical product URLs only)
 for (const m of slice.matchAll(/<meta\b[^>]*>/gi)) {
  const tag = m[0];
  const prop = readHtmlAttr(tag, 'property') || readHtmlAttr(tag, 'name');
  if (!prop || prop.trim().toLowerCase() !== 'og:url') continue;
  const content = readHtmlAttr(tag, 'content');
  const url = normalizeRedirectCandidateUrl(content, baseUrl);
  if (url && extractCanonicalProductFromUrl(url)) return url;
 }

 return null;
}

function getResponseHeader(headers, name) {
 if (!headers) return '';
 if (typeof headers.get === 'function') return headers.get(name) || '';
 const target = name.toLowerCase();
 for (const [k, v] of Object.entries(headers)) {
  if (k.toLowerCase() === target) return String(v ?? '');
 }
 return '';
}

async function readResponseTextUpTo(res, maxBytes = MAX_REDIRECT_HTML_BYTES) {
 if (!res) return '';
 if (res.body && typeof res.body.getReader === 'function') {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  try {
   while (total < maxBytes) {
    const {done, value} = await reader.read();
    if (done) break;
    if (!value) continue;
    const remain = maxBytes - total;
    const chunk = value.byteLength > remain ? value.subarray(0, remain) : value;
    total += chunk.byteLength;
    text += decoder.decode(chunk, {stream: true});
    if (total >= maxBytes) break;
   }
   text += decoder.decode();
  } finally {
   try { await reader.cancel(); } catch { /* ignore */ }
  }
  return text;
 }
 if (typeof res.text === 'function') {
  const full = await res.text();
  return String(full || '').slice(0, maxBytes);
 }
 return '';
}

export async function resolveOneProductShortUrl(
 rawUrl,
 {fetchImpl = globalThis.fetch, maxHops = MAX_REDIRECT_HOPS, headers} = {}
) {
 const startUrl = String(rawUrl || '').trim();
 if (!startUrl) return null;
 const directCanonical = extractCanonicalProductFromUrl(startUrl);
 if (directCanonical) return directCanonical;
 if (!isAllowedRedirectTarget(startUrl) || typeof fetchImpl !== 'function') return null;

 const parsedHops = Number(maxHops);
 const hopLimit = Number.isFinite(parsedHops) && parsedHops > 0
  ? Math.min(MAX_REDIRECT_HOPS, Math.floor(parsedHops))
  : MAX_REDIRECT_HOPS;

 let current = startUrl;
 const seen = new Set();
 for (let hop = 0; hop < hopLimit; hop++) {
  const canonical = extractCanonicalProductFromUrl(current);
  if (canonical) return canonical;
  if (seen.has(current) || !isAllowedRedirectTarget(current)) return null;
  seen.add(current);

  let res;
  try {
   res = await fetchImpl(current, {
    redirect: 'manual',
    headers: headers || {'user-agent': 'Mozilla/5.0'}
   });
  } catch {
   return null;
  }
  if (!res) return null;
  const status = Number(res.status || 0);

  if (status >= 300 && status < 400) {
   const loc = getResponseHeader(res.headers, 'location');
   const nextUrl = normalizeRedirectCandidateUrl(loc, current);
   if (!nextUrl) return null;
   const nextCanonical = extractCanonicalProductFromUrl(nextUrl);
   if (nextCanonical) return nextCanonical;
   if (seen.has(nextUrl) || !isAllowedRedirectTarget(nextUrl)) return null;
   current = nextUrl;
   continue;
  }

  if (status === 200) {
   const ct = getResponseHeader(res.headers, 'content-type').toLowerCase();
   if (ct && !ct.includes('text/html') && !ct.includes('application/xhtml+xml')) return null;
   const html = await readResponseTextUpTo(res, MAX_REDIRECT_HTML_BYTES);
   const nextUrl = extractRedirectUrlFromHtml(html, current);
   if (!nextUrl) return null;
   const nextCanonical = extractCanonicalProductFromUrl(nextUrl);
   if (nextCanonical) return nextCanonical;
   if (seen.has(nextUrl) || !isAllowedRedirectTarget(nextUrl)) return null;
   current = nextUrl;
   continue;
  }

  return null;
 }
 return extractCanonicalProductFromUrl(current);
}

export function parseTelegramCount(raw) {
 const s = String(raw || '').trim().toUpperCase().replace(/,/g, '');
 if (!s) return 0;
 if (s.endsWith('M')) {
  const n = parseFloat(s.slice(0, -1));
  return Number.isFinite(n) ? Math.round(n * 1000000) : 0;
 }
 if (s.endsWith('K')) {
  const n = parseFloat(s.slice(0, -1));
  return Number.isFinite(n) ? Math.round(n * 1000) : 0;
 }
 const n = parseInt(s.replace(/[^\d]/g, ''), 10);
 return Number.isFinite(n) ? n : 0;
}

export function buildMarketplaceSearchQuery(phrase) {
 const cleaned = String(phrase || '')
  .replace(/[\[(]\s*tặng\s+[^\])]{1,40}[\])]/giu, ' ')
  .replace(/^[—–\-•\s]+/, '')
  .replace(/\b(?:1xx|2xx|3xx|tùy\s*acc|giá\s*tốt|giá\s*hời|đang\s*sale|sale\s*rẻ|hàng\s*ngày|rẻ)\b/giu, ' ')
  .replace(/[^\p{L}\p{N}\s&.+-]/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();
 const info = extractModelTokens(cleaned);
 const brandParts = info.brand ? info.brand.split(/\s+/) : [];
 const rawWords = cleaned.split(/\s+/).filter(w => w.length >= 2 && !/^\d+k$/i.test(w));
 // Prioritize brand + alphaNum model + core Vietnamese product nouns (keeping accents for better API recall!)
 const picked = [];
 const seenFold = new Set();
 const addWord = w => {
  const f = foldVietnamese(w);
  if (!f || seenFold.has(f) || STOP_WORDS.has(f) || /^(?:2\.4g|wireless|mode|combo|size)$/i.test(f)) return;
  seenFold.add(f);
  picked.push(w);
 };
 for (const b of brandParts) addWord(b);
 for (const m of info.alphaNumModels) addWord(m);
 for (const w of rawWords) {
  if (picked.length >= 5) break;
  addWord(w);
 }
 return picked.slice(0, 5).join(' ').trim();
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

export const MAX_COMMUNITY_PRICE_VND = 2000000000;

export function parsePositivePriceVnd(raw) {
 if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
 if (typeof raw === 'number') {
  if (!Number.isFinite(raw) || raw <= 0 || raw > MAX_COMMUNITY_PRICE_VND) return null;
  const rounded = Math.round(raw);
  return rounded > 0 && rounded <= MAX_COMMUNITY_PRICE_VND ? rounded : null;
 }
 if (typeof raw !== 'string') return null;
 const trimmed = raw.trim();
 if (!trimmed || /^-\s*\d/.test(trimmed)) return null;

 // Shared-unit range like "199-259k" or "1.5 - 2tr": take first (low) bound with shared unit.
 const sharedKM = trimmed.match(/^(?:[^\d-]*?)(\d+(?:[.,]\d+)?)\s*[-–—~]\s*(\d+(?:[.,]\d+)?)\s*k\b/iu);
 if (sharedKM) {
  const lo = Math.round(parseFloat(sharedKM[1].replace(',', '.')) * 1000);
  return Number.isFinite(lo) && lo > 0 && lo <= MAX_COMMUNITY_PRICE_VND ? lo : null;
 }
 const sharedTrM = trimmed.match(/^(?:[^\d-]*?)(\d+(?:[.,]\d{1,2})?)\s*[-–—~]\s*(\d+(?:[.,]\d{1,2})?)\s*(?:tr|triệu)\b/iu);
 if (sharedTrM) {
  const lo = Math.round(parseFloat(sharedTrM[1].replace(',', '.')) * 1000000);
  return Number.isFinite(lo) && lo > 0 && lo <= MAX_COMMUNITY_PRICE_VND ? lo : null;
 }

 // Explicit range like "199.000 - 259.000", "199.000đ – 259.000đ", "199k–259k": take first (low) bound only.
 const firstPart = trimmed
  .split(/(?<=\d|k|đ|₫|d|r|u)\s*(?:[-–—~]|\b(?:đến|tới|to)\b)\s*(?=[₫đ]?\s*\d)/iu)[0]
  .trim();
 if (!firstPart) return null;

 const trM = firstPart.match(/(?<![\d.,])(\d+(?:[.,]\d{1,2})?)\s*(?:tr|triệu)\b/iu);
 if (trM) {
  const afterTr = firstPart.slice(trM.index + trM[0].length).match(/^\s*(\d{1,2})\b/);
  let v;
  if (!/[.,]/.test(trM[1]) && afterTr) {
   v = parseInt(trM[1], 10) * 1000000 + parseInt(afterTr[1].padEnd(2, '0').slice(0, 2), 10) * 10000;
  } else {
   v = Math.round(parseFloat(trM[1].replace(',', '.')) * 1000000);
  }
  return Number.isFinite(v) && v > 0 && v <= MAX_COMMUNITY_PRICE_VND ? v : null;
 }

 const kM = firstPart.match(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*k\b/iu);
 if (kM) {
  const v = Math.round(parseFloat(kM[1].replace(',', '.')) * 1000);
  return Number.isFinite(v) && v > 0 && v <= MAX_COMMUNITY_PRICE_VND ? v : null;
 }

 const numM = firstPart.match(/\d[\d.,]*/);
 if (!numM) return null;
 const token = numM[0].replace(/[.,]+$/, '');
 let v;
 if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(token)) {
  v = Math.round(parseFloat(token.replace(/\./g, '').replace(',', '.')));
 } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(token)) {
  v = Math.round(parseFloat(token.replace(/,/g, '')));
 } else if (/^\d+(?:\.\d{1,2})?$/.test(token)) {
  v = Math.round(parseFloat(token));
 } else if (/^\d+,\d{1,2}$/.test(token)) {
  v = Math.round(parseFloat(token.replace(',', '.')));
 } else {
  const digits = token.replace(/[^\d]/g, '');
  v = digits ? Number(digits) : NaN;
 }
 return Number.isFinite(v) && v > 0 && v <= MAX_COMMUNITY_PRICE_VND ? v : null;
}

const PRICE_ATOM_SRC = [
 '\\d{1,2}[.,]\\d{1,3}\\s*(?:tr|triệu)',
 '\\d{1,2}\\s*(?:tr|triệu)(?:\\s*\\d{1,3})?',
 '\\d{1,3}(?:[.,]\\d{3})+(?:\\s*(?:vnđ|vnd|đ|₫))?',
 '\\d{5,8}\\s*(?:vnđ|vnd|đ|₫)',
 '\\d+(?:[.,]\\d+)?\\s*k'
].join('|');

const ORIGINAL_PRICE_LABEL_RE = new RegExp(
 `giá\\s*(?:gốc|niêm\\s*yết|hãng|thị\\s*trường)\\s*(?:[:=~]\\s*)*(?:(?:khoảng|tầm)\\s*)?(?:${PRICE_ATOM_SRC})(?![\\p{L}\\d])`,
 'giu'
);

const ARROW_PRICE_RE = new RegExp(
 `(?<![\\d.,])(${PRICE_ATOM_SRC})(?![\\p{L}\\d])\\s*(?:→|->|=>|➜|➡)\\s*(?:(?:chỉ\\s*còn|giảm\\s*còn|còn)(?:\\s*[:=~]\\s*|\\s+))?(${PRICE_ATOM_SRC})(?![\\p{L}\\d])`,
 'giu'
);

const PRICE_ATOM_GLOBAL_RE = new RegExp(`(?<![\\d.,])(${PRICE_ATOM_SRC})(?![\\p{L}\\d])`, 'giu');

function parsePriceAtomVnd(rawAtom) {
 const s = String(rawAtom || '').trim();
 if (!s) return null;
 let m = s.match(/^(\d{1,2}[.,]\d{1,3})\s*(?:tr|triệu)$/iu);
 if (m) {
  const v = Math.round(parseFloat(m[1].replace(',', '.')) * 1000000);
  return Number.isFinite(v) && v > 0 && v <= 100000000 ? v : null;
 }
 m = s.match(/^(\d{1,2})\s*(?:tr|triệu)(?:\s*(\d{1,3}))?$/iu);
 if (m) {
  const whole = parseInt(m[1], 10) * 1000000;
  const frac = m[2] ? parseInt(m[2].padEnd(3, '0').slice(0, 3), 10) * 1000 : 0;
  const v = whole + frac;
  return Number.isFinite(v) && v > 0 && v <= 100000000 ? v : null;
 }
 m = s.match(/^(\d{1,3}(?:[.,]\d{3})+)(?:\s*(?:vnđ|vnd|đ|₫))?$/iu);
 if (m) {
  const v = parseInt(m[1].replace(/[.,]/g, ''), 10);
  return Number.isFinite(v) && v > 0 && v <= 100000000 ? v : null;
 }
 m = s.match(/^(\d{5,8})\s*(?:vnđ|vnd|đ|₫)$/iu);
 if (m) {
  const v = parseInt(m[1], 10);
  return Number.isFinite(v) && v > 0 && v <= 100000000 ? v : null;
 }
 m = s.match(/^(\d+(?:[.,]\d+)?)\s*k$/iu);
 if (m) {
  const v = Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
  return Number.isFinite(v) && v > 0 && v <= 50000000 ? v : null;
 }
 return null;
}

function stripNonPricePromoNoise(text) {
 return String(text || '')
  .replace(/đơn\s*từ\s*\d[\d.,]*\s*(?:k|tr|triệu|vnđ|vnd|đ|₫)?(?![\p{L}\d])/giu, ' ')
  .replace(/(?:tối\s*đa|max)\s*\d[\d.,]*\s*(?:k|tr|triệu|vnđ|vnd|đ|₫)?(?![\p{L}\d])/giu, ' ')
  .replace(/mã\s*(?:giảm)?\s*\d[\d.,]*\s*(?:k|%|tr|triệu|vnđ|vnd|đ|₫)?(?![\p{L}\d])/giu, ' ')
  .replace(/voucher\s*(?:giảm)?\s*\d[\d.,]*\s*(?:k|%|tr|triệu|vnđ|vnd|đ|₫)?(?![\p{L}\d])/giu, ' ')
  .replace(/hoàn\s*(?:tối\s*đa|tới)?\s*\d[\d.,]*\s*(?:k|xu|tr|triệu|đ|₫)?(?![\p{L}\d])/giu, ' ')
  .replace(/từ\s*1\s*k(?![\p{L}\d])/giu, ' ');
}

function parseArrowPricePair(line) {
 const raw = String(line || '');
 if (!/(?:→|->|=>|➜|➡)/.test(raw)) return null;
 const parts = raw.split(/(?:→|->|=>|➜|➡)/);
 if (parts.length < 2) return null;
 const leftCleaned = stripNonPricePromoNoise(parts[0]);
 const leftValues = [];
 for (const m of leftCleaned.matchAll(PRICE_ATOM_GLOBAL_RE)) {
  const v = parsePriceAtomVnd(m[1]);
  if (v !== null && v >= MIN_COMMUNITY_PRICE_VND) leftValues.push(v);
 }
 const rightPrices = parseVndPrices(parts[parts.length - 1]);
 const salePrice = rightPrices.length ? rightPrices[0] : null;
 if (salePrice === null) return {salePrice: null, origPrice: null};
 const origCandidate = leftValues.length ? leftValues[leftValues.length - 1] : null;
 const origPrice = origCandidate && origCandidate > salePrice ? origCandidate : null;
 return {salePrice, origPrice};
}

export function parseVndPrices(line) {
 if (line === null || line === undefined) return [];
 let cleaned = stripNonPricePromoNoise(line).replace(ORIGINAL_PRICE_LABEL_RE, ' ');

 for (let round = 0; round < 3; round++) {
  let changed = false;
  const next = cleaned.replace(ARROW_PRICE_RE, (full, leftAtom, rightAtom) => {
   const leftVal = parsePriceAtomVnd(leftAtom);
   const rightVal = parsePriceAtomVnd(rightAtom);
   if (leftVal !== null && rightVal !== null && rightVal <= leftVal) {
    changed = true;
    return rightAtom;
   }
   return full;
  });
  cleaned = next;
  if (!changed) break;
 }

 const prices = [];
 for (const m of cleaned.matchAll(/(\d+(?:[.,]\d+)?)\s*k?\s*[-–—~]\s*(\d+(?:[.,]\d+)?)\s*k(?![\p{L}\d])/giu)) {
  const lo = Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
  const hi = Math.round(parseFloat(m[2].replace(',', '.')) * 1000);
  if (lo >= MIN_COMMUNITY_PRICE_VND && lo <= 100000000 && lo <= hi) prices.push(lo);
 }
 for (const m of cleaned.matchAll(/(?<![\d.,])(\d{1,2}[.,]\d{1,3})\s*(?:tr|triệu)(?![\p{L}\d])/giu)) {
  const v = Math.round(parseFloat(m[1].replace(',', '.')) * 1000000);
  if (v >= 1000000 && v <= 100000000) prices.push(v);
 }
 for (const m of cleaned.matchAll(/(?<![\d.,])(\d{1,2})\s*(?:tr|triệu)(?:\s*(\d{1,3}))?(?![\p{L}\d])/giu)) {
  const whole = parseInt(m[1], 10) * 1000000;
  const frac = m[2] ? parseInt(m[2].padEnd(3, '0').slice(0, 3), 10) * 1000 : 0;
  const v = whole + frac;
  if (v >= 1000000 && v <= 100000000) prices.push(v);
 }
 for (const m of cleaned.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+)(?:\s*(?:vnđ|vnd|đ|₫))?(?![\p{L}\d])/giu)) {
  const v = parseInt(m[1].replace(/[.,]/g, ''), 10);
  if (v >= MIN_COMMUNITY_PRICE_VND && v <= 100000000) prices.push(v);
 }
 for (const m of cleaned.matchAll(/(?<![\d.,])(\d{5,8})\s*(?:vnđ|vnd|đ|₫)(?![\p{L}\d])/giu)) {
  const v = parseInt(m[1], 10);
  if (v >= MIN_COMMUNITY_PRICE_VND && v <= 100000000) prices.push(v);
 }
 for (const m of cleaned.matchAll(/(?<![\d.,])(\d{1,4}(?:[.,]\d+)?)\s*k(?![\p{L}\d])/giu)) {
  const v = Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
  if (v >= MIN_COMMUNITY_PRICE_VND && v <= 50000000) prices.push(v);
 }
 return [...new Set(prices)];
}

export function cleanProductPhrase(line) {
 return String(line || '')
  .replace(/https?:\/\/\S+/gi, ' ')
  .replace(/>>+|=>|►|▪️|🔸|🔹|💥|🎀|📢|🏷️|⚡|🔥|👇|😍|😡|🤣|‼️|💊|🎟️|📉|📦|💰|🛒|🏪|📌|👉|🚨/gu, ' ')
  .replace(/\([^)]*\d+\s*k[^)]*\)/gi, ' ')
  .replace(/^(?:mới\s*bơm\s*hàng|tiktok\s*sale\s*đậm|shopee\s*sale\s*đậm|lẹ\s*(?:tay\s*)?(?:\d+\s*)?|deal\s*(?:ngon|hời)\s*|rẻ\s+)/iu, ' ')
  .replace(/(?:^|\s)(?:chỉ\s*còn|chỉ\s*hơn|chỉ\s*#?\d+|còn\s*#?\d+|sale\s*(?:chỉ\s*)?(?:hơn\s*)?#?\d+|giảm\s*còn|về\s*tay|về\s*(?:chỉ\s*)?#?\d+|áp\s*được\s*\d|giá\s*chỉ|giá\s*gốc|tại\s*live|kìa\s*sếp|sếp\s*ơi|các\s*sếp|các\s*bác|các\s*mom|mn\s*ơi|hời\s*nè|\d{2,4}\s*k\b)[\s\S]*$/iu, ' ')
  .replace(/^[*\-•\d.\s]+/, '')
  .replace(/[:\s]+$/, '')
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

export function extractModelTokens(phrase) {
 const folded = foldVietnamese(phrase);
 const rawWords = folded.split(/[\s-]+/).map(t => t.replace(/^\.+|\.+$/g, '')).filter(Boolean);
 const tokens = rawWords.filter(t => t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+k$/.test(t) && !/^\d{1,2}h\d{0,2}$/.test(t));
 const alphaNumModels = tokens.filter(t => /[a-z]/.test(t) && /\d/.test(t) && !/^\d+(?:ml|kg|gr|g|l|gb|tb|mah|cm|mm|w|inch)$/.test(t));
 const specs = tokens.filter(t => /^\d+(?:[.,]\d+)?(?:ml|kg|gr|g|l|gb|tb|mah|w|inch)$/.test(t));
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
 const {brand, tokens, alphaNumModels, seriesPairs} = extractModelTokens(phrase);
 if (brand && (seriesPairs.length || alphaNumModels.length)) {
  return [...new Set([brand, ...seriesPairs.slice(0, 1), ...alphaNumModels.slice(0, 1)])].join(' ').trim();
 }
 if (brand) {
  const brandWords = new Set(brand.split(/\s+/));
  const nonBrand = tokens.filter(t => !brandWords.has(t));
  return [...new Set([brand, ...nonBrand.slice(0, 2)])].join(' ').trim();
 }
 const core = [...new Set([...alphaNumModels, ...tokens.slice(0, 4)].filter(Boolean))].slice(0, 5);
 return core.join(' ').trim();
}

function isVoucherOrChatterLine(line) {
 const trimmed = String(line || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
 if (/^(?:►|lưu\s*banner|mã\s*(?:giảm|\d+%)|voucher|khung\s*\d|b\d\s*\.|check\s*lẹ|lẹ\s*back|back\s*(?:x\d+\s*)?(?:mã|\d)|vào\s*momo|nhập\s*mã|chọn\s*từ\s*3\s*món|mọi\s*người\s*mua|một\s*đơn\s*được\s*hoàn|giá\s*trị\s*đơn\s*hàng|mã\s*dùng\s*1\s*lượt|vào\s*lựa|lựa\s*(?:thêm\s*)?list|list\s*áp\s*dụng|link\s*\+\s*list|ký\s*tự\s*mã|lấy\s*\d+k\s*xu|mở\s*hộp\s*quà|quét\s*(?:qr|viet)|nhận\s*ngẫu\s*nhiên|lưu\s*ý\s*:|chỉ\s*cần\s*\d+\s*giây|sếp\s*(?:hãy|chưa\s*biết)|bạn\s*nào\s*chưa\s*biết|tính\s*ra\s*có|deal\s*(?:này\s*(?:sếp|ad)|flashsale)|h\s*[:.,]\s*(?:list|sinhnhat|back|giảm|x\d)|h\s*sẽ\s*mở\s*lưu|áp\s*mã\s*live|k\/0đ|chứ\s*rạo\s*rực|đá\s*ly\s*cà\s*phê|cào\s*xu|hóng\s*lên|gấp\s*múc\s*lẹ|giảm\s*\d+%\s*(?:max|tối\s*đa)|canh\s*back)/iu.test(trimmed)) return true;
 if (/(?:shopeevip|svip|lọc\s*tài\s*khoản|lọc\s*acc|back\s*lượt|back\s*x\d+|mã\s*(?:giảm\s*)?\d+%|hoàn\s*(?:\d+%|tối\s*đa).*xu|nhận\s*(?:đến\s*)?\d+k\s*xu|\d+k\s*xu\s*shopee|chuyển\s*tối\s*thiểu|săn\s*deal\s*1k|siêu\s*hội\s*nhả\s*lọc|toàn\s*sàn|đơn\s*0đ|max\s*\d[\d.,]*(?:k|tr)|tối\s*đa\s*\d[\d.,]*(?:k|tr)\/\d)/iu.test(trimmed) && !/(?:>>|=>|https?:\/\/(?:shp\.ee|nghien\.co|s\.shopee|s\.lazada|tiki\.vn))/i.test(line)) return true;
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

export function parseVnFlashSlotWindow(
 slotText,
 {now = Date.now(), slotDurationMs = FLASH_SLOT_DURATION_MS, preOpenMs = FLASH_SLOT_PRE_OPEN_MS} = {}
) {
 const m = String(slotText || '').match(/(\d{1,2}):(\d{2})\s*(?:\||-|\s)+\s*(\d{1,2})[/-](\d{1,2})/);
 if (!m) return null;
 const hh = parseInt(m[1], 10), mm = parseInt(m[2], 10);
 const dd = parseInt(m[3], 10), mo = parseInt(m[4], 10);
 if (hh > 23 || mm > 59 || dd < 1 || dd > 31 || mo < 1 || mo > 12) return null;
 const refDate = new Date(now + 7 * 3600000);
 const refYear = refDate.getUTCFullYear();
 let startMs = null;
 for (const yr of [refYear - 1, refYear, refYear + 1]) {
  const iso = `${yr}-${String(mo).padStart(2, '0')}-${String(dd).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+07:00`;
  const ms = Date.parse(iso);
  if (Number.isFinite(ms) && (startMs === null || Math.abs(ms - now) < Math.abs(startMs - now))) startMs = ms;
 }
 if (startMs === null) return null;
 const endMs = startMs + slotDurationMs;
 if (now >= endMs || startMs - now > preOpenMs) return null;

 const endLocal = new Date(endMs + 7 * 3600000);
 const endH = String(endLocal.getUTCHours()).padStart(2, '0');
 const endM = String(endLocal.getUTCMinutes()).padStart(2, '0');
 const startLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
 const slotLabel = `${startLabel}-${endH}:${endM}`;
 const slotStatus = now >= startMs ? 'active' : 'upcoming';

 return {
  slot_label: slotLabel,
  slot_start_at: new Date(startMs).toISOString(),
  slot_end_at: new Date(endMs).toISOString(),
  expires_at: new Date(endMs).toISOString(),
  slot_status: slotStatus,
  observed_at: new Date(now).toISOString()
 };
}

export function isCommunityEntryValidAt(entry, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS, preOpenMs = FLASH_SLOT_PRE_OPEN_MS} = {}) {
 if (!entry || typeof entry !== 'object') return false;
 const isFlash = entry.deal_kind === 'flash_slot' || Boolean(entry.slot_end_at) || Boolean(entry.expires_at);
 if (isFlash) {
  const expMs = Date.parse(entry.expires_at || entry.slot_end_at || '');
  if (!Number.isFinite(expMs) || now >= expMs) return false;
  if (entry.slot_start_at) {
   const startMs = Date.parse(entry.slot_start_at);
   if (Number.isFinite(startMs) && startMs - now > preOpenMs) return false;
  }
  return true;
 }
 const obsMs = Date.parse(entry.observed_at || '');
 return Number.isFinite(obsMs) && obsMs <= now + 300000 && now - obsMs <= maxAgeMs;
}

export function parseDealFlashSaleHtml(html, pageUrl = 'https://dealflashsale.com/', {now = Date.now(), slotDurationMs = FLASH_SLOT_DURATION_MS, preOpenMs = FLASH_SLOT_PRE_OPEN_MS} = {}) {
 const mentions = [];
 const seen = new Set();
 for (const m of String(html || '').matchAll(/<article\b[\s\S]*?<\/article>/gi)) {
  const blk = m[0];
  const urlM = blk.match(/https:\/\/shopee\.vn\/product\/(\d+)\/(\d+)/i);
  if (!urlM) continue;
  const canonicalUrl = `https://shopee.vn/product/${urlM[1]}/${urlM[2]}`;
  const productId = `${urlM[1]}_${urlM[2]}`;
  if (seen.has(productId)) continue;
  const text = decodeHtmlEntities(blk.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const slot = parseVnFlashSlotWindow(text, {now, slotDurationMs, preOpenMs});
  if (!slot) continue;

  const altM = blk.match(/alt="([^"]{4,220})"/i);
  const title = decodeHtmlEntities(altM ? altM[1] : text.replace(/^Giảm\s*\d+%\s*/i, '').replace(/\d{1,3}(?:\.\d{3})+[\s\S]*$/, '')).replace(/\s+/g, ' ').trim();
  if (title.length < 5) continue;

  const priceNums = [...text.matchAll(/(?<!\d)(\d{1,3}(?:\.\d{3})+)(?!\d)/g)]
   .map(x => parseInt(x[1].replace(/\./g, ''), 10))
   .filter(v => v >= 1000 && v <= 100000000);
  if (!priceNums.length) continue;
  const priceVnd = Math.min(...priceNums);
  const origVnd = priceNums.length >= 2 ? Math.max(...priceNums) : null;
  const discM = text.match(/Giảm\s*(\d{1,2})%/i);
  const discountPct = discM
   ? Number(discM[1])
   : (origVnd && origVnd > priceVnd ? Math.round(((origVnd - priceVnd) / origVnd) * 100) : 0);

  seen.add(productId);
  mentions.push({
   phrase: title.slice(0, 140),
   model_key: buildModelKey(title),
   canonical_key: `shopee:${productId}`,
   canonical_platform: 'shopee',
   canonical_product_id: productId,
   canonical_product_url: canonicalUrl,
   deal_kind: 'flash_slot',
   source_kind: 'flash_board',
   price_vnd: priceVnd,
   ...(origVnd && origVnd > priceVnd ? {original_price_vnd: origVnd} : {}),
   ...(discountPct > 0 ? {discount_pct: discountPct} : {}),
   platform_hint: 'shopee',
   source_host: 'dealflashsale.com',
   source_url: `${pageUrl}#${productId}`,
   ...slot
  });
 }
 return mentions;
}

export function parseAddLiveTagHtml(html, pageUrl = 'https://addlivetag.com', {now = Date.now(), slotDurationMs = FLASH_SLOT_DURATION_MS, preOpenMs = FLASH_SLOT_PRE_OPEN_MS} = {}) {
 const mentions = [];
 const seen = new Set();
 for (const m of String(html || '').matchAll(/<a[^>]+class="[^"]*dsale-item[^"]*"[^>]+href="(https:\/\/shopee\.vn\/product\/(\d+)\/(\d+))"[^>]*>([\s\S]*?)<\/a>/gi)) {
  const canonicalUrl = `https://shopee.vn/product/${m[2]}/${m[3]}`;
  const productId = `${m[2]}_${m[3]}`;
  if (seen.has(productId)) continue;
  const inner = m[4];
  const slotM = inner.match(/class="[^"]*dsale-slot[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const slotText = slotM ? decodeHtmlEntities(slotM[1].replace(/<[^>]+>/g, ' ')) : '';
  const slot = parseVnFlashSlotWindow(slotText, {now, slotDurationMs, preOpenMs});
  if (!slot) continue;

  const nameM = inner.match(/class="[^"]*dsale-name[^"]*"[^>]*>([\s\S]*?)<\/div>/i) || inner.match(/alt="([^"]{4,220})"/i);
  const title = nameM ? decodeHtmlEntities(nameM[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
  if (title.length < 5) continue;

  const pCurM = inner.match(/class="[^"]*dsale-price[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  const pOldM = inner.match(/class="[^"]*dsale-old[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  const offM = inner.match(/class="[^"]*dsale-off[^"]*"[^>]*>[^0-9]*(\d{1,2})%/i);
  const parseDotPrice = str => {
   const mm = String(str || '').match(/(\d{1,3}(?:\.\d{3})+)/);
   return mm ? parseInt(mm[1].replace(/\./g, ''), 10) : 0;
  };
  const priceVnd = parseDotPrice(pCurM?.[1]);
  const origVnd = parseDotPrice(pOldM?.[1]);
  if (!(priceVnd >= 1000)) continue;
  const discountPct = offM
   ? Number(offM[1])
   : (origVnd > priceVnd ? Math.round(((origVnd - priceVnd) / origVnd) * 100) : 0);

  seen.add(productId);
  mentions.push({
   phrase: title.slice(0, 140),
   model_key: buildModelKey(title),
   canonical_key: `shopee:${productId}`,
   canonical_platform: 'shopee',
   canonical_product_id: productId,
   canonical_product_url: canonicalUrl,
   deal_kind: 'flash_slot',
   source_kind: 'flash_board',
   price_vnd: priceVnd,
   ...(origVnd > priceVnd ? {original_price_vnd: origVnd} : {}),
   ...(discountPct > 0 ? {discount_pct: discountPct} : {}),
   platform_hint: 'shopee',
   source_host: 'addlivetag.com',
   source_url: `${pageUrl}#${productId}`,
   ...slot
  });
 }
 return mentions;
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

function extractUrlsFromFragment(htmlOrText) {
 const urls = [];
 const seen = new Set();
 const pushUrl = raw => {
  const clean = decodeHtmlEntities(String(raw || '')).replace(/[),.;]+$/, '').trim();
  if (!clean || !/^https?:\/\//i.test(clean) || seen.has(clean)) return;
  seen.add(clean);
  urls.push(clean);
 };
 for (const m of String(htmlOrText || '').matchAll(/href="(https?:\/\/[^"]+)"/gi)) pushUrl(m[1]);
 for (const m of String(htmlOrText || '').matchAll(/https?:\/\/[^\s"'<>]+/gi)) pushUrl(m[0]);
 return urls;
}

function pickProductLinkInfo(urls) {
 for (const u of urls) {
  const canonical = extractCanonicalProductFromUrl(u);
  if (canonical) return {canonical, raw_product_url: null};
 }
 for (const u of urls) {
  if (isResolvableProductShortUrl(u)) return {canonical: null, raw_product_url: u};
 }
 return {canonical: null, raw_product_url: null};
}

function collectContinuationDetails(rawHtmlLines, startIdx, maxLookahead = 3) {
 let prices = [];
 let linkInfo = {canonical: null, raw_product_url: null};
 const consumedIndices = [];
 let seenNonEmpty = 0;
 for (let j = startIdx + 1; j < rawHtmlLines.length && seenNonEmpty < maxLookahead; j++) {
  const nextHtml = rawHtmlLines[j];
  const nextUrls = extractUrlsFromFragment(nextHtml);
  const nextLine = decodeHtmlEntities(String(nextHtml || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (!nextLine && !nextUrls.length) continue;
  seenNonEmpty += 1;
  if (nextLine && isVoucherOrChatterLine(nextLine)) continue;
  const nextPrices = nextLine ? parseVndPrices(nextLine) : [];
  const nextPhrase = nextLine ? cleanProductPhrase(nextLine) : '';
  const nextTok = extractModelTokens(nextPhrase);
  const looksLikePriceDetail = !nextTok.brand && nextPrices.length > 0 && /^(?:[^a-zA-Z0-9À-ỹ]*)(?:giá|chỉ\s*còn|còn|giảm\s*còn|sale|deal)(?=$|[\s:.,\-/])/i.test(nextLine);
  const looksLikeLinkDetail = !nextTok.brand && nextUrls.length > 0 && nextPrices.length === 0 && (nextTok.tokens.length <= 3 || /^(?:[^a-zA-Z0-9À-ỹ]*)(?:(?:link|mua|đặt|xem|chốt|săn|order)(?=$|[\s:.,\-/])|https?:\/\/)/i.test(nextLine));
  const isNewProductLine = !looksLikePriceDetail && !looksLikeLinkDetail && (nextTok.tokens.length >= 3 || (Boolean(nextTok.brand) && nextTok.tokens.length >= 2));
  if (isNewProductLine) break;
  let used = false;
  if (!prices.length && nextPrices.length) {
   prices = nextPrices;
   used = true;
  }
  if (!linkInfo.canonical && !linkInfo.raw_product_url && nextUrls.length) {
   const picked = pickProductLinkInfo(nextUrls);
   if (picked.canonical || picked.raw_product_url) {
    linkInfo = picked;
    used = true;
   }
  }
  if (used) consumedIndices.push(j);
  if (prices.length && (linkInfo.canonical || linkInfo.raw_product_url)) break;
 }
 return {prices, linkInfo, consumedIndices};
}

function extractMentionsFromHtmlFragment(fragmentHtml, postUrl, observedAt) {
 const rawLines = String(fragmentHtml || '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(?:p|li|div|h\d)>/gi, '\n')
  .split(/\r?\n/);

 const plainFull = decodeHtmlEntities(String(fragmentHtml || '').replace(/<[^>]+>/g, ' '));
 const postPlatformHint = inferPlatformHint(plainFull);
 const nonVoucherUrls = [];
 for (const lh of rawLines) {
  const plainL = decodeHtmlEntities(lh.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (plainL && isVoucherOrChatterLine(plainL)) continue;
  nonVoucherUrls.push(...extractUrlsFromFragment(lh));
 }
 const postLinkInfo = pickProductLinkInfo([...new Set([...nonVoucherUrls, ...extractUrlsFromFragment(fragmentHtml)])]);
 const mentions = [];
 const consumed = new Set();

 for (let idx = 0; idx < rawLines.length; idx++) {
  if (consumed.has(idx)) continue;
  const rawHtmlLine = rawLines[idx];
  const lineUrls = extractUrlsFromFragment(rawHtmlLine);
  const line = decodeHtmlEntities(rawHtmlLine.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (line.length < 10 || line.length > 260) continue;
  if (isVoucherOrChatterLine(line)) continue;
  let prices = parseVndPrices(line);
  let linkInfo = lineUrls.length ? pickProductLinkInfo(lineUrls) : {canonical: null, raw_product_url: null};
  const phrase = cleanProductPhrase(line);
  const {tokens, brand} = extractModelTokens(phrase);
  if (tokens.length < 2 || (!brand && tokens.length < 3)) continue;
  let pendingConsumed = [];
  if (!prices.length || (!linkInfo.canonical && !linkInfo.raw_product_url)) {
   const cont = collectContinuationDetails(rawLines, idx, 3);
   if (!prices.length && cont.prices.length) prices = cont.prices;
   if (!linkInfo.canonical && !linkInfo.raw_product_url && (cont.linkInfo.canonical || cont.linkInfo.raw_product_url)) {
    linkInfo = cont.linkInfo;
   }
   pendingConsumed = cont.consumedIndices;
  }
  const hasOwnOrAdjLink = Boolean(linkInfo.canonical || linkInfo.raw_product_url);
  if (!hasOwnOrAdjLink) linkInfo = postLinkInfo;
  if (!prices.length && !linkInfo.canonical && !(linkInfo.raw_product_url && (hasOwnOrAdjLink || mentions.length === 0))) continue;
  for (const ci of pendingConsumed) consumed.add(ci);
  mentions.push({
   phrase: phrase.slice(0, 120),
   model_key: buildModelKey(phrase),
   ...(linkInfo.canonical || {}),
   ...(linkInfo.raw_product_url ? {raw_product_url: linkInfo.raw_product_url} : {}),
   deal_kind: 'community_mention',
   source_kind: 'community_board',
   price_vnd: prices.length ? prices[0] : null,
   platform_hint: linkInfo.canonical?.canonical_platform || inferPlatformHint(line) || inferPlatformHint(linkInfo.raw_product_url || '') || postPlatformHint,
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
  const txtMatch = blk.match(/<div class="tgme_widget_message_text\s+js-message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i) ||
   blk.match(/<div class="tgme_widget_message_text(?![^"]*js-message_reply_text)[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (!txtMatch) continue;
  const rawInner = txtMatch[1];
  const viewsMatch = blk.match(/tgme_widget_message_views"[^>]*>([^<]+)</i);
  const views24h = viewsMatch ? parseTelegramCount(viewsMatch[1]) : 0;
  const forwards24h = /tgme_widget_message_forwarded_from/i.test(blk) ? 1 : 0;
  const repliesMatch = blk.match(/tgme_widget_message_replies[^>]*>[\s\S]{0,120}?(\d[\d.,]*[KkMm]?)/i);
  const replies24h = repliesMatch ? parseTelegramCount(repliesMatch[1]) : 0;
  const engagement = {
   views_24h: views24h,
   forwards_24h: forwards24h,
   replies_24h: replies24h
  };

  const rawHtmlLines = rawInner.replace(/<br\s*\/?>/gi, '\n').split(/\r?\n/);
  const nonVoucherInnerUrls = [];
  for (const lh of rawHtmlLines) {
   const plainL = decodeHtmlEntities(lh.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
   if (plainL && isVoucherOrChatterLine(plainL)) continue;
   nonVoucherInnerUrls.push(...extractUrlsFromFragment(lh));
  }
  const extraBlkUrls = [];
  for (const bm of blk.matchAll(/<a[^>]+class="[^"]*(?:tgme_widget_message_inline_button|tgme_widget_message_link_preview)[^"]*"[^>]+href="(https?:\/\/[^"]+)"/gi)) {
   extraBlkUrls.push(decodeHtmlEntities(bm[1]));
  }
  for (const bm of blk.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]+class="[^"]*(?:tgme_widget_message_inline_button|tgme_widget_message_link_preview)[^"]*"/gi)) {
   extraBlkUrls.push(decodeHtmlEntities(bm[1]));
  }
  const msgUrls = [...new Set([...nonVoucherInnerUrls, ...extraBlkUrls, ...extractUrlsFromFragment(rawInner)])];
  const msgLinkInfo = pickProductLinkInfo(msgUrls);
  const text = decodeHtmlEntities(rawInner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '));
  const hint = inferPlatformHint(text);
  const observedAt = new Date(pubMs).toISOString();
  const host = normalizeSourceHost('t.me', sourceUrl);
  const sourceKind = 'telegram';

  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const priceLine = lines.find(l => /💰/.test(l));
  const prodLine = lines.find(l => /📦/.test(l));
  if (priceLine && prodLine) {
   const cardPrices = parseVndPrices(priceLine);
   const phrase = cleanProductPhrase(prodLine);
   const {tokens, brand} = extractModelTokens(phrase);
   if (cardPrices.length && (tokens.length >= 3 || (brand && tokens.length >= 2))) {
    mentions.push({
     phrase: phrase.slice(0, 120),
     model_key: buildModelKey(phrase),
     ...(msgLinkInfo.canonical || {}),
     ...(msgLinkInfo.raw_product_url ? {raw_product_url: msgLinkInfo.raw_product_url} : {}),
     deal_kind: 'community_mention',
     source_kind: sourceKind,
     price_vnd: cardPrices[0],
     platform_hint: msgLinkInfo.canonical?.canonical_platform || hint || (/sansaletiktok/i.test(sourceUrl) ? 'tiktokshop' : null),
     source_host: host,
     source_url: sourceUrl,
     ...engagement,
     observed_at: observedAt
    });
    continue;
   }
  }

  // Structured arrow price card (e.g. "🔥 Hub Baseus Portaljoy 13 cổng\nGiá: 1.290.000đ → 590.000đ (-54%)")
  const arrowLine = lines.find(l => /giá(?:\s*(?:gốc|niêm\s*yết|hãng|thị\s*trường))?\s*(?::|\s)/iu.test(l) && /(?:→|->|=>|➜|➡)/.test(l));
  if (arrowLine && lines[0] && !isVoucherOrChatterLine(lines[0]) && (arrowLine !== lines[0] || !/^giá\b/iu.test(lines[0]))) {
   const parsedArrow = parseArrowPricePair(arrowLine);
   if (parsedArrow && parsedArrow.salePrice === null) {
    continue;
   }
   const phrase = cleanProductPhrase(lines[0]);
   const {tokens, brand} = extractModelTokens(phrase);
   if (parsedArrow?.salePrice && (tokens.length >= 3 || (brand && tokens.length >= 2))) {
    const {salePrice, origPrice} = parsedArrow;
    mentions.push({
     phrase: phrase.slice(0, 120),
     model_key: buildModelKey(phrase),
     ...(msgLinkInfo.canonical || {}),
     ...(msgLinkInfo.raw_product_url ? {raw_product_url: msgLinkInfo.raw_product_url} : {}),
     deal_kind: 'community_mention',
     source_kind: sourceKind,
     price_vnd: salePrice,
     ...(origPrice && origPrice > salePrice ? {original_price_vnd: origPrice} : {}),
     platform_hint: msgLinkInfo.canonical?.canonical_platform || hint,
     source_host: host,
     source_url: sourceUrl,
     ...engagement,
     observed_at: observedAt
    });
    continue;
   }
  }

  // If the entire Telegram message is a single-product post with a product link (common on hoisanma1/nhomsansale/clubmuare),
  // keep the primary descriptive line attached to that product link so canonical shortlink resolution can corroborate across channels.
  const msgHasVoucherHeader = Boolean(lines[0] && isVoucherOrChatterLine(lines[0]));
  let emittedInMsg = 0;
  const consumed = new Set();

  for (let idx = 0; idx < rawHtmlLines.length; idx++) {
   if (consumed.has(idx)) continue;
   const lineHtml = rawHtmlLines[idx];
   const line = decodeHtmlEntities(lineHtml.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
   if (line.length < 8 || line.length > 240 || isVoucherOrChatterLine(line)) continue;
   const lineUrls = extractUrlsFromFragment(lineHtml);
   let lineLink = lineUrls.length ? pickProductLinkInfo(lineUrls) : {canonical: null, raw_product_url: null};
   let prices = parseVndPrices(line);
   const phrase = cleanProductPhrase(line);
   const {tokens, brand} = extractModelTokens(phrase);
   const hasProductText = tokens.length >= 2 && (Boolean(brand) || tokens.length >= 3 || phrase.length >= 8);
   let pendingConsumed = [];
   if (hasProductText && (!prices.length || (!lineLink.canonical && !lineLink.raw_product_url))) {
    const cont = collectContinuationDetails(rawHtmlLines, idx, 3);
    if (!prices.length && cont.prices.length) prices = cont.prices;
    if (!lineLink.canonical && !lineLink.raw_product_url && (cont.linkInfo.canonical || cont.linkInfo.raw_product_url)) {
     lineLink = cont.linkInfo;
    }
    pendingConsumed = cont.consumedIndices;
   }
   if (!lineLink.canonical && !lineLink.raw_product_url && emittedInMsg === 0 && !msgHasVoucherHeader) {
    lineLink = msgLinkInfo;
   }
   const hasExplicitPrice = prices.length > 0;
   const hasProductLink = Boolean(lineLink.canonical || lineLink.raw_product_url);
   if (hasExplicitPrice && (tokens.length < 2 || (!brand && tokens.length < 3))) continue;
   if (!hasExplicitPrice) {
    // Without an inline VND price, accept either brand+product corroboration OR a product link post with >= 2 descriptive words.
    if (!(brand && tokens.length >= 2) && !(hasProductLink && tokens.length >= 2 && phrase.length >= 8)) continue;
   }
   for (const ci of pendingConsumed) consumed.add(ci);
   mentions.push({
    phrase: phrase.slice(0, 120),
    model_key: buildModelKey(phrase),
    ...(lineLink.canonical || {}),
    ...(lineLink.raw_product_url ? {raw_product_url: lineLink.raw_product_url} : {}),
    deal_kind: 'community_mention',
    source_kind: sourceKind,
    price_vnd: hasExplicitPrice ? prices[0] : null,
    platform_hint: lineLink.canonical?.canonical_platform || inferPlatformHint(line) || inferPlatformHint(lineLink.raw_product_url || '') || hint,
    source_host: host,
    source_url: sourceUrl,
    ...engagement,
    observed_at: observedAt
   });
   emittedInMsg += 1;
  }
 }
 return mentions;
}

export function extractTelegramPagination(html, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const ids = [...String(html || '').matchAll(/data-post="[^/]+\/(\d+)"/gi)].map(m => Number(m[1])).filter(Number.isFinite);
 const oldestId = ids.length ? Math.min(...ids) : null;
 const dts = [...String(html || '').matchAll(/datetime="([^"]+)"/gi)].map(m => Date.parse(m[1])).filter(Number.isFinite);
 const hasFresh = dts.some(ms => now - ms <= maxAgeMs);
 return {oldestId, hasFresh};
}

function normalizeMaxTelegramRequests(raw) {
 const n = Number(raw);
 return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_TELEGRAM_REQUESTS;
}

export async function collectCommunitySources(
 sources = COMMUNITY_SOURCES,
 {
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  slotDurationMs = FLASH_SLOT_DURATION_MS,
  preOpenMs = FLASH_SLOT_PRE_OPEN_MS,
  fetchImpl = globalThis.fetch,
  sleepImpl = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxTelegramRequests = DEFAULT_MAX_TELEGRAM_REQUESTS,
  telegramDelayMs = DEFAULT_TELEGRAM_DELAY_MS
 } = {}
) {
 const mentions = [];
 const flashMentions = [];
 const blockedSources = [];
 const sourceErrors = [];
 const list = Array.isArray(sources) ? sources.filter(s => s && typeof s === 'object') : [];
 if (!list.length || typeof fetchImpl !== 'function') {
  return {
   mentions,
   flashMentions,
   blockedSources,
   sourceErrors,
   telegramRequestsUsed: 0,
   telegramBudgetExhausted: false,
   telegramCircuitOpen: false
  };
 }

 const telegramSources = list.filter(s => s.kind === 'telegram');
 const nonTelegramSources = list.filter(s => s.kind !== 'telegram');

 const telegramBudget = normalizeMaxTelegramRequests(maxTelegramRequests);
 const parsedDelay = Number(telegramDelayMs);
 const delayMs = Number.isFinite(parsedDelay) && parsedDelay >= 0 ? parsedDelay : DEFAULT_TELEGRAM_DELAY_MS;
 let telegramRequestsUsed = 0;
 let telegramBudgetExhausted = false;
 let telegramCircuitOpen = false;

 for (const src of telegramSources) {
  if (telegramCircuitOpen) break;
  if (telegramRequestsUsed >= telegramBudget) {
   telegramBudgetExhausted = true;
   break;
  }
  const baseUrl = String(src.url || '').trim();
  if (!baseUrl) continue;
  const maxPages = Math.max(1, Math.floor(Number(src.maxPages) || 1));
  let beforeId = null;

  for (let page = 0; page < maxPages; page++) {
   if (telegramCircuitOpen) break;
   if (telegramRequestsUsed >= telegramBudget) {
    telegramBudgetExhausted = true;
    break;
   }
   if (telegramRequestsUsed > 0 && delayMs > 0 && typeof sleepImpl === 'function') {
    await sleepImpl(delayMs);
   }
   const pageUrl = beforeId ? `${baseUrl}?before=${beforeId}` : baseUrl;
   telegramRequestsUsed += 1;

   let res;
   try {
    res = await fetchImpl(pageUrl);
   } catch (err) {
    sourceErrors.push({id: src.id || baseUrl, url: pageUrl, error: err?.message || String(err)});
    break;
   }
   const status = Number(res?.status || 0);
   if (status === 429 || status === 403) {
    telegramCircuitOpen = true;
    blockedSources.push({id: src.id || baseUrl, url: pageUrl, status});
    sourceErrors.push({id: src.id || baseUrl, url: pageUrl, status, error: `HTTP ${status}`});
    break;
   }
   if (!res || status < 200 || status >= 300) {
    sourceErrors.push({id: src.id || baseUrl, url: pageUrl, status, error: `HTTP ${status || 'unknown'}`});
    break;
   }
   const html = typeof res.text === 'function' ? await res.text() : '';
   mentions.push(...parseTelegramPublicHtml(html, baseUrl, {now, maxAgeMs}));

   const {oldestId, hasFresh} = extractTelegramPagination(html, {now, maxAgeMs});
   if (!hasFresh || !oldestId || oldestId === beforeId) break;
   beforeId = oldestId;
  }
 }

 for (const src of nonTelegramSources) {
  const kind = src.kind;
  try {
   if (kind === 'rss') {
    const url = String(src.url || '').trim();
    if (!url) continue;
    const res = await fetchImpl(url);
    const status = Number(res?.status || 0);
    if (status === 429 || status === 403) {
     blockedSources.push({id: src.id || url, url, status});
     sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status}`});
     continue;
    }
    if (!res || status < 200 || status >= 300) {
     sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status || 'unknown'}`});
     continue;
    }
    const xml = typeof res.text === 'function' ? await res.text() : '';
    mentions.push(...parseRssXml(xml, url, {now, maxAgeMs}));
   } else if (kind === 'wp-json') {
    const url = String(src.url || '').trim();
    if (!url) continue;
    const res = await fetchImpl(url);
    const status = Number(res?.status || 0);
    if (status === 429 || status === 403) {
     blockedSources.push({id: src.id || url, url, status});
     sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status}`});
     continue;
    }
    if (!res || status < 200 || status >= 300) {
     sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status || 'unknown'}`});
     continue;
    }
    const posts = typeof res.json === 'function' ? await res.json() : JSON.parse(await res.text());
    mentions.push(...parseWpPostsJson(posts, url, {now, maxAgeMs}));
   } else if (kind === 'bloggiamgia') {
    const baseUrl = String(src.baseUrl || src.url || '').trim();
    if (!baseUrl) continue;
    const maxPages = Math.max(1, Math.floor(Number(src.maxPages) || 1));
    for (let p = 1; p <= maxPages; p++) {
     const url = p === 1 ? baseUrl : `${baseUrl}?page=${p}`;
     const res = await fetchImpl(url);
     const status = Number(res?.status || 0);
     if (status === 429 || status === 403) {
      blockedSources.push({id: src.id || url, url, status});
      sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status}`});
      break;
     }
     if (!res || status < 200 || status >= 300) {
      sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status || 'unknown'}`});
      break;
     }
     const html = typeof res.text === 'function' ? await res.text() : '';
     const parsed = parseBlogGiamGiaListPostsHtml(html, {now, maxAgeMs});
     mentions.push(...parsed.mentions);
     if (!parsed.postsFound || parsed.allStale) break;
    }
   } else if (kind === 'dealflashsale') {
    const urls = Array.isArray(src.urls) ? src.urls : (src.url ? [src.url] : []);
    for (const url of urls) {
     const res = await fetchImpl(url);
     const status = Number(res?.status || 0);
     if (status === 429 || status === 403) {
      blockedSources.push({id: src.id || url, url, status});
      sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status}`});
      break;
     }
     if (!res || status < 200 || status >= 300) {
      sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status || 'unknown'}`});
      continue;
     }
     const html = typeof res.text === 'function' ? await res.text() : '';
     flashMentions.push(...parseDealFlashSaleHtml(html, url, {now, slotDurationMs, preOpenMs}));
    }
   } else if (kind === 'addlivetag') {
    const url = String(src.url || '').trim();
    if (!url) continue;
    const res = await fetchImpl(url);
    const status = Number(res?.status || 0);
    if (status === 429 || status === 403) {
     blockedSources.push({id: src.id || url, url, status});
     sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status}`});
     continue;
    }
    if (!res || status < 200 || status >= 300) {
     sourceErrors.push({id: src.id || url, url, status, error: `HTTP ${status || 'unknown'}`});
     continue;
    }
    const html = typeof res.text === 'function' ? await res.text() : '';
    flashMentions.push(...parseAddLiveTagHtml(html, url, {now, slotDurationMs, preOpenMs}));
   }
  } catch (err) {
   sourceErrors.push({id: src.id || src.url || kind, url: src.url || src.baseUrl || '', error: err?.message || String(err)});
  }
 }

 return {
  mentions,
  flashMentions,
  blockedSources,
  sourceErrors,
  telegramRequestsUsed,
  telegramBudgetExhausted,
  telegramCircuitOpen
 };
}

export function parseRssXml(xml, sourceUrl, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS} = {}) {
 const mentions = [];
 const host = normalizeSourceHost('', sourceUrl);
 const sourceKind = classifySourceKind(host);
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
  const phrase = cleanProductPhrase(title);
  const {tokens, brand} = extractModelTokens(phrase);
  if (!brand || tokens.length < 2) continue;
  // For forum hosts, allow brand+model corroboration even when price is inside article body;
  // non-forum feeds still require explicit price.
  if (!prices.length && sourceKind !== 'forum') continue;
  mentions.push({
   phrase: phrase.slice(0, 120),
   model_key: buildModelKey(phrase),
   deal_kind: 'community_mention',
   source_kind: sourceKind,
   price_vnd: prices[0] || null,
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
 const host = normalizeSourceHost('', sourceUrl);
 const sourceKind = classifySourceKind(host);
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
   deal_kind: 'community_mention',
   source_kind: sourceKind,
   price_vnd: prices[0],
   platform_hint: inferPlatformHint(`${title} ${excerpt}`),
   source_host: host,
   source_url: typeof post?.link === 'string' && post.link.startsWith('https://') ? post.link : sourceUrl,
   observed_at: new Date(pubMs).toISOString()
  });
 }
 return mentions;
}

export function aggregateCommunityMentions(
 rawMentions,
 {
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  preOpenMs = FLASH_SLOT_PRE_OPEN_MS,
  minMentions = DEFAULT_MIN_MENTIONS,
  minHosts = DEFAULT_MIN_HOSTS,
  requireForumOrTelegram = false
 } = {}
) {
 const groups = new Map();
 const phraseScore = s => {
  const txt = String(s || '').replace(/^[—–\-•\s]+/, '').trim();
  const tok = extractModelTokens(txt);
  return (tok.brand ? 10 : 0) + tok.alphaNumModels.length * 6 + Math.min(tok.tokens.length, 8) * 2 + Math.min(txt.length, 80) / 40;
 };

 for (const m of Array.isArray(rawMentions) ? rawMentions : []) {
  if (!m) continue;
  const key = String(m.canonical_key || m.model_key || '').trim();
  if (!key) continue;
  if (!isCommunityEntryValidAt(m, {now, maxAgeMs, preOpenMs})) continue;

  const obsMs = Date.parse(m.observed_at || '');
  const host = normalizeSourceHost(m.source_host, m.source_url);
  if (!host) continue;
  const sourceKind = classifySourceKind(host, m.source_kind);
  const url = String(m.source_url || '').trim();
  const urlKey = url || `${host}:${key}`;
  const numPrice = Number(m.price_vnd);
  const hasPrice = Number.isFinite(numPrice) && numPrice > 0;
  const views = Math.max(0, Math.round(Number(m.views_24h) || 0));
  const forwards = Math.max(0, Math.round(Number(m.forwards_24h) || 0));
  const replies = Math.max(0, Math.round(Number(m.replies_24h) || 0));

  const prev = groups.get(key);
  if (!prev) {
   groups.set(key, {
    ...m,
    phrase: String(m.phrase || '').replace(/^[—–\-•\s]+/, '').trim(),
    source_host: host,
    mentions_24h: 1,
    _viewsSum: views,
    _forwardsSum: forwards,
    _repliesSum: replies,
    _prices: hasPrice ? [numPrice] : [],
    _origPrices: Number(m.original_price_vnd) > 0 ? [Number(m.original_price_vnd)] : [],
    _discounts: Number(m.discount_pct) > 0 ? [Number(m.discount_pct)] : [],
    _urls: new Set([urlKey]),
    _hosts: new Set([host]),
    _kinds: new Set([sourceKind]),
    _latestMs: Number.isFinite(obsMs) ? obsMs : now
   });
  } else {
   if (!prev._urls.has(urlKey)) {
    prev._urls.add(urlKey);
    prev.mentions_24h += 1;
    prev._viewsSum += views;
    prev._forwardsSum += forwards;
    prev._repliesSum += replies;
   }
   prev._hosts.add(host);
   prev._kinds.add(sourceKind);
   if (hasPrice) prev._prices.push(numPrice);
   if (Number(m.original_price_vnd) > 0) prev._origPrices.push(Number(m.original_price_vnd));
   if (Number(m.discount_pct) > 0) prev._discounts.push(Number(m.discount_pct));
   const nextPhrase = String(m.phrase || '').replace(/^[—–\-•\s]+/, '').trim();
   if (nextPhrase && phraseScore(nextPhrase) > phraseScore(prev.phrase)) {
    prev.phrase = nextPhrase;
    prev.model_key = buildModelKey(nextPhrase);
   }
   if (!prev.canonical_product_url && m.canonical_product_url) {
    prev.canonical_platform = m.canonical_platform;
    prev.canonical_product_id = m.canonical_product_id;
    prev.canonical_product_url = m.canonical_product_url;
   }
   if (m.slot_end_at) {
    const prevEnd = Date.parse(prev.slot_end_at || '');
    const nextEnd = Date.parse(m.slot_end_at);
    if (!Number.isFinite(prevEnd) || (Number.isFinite(nextEnd) && nextEnd < prevEnd)) {
     prev.slot_label = m.slot_label;
     prev.slot_start_at = m.slot_start_at;
     prev.slot_end_at = m.slot_end_at;
     prev.expires_at = m.expires_at || m.slot_end_at;
     prev.slot_status = m.slot_status;
    }
   }
   if (Number.isFinite(obsMs) && obsMs > prev._latestMs) {
    prev._latestMs = obsMs;
    prev.observed_at = m.observed_at;
    prev.source_url = m.source_url;
    prev.source_host = host;
   }
  }
 }

 const canonicalByModelKey = new Map();
 for (const g of groups.values()) {
  if (!g.canonical_key || g.slot_end_at || g.deal_kind === 'flash_slot' || g._kinds.has('flash_board')) continue;
  const mk = String(g.model_key || buildModelKey(g.phrase) || '').trim();
  if (!mk) continue;
  if (!canonicalByModelKey.has(mk)) canonicalByModelKey.set(mk, []);
  canonicalByModelKey.get(mk).push(g);
 }

 for (const [key, u] of [...groups.entries()]) {
  if (u.canonical_key || u.slot_end_at || u.deal_kind === 'flash_slot' || u._kinds.has('flash_board')) continue;
  const mk = String(u.model_key || buildModelKey(u.phrase) || '').trim();
  if (!mk) continue;
  const uInfo = extractModelTokens(u.phrase || mk);
  if (uInfo.tokens.length < 2 || (!uInfo.brand && uInfo.tokens.length < 3 && uInfo.alphaNumModels.length === 0)) continue;
  const cands = canonicalByModelKey.get(mk);
  if (!cands || cands.length !== 1) continue;
  const c = cands[0];
  if (u.platform_hint && c.canonical_platform && u.platform_hint !== c.canonical_platform) continue;
  const cInfo = extractModelTokens(c.phrase || c.model_key || '');
  if (hasAccessoryMismatch(u.phrase, c.phrase) || hasAccessoryMismatch(c.phrase, u.phrase)) continue;
  if (hasCategoryMismatch(u.phrase, c.phrase) || hasCategoryMismatch(c.phrase, u.phrase)) continue;
  if (hasSpecMismatch(uInfo.specs, cInfo.specs)) continue;
  if (hasVariantTierMismatch(u.phrase || mk, c.phrase || c.model_key || '', uInfo, cInfo)) continue;
  if (c._prices.length && u._prices.length) {
   const combined = [...c._prices, ...u._prices];
   const lo = Math.min(...combined);
   const hi = Math.max(...combined);
   if (hi > Math.round(lo * MAX_PRICE_PREMIUM)) continue;
  }
  let addedUrls = 0;
  for (const urlKey of u._urls) {
   if (!c._urls.has(urlKey)) {
    c._urls.add(urlKey);
    c.mentions_24h += 1;
    addedUrls += 1;
   }
  }
  if (addedUrls > 0) {
   c._viewsSum += u._viewsSum;
   c._forwardsSum += u._forwardsSum;
   c._repliesSum += u._repliesSum;
  }
  for (const h of u._hosts) c._hosts.add(h);
  for (const k of u._kinds) c._kinds.add(k);
  c._prices.push(...u._prices);
  c._origPrices.push(...u._origPrices);
  c._discounts.push(...u._discounts);
  if (u.phrase && phraseScore(u.phrase) > phraseScore(c.phrase)) {
   c.phrase = u.phrase;
  }
  if (Number.isFinite(u._latestMs) && u._latestMs > c._latestMs) {
   c._latestMs = u._latestMs;
   c.observed_at = u.observed_at;
   c.source_url = u.source_url;
   c.source_host = u.source_host;
  }
  groups.delete(key);
 }

 return [...groups.values()]
  .filter(g => g._prices.length > 0 || (Boolean(g.canonical_product_id) && g._hosts.size >= minHosts && g._kinds.has('telegram')))
  .map(({_prices, _origPrices, _discounts, _urls, _hosts, _kinds, _latestMs, _viewsSum, _forwardsSum, _repliesSum, ...rest}) => {
   const sorted = [..._prices].sort((a, b) => a - b);
   const hasReportedPrice = sorted.length > 0;
   const medianPrice = hasReportedPrice ? sorted[Math.floor(sorted.length / 2)] : null;
   const minPrice = hasReportedPrice ? sorted[0] : null;
   const maxPrice = hasReportedPrice ? sorted[sorted.length - 1] : null;
   const origPrice = _origPrices.length ? Math.max(..._origPrices) : null;
   const computedDisc = origPrice && medianPrice && origPrice > medianPrice
    ? Math.round(((origPrice - medianPrice) / origPrice) * 100)
    : (_discounts.length ? Math.max(..._discounts) : 0);
   const sourceHosts = [..._hosts].sort();
   const sourceKinds = [..._kinds].sort();
   const hasForumOrTelegram = sourceKinds.some(k => k === 'forum' || k === 'telegram');
   const hasCommunityHost = hasForumOrTelegram || sourceKinds.includes('community_board');
   const isFlash = Boolean(rest.slot_end_at) || (!hasCommunityHost && sourceKinds.includes('flash_board'));
   const dealKind = isFlash ? 'flash_slot' : 'community_mention';
   const sourceTier = hasForumOrTelegram ? 'community' : (hasCommunityHost ? 'community_board_only' : 'flash_board_only');

   let slotStatus = rest.slot_status;
   if (isFlash && rest.slot_start_at) {
    const startMs = Date.parse(rest.slot_start_at);
    if (Number.isFinite(startMs)) slotStatus = now >= startMs ? 'active' : 'upcoming';
   }

   return {
    ...rest,
    deal_kind: dealKind,
    source_tier: sourceTier,
    source_kinds: sourceKinds,
    has_forum_or_telegram: hasForumOrTelegram,
    price_vnd: medianPrice,
    min_reported_price_vnd: minPrice,
    max_reported_price_vnd: maxPrice,
    ...(origPrice && medianPrice && origPrice > medianPrice ? {original_price_vnd: origPrice} : {}),
    ...(computedDisc > 0 ? {discount_pct: computedDisc} : {}),
    ...(slotStatus ? {slot_status: slotStatus} : {}),
    views_24h: _viewsSum,
    forwards_24h: _forwardsSum,
    replies_24h: _repliesSum,
    source_hosts: sourceHosts,
    distinct_hosts: sourceHosts.length
   };
  })
  .filter(g =>
   g.mentions_24h >= minMentions &&
   g.distinct_hosts >= minHosts &&
   (!requireForumOrTelegram || g.has_forum_or_telegram) &&
   isCommunityEntryValidAt(g, {now, maxAgeMs, preOpenMs})
  )
  .sort((a, b) =>
   (b.discount_pct || 0) - (a.discount_pct || 0) ||
   b.distinct_hosts - a.distinct_hosts ||
   b.mentions_24h - a.mentions_24h ||
   (b.views_24h || 0) - (a.views_24h || 0) ||
   Date.parse(b.observed_at) - Date.parse(a.observed_at)
  );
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

export function isCandidateOutOfStock(raw) {
 if (!raw || typeof raw !== 'object') return false;
 if (
  raw.in_stock === false ||
  raw.inStock === false ||
  raw.is_in_stock === false ||
  raw.has_inventory === false ||
  raw.available === false
 ) return true;
 if (
  raw.out_of_stock === true ||
  raw.outOfStock === true ||
  raw.sold_out === true ||
  raw.soldOut === true
 ) return true;
 for (const field of ['stock', 'inventory', 'available_stock', 'stock_count', 'quantity']) {
  const val = raw[field];
  if (val !== undefined && val !== null && String(val).trim() !== '') {
   const n = Number(val);
   if (Number.isFinite(n) && n <= 0) return true;
  }
 }
 for (const field of ['stock_status', 'availability', 'status']) {
  const s = String(raw[field] ?? '').trim().toLowerCase();
  if (/^(?:out[_\s-]?of[_\s-]?stock|sold[_\s-]?out|oos|unavailable|het[_\s-]?hang|het[_\s-]?kho)$/.test(s)) {
   return true;
  }
 }
 return false;
}

function extractCandidateCanonicalKeys(cand) {
 const keys = [];
 if (!cand || typeof cand !== 'object') return keys;
 const plat = normalizePlatformName(cand.platform ?? cand.merchant);
 const pid = String(cand.product_id ?? cand.id ?? cand.sku ?? '').trim();
 if (plat && pid) keys.push(`${plat}:${pid}`);
 const url = String(cand.product_url ?? cand.detail_link ?? cand.url ?? cand.source_url ?? '').trim();
 if (url) {
  const canonical = extractCanonicalProductFromUrl(url);
  if (canonical?.canonical_key) keys.push(canonical.canonical_key);
 }
 return keys;
}

export function isMentionOutOfStockInCatalog(mention, catalog) {
 if (!mention || !Array.isArray(catalog) || !catalog.length) return false;
 const mentionKeys = new Set();
 const mPlat = normalizePlatformName(mention.canonical_platform ?? mention.platform_hint);
 const mPid = String(mention.canonical_product_id ?? '').trim();
 if (mPlat && mPid) mentionKeys.add(`${mPlat}:${mPid}`.toLowerCase());
 if (mention.canonical_key) mentionKeys.add(String(mention.canonical_key).trim().toLowerCase());
 const fromUrl = extractCanonicalProductFromUrl(mention.canonical_product_url || '');
 if (fromUrl?.canonical_key) mentionKeys.add(fromUrl.canonical_key.toLowerCase());
 if (!mentionKeys.size) return false;

 for (const cand of catalog) {
  if (!isCandidateOutOfStock(cand)) continue;
  for (const k of extractCandidateCanonicalKeys(cand)) {
   if (mentionKeys.has(k.toLowerCase())) return true;
  }
 }
 return false;
}

const JAYT_PUBLISHER_ID = '7056405346456083290';

function isVerifiedJaytDeepLink(url, publisherId = JAYT_PUBLISHER_ID) {
 if (typeof url !== 'string') return false;
 const s = url.trim();
 const pubId = String(publisherId || JAYT_PUBLISHER_ID).trim();
 if (!s || !pubId || /\s/.test(s)) return false;
 const expectedPrefix = `https://go.isclix.com/deep_link/${pubId}/`;
 if (!s.startsWith(expectedPrefix)) return false;
 let parsed;
 try { parsed = new URL(s); } catch { return false; }
 if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'go.isclix.com') return false;
 if (parsed.username || parsed.password || parsed.port) return false;
 const pathPrefix = `/deep_link/${pubId}/`;
 if (!parsed.pathname.startsWith(pathPrefix)) return false;
 const tail = parsed.pathname.slice(pathPrefix.length);
 if (!tail || tail.startsWith('/') || tail.includes('//') || tail.includes('..') || !/^[0-9a-z._/-]+$/i.test(tail)) {
  return false;
 }
 if (parsed.searchParams.has('url')) {
  const targetParam = parsed.searchParams.get('url') || '';
  if (!/^https:\/\//i.test(targetParam)) return false;
 }
 return true;
}

export function buildVerifiedAffiliateUrl(matched, {config = permissions} = {}) {
 if (!matched || typeof matched !== 'object') return null;
 const plat = normalizePlatformName(matched.platform);
 const pid = String(matched.product_id ?? matched.id ?? '').trim();
 if (!plat || !pid) return null;

 const cfg = config || permissions;
 const publisherId = String(cfg?.publisherId || permissions?.publisherId || JAYT_PUBLISHER_ID).trim();
 const rawAff = typeof matched.affiliate_url === 'string' ? matched.affiliate_url.trim() : '';
 if (isVerifiedJaytDeepLink(rawAff, publisherId)) return rawAff;

 const fallbackDest = /^https?:\/\/go\.isclix\.com\//i.test(rawAff) ? '' : rawAff;
 const destUrl = String(matched.product_url ?? matched.detail_link ?? matched.url ?? fallbackDest).trim();
 if (!destUrl) return null;
 const verified = wrapAffiliateUrl(destUrl, plat, null, cfg);
 return isVerifiedJaytDeepLink(verified, publisherId) ? verified : null;
}

function hasAccessoryMismatch(mentionPhrase, candidateTitle) {
 const mFold = ` ${foldVietnamese(mentionPhrase)} `;
 const cFold = ` ${foldVietnamese(candidateTitle)} `;
 for (const acc of ACCESSORY_WORDS) {
  if (cFold.includes(` ${acc} `) && !mFold.includes(` ${acc} `)) return true;
 }
 return false;
}

const CATEGORY_GUARDS = Object.freeze([
 {mentionAny: ['den pin', 'den cam trai'], requiredCandAny: ['den pin', 'den cam trai', 'den led']},
 {mentionAny: ['ao so mi'], requiredCandAny: ['so mi'], rejectCandAny: ['ao khoac', 'ao thun', 'ao phong']},
 {mentionAny: ['ao tho', 'ao kieu', 'ao ren'], rejectCandAny: ['ao khoac', 'tai tho', 'ao thun']},
 {mentionAny: ['chuot'], requiredCandAny: ['chuot', 'mouse']},
 {mentionAny: ['quan short', 'quan dui'], requiredCandAny: ['short', 'quan dui']},
 {mentionAny: ['bo jean', 'quan jean'], requiredCandAny: ['jean', 'denim', 'quan bo']},
 {mentionAny: ['quan sip', 'quan lot'], requiredCandAny: ['sip', 'quan lot', 'boxer']},
 {mentionAny: ['ke de do', 'ke nha bep', 'ke do'], requiredCandAny: ['ke '], rejectCandAny: ['khay chia tien', 'thu ngan', 'ke my pham']},
 {mentionAny: ['banh xe'], requiredCandAny: ['banh xe']},
 {mentionAny: ['nuoc giat'], requiredCandAny: ['nuoc giat']},
 {mentionAny: ['bong mut', 'mut rua mat'], requiredCandAny: ['mut']},
 {mentionAny: ['bang ve sinh'], requiredCandAny: ['bang ve sinh']},
 {mentionAny: ['xit moc toc', 'moc toc'], requiredCandAny: ['moc toc', 'duong toc', 'nang toc']},
 {mentionAny: ['dep suc', 'dep nu', 'dep nam'], requiredCandAny: ['dep', 'suc']},
 {mentionAny: ['tui deo', 'tui xach'], requiredCandAny: ['tui']},
 {mentionAny: ['cap sac', 'day sac'], requiredCandAny: ['cap', 'day sac', 'cable'], rejectCandAny: ['cu sac', 'coc sac', 'pin du phong', 'sac du phong']},
 {mentionAny: ['cu sac', 'coc sac'], requiredCandAny: ['cu sac', 'coc sac', 'bo sac', 'adapter', 'charger'], rejectCandAny: ['cap sac', 'day sac']},
 {mentionAny: ['pin du phong', 'sac du phong'], requiredCandAny: ['du phong', 'powerbank', 'power bank']},
 {mentionAny: ['tai nghe'], requiredCandAny: ['tai nghe', 'earbuds', 'headphone', 'airpods', 'buds'], rejectCandAny: ['case tai nghe', 'vo tai nghe', 'hop dung tai nghe', 'loa']},
 {mentionAny: ['ban phim'], requiredCandAny: ['ban phim', 'keyboard'], rejectCandAny: ['lot chuot', 'keycap']},
 {mentionAny: ['sua rua mat', 'gel rua mat'], requiredCandAny: ['rua mat', 'cleanser'], rejectCandAny: ['nuoc tay trang', 'kem chong nang', 'sua tam']},
 {mentionAny: ['nuoc tay trang'], requiredCandAny: ['tay trang', 'micellar'], rejectCandAny: ['sua rua mat', 'nuoc hoa hong', 'toner']},
 {mentionAny: ['kem chong nang', 'sua chong nang'], requiredCandAny: ['chong nang', 'sunscreen', 'suncream'], rejectCandAny: ['sua rua mat', 'nuoc tay trang']},
 {mentionAny: ['dau goi'], requiredCandAny: ['dau goi', 'shampoo'], rejectCandAny: ['sua tam']}
]);

function hasCategoryMismatch(mentionPhrase, candidateTitle) {
 const mFold = ` ${foldVietnamese(mentionPhrase)} `;
 const cFold = ` ${foldVietnamese(candidateTitle)} `;
 const hasAny = (haystack, needles) => needles.some(n => haystack.includes(n.endsWith(' ') ? ` ${n}` : ` ${n} `));
 for (const rule of CATEGORY_GUARDS) {
  if (!hasAny(mFold, rule.mentionAny)) continue;
  if (rule.requiredCandAny && !hasAny(cFold, rule.requiredCandAny)) return true;
  if (rule.rejectCandAny && hasAny(cFold, rule.rejectCandAny)) return true;
 }
 return false;
}

function parseNormalizedSpec(spec) {
 const m = String(spec || '').match(/^(\d+(?:[.,]\d+)?)(ml|l|kg|gr|g|gb|tb|mah|w|inch)$/i);
 if (!m) return null;
 const num = parseFloat(m[1].replace(',', '.'));
 if (!Number.isFinite(num) || num <= 0) return null;
 const unit = m[2].toLowerCase();
 if (unit === 'l') return {dim: 'vol', val: num * 1000};
 if (unit === 'ml') return {dim: 'vol', val: num};
 if (unit === 'kg') return {dim: 'mass', val: num * 1000};
 if (unit === 'gr' || unit === 'g') return {dim: 'mass', val: num};
 if (unit === 'tb') return {dim: 'storage', val: num * 1024};
 if (unit === 'gb') return {dim: 'storage', val: num};
 return {dim: unit, val: num};
}

function hasSpecMismatch(mentionSpecs, candSpecs) {
 if (!mentionSpecs?.length || !candSpecs?.length) return false;
 const mParsed = mentionSpecs.map(parseNormalizedSpec).filter(Boolean);
 const cParsed = candSpecs.map(parseNormalizedSpec).filter(Boolean);
 for (const ms of mParsed) {
  const sameDim = cParsed.filter(cs => cs.dim === ms.dim);
  if (!sameDim.length) continue;
  const anyMatch = sameDim.some(cs => Math.abs(cs.val - ms.val) / Math.max(cs.val, ms.val) <= 0.05);
  if (!anyMatch) return true;
 }
 return false;
}

const VARIANT_TIERS = ['pro', 'plus', 'max', 'ultra', 'mini', 'lite', 'fe', 'se'];

function extractVariantTiers(text) {
 const words = new Set(foldVietnamese(text).split(/[\s-]+/).filter(Boolean));
 return VARIANT_TIERS.filter(t => words.has(t));
}

function hasVariantTierMismatch(mentionPhrase, candTitle, mInfo, cInfo) {
 const hasModelOrSeries = mInfo.seriesPairs.length > 0 || mInfo.alphaNumModels.length > 0 ||
  cInfo.seriesPairs.length > 0 || cInfo.alphaNumModels.length > 0;
 if (!hasModelOrSeries) return false;
 const mTiers = extractVariantTiers(mentionPhrase);
 const cTiers = extractVariantTiers(candTitle);
 if (mTiers.length !== cTiers.length) return true;
 return mTiers.some((t, i) => t !== cTiers[i]);
}

export function matchMentionToCandidates(mention, candidates, {config = permissions, minPriceVnd = MIN_COMMUNITY_PRICE_VND} = {}) {
 if (!mention || !Array.isArray(candidates) || !candidates.length) return null;
 if (isJunkAccessoryTitle(mention.phrase || '')) return null;
 if (isMentionOutOfStockInCatalog(mention, candidates)) return null;
 const rawCommPrice = parsePositivePriceVnd(mention.price_vnd);
 const hasCommPrice = rawCommPrice !== null && rawCommPrice >= minPriceVnd;
 // Unpriced mentions are ONLY eligible when canonically corroborated across >= 2 independent hosts.
 const allowCatalogPricedCanonical = !hasCommPrice &&
  Boolean(mention.canonical_product_id) &&
  Number(mention.distinct_hosts || 0) >= DEFAULT_MIN_HOSTS;
 if (!hasCommPrice && !allowCatalogPricedCanonical) return null;

 const maxAllowed = hasCommPrice ? Math.round(rawCommPrice * MAX_PRICE_PREMIUM) : Infinity;
 const minAllowed = hasCommPrice ? Math.max(minPriceVnd, Math.round(rawCommPrice * MIN_PRICE_FLOOR_RATIO)) : minPriceVnd;
 const mInfo = extractModelTokens(mention.phrase || mention.model_key);
 if (mInfo.tokens.length < 2) return null;

 const oosKeys = new Set();
 for (const cand of candidates) {
  if (!isCandidateOutOfStock(cand)) continue;
  for (const k of extractCandidateCanonicalKeys(cand)) oosKeys.add(k.toLowerCase());
 }

 let best = null;
 for (const cand of candidates) {
  if (!cand || typeof cand !== 'object') continue;
  if (isCandidateOutOfStock(cand)) continue;
  const plat = normalizePlatformName(cand.platform);
  if (!plat) continue;
  const title = String(cand.title || cand.name || '').trim();
  if (!title || isJunkAccessoryTitle(title)) continue;
  const rawCandPrice = [cand.price_vnd, cand.priceVnd, cand.discount_price, cand.sale_price, cand.price]
   .find(v => v !== undefined && v !== null && String(v).trim() !== '');
  const priceVnd = parsePositivePriceVnd(rawCandPrice);
  if (priceVnd === null || priceVnd < minPriceVnd) continue;
  if (priceVnd > maxAllowed || priceVnd < minAllowed) continue;

  const productId = String(cand.product_id ?? cand.id ?? cand.sku ?? '').trim();
  if (!productId) continue;
  if (oosKeys.has(`${plat}:${productId}`.toLowerCase())) continue;
  const candUrlCanonical = extractCanonicalProductFromUrl(cand.product_url ?? cand.detail_link ?? cand.url ?? cand.source_url ?? '');
  if (candUrlCanonical && oosKeys.has(candUrlCanonical.canonical_key.toLowerCase())) continue;

  const exactCanonical = Boolean(
   mention.canonical_platform === plat &&
   mention.canonical_product_id &&
   (
    mention.canonical_product_id === productId ||
    (candUrlCanonical && candUrlCanonical.canonical_platform === plat && candUrlCanonical.canonical_product_id === mention.canonical_product_id)
   )
  );

  let hitCount = 0;
  if (!exactCanonical) {
   if (hasAccessoryMismatch(mention.phrase, title)) continue;
   if (hasCategoryMismatch(mention.phrase, title)) continue;
   const cInfo = extractModelTokens(title);
   if (hasSpecMismatch(mInfo.specs, cInfo.specs)) continue;
   if (hasVariantTierMismatch(mention.phrase || mention.model_key, title, mInfo, cInfo)) continue;
   const cFold = ` ${foldVietnamese(title)} `;
   if (mInfo.brand && !cFold.includes(` ${mInfo.brand} `)) continue;
   if (mInfo.alphaNumModels.length > 0) {
    const allModelHit = mInfo.alphaNumModels.every(code => {
     const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
     return new RegExp(`(?:^|\\s|-)${escaped}(?:$|\\s|-)`, 'i').test(cFold);
    });
    if (!allModelHit) continue;
   }
   if (mInfo.seriesPairs.length > 0) {
    const allSeriesMatch = mInfo.seriesPairs.every(pair => {
     const escaped = pair.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
     return new RegExp(`(?:^|\\s|-)${escaped}(?:$|\\s|-)`, 'i').test(cFold);
    });
    if (!allSeriesMatch) continue;
   }
   const cTokenSet = new Set(cInfo.tokens);
   const hitTokens = mInfo.tokens.filter(t => cTokenSet.has(t) || cFold.includes(` ${t} `));
   const minRequired = mInfo.brand ? 2 : Math.min(3, mInfo.tokens.length);
   const ratio = hitTokens.length / Math.min(mInfo.tokens.length, 4);
   const minRatio = allowCatalogPricedCanonical ? 0.55 : 0.5;
   if (hitTokens.length < minRequired || ratio < minRatio) continue;
   if (mInfo.brand) {
    const brandWords = new Set(mInfo.brand.split(/[\s-]+/).filter(Boolean));
    const nonBrandTokens = mInfo.tokens.filter(t => !brandWords.has(t));
    const nonBrandHits = nonBrandTokens.filter(t => cTokenSet.has(t) || cFold.includes(` ${t} `));
    if (nonBrandTokens.length > 0 && nonBrandHits.length === 0) continue;
    if (nonBrandTokens.length >= 2 && mInfo.alphaNumModels.length === 0 && mInfo.seriesPairs.length === 0) {
     if (nonBrandHits.length < 2) continue;
    }
   }
   hitCount = hitTokens.length;
  } else {
   hitCount = 10;
  }

  const destUrl = String(cand.product_url ?? cand.detail_link ?? cand.url ?? cand.source_url ?? '').trim();
  const affUrl = wrapAffiliateUrl(destUrl, plat, cand.affiliate_url ?? cand.aff_link ?? null, config);
  if (!affUrl) continue;

  const pricePenalty = hasCommPrice ? Math.abs(priceVnd - rawCommPrice) / rawCommPrice : priceVnd / 10000000;
  const score = hitCount * 10 + (mention.platform_hint === plat ? 3 : 0) - pricePenalty;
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

export function buildCorroboratedCanonicalCandidate(mention, {config = permissions, now = Date.now(), minPriceVnd = MIN_COMMUNITY_PRICE_VND, catalog = null} = {}) {
 if (!mention || !mention.canonical_platform || !mention.canonical_product_id || !mention.canonical_product_url) return null;
 if ((mention.distinct_hosts || 0) < DEFAULT_MIN_HOSTS || (mention.mentions_24h || 0) < DEFAULT_MIN_MENTIONS) return null;
 if (!isCommunityEntryValidAt(mention, {now})) return null;
 if (isJunkAccessoryTitle(mention.phrase || '')) return null;
 if (Array.isArray(catalog) && isMentionOutOfStockInCatalog(mention, catalog)) return null;
 const minP = parsePositivePriceVnd(mention.min_reported_price_vnd ?? mention.price_vnd);
 const maxP = parsePositivePriceVnd(mention.max_reported_price_vnd ?? mention.price_vnd);
 if (!(minP >= minPriceVnd) || !(maxP >= minP)) return null;
 if (maxP > Math.round(minP * MAX_PRICE_PREMIUM)) return null;
 const affUrl = wrapAffiliateUrl(mention.canonical_product_url, mention.canonical_platform, null, config);
 if (!affUrl) return null;
 return {
  platform: mention.canonical_platform,
  product_id: mention.canonical_product_id,
  title: mention.phrase,
  price_vnd: minP,
  affiliate_url: affUrl,
  product_url: mention.canonical_product_url
 };
}

export function buildCommunityCopyLabel(mentions24h, distinctHosts, {dealKind = 'community_mention', slotLabel = '', slotStatus = 'active'} = {}) {
 const count = Math.round(Number(mentions24h) || 0);
 const hosts = Math.round(Number(distinctHosts) || 0);
 if (count < DEFAULT_MIN_MENTIONS || hosts < DEFAULT_MIN_HOSTS) return null;
 if (dealKind === 'flash_slot') {
  if (!slotLabel) return null;
  const tpl = slotStatus === 'upcoming' ? 'community:flash_upcoming' : 'community:flash_active';
  const label = renderCopy(tpl, 0, {hosts: String(hosts), slot: String(slotLabel)});
  return label && copyGate(label) ? label : null;
 }
 const label = renderCopy('community:hot', 0, {mentions: String(count), hosts: String(hosts)});
 return label && copyGate(label) ? label : null;
}

export function formatCommunityDealItem(mention, matched, {now = Date.now(), config = permissions} = {}) {
 if (!mention || !matched) return null;
 const verifiedAffiliateUrl = buildVerifiedAffiliateUrl(matched, {config});
 if (!verifiedAffiliateUrl) return null;
 const matchedPrice = parsePositivePriceVnd(matched.price_vnd);
 if (matchedPrice === null) return null;

 const hostsArr = Array.isArray(mention.source_hosts) && mention.source_hosts.length
  ? mention.source_hosts
  : [normalizeSourceHost(mention.source_host, mention.source_url)].filter(Boolean);
 const distinctHosts = Math.max(hostsArr.length, Number(mention.distinct_hosts) || 0);
 const mentions24h = Math.max(1, Math.round(Number(mention.mentions_24h) || 1));
 const sourceKinds = Array.isArray(mention.source_kinds) && mention.source_kinds.length
  ? mention.source_kinds
  : [...new Set(hostsArr.map(h => classifySourceKind(h)))].sort();
 const hasForumOrTelegram = sourceKinds.some(k => k === 'forum' || k === 'telegram');
 const hasCommunityHost = hasForumOrTelegram || sourceKinds.includes('community_board');
 const dealKind = mention.deal_kind || (mention.slot_end_at || !hasCommunityHost ? 'flash_slot' : 'community_mention');
 const sourceTier = mention.source_tier || (hasForumOrTelegram ? 'community' : (hasCommunityHost ? 'community_board_only' : 'flash_board_only'));

 let slotStatus = mention.slot_status || null;
 if (dealKind === 'flash_slot' && mention.slot_start_at) {
  const startMs = Date.parse(mention.slot_start_at);
  if (Number.isFinite(startMs)) slotStatus = now >= startMs ? 'active' : 'upcoming';
 }

 const copyLabel = buildCommunityCopyLabel(mentions24h, distinctHosts, {
  dealKind,
  slotLabel: mention.slot_label || '',
  slotStatus: slotStatus || 'active'
 });
 const rawCommPrice = parsePositivePriceVnd(mention.price_vnd);
 const hasCommPrice = rawCommPrice !== null;
 const commPrice = hasCommPrice ? rawCommPrice : null;
 const parsedOrigPrice = parsePositivePriceVnd(mention.original_price_vnd);
 const origPrice = parsedOrigPrice !== null && parsedOrigPrice > matchedPrice ? parsedOrigPrice : null;
 const discountPct = origPrice
  ? Math.round(((origPrice - matchedPrice) / origPrice) * 100)
  : (Number(mention.discount_pct) > 0 ? Math.round(Number(mention.discount_pct)) : 0);
 const views24h = Math.max(0, Math.round(Number(mention.views_24h) || 0));
 const forwards24h = Math.max(0, Math.round(Number(mention.forwards_24h) || 0));
 const replies24h = Math.max(0, Math.round(Number(mention.replies_24h) || 0));

 return {
  title: matched.title,
  platform: matched.platform,
  product_id: matched.product_id,
  deal_kind: dealKind,
  source_tier: sourceTier,
  source_kinds: sourceKinds,
  price_vnd: matchedPrice,
  price_source: hasCommPrice ? 'community_corroborated' : 'marketplace_catalog',
  ...(hasCommPrice ? {community_price_vnd: commPrice} : {}),
  ...(origPrice ? {original_price_vnd: origPrice} : {}),
  ...(discountPct > 0 ? {discount_pct: discountPct} : {}),
  mentions_24h: mentions24h,
  distinct_hosts: distinctHosts,
  ...(views24h > 0 ? {views_24h: views24h} : {}),
  ...(forwards24h > 0 ? {forwards_24h: forwards24h} : {}),
  ...(replies24h > 0 ? {replies_24h: replies24h} : {}),
  source: mention.source_host,
  source_host: mention.source_host,
  source_hosts: hostsArr,
  source_url: mention.source_url,
  affiliate_url: verifiedAffiliateUrl,
  ...(mention.slot_label ? {slot_label: mention.slot_label} : {}),
  ...(mention.slot_start_at ? {slot_start_at: mention.slot_start_at} : {}),
  ...(mention.slot_end_at ? {slot_end_at: mention.slot_end_at} : {}),
  ...(mention.expires_at || mention.slot_end_at ? {expires_at: mention.expires_at || mention.slot_end_at} : {}),
  ...(slotStatus ? {slot_status: slotStatus} : {}),
  ...(copyLabel ? {copy_label: copyLabel} : {}),
  observed_at: mention.observed_at || new Date(now).toISOString()
 };
}

export function attachCommunityHot(dealItems, communityDeals, {now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS, preOpenMs = FLASH_SLOT_PRE_OPEN_MS, minPriceVnd = MIN_COMMUNITY_PRICE_VND} = {}) {
 if (!Array.isArray(dealItems) || !dealItems.length) return dealItems;
 if (!communityDeals || !Array.isArray(communityDeals.items) || !communityDeals.items.length) return dealItems;
 const genMs = Date.parse(communityDeals.generated_at);
 if (!Number.isFinite(genMs) || now - genMs > maxAgeMs) return dealItems;

 const byPlatPid = new Map();
 const byBrandKey = [];
 for (const entry of communityDeals.items) {
  if (!isCommunityEntryValidAt(entry, {now, maxAgeMs, preOpenMs})) continue;
  // Round 4 gate: NEVER tag flash_slot, < 10.000đ, or junk accessories as community_hot.
  if (entry.deal_kind === 'flash_slot' || entry.source_tier === 'flash_board_only') continue;
  if (!(Number(entry.price_vnd) >= minPriceVnd)) continue;
  if (isJunkAccessoryTitle(entry.title || '')) continue;
  const mentions = Number(entry?.mentions_24h || 0);
  const hosts = Number(entry?.distinct_hosts ?? (Array.isArray(entry?.source_hosts) ? new Set(entry.source_hosts).size : 0));
  if (mentions < DEFAULT_MIN_MENTIONS || hosts < DEFAULT_MIN_HOSTS) continue;
  const kinds = Array.isArray(entry.source_kinds)
   ? entry.source_kinds
   : (Array.isArray(entry.source_hosts) ? entry.source_hosts.map(h => classifySourceKind(h)) : []);
  if (!kinds.some(k => k === 'forum' || k === 'telegram')) continue;

  const plat = normalizePlatformName(entry.platform);
  const pid = String(entry.product_id || '').trim();
  if (plat && pid) byPlatPid.set(`${plat}:${pid}`, {entry, mentions, hosts});
  const info = extractModelTokens(entry.title || '');
  if (info.brand && info.tokens.length >= 2) byBrandKey.push({entry, mentions, hosts, plat, info});
 }

 return dealItems.map(item => {
  if (!item || typeof item !== 'object') return item;
  if (isCandidateOutOfStock(item)) return item;
  const itemPrice = Number(item.priceVnd ?? item.price_vnd ?? 0);
  if (!(itemPrice >= minPriceVnd) || isJunkAccessoryTitle(item.title || item.name || '')) return item;

  const plat = normalizePlatformName(item.platform);
  const rawId = String(item.id || '');
  const tailId = rawId.includes(':') ? rawId.split(':').pop() : rawId;
  const bareNum = tailId.includes('_') ? tailId.split('_').pop() : tailId;

  let hit = (plat && (byPlatPid.get(`${plat}:${rawId}`) || byPlatPid.get(`${plat}:${tailId}`) || byPlatPid.get(`${plat}:${bareNum}`))) || null;
  if (!hit && plat) {
   const itemFold = ` ${foldVietnamese(item.title || item.name || '')} `;
   for (const c of byBrandKey) {
    if (c.plat !== plat) continue;
    if (!itemFold.includes(` ${c.info.brand} `)) continue;
    const hits = c.info.tokens.filter(t => itemFold.includes(` ${t} `));
    if (hits.length >= 3 && itemPrice <= Math.round(Number(c.entry.price_vnd) * MAX_PRICE_PREMIUM)) {
     hit = c;
     break;
    }
   }
  }
  if (!hit) return item;
  const label = buildCommunityCopyLabel(hit.mentions, hit.hosts, {dealKind: 'community_mention'});
  if (!label) return item;
  return {
   ...item,
   community_hot: true,
   community_hot_label: label
  };
 });
}
