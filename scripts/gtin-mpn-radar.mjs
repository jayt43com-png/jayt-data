// Catalog discovery only. Never feed inferred identities to buy links.
// Strictly separates discovery CANDIDATES from price-ELIGIBLE verified items.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MAX_SOURCE_AGE_MS = 15 * 60 * 1000;
export const PRICE_FLOOR_VND = 5000;
export const PRICE_CEILING_VND = 30000000;

const PLATFORM_MAP = {
  shopee: 'Shopee', 'shopee.vn': 'Shopee',
  lazada: 'Lazada', 'lazada.vn': 'Lazada',
  tiki: 'Tiki', 'tiki.vn': 'Tiki',
  tiktok: 'TikTok', 'tiktok shop': 'TikTok', tiktokshop: 'TikTok', 'tiktok.com': 'TikTok', 'shop.tiktok.com': 'TikTok',
  cellphones: 'CellphoneS', 'cellphones.com.vn': 'CellphoneS',
};

const VALID_HOSTS = {
  Shopee: ['shopee.vn', 'www.shopee.vn'],
  Lazada: ['lazada.vn', 'www.lazada.vn'],
  Tiki: ['tiki.vn', 'www.tiki.vn'],
  TikTok: ['tiktok.com', 'www.tiktok.com', 'shop.tiktok.com'],
  CellphoneS: ['cellphones.com.vn', 'www.cellphones.com.vn'],
};

