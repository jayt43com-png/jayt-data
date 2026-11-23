// TikTok Shop "mon dang xem" (Tier C listing rows, NEVER deals).
// Pure filter and normalizer for AccessTrade /v1/tiktokshop_product_feeds rows:
// no network calls, no file I/O, no invented original/discount fields.

export const TIKTOK_ACCOUNT = '7056405346456083290';
export const TIKTOK_CAMPAIGN = '6648523843406889655';
export const TIKTOK_WATCH_MIN_SALES = 20;
export const TIKTOK_WATCH_PRICE_MIN = 5000;
export const TIKTOK_WATCH_PRICE_MAX = 1_000_000;

const TEST_SKU_RE = /nha may du lieu|data factory|test sku|sku test|sao chep|\btest\b|demo/i;

const EXCLUDED_TERMS = [
 'thuốc', 'thực phẩm chức năng', 'rượu', '18+', 'vay', 'bảo hiểm', 'viên uống', 'dược',
 'tpcn', 'sinh lý', 'kích dục', 'bao cao su', 'người lớn', 'cũ', 'like new', 'trưng bày',
 'collagen uống', 'thực phẩm bổ sung',
 'thuoc', 'thuc pham chuc nang', 'ruou', 'bao hiem', 'vien uong', 'duoc',
 'sinh ly', 'kich duc', 'nguoi lon', 'cu', 'trung bay', 'collagen uong', 'thuc pham bo sung'
];

const TIKTOK_HOST_RE = /^(?:[a-z0-9-]+\.)*tiktok\.com$/;
const IBYTEIMG_HOST_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ibyteimg\.com$/;

const foldVi = text => text.normalize('NFC').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/đ/g, 'd');

const termIn = (name, terms) => {
 const words = ' ' + name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, ' ') + ' ';
 return terms.some(term => words.includes(' ' + term + ' '));
};

const parsePriceInt = value => {
 if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
 if (typeof value !== 'string') return null;
 const trimmed = value.trim();
 if (!/^-?\d+$/.test(trimmed)) return null;
 const n = Number(trimmed);
 return Number.isSafeInteger(n) ? n : null;
};

const parseHttpsHost = (value, hostPattern) => {
 if (typeof value !== 'string') return null;
 try {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || !hostPattern.test(u.hostname)) return null;
  return u.href;
 } catch {
  return null;
 }
};

export function tiktokWatchRecords(products, {now = Date.now(), limit = 24, perShop = 2} = {}) {
 const held = {};
 const hold = reason => { held[reason] = (held[reason] ?? 0) + 1; };
 const checkedAt = new Date(now).toISOString();
 const pool = [];
 const seen = new Set();

 for (const p of Array.isArray(products) ? products : []) {
  // 1. Valid row: digit id >= 6, https *.tiktok.com detail_link, in stock, non-empty title.
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !/^\d{6,}$/.test(p.id)) {
   hold('ROW_INVALID');
   continue;
  }
  const productUrl = parseHttpsHost(p.detail_link, TIKTOK_HOST_RE);
  if (!productUrl) {
   hold('BAD_LINK');
   continue;
  }
  if (p.has_inventory !== true) {
   hold('NO_STOCK');
   continue;
  }
  const name = typeof p.title === 'string' ? p.title.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
  if (!name || !/\p{L}/u.test(name)) {
   hold('JUNK_NAME');
   continue;
  }

  // 2. Test / data-factory SKU junk.
  if (TEST_SKU_RE.test(foldVi(name))) {
   hold('TEST_SKU');
   continue;
  }

  // 3. Minimum units_sold threshold.
  const unitsSold = p.units_sold;
  if (!Number.isSafeInteger(unitsSold) || unitsSold < TIKTOK_WATCH_MIN_SALES) {
   hold('LOW_SALES');
   continue;
  }

  // 4. Single original_price only (ignore sales_price); integer within 5,000..1,000,000 VND.
  const orig = p.original_price;
  if (!orig || typeof orig !== 'object' || (orig.currency != null && orig.currency !== '' && orig.currency !== 'VND')) {
   hold('ROW_INVALID');
   continue;
  }
  const min = parsePriceInt(orig.minimum_amount);
  const max = parsePriceInt(orig.maximum_amount);
  if (min === null || max === null) {
   hold('ROW_INVALID');
   continue;
  }
  if (min !== max) {
   hold('PRICE_RANGE');
   continue;
  }
  if (min < TIKTOK_WATCH_PRICE_MIN || min > TIKTOK_WATCH_PRICE_MAX) {
   hold('PRICE_OUT_OF_BOUNDS');
   continue;
  }

  // 5. Excluded whole-word terms.
  if (termIn(name, EXCLUDED_TERMS)) {
   hold('EXCLUDED_TERM');
   continue;
  }

  // 6. Image URL must be https on *.ibyteimg.com.
  const image = parseHttpsHost(p.main_image_url, IBYTEIMG_HOST_RE);
  if (!image) {
   hold('NO_IMAGE');
   continue;
  }

  if (seen.has(p.id)) {
   hold('ROW_INVALID');
   continue;
  }
  seen.add(p.id);

  const shopName = typeof p.shop?.name === 'string' && p.shop.name.trim()
   ? p.shop.name.normalize('NFC').replace(/\s+/g, ' ').trim()
   : null;
  const shopKey = shopName
   ? shopName.toLowerCase()
   : (p.shop?.id != null && String(p.shop.id).trim() ? 'id:' + String(p.shop.id).trim() : 'sku:' + p.id);

  pool.push({
   id: p.id,
   name,
   listingPrice: min,
   units_sold: unitsSold,
   product_url: productUrl,
   image,
   shop_name: shopName,
   shopKey
  });
 }

 // 7. Sort by units_sold desc, tie-break by id asc; enforce perShop cap and limit.
 pool.sort((a, b) => b.units_sold - a.units_sold || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

 const shops = new Map();
 const records = [];
 for (const item of pool) {
  if (records.length >= limit) break;
  const count = shops.get(item.shopKey) ?? 0;
  if (count >= perShop) {
   hold('PER_SHOP_CAP');
   continue;
  }
  shops.set(item.shopKey, count + 1);
  records.push({
   id: 'tiktokshop:' + item.id,
   platform: 'tiktokshop',
   priceKind: 'LISTING',
   dealEligible: false,
   listing_tier: 'C',
   name: item.name,
   listingPrice: item.listingPrice,
   units_sold: item.units_sold,
   product_url: item.product_url,
   aff_link: `https://go.isclix.com/deep_link/${TIKTOK_ACCOUNT}/${TIKTOK_CAMPAIGN}?url=${encodeURIComponent(item.product_url)}`,
   image: item.image,
   shop_name: item.shop_name,
   checked_at: checkedAt
  });
 }

 return {records, held};
}
