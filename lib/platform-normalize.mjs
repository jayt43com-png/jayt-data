export const CANONICAL_PLATFORMS = Object.freeze([
 'shopee',
 'lazada',
 'tiktokshop',
 'tiki',
 'cellphones',
]);

const DOMAIN_MAP = Object.freeze([
 ['shopee.vn', 'shopee'],
 ['shopee.com.vn', 'shopee'],
 ['shopee.com', 'shopee'],
 ['shp.ee', 'shopee'],
 ['s.shopee', 'shopee'],
 ['lazada.vn', 'lazada'],
 ['lazada.com.vn', 'lazada'],
 ['lazada.com', 'lazada'],
 ['lzd.co', 'lazada'],
 ['s.lazada', 'lazada'],
 ['tiktok.com', 'tiktokshop'],
 ['tiktokshop.com', 'tiktokshop'],
 ['tiktokshop.vn', 'tiktokshop'],
 ['tiki.vn', 'tiki'],
 ['ti.ki', 'tiki'],
 ['cellphones.com.vn', 'cellphones'],
 ['cellphones.vn', 'cellphones'],
]);

const ALIAS_MAP = new Map([
 ['shopee', 'shopee'],
 ['shopee vn', 'shopee'],
 ['shopeevn', 'shopee'],
 ['shopee.vn', 'shopee'],
 ['shopee mall', 'shopee'],
 ['shopeemall', 'shopee'],
 ['s.shopee', 'shopee'],
 ['s.shopee.vn', 'shopee'],
 ['s shopee', 'shopee'],
 ['shopee cps', 'shopee'],
 ['shopeecps', 'shopee'],
 ['shopee vietnam', 'shopee'],
 ['shopee việt nam', 'shopee'],
 ['shp.ee', 'shopee'],
 ['lazada', 'lazada'],
 ['lazada vn', 'lazada'],
 ['lazadavn', 'lazada'],
 ['lazada.vn', 'lazada'],
 ['lazada mall', 'lazada'],
 ['lazmall', 'lazada'],
 ['lzd', 'lazada'],
 ['lzd.co', 'lazada'],
 ['s.lazada', 'lazada'],
 ['s.lazada.vn', 'lazada'],
 ['laz', 'lazada'],
 ['lazaffiliate', 'lazada'],
 ['lazada cps', 'lazada'],
 ['lazadacps', 'lazada'],
 ['lazada vietnam', 'lazada'],
 ['lazada việt nam', 'lazada'],
 ['tiktokshop', 'tiktokshop'],
 ['tiktok shop', 'tiktokshop'],
 ['tiktok', 'tiktokshop'],
 ['tik tok', 'tiktokshop'],
 ['tik tok shop', 'tiktokshop'],
 ['tiktok cps', 'tiktokshop'],
 ['tiktokcps', 'tiktokshop'],
 ['tiktokshop cps', 'tiktokshop'],
 ['tiktokshopcps', 'tiktokshop'],
 ['tiktok shop vn', 'tiktokshop'],
 ['tiktok shop việt nam', 'tiktokshop'],
 ['shop.tiktok', 'tiktokshop'],
 ['shop.tiktok.com', 'tiktokshop'],
 ['tiktok.com', 'tiktokshop'],
 ['tiktokshop.com', 'tiktokshop'],
 ['tiktokshop.vn', 'tiktokshop'],
 ['ttshop', 'tiktokshop'],
 ['tiki', 'tiki'],
 ['tiki vn', 'tiki'],
 ['tikivn', 'tiki'],
 ['tiki.vn', 'tiki'],
 ['tiki trading', 'tiki'],
 ['tikitrading', 'tiki'],
 ['tiki now', 'tiki'],
 ['tikinow', 'tiki'],
 ['tiki cps', 'tiki'],
 ['tikicps', 'tiki'],
 ['ti.ki', 'tiki'],
 ['cellphones', 'cellphones'],
 ['cellphone s', 'cellphones'],
 ['cellphones vn', 'cellphones'],
 ['cellphonesvn', 'cellphones'],
 ['cellphones.vn', 'cellphones'],
 ['cellphones.com.vn', 'cellphones'],
 ['cellphones cps', 'cellphones'],
 ['cellphonescps', 'cellphones'],
]);

function matchHost(hostname) {
 const host = hostname.toLowerCase().replace(/\.+$/, '');
 for (const [domain, canonical] of DOMAIN_MAP) {
  if (host === domain || host.endsWith('.' + domain)) return canonical;
 }
 return null;
}

/**
 * Chuẩn hoá nhãn sàn thương mại điện tử về 5 nhãn chuẩn:
 * shopee | lazada | tiktokshop | tiki | cellphones.
 * Nhãn lạ, rỗng hoặc không hợp lệ trả về null.
 */
export function normalizePlatform(raw) {
 if (typeof raw !== 'string') return null;
 const trimmed = raw.trim();
 if (!trimmed) return null;

 // URL đầy đủ có scheme hoặc protocol-relative
 if (/^(?:https?:)?\/\//i.test(trimmed)) {
  try {
   const url = new URL(trimmed.startsWith('//') ? 'https:' + trimmed : trimmed);
   return matchHost(url.hostname);
  } catch {
   return null;
  }
 }

 // Chuỗi dạng host hoặc host/path không chứa khoảng trắng
 if (!/\s/.test(trimmed) && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#].*)?$/i.test(trimmed)) {
  try {
   const url = new URL('https://' + trimmed);
   const matched = matchHost(url.hostname);
   if (matched) return matched;
  } catch {
   // Rơi xuống bước kiểm tra alias
  }
 }

 const folded = trimmed.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
 if (ALIAS_MAP.has(folded)) return ALIAS_MAP.get(folded);
 const compact = folded.replace(/\s+/g, '');
 if (ALIAS_MAP.has(compact)) return ALIAS_MAP.get(compact);

 return null;
}