const PRODUCT_PATH_RE = {
  Shopee: [
    /^\/product\/\d{4,}\/\d{6,}$/i,
    /^\/(?!shop\/|collections\/|search\/|m\/|buyer\/|user\/|cart\/|flash_sale\/)[^/?#]+\/\d{4,}\/\d{6,}$/i,
    /^\/(?!shop\/|collections\/|search\/|m\/)[^?#]*-i\.\d{4,}\.\d{6,}$/i,
  ],
  Lazada: [
    /^\/products\/.+-i\d+(?:-s\d+)?(?:\.html)?$/i,
    /^\/products\/i\d+(?:-s\d+)?\.html$/i,
  ],
  Tiki: [
    /^\/.+-p\d+\.html$/i,
    /^\/product\/p?\d+$/i,
  ],
  TikTok: [
    /^\/view\/product\/\d{6,}$/i,
    /^\/product\/\d{6,}$/i,
  ],
  CellphoneS: [
    /^\/(?!search|tin-tuc|gio-hang|khuyen-mai|danh-muc)[a-z0-9][a-z0-9-]*\.html$/i,
  ],
};

// Stop-tokens that look alphanumeric in Vietnamese product names but are NOT manufacturer codes
const MPN_STOP = /^(?:pro|max|min|plus|mini|gen|ver|version|set|pcs|pack|box|new|hot|sale|size|type|led|usb|wifi|bluetooth|combo|doi|cai|hop|tui|goi|chai|lon|gram|ml|kg|mm|cm|inch|mau|den|trang|xanh|do|vang|hong|tim|xam|nau|bac|be)$/i;

export function normPlatform(raw) {
  const k = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return Object.hasOwn(PLATFORM_MAP, k) ? PLATFORM_MAP[k] : null;
}

export function isValidProductUrl(rawUrl, platform) {
  const p = normPlatform(platform);
  if (!p || typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let u;
  try { u = new URL(rawUrl.trim()); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  if (!VALID_HOSTS[p].includes(u.hostname.toLowerCase())) return false;
  return PRODUCT_PATH_RE[p].some(re => re.test(u.pathname));
}

export function unpackCatalog(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') return [];
  if (raw.liveDealsCot && Array.isArray(raw.liveDealsCot.k) && Array.isArray(raw.liveDealsCot.c)) {
    const { k, c, n } = raw.liveDealsCot;
    return Array.from({ length: n }, (_, i) => Object.fromEntries(k.map((key, j) => [key, c[j]?.[i]])));
  }
  if (Array.isArray(raw.liveDeals)) return raw.liveDeals;
  if (Array.isArray(raw.records)) return raw.records;
  if (Array.isArray(raw.items)) return raw.items;
  if (Array.isArray(raw.shelves)) return raw.shelves.flatMap(s => Array.isArray(s?.items) ? s.items : []);
  return [];
}

/** GS1 check-digit validation for GTIN-8, GTIN-12 (UPC-A), GTIN-13 (EAN-13), GTIN-14 */
export function isValidGtin(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(s)) return false;
  if (/^0+$/.test(s)) return false;
  const digits = s.split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  for (let i = digits.length - 1, pos = 0; i >= 0; i--, pos++) {
    sum += digits[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const calc = (10 - (sum % 10)) % 10;
  return calc === check;
}

export function extractGtins(d) {
  const out = new Set();
  for (const field of [d?.gtin, d?.ean, d?.upc, d?.barcode]) {
    if (field == null) continue;
    const s = String(field).trim();
    if (isValidGtin(s)) out.add(s);
  }
  // Never treat marketplace product_id as GTIN; only scan standalone 12-14 digit tokens in name that pass GS1 check digit
  const name = typeof d?.name === 'string' ? d.name : typeof d?.title === 'string' ? d.title : '';
  for (const m of name.match(/(?<!\d)\d{12,14}(?!\d)/g) || []) {
    if (isValidGtin(m)) out.add(m);
  }
  return [...out];
}

export function normBrand(raw) {
  const b = String(raw || '').normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, ' ');
  return b.length >= 2 && b !== 'no brand' && b !== 'nobrand' && b !== 'khac' && b !== 'unknown' ? b : '';
}

export function extractMpns(d) {
  const structured = new Set();
  for (const field of [d?.mpn, d?.model, d?.item_model_number, d?.productCode, d?.manufacturer_sku]) {
    if (typeof field !== 'string') continue;
    const val = field.normalize('NFKC').trim().toLowerCase();
    if (val.length >= 3 && !MPN_STOP.test(val) && /\d/.test(val)) structured.add(val);
  }
  const fromName = new Set();
  const name = String(d?.name || d?.title || '').normalize('NFKC');
  // Strict model-code shape: contains both letters and digits, e.g. B100, K120, G502, HX4043/41, X614, EP-T2510, A-011
  for (const raw of name.match(/\b(?:[a-z]{1,6}[-/]\d{2,6}[a-z0-9/-]{0,6}|[a-z]{1,4}\d{3,6}[a-z0-9]{0,4}|[a-z]\d{2,5}[a-z]{1,3})\b/gi) || []) {
    const t = raw.toLowerCase();
    if (MPN_STOP.test(t)) continue;
    // Skip common spec tokens (e.g. 100ml, 65w, 20000mah, 1080p, 4k, bt5.3, ip67, v2)
    if (/^\d+(?:ml|l|g|kg|gb|tb|mb|w|mah|v|a|hz|mm|cm|m|p|k|s)$/i.test(t)) continue;
    if (/^(?:ip|usb|bt|dp|hdmi|type|v|gen|pc|ps|s|a|b|c)\d{1,2}$/i.test(t) && t.length <= 4) continue;
    fromName.add(t);
  }
  return { structured: [...structured], fromName: [...fromName] };
}

export function extractVariant(d) {
  const name = String(d?.name || d?.title || '').normalize('NFKC').toLowerCase();
  const explicit = typeof d?.variant === 'string' ? d.variant.normalize('NFKC').trim().toLowerCase() : '';
  const specs = new Set();
  for (const m of name.match(/\b\d+(?:[.,]\d+)?\s*(?:ml|l|g|kg|gb|tb|w|mah|cm|mm|inch)\b/gi) || []) {
    specs.add(m.replace(/\s+/g, '').replace(',', '.'));
  }
  const pack = name.match(/\b(?:combo|hộp|gói|set|thùng|túi|lốc|pack)\s*(\d+)\b/i) || name.match(/\b(\d+)\s*(?:chiếc|cái|gói|hộp|cuộn|chai|lon|pcs|pack|món)\b/i);
  if (pack) specs.add('qty:' + pack[1]);
  const colorText = name
    .replace(/(?<![\p{L}\p{N}])kem\s+(?=dưỡng|chống nắng|đánh răng|nền|trị|dưỡng ẩm|tẩy)/giu, ' ')
    .replace(/(?:dưỡng|làm|sáng|tắm|bật tông)\s+trắng(?![\p{L}\p{N}])/giu, ' ')
    .replace(/san hô/gu, 'coral');
  const colorMatch = colorText.match(/(?<![\p{L}\p{N}])(đen|trắng|xanh|đỏ|vàng|hồng|tím|xám|nâu|bạc|kem|black|white|blue|red|pink|silver|grey|gray|coral)(?![\p{L}\p{N}])/iu);
  if (colorMatch) specs.add('c:' + colorMatch[1]);
  const specList = [...specs].sort();
  const variantKey = explicit || specList.join('|');
  const multiCapacity = [...specs].filter(x => /^\d+(?:[.,]\d+)?(?:ml|l|g|kg|gb|tb|w|mah)$/.test(x)).length >= 2;
  return { variantKey, specs: specList, multiCapacity };
}

export function evaluateEligibility(d, now) {
  const reasons = [];
  const p = normPlatform(d?.platform);
  if (!p) reasons.push('INVALID_PLATFORM');
  const url = d?.sourceUrl || d?.source_url || d?.product_url || '';
  if (!isValidProductUrl(url, p)) reasons.push('INVALID_PRODUCT_URL');
  const price = Number(d?.priceVnd ?? d?.price_vnd);
  if (!Number.isSafeInteger(price) || price < PRICE_FLOOR_VND || price > PRICE_CEILING_VND) reasons.push('INVALID_PRICE');
  if (d?.hidden === true || Boolean(d?.hiddenReason)) reasons.push('HIDDEN');
  if (d?.inStock === false || d?.outOfStock === true || d?.out_of_stock === true || d?.het_hang === true || d?.con_hang === false || d?.status === 'out_of_stock') {
    reasons.push('OUT_OF_STOCK');
  }
  if (!Number.isSafeInteger(d?.stock_left) || d.stock_left <= 0) {
    reasons.push('OUT_OF_STOCK');
  }
  const stockAt = Date.parse(d?.stock_read_at || '');
  if (!Number.isFinite(stockAt)) reasons.push('MISSING_STOCK_TIME');
  else if (stockAt > now || now - stockAt > MAX_SOURCE_AGE_MS) reasons.push('STALE_STOCK');
  if (!d?.stock_source || d.stock_source !== url) reasons.push('STOCK_SOURCE_MISMATCH');
  if (d?.verifiedBasis !== 'trang-san' || !d?.verifiedAt || d.verifiedAt !== d.stock_read_at) {
    reasons.push('UNVERIFIED_PRICE_BASIS');
  }
  for (const exp of [d?.expires_at, d?.expiresAt, d?.het_han]) {
    if (exp != null && exp !== '') {
      const t = Date.parse(String(exp));
      if (!Number.isFinite(t) || t <= now) { reasons.push('EXPIRED'); break; }
    }
  }
  return { eligible: reasons.length === 0, platform: p, price, url, reasons };
}

export function analyzeCatalog(rawRows, now = Date.now()) {
  const rows = unpackCatalog(rawRows);
  const seen = new Set();
  const byPlatform = {};
  const gaps = {};
  const incGap = k => { gaps[k] = (gaps[k] || 0) + 1; };

  const gtinGroups = new Map();
  const mpnGroups = new Map();
  const eligible = [];
  const candidatesOnly = [];

  for (const d of rows) {
    if (!d || typeof d !== 'object') continue;
    const p = normPlatform(d.platform || d.domain);
    const id = String(d.id || d.product_id || '').trim();
    if (!p || !id) { incGap('MISSING_PLATFORM_OR_ID'); continue; }
    const uid = p + ':' + id;
    if (seen.has(uid)) continue;
    seen.add(uid);

    const st = byPlatform[p] ??= {
      listings: 0,
      validProductUrl: 0,
      hasBrand: 0,
      hasValidGtin: 0,
      hasStructuredMpn: 0,
      hasNameMpn: 0,
      hasVariant: 0,
      multiCapacityTitle: 0,
      stockRecent: 0,
      verifiedPriceBasis: 0,
      eligible: 0,
    };
    st.listings++;

    const ev = evaluateEligibility(d, now);
    if (isValidProductUrl(ev.url, p)) st.validProductUrl++; else incGap('INVALID_PRODUCT_URL');
    const brand = normBrand(d.brand);
    if (brand) st.hasBrand++; else incGap('MISSING_BRAND');
    const gtins = extractGtins(d);
    if (gtins.length) st.hasValidGtin++; else incGap('MISSING_VALID_GTIN');
    const mpns = extractMpns(d);
    if (mpns.structured.length) st.hasStructuredMpn++; else incGap('MISSING_STRUCTURED_MPN');
    if (mpns.fromName.length) st.hasNameMpn++;
    const variant = extractVariant(d);
    if (variant.variantKey) st.hasVariant++;
    if (variant.multiCapacity) { st.multiCapacityTitle++; incGap('MULTI_CAPACITY_VARIANT'); }

    const stockAt = Date.parse(d.stock_read_at || '');
    if (Number.isFinite(stockAt) && stockAt <= now && now - stockAt <= MAX_SOURCE_AGE_MS && d.stock_source === ev.url && Number(d.stock_left) > 0) {
      st.stockRecent++;
    }
    if (d.verifiedBasis === 'trang-san' && d.verifiedAt && d.verifiedAt === d.stock_read_at) {
      st.verifiedPriceBasis++;
    }

    const rec = {
      uid, id, platform: p,
      name: String(d.name || d.title || ''),
      priceVnd: Number.isSafeInteger(ev.price) ? ev.price : null,
      brand, gtins, mpns, variant,
      eligible: ev.eligible,
      ineligibleReasons: ev.reasons,
    };

    if (ev.eligible) { st.eligible++; eligible.push(rec); }
    else candidatesOnly.push(rec);

    for (const g of gtins) {
      if (!gtinGroups.has(g)) gtinGroups.set(g, new Map());
      const m = gtinGroups.get(g);
      if (!m.has(p)) m.set(p, []);
      m.get(p).push(rec);
    }

    if (brand) {
      const allMpns = new Set([...mpns.structured, ...mpns.fromName]);
      for (const code of allMpns) {
        const key = brand + '|' + code;
        if (!mpnGroups.has(key)) mpnGroups.set(key, new Map());
        const m = mpnGroups.get(key);
        if (!m.has(p)) m.set(p, []);
        m.get(p).push(rec);
      }
    }
  }

  const collectGroups = (map, matchType) => {
    const candidates = [];
    const eligibleGroups = [];
    for (const [key, byPlat] of map) {
      if (byPlat.size < 2) continue;
      const members = [...byPlat.values()].flat();
      const variantKeys = new Set(members.map(m => m.variant.variantKey));
      const hasMultiCap = members.some(m => m.variant.multiCapacity);
      const hasAmbiguousVariant = [...byPlat.values()].some(arr => arr.length > 1) || variantKeys.size > 1 || hasMultiCap;
      const entry = {
        matchType,
        key,
        platforms: [...byPlat.keys()].sort(),
        memberCount: members.length,
        hasAmbiguousVariant,
        members: members.map(m => ({ id: m.id, platform: m.platform, name: m.name, variantKey: m.variant.variantKey, eligible: m.eligible, priceVnd: m.eligible ? m.priceVnd : null })),
      };
      candidates.push(entry);
      if (matchType === "gtin" && !hasAmbiguousVariant && members.every(m => m.eligible && m.gtins.length === 1)) {
        eligibleGroups.push({
          ...entry,
          bestPrice: members.reduce((a, b) => (b.priceVnd < a.priceVnd ? b : a)),
        });
      }
    }
    return { candidates, eligibleGroups };
  };

  const gtinRes = collectGroups(gtinGroups, 'gtin');
  const mpnRes = collectGroups(mpnGroups, 'mpn');
  const seenEligibleMemberSets = new Set();
  const eligibleGroups = [];
  for (const grp of [...gtinRes.eligibleGroups, ...mpnRes.eligibleGroups]) {
    const sig = grp.members.map(m => m.platform + ':' + m.id).sort().join('|');
    if (seenEligibleMemberSets.has(sig)) continue;
    seenEligibleMemberSets.add(sig);
    eligibleGroups.push(grp);
  }

  return {
    asOf: new Date(now).toISOString(),
    scanned: seen.size,
    eligibleCount: eligible.length,
    candidateOnlyCount: candidatesOnly.length,
    byPlatform,
    gaps,
    gtinCandidates: gtinRes.candidates,
    mpnCandidates: mpnRes.candidates,
    eligibleGroups,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  const now = process.argv[3] ? Date.parse(process.argv[3]) : Date.now();
  if (!file) {
    console.error('Usage: node gtin-mpn-radar.mjs <catalog.json> [now-iso]');
    process.exit(1);
  }
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const report = analyzeCatalog(raw, now);
  console.log(JSON.stringify({
    asOf: report.asOf,
    scanned: report.scanned,
    eligibleCount: report.eligibleCount,
    candidateOnlyCount: report.candidateOnlyCount,
    gtinCandidateGroups: report.gtinCandidates.length,
    mpnCandidateGroups: report.mpnCandidates.length,
    eligibleGroups: report.eligibleGroups.length,
    byPlatform: report.byPlatform,
    gaps: report.gaps,
  }, null, 2));
}
