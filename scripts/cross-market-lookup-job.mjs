#!/usr/bin/env node
/**
 * Job tra chéo có chủ đích (CT-03 / QD-04) cho nhóm model điện máy CellphoneS.
 * - Chỉ dùng Node.js >= 20 built-in + global fetch, 0 gói npm ngoài.
 * - Không sửa canonical-matcher / product-identity, không ghi D1 production.
 * - Đầu ra: state/out/cross-market-lookup.json (TTL 72 giờ).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PUBLISHER_ID = '7056405346456083290';
export const HOANGHAMOBILE_CAMPAIGN_ID = '5229340396064683522';
export const APPROVED_AT_CAMPAIGNS = Object.freeze({
  cellphones: '6259155740535091857',
  hoanghamobile: '5229340396064683522',
  tiki: '4348614231480407268',
  lazada: '5087153089503673507',
  shopee: '4751584435713464237',
});
export const MAX_HOANGHA_PRICE_SPREAD = 1.4;
export const DEFAULT_MAX_MODELS = 45;
export const MAX_MERCHANT_FEED_MODELS = 1000;
export const DEFAULT_BUDGET_AT_TIKI = 45;
export const DEFAULT_BUDGET_TIKI_PDP = 20;
export const DEFAULT_BUDGET_TIKI = 65;
export const DEFAULT_BUDGET_AT_LAZADA = 45;
export const DEFAULT_BUDGET_HOANGHA_PAGES = 50;
export const DEFAULT_BUDGET_TOTAL = 110;
export const DEFAULT_MIN_DELAY_MS = 1200;
export const DEFAULT_TIMEOUT_MS = 4000;
export const DEFAULT_TTL_HOURS = 72;
export const MIN_PRICE_RATIO = 0.55;
export const MAX_PRICE_RATIO = 1.65;
export const MAX_CONSECUTIVE_THROTTLE = 3;

export const USED_KEYWORDS = [
  'cu dep',
  'cu tray',
  'da kich hoat',
  'like new',
  'trung bay',
  'hang cu',
  'may cu',
  'refurbished',
  'pre-owned',
];

export const ACCESSORY_KEYWORDS = [
  'remote',
  'dieu khien',
  'bo mach',
  'board mach',
  'mainboard',
  'ong xa',
  'ong cap nuoc',
  'ong thoat nuoc',
  'chan de',
  'gia do',
  'gia treo',
  'ke de',
  'tui loc',
  'luoi loc',
  'mang loc',
  'loi loc',
  'vo boc',
  'bat phu',
  'ao trum',
  'tam phu',
  'khay',
  'gioang',
  'day cap',
  'day nguon',
  'linh kien',
  'phu kien',
  'phieu dat coc',
  'dat coc',
  'coc truoc',
  'thay the',
  'van xa',
  'bom xa',
];

export const KNOWN_BRANDS = [
  'lg',
  'samsung',
  'aqua',
  'toshiba',
  'electrolux',
  'panasonic',
  'sharp',
  'casper',
  'daikin',
  'xiaomi',
  'sony',
  'tcl',
  'hitachi',
  'mitsubishi',
  'midea',
  'hisense',
  'beko',
  'bosch',
  'sunhouse',
  'kangaroo',
  'karofi',
  'philips',
  'bluestone',
  'tefal',
  'dyson',
  'funiki',
  'gree',
  'nagakawa',
  'sanaky',
  'alaska',
  'hoaphat',
  'haier',
  'whirlpool',
  'candy',
  'hafele',
  'elmich',
  'locknlock',
  'coocaa',
  'apple',
  'asus',
  'acer',
  'dell',
  'hp',
  'lenovo',
  'msi',
  'oppo',
  'vivo',
  'realme',
  'huawei',
  'jbl',
  'marshall',
  'anker',
  'garmin',
];

const BRAND_ALIASES = new Map([
  ['lg electronics', 'lg'],
  ['samsung electronics', 'samsung'],
  ['sanyo', 'aqua'],
  ['aqua sanyo', 'aqua'],
  ['mitsubishi electric', 'mitsubishi'],
  ['mitsubishi heavy', 'mitsubishi'],
  ['hoa phat', 'hoaphat'],
  ['lock&lock', 'locknlock'],
  ['lock and lock', 'locknlock'],
  ['redmi', 'xiaomi'],
  ['mi', 'xiaomi'],
]);

const GENERIC_BRANDS = new Set([
  '',
  'oem',
  'no brand',
  'nobrand',
  'unknown',
  'khac',
  'khong ro',
  'none',
  'other',
  'generic',
]);

const PLATFORM_DOMAINS = {
  tiki: 'tiki.vn',
  lazada: 'lazada.vn',
  cellphones: 'cellphones.com.vn',
  hoanghamobile: 'hoanghamobile.com',
};

const NON_MODEL_SPEC_TOKENS = new Set([
  'FULLHD',
  'UHD4K',
  '4KUHD',
  'WIFI6',
  'WIFI6E',
  'WIFI7',
  'HDR10',
  'HDR10+',
  'USB3.0',
  'USB3.1',
  'USB3.2',
  'HDMI2.0',
  'HDMI2.1',
  'IP67',
  'IP68',
  'IPX4',
  'IPX5',
  'BT5.0',
  'BT5.2',
  'BT5.3',
  '360DEG',
  'TYPE-C',
]);

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function foldVietnamese(input) {
  if (input == null) return '';
  return String(input)
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePriceVnd(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
  }
  if (typeof value !== 'string') return null;
  const cleaned = value
    .trim()
    .replace(/(?:vnđ|vnd|đ|d)$/i, '')
    .replace(/\s+/g, '');
  if (!cleaned) return null;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    const parsed = Number(cleaned.replace(/[.,]/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
  }
  const parsed = Number(cleaned.replace(/,/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
}

export function stripRegionSuffix(rawModel) {
  if (rawModel == null) return '';
  let core = String(rawModel).trim().toUpperCase();
  let prev;
  do {
    prev = core;
    core = core.replace(/(?:\/SV|\.PS|-VN|\/VN|-SV|\.VN)$/i, '');
  } while (core !== prev);
  return core;
}

function isYearToken(token) {
  const upper = String(token || '').toUpperCase();
  if (/^(?:19|20)\d{2}$/.test(upper)) return true;
  if (/^(?:201\d|202\d)(?:VN|NEW|ED|MODEL)?$/.test(upper)) return true;
  if (/^(?:201\d|202\d)[/-](?:201\d|202\d)$/.test(upper)) return true;
  return false;
}

function isCapacityOrUnitToken(token) {
  const upper = String(token || '').toUpperCase();
  if (/^\d+(?:[.,]\d+)?(?:L|LIT|KG|G|GR|INCH|IN|BTU|HP|GB|TB|MB|W|KW|MAH|HZ|V|ML|MM|CM|M|RPM|K)$/.test(upper)) {
    return true;
  }
  if (/^\d+(?:GB|TB|MB)[/-]\d+(?:GB|TB|MB)$/.test(upper)) {
    return true;
  }
  if (/^\d+X\d+(?:X\d+)?(?:MM|CM|M)?$/.test(upper)) {
    return true;
  }
  return false;
}

export function isValidModelCode(coreModel, rawModel = coreModel) {
  const core = String(coreModel || '').trim().toUpperCase();
  const raw = String(rawModel || core).trim().toUpperCase();
  if (core.length < 6 || core.length > 25) return false;
  if (!/^[A-Z0-9][A-Z0-9./-]{5,24}$/.test(core)) return false;
  if (!/[A-Z]/.test(core) || !/[0-9]/.test(core)) return false;
  if (NON_MODEL_SPEC_TOKENS.has(core) || NON_MODEL_SPEC_TOKENS.has(raw)) return false;
  if (isYearToken(core) || isYearToken(raw)) return false;
  if (isCapacityOrUnitToken(core) || isCapacityOrUnitToken(raw)) return false;
  return true;
}

export function extractModelInfo(title, explicitModel = null) {
  const safeTitle = typeof title === 'string' ? title : '';

  // 1. Ưu tiên mã nằm trong ngoặc cuối tên sản phẩm
  const parenGroups = [...safeTitle.matchAll(/\(([^()]{3,36})\)/g)];
  for (let i = parenGroups.length - 1; i >= 0; i -= 1) {
    const inside = parenGroups[i][1].trim();
    const directMatch = inside.match(/^([A-Z0-9][A-Z0-9./-]{4,24})$/i);
    if (directMatch) {
      const rawModel = directMatch[1].toUpperCase();
      const coreModel = stripRegionSuffix(rawModel);
      if (isValidModelCode(coreModel, rawModel)) {
        return { raw_model: rawModel, core_model: coreModel, source: 'title_parens' };
      }
      continue;
    }
    const tokens = inside.match(/[A-Z0-9][A-Z0-9./-]{4,24}/gi) || [];
    for (let j = tokens.length - 1; j >= 0; j -= 1) {
      const rawModel = tokens[j].toUpperCase();
      const coreModel = stripRegionSuffix(rawModel);
      if (isValidModelCode(coreModel, rawModel)) {
        return { raw_model: rawModel, core_model: coreModel, source: 'title_parens' };
      }
    }
  }

  // 2. Trường model/sku tường minh nếu đầu vào có sẵn
  if (typeof explicitModel === 'string' && explicitModel.trim()) {
    const rawModel = explicitModel.trim().toUpperCase();
    const coreModel = stripRegionSuffix(rawModel);
    if (isValidModelCode(coreModel, rawModel)) {
      return { raw_model: rawModel, core_model: coreModel, source: 'explicit_field' };
    }
  }

  // 3. Dự phòng: token mã model viết hoa trong tiêu đề (từ phải sang trái)
  const standaloneTokens = safeTitle.match(/(?<![A-Za-z0-9])[A-Z0-9][A-Z0-9./-]{5,24}(?![A-Za-z0-9])/g) || [];
  for (let i = standaloneTokens.length - 1; i >= 0; i -= 1) {
    const rawModel = standaloneTokens[i].toUpperCase();
    const coreModel = stripRegionSuffix(rawModel);
    if (isValidModelCode(coreModel, rawModel)) {
      return { raw_model: rawModel, core_model: coreModel, source: 'title_token' };
    }
  }

  return null;
}

export function normalizeBrand(brandInput, titleFallback = '') {
  const candidates = [];
  if (typeof brandInput === 'string' && brandInput.trim()) {
    candidates.push(brandInput);
  } else if (brandInput && typeof brandInput === 'object' && typeof brandInput.name === 'string') {
    candidates.push(brandInput.name);
  }

  for (const raw of candidates) {
    const folded = foldVietnamese(raw);
    if (GENERIC_BRANDS.has(folded)) continue;
    if (BRAND_ALIASES.has(folded)) return BRAND_ALIASES.get(folded);
    if (KNOWN_BRANDS.includes(folded)) return folded;
    for (const [alias, canonical] of BRAND_ALIASES.entries()) {
      const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`);
      if (re.test(folded)) return canonical;
    }
    for (const brand of KNOWN_BRANDS) {
      const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(brand)}(?![a-z0-9])`);
      if (re.test(folded)) return brand;
    }
    const cleanWord = folded.replace(/[^a-z0-9]/g, '');
    if (cleanWord.length >= 2) return cleanWord;
  }

  const foldedTitle = foldVietnamese(titleFallback);
  if (!foldedTitle) return null;

  for (const [alias, canonical] of BRAND_ALIASES.entries()) {
    if (alias === 'mi') continue;
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`);
    if (re.test(foldedTitle)) return canonical;
  }
  for (const brand of KNOWN_BRANDS) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(brand)}(?![a-z0-9])`);
    if (re.test(foldedTitle)) return brand;
  }

  return null;
}

function parseNumericSpec(rawStr, isThousandsUnit = false) {
  const str = String(rawStr || '').trim();
  if (!str) return null;
  if (isThousandsUnit) {
    const num = Number(str.replace(/[.,]/g, ''));
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  const num = Number(str.replace(',', '.'));
  return Number.isFinite(num) && num > 0 ? num : null;
}

function uniqueSortedNumbers(values) {
  return [...new Set(values)].sort((a, b) => a - b);
}

export function extractCapacitySpecs(text) {
  const folded = foldVietnamese(text);
  const specs = {
    liters: [],
    kg: [],
    inch: [],
    btu: [],
    hp: [],
    storage_gb: [],
    mm: [],
    mah: [],
  };
  if (!folded) return specs;

  for (const m of folded.matchAll(/(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(?:lit|l)(?![a-z0-9])/g)) {
    const val = parseNumericSpec(m[1], false);
    if (val != null) specs.liters.push(val);
  }
  for (const m of folded.matchAll(/(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(?:kg|ky)(?![a-z0-9])/g)) {
    const val = parseNumericSpec(m[1], false);
    if (val != null) specs.kg.push(val);
  }
  for (const m of folded.matchAll(/(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(?:inches|inch|")(?![a-z0-9])/g)) {
    const val = parseNumericSpec(m[1], false);
    if (val != null) specs.inch.push(val);
  }
  for (const m of folded.matchAll(/(?<![a-z0-9])(\d{1,2}[.,]\d{3}|\d{4,5})\s*btu(?![a-z0-9])/g)) {
    const val = parseNumericSpec(m[1], true);
    if (val != null) specs.btu.push(val);
  }
  for (const m of folded.matchAll(/(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(?:hp|ngua)(?![a-z0-9])/g)) {
    const val = parseNumericSpec(m[1], false);
    if (val != null) specs.hp.push(val);
  }
  for (const m of folded.matchAll(/(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(gb|tb)(?![a-z0-9])/g)) {
    const rawVal = parseNumericSpec(m[1], false);
    if (rawVal == null) continue;
    const gbVal = m[2] === 'tb' ? rawVal * 1024 : rawVal;
    if (gbVal >= 32) specs.storage_gb.push(gbVal);
  }
  for (const m of folded.matchAll(/(?<![a-z0-9])(38|40|41|42|44|45|46|47|49)\s*mm(?![a-z0-9])/g)) {
    const val = parseNumericSpec(m[1], false);
    if (val != null) specs.mm.push(val);
  }
  for (const m of folded.matchAll(/(?<![a-z0-9])(\d{4,5})\s*mah(?![a-z0-9])/g)) {
    const val = parseNumericSpec(m[1], false);
    if (val != null) specs.mah.push(val);
  }

  return {
    liters: uniqueSortedNumbers(specs.liters),
    kg: uniqueSortedNumbers(specs.kg),
    inch: uniqueSortedNumbers(specs.inch),
    btu: uniqueSortedNumbers(specs.btu),
    hp: uniqueSortedNumbers(specs.hp),
    storage_gb: uniqueSortedNumbers(specs.storage_gb),
    mm: uniqueSortedNumbers(specs.mm),
    mah: uniqueSortedNumbers(specs.mah),
  };
}

export function specsCompatible(cpsSpecs, candidateSpecs) {
  if (!cpsSpecs || !candidateSpecs) return { ok: true, mismatchUnit: null };
  // Cấm ghép khi 1 bên ghi dung lượng bộ nhớ (GB/TB) còn bên kia khác hoặc thiếu
  const strictStorageA = Array.isArray(cpsSpecs.storage_gb) ? cpsSpecs.storage_gb : [];
  const strictStorageB = Array.isArray(candidateSpecs.storage_gb) ? candidateSpecs.storage_gb : [];
  if (strictStorageA.length > 0 || strictStorageB.length > 0) {
    if (strictStorageA.length !== strictStorageB.length) return { ok: false, mismatchUnit: 'storage_gb' };
    for (let i = 0; i < strictStorageA.length; i += 1) {
      if (Math.abs(strictStorageA[i] - strictStorageB[i]) > 1e-6) {
        return { ok: false, mismatchUnit: 'storage_gb' };
      }
    }
  }
  for (const unit of ['liters', 'kg', 'inch', 'btu', 'hp', 'mm', 'mah']) {
    const a = Array.isArray(cpsSpecs[unit]) ? cpsSpecs[unit] : [];
    const b = Array.isArray(candidateSpecs[unit]) ? candidateSpecs[unit] : [];
    if (a.length === 0 || b.length === 0) continue;
    if (a.length !== b.length) return { ok: false, mismatchUnit: unit };
    for (let i = 0; i < a.length; i += 1) {
      if (Math.abs(a[i] - b[i]) > 1e-6) {
        return { ok: false, mismatchUnit: unit };
      }
    }
  }
  return { ok: true, mismatchUnit: null };
}

export function matchesCoreModelBoundary(text, coreModel) {
  if (!text || !coreModel) return false;
  const normalizedCore = String(coreModel).trim().toUpperCase();
  if (!normalizedCore) return false;
  const escaped = escapeRegExp(normalizedCore);
  const regex = new RegExp(
    `(?<![A-Z0-9])(?<![A-Z0-9]-)${escaped}(?:(?:\\/SV|\\.PS|-VN|\\/VN|-SV|\\.VN)(?![A-Z0-9])|(?![A-Z0-9])(?![-/][A-Z0-9]))`,
    'i'
  );
  return regex.test(String(text));
}

export function detectAccessoryKeyword(text) {
  const folded = foldVietnamese(text);
  if (!folded) return null;
  for (const kw of ACCESSORY_KEYWORDS) {
    const regex = new RegExp(`(?<![a-z0-9])${escapeRegExp(kw)}(?![a-z0-9])`);
    if (regex.test(folded)) return kw;
  }
  return null;
}

export function detectUsedKeyword(text) {
  const folded = foldVietnamese(text);
  if (!folded) return null;
  for (const kw of USED_KEYWORDS) {
    const regex = new RegExp(`(?<![a-z0-9])${escapeRegExp(kw)}(?![a-z0-9])`);
    if (regex.test(folded)) return kw;
  }
  return null;
}

export function wrapApprovedAccessTradeDeeplink(productUrl, platform, publisherId = DEFAULT_PUBLISHER_ID) {
  const campaignId = APPROVED_AT_CAMPAIGNS[platform];
  if (!campaignId) return null;
  if (!isValidPlatformHttpsUrl(productUrl, platform)) return null;
  const cleanUrl = String(productUrl).trim();
  if (/[\x00-\x1f\x7f\s#]/.test(cleanUrl) || cleanUrl.length > 3500) return null;
  let parsed;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  return `https://go.isclix.com/deep_link/${publisherId}/${campaignId}?url=${encodeURIComponent(cleanUrl)}`;
}

export function buildHoangHaAffLink(productUrl, publisherId = DEFAULT_PUBLISHER_ID, campaignId = HOANGHAMOBILE_CAMPAIGN_ID) {
  if (campaignId !== HOANGHAMOBILE_CAMPAIGN_ID) {
    if (!isValidPlatformHttpsUrl(productUrl, 'hoanghamobile')) return null;
    const cleanUrl = String(productUrl).trim();
    if (/[\x00-\x1f\x7f\s#]/.test(cleanUrl) || cleanUrl.length > 3500) return null;
    return `https://go.isclix.com/deep_link/${publisherId}/${campaignId}?url=${encodeURIComponent(cleanUrl)}`;
  }
  return wrapApprovedAccessTradeDeeplink(productUrl, 'hoanghamobile', publisherId);
}

export function buildSnapshotGoPathFromAffLink(affLink) {
  if (typeof affLink !== 'string' || !affLink.startsWith('https://go.isclix.com/deep_link/')) return null;
  const hash = crypto.createHash('sha256').update(affLink).digest('hex').slice(0, 24);
  return `/go/snapshot-${hash}`;
}

export function isInStock(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.in_stock === false || item.inStock === false) return false;
  if (item.available === false || item.is_available === false || item.isAvailable === false) return false;
  if (item.sold_out === true || item.soldOut === true || item.out_of_stock === true || item.outOfStock === true) {
    return false;
  }

  const invStatus = foldVietnamese(item.inventory_status ?? item.inventoryStatus ?? '');
  if (invStatus && invStatus !== 'available' && invStatus !== 'in_stock' && invStatus !== 'active') {
    return false;
  }

  const status = foldVietnamese(item.status ?? '');
  if (
    status &&
    ['out_of_stock', 'out of stock', 'het_hang', 'het hang', 'sold_out', 'sold out', 'inactive', 'deleted', 'unavailable', 'off_shelf', 'discontinued'].includes(
      status
    )
  ) {
    return false;
  }

  const qtyCandidates = [
    item.stock_qty,
    item.stockQty,
    item.stock,
    item.quantity,
    item.stock_item?.qty,
    item.stock_item?.max_sale_qty,
  ];
  for (const qty of qtyCandidates) {
    if (typeof qty === 'number' && Number.isFinite(qty) && qty <= 0) {
      return false;
    }
  }

  return true;
}

export function isValidPlatformHttpsUrl(urlStr, platform) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  const expectedDomain = PLATFORM_DOMAINS[platform];
  if (!expectedDomain) return false;
  let parsed;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return host === expectedDomain || host.endsWith(`.${expectedDomain}`);
}

export function buildGoPath(platform, sku, sourceUrl, existingGoPath = null) {
  if (typeof existingGoPath === 'string') {
    const trimmed = existingGoPath.trim();
    if (/^\/go\/[a-z0-9_-]+(?:\/[a-z0-9._-]+)?$/i.test(trimmed) && !trimmed.includes('..')) {
      return trimmed;
    }
  }
  const safePlatform = String(platform || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  if (!safePlatform) return null;

  let rawId = sku != null ? String(sku).trim() : '';
  if (!rawId && typeof sourceUrl === 'string') {
    const pMatch = sourceUrl.match(/-p(\d+)\.html/i) || sourceUrl.match(/-i(\d+)(?:-s\d+)?\.html/i);
    if (pMatch) rawId = pMatch[1];
  }
  const safeId = rawId
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  if (!safeId) return null;
  return `/go/${safePlatform}/${safeId}`;
}

export function evaluateCandidateAgainstGates(cpsItem, candidate, platform, options = {}) {
  const { nowIso = new Date().toISOString() } = options;
  if (!cpsItem || !candidate || typeof candidate !== 'object') {
    return { matched: false, reason: 'invalid_candidate' };
  }

  const candTitle = String(candidate.title ?? candidate.name ?? candidate.productName ?? '').trim();
  const candSku = String(candidate.sku ?? candidate.product_id ?? candidate.itemId ?? candidate.id ?? '').trim();
  const candModel = String(candidate.model ?? candidate.model_code ?? '').trim();
  const candCategory = String(candidate.category ?? candidate.category_name ?? '').trim();

  // Chốt 1a: khớp ranh giới core_model
  const modelMatched =
    matchesCoreModelBoundary(candTitle, cpsItem.core_model) ||
    matchesCoreModelBoundary(candSku, cpsItem.core_model) ||
    matchesCoreModelBoundary(candModel, cpsItem.core_model);

  if (!modelMatched) {
    return { matched: false, reason: 'model_mismatch' };
  }

  // Chốt 1b: khớp 100% dung tích/kích cỡ nếu cả hai bên đều ghi
  const cpsSpecs = cpsItem.specs || extractCapacitySpecs(cpsItem.title);
  const candSpecs = extractCapacitySpecs(candTitle);
  const specCheck = specsCompatible(cpsSpecs, candSpecs);
  if (!specCheck.ok) {
    return { matched: false, reason: 'spec_mismatch', detail: specCheck.mismatchUnit };
  }

  // Chốt 2: khớp cùng hãng sau chuẩn hóa
  const cpsBrand = normalizeBrand(cpsItem.brand ?? cpsItem.raw_brand, cpsItem.title);
  const candBrand = normalizeBrand(candidate.brand ?? candidate.brandName, candTitle);
  if (!cpsBrand || !candBrand || cpsBrand !== candBrand) {
    return { matched: false, reason: 'brand_mismatch', detail: `${cpsBrand || 'none'}!=${candBrand || 'none'}` };
  }

  // Chốt 3: chặn cứng phụ kiện / linh kiện / đặt cọc và hàng cũ / đã kích hoạt
  const blockedInTitle = detectAccessoryKeyword(candTitle);
  const blockedInCat = detectAccessoryKeyword(candCategory);
  if (blockedInTitle || blockedInCat) {
    return { matched: false, reason: 'accessory_blocked', detail: blockedInTitle || blockedInCat };
  }
  const usedInCps = detectUsedKeyword(cpsItem.title);
  const usedInCand = detectUsedKeyword(candTitle);
  if (usedInCps || usedInCand) {
    return { matched: false, reason: 'used_item_blocked', detail: usedInCand || usedInCps };
  }

  // Chốt 4a: còn hàng
  if (!isInStock(candidate)) {
    return { matched: false, reason: 'out_of_stock' };
  }

  // Chốt 4b: khóa biên độ giá 0.55 <= p_other / p_cps <= 1.65
  const cpsPrice = parsePriceVnd(cpsItem.price_vnd);
  const candPrice = parsePriceVnd(
    candidate.price_vnd ?? candidate.discount_price ?? candidate.sale_price ?? candidate.salePrice ?? candidate.discount ?? candidate.price
  );
  if (!cpsPrice || !candPrice) {
    return { matched: false, reason: 'invalid_price' };
  }
  const ratio = candPrice / cpsPrice;
  if (ratio < MIN_PRICE_RATIO) {
    return { matched: false, reason: 'price_ratio_low', detail: ratio.toFixed(3) };
  }
  if (ratio > MAX_PRICE_RATIO) {
    return { matched: false, reason: 'price_ratio_high', detail: ratio.toFixed(3) };
  }
  // Soát chặt cặp Hoàng Hà Mobile: loại cặp lệch giá > 40% (nghi khác đời/biến thể hoặc giá cũ)
  if (platform === 'hoanghamobile') {
    const spread = Math.max(candPrice, cpsPrice) / Math.min(candPrice, cpsPrice);
    if (spread > MAX_HOANGHA_PRICE_SPREAD) {
      return { matched: false, reason: 'price_spread_over_40pct', detail: spread.toFixed(3) };
    }
  }

  // Chốt 4c: link đích HTTPS hợp lệ đúng domain sàn
  const sourceUrl = String(
    candidate.source_url ?? candidate.url ?? candidate.product_url ?? candidate.productUrl ?? candidate.short_url ?? ''
  ).trim();
  if (!isValidPlatformHttpsUrl(sourceUrl, platform)) {
    return { matched: false, reason: 'invalid_url' };
  }

  // Chốt 4d: đường dẫn /go/ hợp lệ (với Hoàng Hà Mobile: bắt buộc bọc deeplink AccessTrade đã duyệt + /go/snapshot-<24hex>)
  let affLink = null;
  let goPath = null;
  if (platform === 'hoanghamobile') {
    affLink = wrapApprovedAccessTradeDeeplink(sourceUrl, 'hoanghamobile');
    goPath = affLink ? buildSnapshotGoPathFromAffLink(affLink) : null;
  } else {
    affLink = wrapApprovedAccessTradeDeeplink(sourceUrl, platform);
    goPath = buildGoPath(platform, candSku || cpsItem.core_model, sourceUrl, candidate.go_path ?? candidate.goPath);
  }
  if (!goPath) {
    return { matched: false, reason: 'invalid_go_path' };
  }

  const observedAt =
    typeof candidate.observed_at === 'string' && candidate.observed_at.trim()
      ? candidate.observed_at.trim()
      : nowIso;

  return {
    matched: true,
    reason: null,
    entry: {
      platform,
      sku: candSku || cpsItem.core_model,
      title: candTitle,
      price_vnd: candPrice,
      source_url: sourceUrl,
      ...(affLink ? { affiliate_url: affLink, aff_link: affLink } : {}),
      go_path: goPath,
      observed_at: observedAt,
      matched_model: cpsItem.core_model,
    },
  };
}

function extractDirectUrlFromAffiliate(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return '';
  try {
    const parsed = new URL(urlStr.trim());
    const nested = parsed.searchParams.get('url') || parsed.searchParams.get('redirect') || '';
    if (nested && /^https?:\/\//i.test(nested)) return nested.trim();
  } catch {
    return '';
  }
  return '';
}

function extractRawItemsArray(rawInput) {
  if (!rawInput) return [];
  if (Array.isArray(rawInput)) return rawInput;
  if (typeof rawInput !== 'object') return [];

  const directKeys = ['deals', 'items', 'products', 'offers', 'cards', 'listings', 'data'];
  for (const key of directKeys) {
    if (Array.isArray(rawInput[key])) return rawInput[key];
  }
  if (rawInput.platforms && Array.isArray(rawInput.platforms.cellphones)) {
    return rawInput.platforms.cellphones;
  }
  if (rawInput.by_platform && Array.isArray(rawInput.by_platform.cellphones)) {
    return rawInput.by_platform.cellphones;
  }

  // Hỗ trợ cấu trúc site-snapshot-bundle.json (liveDealsMulti + snapshot.listingOffers + snapshot.shelves[].items)
  const mergedById = new Map();
  const anonymous = [];
  const ingest = (arr, isTopShelf = false) => {
    if (!Array.isArray(arr)) return;
    for (const row of arr) {
      if (!row || typeof row !== 'object') continue;
      const id = row.id != null ? String(row.id).trim() : '';
      const enriched = isTopShelf ? { ...row, on_top_shelf: true } : { ...row };
      if (!id) {
        anonymous.push(enriched);
        continue;
      }
      const prev = mergedById.get(id);
      if (!prev) {
        mergedById.set(id, enriched);
      } else {
        mergedById.set(id, {
          ...prev,
          ...enriched,
          title: enriched.title || prev.title || enriched.name || prev.name,
          goPath: enriched.goPath || enriched.go_path || enriched.source?.goPath || prev.goPath || prev.go_path || prev.source?.goPath,
          affiliateUrl: enriched.affiliateUrl || prev.affiliateUrl,
          source_url: enriched.source_url || prev.source_url,
          priceVnd: enriched.priceVnd ?? prev.priceVnd,
          on_top_shelf: Boolean(prev.on_top_shelf || enriched.on_top_shelf),
          rank: enriched.rank ?? prev.rank,
        });
      }
    }
  };

  if (Array.isArray(rawInput.liveDealsMulti)) {
    ingest(rawInput.liveDealsMulti, false);
  }
  if (rawInput.catalog && Array.isArray(rawInput.catalog.records)) {
    ingest(
      rawInput.catalog.records.map((r) => {
        if (!r || typeof r !== 'object') return r;
        const rawId = r.id != null ? String(r.id).trim() : '';
        const plat = String(r.platform || '').trim().toLowerCase();
        const prefixedId = rawId && plat && !rawId.startsWith(`${plat}:`) ? `${plat}:${rawId}` : rawId;
        return { ...r, id: prefixedId || rawId };
      }),
      false
    );
  }
  if (rawInput.snapshot && typeof rawInput.snapshot === 'object') {
    if (Array.isArray(rawInput.snapshot.listingOffers)) {
      ingest(rawInput.snapshot.listingOffers, false);
    }
    if (Array.isArray(rawInput.snapshot.shelves)) {
      rawInput.snapshot.shelves.forEach((shelf, idx) => {
        if (shelf && Array.isArray(shelf.items)) {
          ingest(shelf.items, idx === 0);
        }
      });
    }
  }

  if (mergedById.size > 0 || anonymous.length > 0) {
    return [...mergedById.values(), ...anonymous];
  }
  return [];
}

function isCellphoneSItem(item, assumeCpsWhenPlatformMissing = false) {
  if (!item || typeof item !== 'object') return false;
  const platformVal = foldVietnamese(item.platform ?? item.source?.label ?? item.source ?? item.merchant ?? item.store ?? item.site ?? item.domain ?? '');
  if (platformVal) {
    return platformVal.includes('cellphones') || platformVal === 'cps';
  }
  const url = String(item.source_url ?? item.url ?? item.product_url ?? extractDirectUrlFromAffiliate(item.affiliateUrl) ?? '');
  if (url) {
    if (isValidPlatformHttpsUrl(url, 'cellphones')) return true;
    if (/cellphones\.com\.vn/i.test(url)) return true;
    return false;
  }
  return assumeCpsWhenPlatformMissing;
}

function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function selectCpsModels(rawInput, maxModels = DEFAULT_MAX_MODELS, options = {}) {
  const { assumeCpsWhenPlatformMissing = false } = options;
  const limit = Math.max(
    0,
    Math.min(Number.isFinite(maxModels) ? Math.floor(maxModels) : DEFAULT_MAX_MODELS, MAX_MERCHANT_FEED_MODELS)
  );
  const rawList = extractRawItemsArray(rawInput);

  const parsedCandidates = [];
  rawList.forEach((item, index) => {
    if (!isCellphoneSItem(item, assumeCpsWhenPlatformMissing)) return;
    if (!isInStock(item)) return;

    const title = String(item.title ?? item.name ?? '').trim();
    const priceVnd = parsePriceVnd(
      item.price_vnd ?? item.priceVnd ?? item.sale_price ?? item.salePriceVnd ?? item.price
    );
    if (!title || !priceVnd) return;

    const modelInfo = extractModelInfo(title, item.model ?? item.model_code ?? null);
    if (!modelInfo) return;

    const brand = normalizeBrand(item.brand, title);
    if (!brand) return;
    const shelfRank = Number.isFinite(Number(item.shelf_rank ?? item.rank ?? item.position))
      ? Number(item.shelf_rank ?? item.rank ?? item.position)
      : Number.POSITIVE_INFINITY;
    const isFeatured = Boolean(item.featured || item.on_top_shelf || item.is_top_shelf);
    const verifiedAtRaw =
      item.price_verified_at ?? item.verified_at ?? item.observed_at ?? item.source?.checkedAt ?? item.updated_at;
    const verifiedAtMs = parseTimestampMs(verifiedAtRaw);

    const cpsId = String(item.cps_id ?? item.id ?? item.sku ?? `cps-${modelInfo.core_model}`).trim();
    const sourceUrl = String(
      item.source_url ??
        item.url ??
        item.product_url ??
        item.source?.url ??
        extractDirectUrlFromAffiliate(item.affiliateUrl ?? item.affiliate_url ?? item.aff_link) ??
        ''
    ).trim();
    const goPath = buildGoPath(
      'cellphones',
      item.sku ?? cpsId,
      sourceUrl,
      item.go_path ?? item.goPath ?? item.source?.goPath
    );

    parsedCandidates.push({
      cps_id: cpsId,
      sku: String(item.sku ?? cpsId),
      title,
      brand,
      raw_brand: item.brand ?? null,
      raw_model: modelInfo.raw_model,
      core_model: modelInfo.core_model,
      price_vnd: priceVnd,
      source_url: isValidPlatformHttpsUrl(sourceUrl, 'cellphones') ? sourceUrl : null,
      go_path: goPath,
      observed_at: typeof verifiedAtRaw === 'string' ? verifiedAtRaw : null,
      specs: extractCapacitySpecs(title),
      _sort: {
        isFeatured: isFeatured ? 0 : 1,
        shelfRank,
        verifiedAtMs,
        index,
      },
    });
  });

  parsedCandidates.sort((a, b) => {
    if (a._sort.isFeatured !== b._sort.isFeatured) return a._sort.isFeatured - b._sort.isFeatured;
    if (a._sort.shelfRank !== b._sort.shelfRank) return a._sort.shelfRank - b._sort.shelfRank;
    if (a._sort.verifiedAtMs !== b._sort.verifiedAtMs) return b._sort.verifiedAtMs - a._sort.verifiedAtMs;
    return a._sort.index - b._sort.index;
  });

  const seenCoreModels = new Set();
  const selected = [];
  for (const item of parsedCandidates) {
    if (seenCoreModels.has(item.core_model)) continue;
    seenCoreModels.add(item.core_model);
    const { _sort, ...clean } = item;
    selected.push(clean);
    if (selected.length >= limit) break;
  }

  return selected;
}

export function loadLazadaLocalOffers(inboxDir) {
  if (!inboxDir || typeof inboxDir !== 'string') return [];
  if (!fs.existsSync(inboxDir)) return [];

  let entries;
  try {
    entries = fs.readdirSync(inboxDir);
  } catch {
    return [];
  }

  const files = entries
    .filter((name) => /^lazada-portal-offers.*\.json$/i.test(name))
    .sort();

  const offers = [];
  for (const fileName of files) {
    const fullPath = path.join(inboxDir, fileName);
    try {
      const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const list = extractRawItemsArray(parsed);
      for (const offer of list) {
        if (offer && typeof offer === 'object') offers.push(offer);
      }
    } catch {
      // Bỏ qua tệp JSON lỗi định dạng để không chặn toàn bộ vòng quét cục bộ
    }
  }
  return offers;
}

export function isOutputFresh(existingData, nowMs = Date.now(), ttlHours = DEFAULT_TTL_HOURS) {
  if (!existingData || typeof existingData !== 'object') return false;
  if (!Array.isArray(existingData.items)) return false;

  const ttlMs = Math.max(1, Number(ttlHours) || DEFAULT_TTL_HOURS) * 60 * 60 * 1000;
  const expiresAtMs = parseTimestampMs(existingData.expires_at);
  if (expiresAtMs > 0) {
    return nowMs < expiresAtMs;
  }
  const generatedAtMs = parseTimestampMs(existingData.generated_at);
  if (generatedAtMs > 0) {
    return nowMs - generatedAtMs <= ttlMs;
  }
  return false;
}

function readJsonFileSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function extractTikiProductId(candidate) {
  if (!candidate || typeof candidate !== 'object') return null;
  const direct = candidate.product_id ?? candidate.id ?? candidate.master_id;
  if (direct != null && /^\d{4,}$/.test(String(direct).trim())) {
    return String(direct).trim();
  }
  const url = String(candidate.source_url ?? candidate.url ?? candidate.product_url ?? '');
  const match = url.match(/-p(\d+)\.html/i);
  return match ? match[1] : null;
}

function normalizeAtCandidate(item, platform) {
  if (!item || typeof item !== 'object') return null;
  return {
    sku: String(item.sku ?? item.product_id ?? item.id ?? '').trim(),
    product_id: item.product_id ?? item.id ?? null,
    title: String(item.name ?? item.title ?? '').trim(),
    brand: item.brand ?? item.brand_name ?? null,
    category: item.category_name ?? item.category ?? '',
    price_vnd: parsePriceVnd(item.discount_price ?? item.sale_price ?? item.price_vnd ?? item.price),
    source_url: String(item.url ?? item.product_url ?? item.landing_url ?? item.source_url ?? '').trim(),
    go_path: item.go_path ?? null,
    in_stock: item.in_stock,
    available: item.available,
    status: item.status,
    stock_qty: item.stock_qty ?? item.quantity,
    observed_at: item.updated_at ?? item.observed_at ?? null,
    platform,
  };
}

function mergeTikiPdpResponse(baseCandidate, pdpPayload, nowIso) {
  if (!pdpPayload || typeof pdpPayload !== 'object') return null;
  const rawUrlPath = typeof pdpPayload.url_path === 'string' ? pdpPayload.url_path.replace(/^\/+/, '') : '';
  const pdpUrl =
    (typeof pdpPayload.short_url === 'string' && pdpPayload.short_url.trim()) ||
    (rawUrlPath ? `https://tiki.vn/${rawUrlPath}` : '') ||
    baseCandidate.source_url;

  return {
    ...baseCandidate,
    sku: String(pdpPayload.sku ?? pdpPayload.id ?? baseCandidate.sku ?? '').trim(),
    product_id: pdpPayload.id ?? baseCandidate.product_id,
    title: String(pdpPayload.name ?? baseCandidate.title ?? '').trim(),
    brand: pdpPayload.brand?.name ?? pdpPayload.brand ?? baseCandidate.brand,
    price_vnd: parsePriceVnd(pdpPayload.price),
    inventory_status: pdpPayload.inventory_status,
    stock_item: pdpPayload.stock_item,
    source_url: pdpUrl,
    observed_at: nowIso,
  };
}

function containsSentinelBlock(bodyText, headers) {
  if (typeof bodyText === 'string' && /sentinelblock/i.test(bodyText)) {
    return true;
  }
  if (headers && typeof headers.get === 'function') {
    const loc = headers.get('location') || '';
    const sentinel = headers.get('x-sentinel') || headers.get('x-sentinel-block') || '';
    if (/sentinelblock/i.test(loc) || /sentinelblock/i.test(sentinel)) {
      return true;
    }
  }
  return false;
}

function incrementReason(rejectedReasons, reason) {
  const key = reason || 'unknown';
  rejectedReasons[key] = (rejectedReasons[key] || 0) + 1;
}

function summarizeStoppedEarly(byBranch) {
  const active = Object.values(byBranch).filter(Boolean);
  if (active.length === 0) return null;
  const unique = [...new Set(active)];
  return unique.length === 1 ? unique[0] : unique.join('+');
}

function createBranchState() {
  return {
    consecutiveThrottle: 0,
    throttleStatuses: [],
    stoppedReason: null,
  };
}

function recordBranchResponse(branchState, status, isSentinel) {
  if (isSentinel) {
    branchState.stoppedReason = 'sentinel_block';
    return;
  }
  if (status === 429 || status === 403) {
    branchState.consecutiveThrottle += 1;
    branchState.throttleStatuses.push(status);
    if (branchState.consecutiveThrottle >= MAX_CONSECUTIVE_THROTTLE) {
      branchState.stoppedReason = branchState.throttleStatuses.includes(429) ? '429' : '403';
    }
    return;
  }
  branchState.consecutiveThrottle = 0;
  branchState.throttleStatuses = [];
}

function discoverDefaultInputPath(cwd) {
  const candidates = [
    path.join(cwd, 'state', 'out', 'site-snapshot-bundle.json'),
    path.join(cwd, 'data', 'site-snapshot-bundle.json'),
    path.join(cwd, 'site-snapshot-bundle.json'),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) return filePath;
  }
  return candidates[0];
}

function readTokenFromEnvFile(envFilePath) {
  if (!envFilePath || typeof envFilePath !== 'string' || !fs.existsSync(envFilePath)) return '';
  try {
    const text = fs.readFileSync(envFilePath, 'utf8');
    const line = text.split(/\r?\n/).find((row) => row.startsWith('ACCESSTRADE_API_TOKEN='));
    return line ? line.slice('ACCESSTRADE_API_TOKEN='.length).trim() : '';
  } catch {
    return '';
  }
}

export async function runCrossMarketLookup(options = {}) {
  const cwd = options.cwd || process.cwd();
  const dryRun = Boolean(options.dryRun);
  const maxModels = Math.min(
    Math.max(0, Number.isFinite(Number(options.maxModels)) ? Math.floor(Number(options.maxModels)) : DEFAULT_MAX_MODELS),
    DEFAULT_MAX_MODELS
  );
  const budgetAtTiki = Math.min(
    Math.max(0, Number.isFinite(Number(options.budgetAtTiki)) ? Math.floor(Number(options.budgetAtTiki)) : DEFAULT_BUDGET_AT_TIKI),
    DEFAULT_BUDGET_AT_TIKI
  );
  const budgetTikiPdp = Math.min(
    Math.max(0, Number.isFinite(Number(options.budgetTikiPdp)) ? Math.floor(Number(options.budgetTikiPdp)) : DEFAULT_BUDGET_TIKI_PDP),
    DEFAULT_BUDGET_TIKI_PDP
  );
  const budgetTiki = Math.min(
    Math.max(0, Number.isFinite(Number(options.budgetTiki)) ? Math.floor(Number(options.budgetTiki)) : DEFAULT_BUDGET_TIKI),
    budgetAtTiki + budgetTikiPdp
  );
  const budgetLazada = Math.min(
    Math.max(0, Number.isFinite(Number(options.budgetLazada)) ? Math.floor(Number(options.budgetLazada)) : DEFAULT_BUDGET_AT_LAZADA),
    DEFAULT_BUDGET_AT_LAZADA
  );
  const budgetTotal = Math.min(
    Math.max(0, Number.isFinite(Number(options.budgetTotal)) ? Math.floor(Number(options.budgetTotal)) : DEFAULT_BUDGET_TOTAL),
    DEFAULT_BUDGET_TOTAL
  );
  const minDelayMs = Math.max(
    DEFAULT_MIN_DELAY_MS,
    Number.isFinite(Number(options.minDelayMs)) ? Number(options.minDelayMs) : DEFAULT_MIN_DELAY_MS
  );
  const timeoutMs = Math.max(
    500,
    Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS
  );
  const ttlHours = Math.max(1, Number.isFinite(Number(options.ttlHours)) ? Number(options.ttlHours) : DEFAULT_TTL_HOURS);

  const inputPath = options.inputPath || discoverDefaultInputPath(cwd);
  const catalogInputPath =
    options.catalogInputPath || path.join(cwd, 'state', 'cloud', 'snapshot-input.json');
  const outputPath = options.outputPath || path.join(cwd, 'state', 'out', 'cross-market-lookup.json');
  const lazadaInboxDir = options.lazadaInboxDir || path.join(cwd, 'state', 'inbox', 'lazada-affiliate');
  const envFilePath = options.envFile || process.env.ACCESSTRADE_ENV_FILE || '';
  const accessTradeToken =
    options.accessTradeToken !== undefined
      ? options.accessTradeToken
      : readTokenFromEnvFile(envFilePath) || process.env.ACCESSTRADE_API_TOKEN || '';

  const enableHoangHa =
    options.enableHoangHa !== undefined
      ? Boolean(options.enableHoangHa)
      : options.hoanghaCandidates !== undefined || Boolean(options.hoanghaFile) || options.cpsItems === undefined;
  const budgetHoangHaPages = Math.min(
    Math.max(
      0,
      Number.isFinite(Number(options.budgetHoangHaPages))
        ? Math.floor(Number(options.budgetHoangHaPages))
        : DEFAULT_BUDGET_HOANGHA_PAGES
    ),
    DEFAULT_BUDGET_HOANGHA_PAGES
  );

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const nowImpl = options.nowImpl || (() => Date.now());
  const sleepImpl = options.sleepImpl || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  const rawCpsSource = options.cpsItems !== undefined ? options.cpsItems : readJsonFileSafe(inputPath);
  const models = selectCpsModels(rawCpsSource, maxModels, {
    assumeCpsWhenPlatformMissing: options.cpsItems !== undefined,
  });

  // Với datafeed theo merchant (Hoàng Hà Mobile), gom toàn bộ model CellphoneS từ cả bundle và snapshot-input (746 món) không tốn thêm req mạng.
  let merchantMatchModels = models;
  if (enableHoangHa && options.cpsItems === undefined) {
    const mergedRaw = [];
    const bundleItems = extractRawItemsArray(rawCpsSource);
    const catalogRaw = readJsonFileSafe(catalogInputPath);
    const catalogItems = extractRawItemsArray(catalogRaw);
    mergedRaw.push(...bundleItems, ...catalogItems);
    if (mergedRaw.length > 0) {
      merchantMatchModels = selectCpsModels(mergedRaw, MAX_MERCHANT_FEED_MODELS, {
        assumeCpsWhenPlatformMissing: false,
      });
    }
  }

  const localLazadaOffers =
    options.lazadaLocalOffers !== undefined
      ? extractRawItemsArray(options.lazadaLocalOffers)
      : loadLazadaLocalOffers(lazadaInboxDir);

  const requestsUsed = {
    at_hoanghamobile: 0,
    at_tiki: 0,
    tiki_pdp: 0,
    at_lazada: 0,
    total: 0,
  };
  const rejectedReasons = {};
  const branches = {
    hoanghamobile: createBranchState(),
    tiki: createBranchState(),
    lazada: createBranchState(),
  };

  let networkErrors = 0;
  let lastRequestAtMs = null;

  async function paceBeforeRequest() {
    if (lastRequestAtMs !== null) {
      const elapsed = nowImpl() - lastRequestAtMs;
      if (elapsed < minDelayMs) {
        await sleepImpl(minDelayMs - elapsed);
      }
    }
    lastRequestAtMs = nowImpl();
  }

  async function fetchJsonGuarded(url, headers, branchKey, counterKey) {
    if (branches[branchKey].stoppedReason) {
      return { ok: false, skipped: true, reason: branches[branchKey].stoppedReason };
    }
    if (requestsUsed.total >= budgetTotal) {
      return { ok: false, skipped: true, reason: 'budget_total' };
    }

    await paceBeforeRequest();
    requestsUsed[counterKey] += 1;
    requestsUsed.total += 1;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      const text = typeof res?.text === 'function' ? await res.text() : '';
      const sentinel = containsSentinelBlock(text, res?.headers);
      const status = Number(res?.status || 0);
      recordBranchResponse(branches[branchKey], status, sentinel);

      if (sentinel) {
        networkErrors += 1;
        return { ok: false, status, sentinel: true, data: null };
      }
      if (status < 200 || status >= 300) {
        if (status === 429 || status === 403 || status >= 500 || status === 0) {
          networkErrors += 1;
        }
        return { ok: false, status, sentinel: false, data: null };
      }

      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          networkErrors += 1;
          return { ok: false, status, sentinel: false, parseError: true, data: null };
        }
      }
      return { ok: true, status, sentinel: false, data };
    } catch {
      networkErrors += 1;
      return { ok: false, status: 0, networkError: true, data: null };
    } finally {
      clearTimeout(timer);
    }
  }

  const effectiveAtTikiCap = Math.min(budgetAtTiki, budgetTiki);
  const plannedAtTiki = Math.min(models.length, effectiveAtTikiCap);
  const effectiveTikiPdpCap = Math.min(budgetTikiPdp, Math.max(0, budgetTiki - plannedAtTiki));

  const matchedByCpsId = new Map();

  function registerExternalMatch(cpsItem, entry, nowIso) {
    let record = matchedByCpsId.get(cpsItem.cps_id);
    if (!record) {
      const cpsAff = wrapApprovedAccessTradeDeeplink(cpsItem.source_url, 'cellphones');
      const cpsSnapshotGo =
        typeof cpsItem.go_path === 'string' && /^\/go\/snapshot-[0-9a-f]{24}$/.test(cpsItem.go_path)
          ? cpsItem.go_path
          : (cpsAff ? buildSnapshotGoPathFromAffLink(cpsAff) : cpsItem.go_path);
      const cpsEntry = {
        platform: 'cellphones',
        sku: cpsItem.sku,
        title: cpsItem.title,
        price_vnd: cpsItem.price_vnd,
        source_url: cpsItem.source_url,
        ...(cpsAff ? { affiliate_url: cpsAff, aff_link: cpsAff } : {}),
        go_path: cpsSnapshotGo,
        observed_at: cpsItem.observed_at || nowIso,
        matched_model: cpsItem.core_model,
      };
      record = {
        cps_id: cpsItem.cps_id,
        brand: cpsItem.brand,
        raw_model: cpsItem.raw_model,
        core_model: cpsItem.core_model,
        price_by_platform: [cpsEntry],
        checked_at: nowIso,
        _externalByPlatform: new Map(),
      };
      matchedByCpsId.set(cpsItem.cps_id, record);
    }

    const existing = record._externalByPlatform.get(entry.platform);
    if (!existing || entry.price_vnd < existing.price_vnd) {
      record._externalByPlatform.set(entry.platform, entry);
      record.checked_at = nowIso;
    }
  }

  // Bước 1: Quét cục bộ inbox Lazada (0 req mạng)
  if (localLazadaOffers.length > 0 && models.length > 0) {
    const nowIso = new Date(nowImpl()).toISOString();
    for (const cpsItem of models) {
      for (const offer of localLazadaOffers) {
        const res = evaluateCandidateAgainstGates(cpsItem, offer, 'lazada', { nowIso });
        if (res.matched) {
          registerExternalMatch(cpsItem, res.entry, nowIso);
        } else if (res.reason && res.reason !== 'model_mismatch') {
          incrementReason(rejectedReasons, res.reason);
        }
      }
    }
  }

  // Bước 1b: Datafeed theo merchant đã duyệt — Hoàng Hà Mobile (hoanghamobile.com, campaign 5229340396064683522)
  const merchantCatalog = [];
  if (enableHoangHa && merchantMatchModels.length > 0) {
    let hhOffers = [];
    if (options.hoanghaCandidates !== undefined) {
      hhOffers = extractRawItemsArray(options.hoanghaCandidates);
    } else if (options.hoanghaFile) {
      hhOffers = extractRawItemsArray(readJsonFileSafe(options.hoanghaFile));
    } else if (accessTradeToken && typeof fetchImpl === 'function' && budgetHoangHaPages > 0) {
      const pageSize = 50;
      let totalPages = 1;
      for (let page = 1; page <= totalPages && page <= budgetHoangHaPages; page += 1) {
        if (branches.hoanghamobile.stoppedReason) break;
        if (requestsUsed.total >= budgetTotal) break;
        const hhUrl = `https://api.accesstrade.vn/v1/datafeeds?domain=hoanghamobile.com&limit=${pageSize}&page=${page}`;
        const hhRes = await fetchJsonGuarded(
          hhUrl,
          {
            Authorization: `Token ${accessTradeToken}`,
            Accept: 'application/json',
          },
          'hoanghamobile',
          'at_hoanghamobile'
        );
        if (!hhRes.ok || !hhRes.data) continue;
        const rows = extractRawItemsArray(hhRes.data);
        hhOffers.push(...rows);
        if (page === 1) {
          const total = Number(hhRes.data?.total || rows.length);
          totalPages = Math.max(1, Math.min(budgetHoangHaPages, Math.ceil(total / pageSize)));
        }
        if (rows.length < pageSize) break;
      }
    }

    if (hhOffers.length > 0) {
      const nowIso = new Date(nowImpl()).toISOString();
      // Đánh chỉ mục Hoàng Hà theo core_model để đối chiếu O(N) sạch sẽ
      const hhByCore = new Map();
      const seenCatalogSku = new Set();
      for (const rawOffer of hhOffers) {
        if (!rawOffer || typeof rawOffer !== 'object') continue;
        const rawTitle = String(rawOffer.name ?? rawOffer.title ?? '').trim();
        if (!rawTitle) continue;
        // Thu thập danh mục Hoàng Hà đã bọc deeplink AT cho so sánh cùng loại (cấm hàng cũ, cấm link trần)
        if (!detectUsedKeyword(rawTitle) && !detectAccessoryKeyword(rawTitle) && isInStock(rawOffer)) {
          const priceVnd = parsePriceVnd(rawOffer.discount ?? rawOffer.price_vnd ?? rawOffer.price);
          const sourceUrl = String(rawOffer.url ?? rawOffer.source_url ?? rawOffer.product_url ?? '').trim();
          const sku = String(rawOffer.sku ?? rawOffer.product_id ?? rawOffer.id ?? '').trim();
          const affLink = priceVnd && sourceUrl ? wrapApprovedAccessTradeDeeplink(sourceUrl, 'hoanghamobile') : null;
          const goPath = affLink ? buildSnapshotGoPathFromAffLink(affLink) : null;
          if (priceVnd && affLink && goPath && !seenCatalogSku.has(sku || sourceUrl)) {
            seenCatalogSku.add(sku || sourceUrl);
            merchantCatalog.push({
              platform: 'hoanghamobile',
              sku: sku || goPath.slice('/go/snapshot-'.length),
              title: rawTitle,
              price_vnd: priceVnd,
              source_url: sourceUrl,
              affiliate_url: affLink,
              aff_link: affLink,
              go_path: goPath,
              observed_at: nowIso,
            });
          }
        }
        const modelInfo = extractModelInfo(rawTitle, rawOffer.model ?? null);
        if (!modelInfo) continue;
        const list = hhByCore.get(modelInfo.core_model) || [];
        list.push(rawOffer);
        hhByCore.set(modelInfo.core_model, list);
      }
      for (const cpsItem of merchantMatchModels) {
        const bucket = hhByCore.get(cpsItem.core_model);
        if (!bucket || bucket.length === 0) continue;
        for (const offer of bucket) {
          const evalRes = evaluateCandidateAgainstGates(cpsItem, offer, 'hoanghamobile', { nowIso });
          if (evalRes.matched) {
            registerExternalMatch(cpsItem, evalRes.entry, nowIso);
          } else if (evalRes.reason && evalRes.reason !== 'model_mismatch') {
            incrementReason(rejectedReasons, evalRes.reason);
          }
        }
      }
    }
  }

  // Bước 2: Tra chéo Tiki (AT datafeeds <= 45 req + Tiki PDP verify <= 20 req)
  if (accessTradeToken && typeof fetchImpl === 'function') {
    let lastAtTikiFp = null;
    for (const cpsItem of models) {
      if (branches.tiki.stoppedReason) break;
      if (requestsUsed.at_tiki >= effectiveAtTikiCap) break;
      if (requestsUsed.at_tiki + requestsUsed.tiki_pdp >= budgetTiki) break;
      if (requestsUsed.total >= budgetTotal) break;

      const atUrl = `https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn&keyword=${encodeURIComponent(cpsItem.core_model)}&limit=10`;
      const atRes = await fetchJsonGuarded(
        atUrl,
        {
          Authorization: `token ${accessTradeToken}`,
          Accept: 'application/json',
        },
        'tiki',
        'at_tiki'
      );

      if (!atRes.ok || !atRes.data) continue;
      const nowIso = new Date(nowImpl()).toISOString();
      const rawCandidates = extractRawItemsArray(atRes.data);
      // Phát hiện đầu cuối bỏ qua tham số keyword (2 model khác nhau trả về cùng hệt dòng đầu tiên không khớp model nào)
      if (rawCandidates.length > 0) {
        const first = rawCandidates[0];
        const fp = `${first.sku ?? first.product_id ?? first.id ?? ''}|${String(first.name ?? first.title ?? '').slice(0, 80)}`;
        const firstMatchesCur = matchesCoreModelBoundary(String(first.name ?? first.title ?? ''), cpsItem.core_model);
        if (!firstMatchesCur && lastAtTikiFp && lastAtTikiFp === fp) {
          branches.tiki.stoppedReason = 'at_keyword_unsupported';
          break;
        }
        if (!firstMatchesCur) lastAtTikiFp = fp;
      }

      // Lọc sơ bộ theo Chốt 1 (model + dung tích), Chốt 2 (hãng), Chốt 3 (phụ kiện), và domain Tiki trước khi gọi PDP verify
      const preliminaryPassed = [];
      for (const rawCand of rawCandidates) {
        const normalized = normalizeAtCandidate(rawCand, 'tiki');
        if (!normalized) continue;
        const prelim = evaluateCandidateAgainstGates(
          cpsItem,
          {
            ...normalized,
            // Tạm giữ giá hiện có hoặc dùng giá CPS nếu AT chưa trả giá để chỉ lọc sơ bộ ở bước tiền PDP
            price_vnd: normalized.price_vnd || cpsItem.price_vnd,
            in_stock: true,
          },
          'tiki',
          { nowIso }
        );

        if (!prelim.matched) {
          // B��� qua lỗi biên độ giá nếu ta sẽ xác minh giá thật ở PDP; các chốt model/hãng/phụ kiện/URL phải đạt ngay
          if (prelim.reason !== 'price_ratio_low' && prelim.reason !== 'price_ratio_high') {
            incrementReason(rejectedReasons, prelim.reason);
            continue;
          }
        }
        preliminaryPassed.push(normalized);
      }

      // Ưu tiên ứng viên có giá gần CPS nhất trước
      preliminaryPassed.sort((a, b) => {
        const da = a.price_vnd ? Math.abs(a.price_vnd - cpsItem.price_vnd) : Number.POSITIVE_INFINITY;
        const db = b.price_vnd ? Math.abs(b.price_vnd - cpsItem.price_vnd) : Number.POSITIVE_INFINITY;
        return da - db;
      });

      let pdpAttemptsForModel = 0;
      for (const cand of preliminaryPassed) {
        if (branches.tiki.stoppedReason) break;
        const productId = extractTikiProductId(cand);
        const canCallPdp =
          Boolean(productId) &&
          pdpAttemptsForModel < 2 &&
          requestsUsed.tiki_pdp < effectiveTikiPdpCap &&
          requestsUsed.at_tiki + requestsUsed.tiki_pdp < budgetTiki &&
          requestsUsed.total < budgetTotal;

        let finalCand = cand;
        if (canCallPdp) {
          pdpAttemptsForModel += 1;
          const pdpUrl = `https://tiki.vn/api/v2/products/${encodeURIComponent(productId)}`;
          const pdpRes = await fetchJsonGuarded(
            pdpUrl,
            { Accept: 'application/json' },
            'tiki',
            'tiki_pdp'
          );
          if (!pdpRes.ok || !pdpRes.data) {
            incrementReason(rejectedReasons, 'pdp_unavailable');
            continue;
          }
          finalCand = mergeTikiPdpResponse(cand, pdpRes.data, new Date(nowImpl()).toISOString());
        }

        const evalRes = evaluateCandidateAgainstGates(cpsItem, finalCand, 'tiki', {
          nowIso: new Date(nowImpl()).toISOString(),
        });
        if (evalRes.matched) {
          registerExternalMatch(cpsItem, evalRes.entry, evalRes.entry.observed_at);
          break;
        }
        incrementReason(rejectedReasons, evalRes.reason);
      }
    }

    // Bước 3: Tra chéo AT datafeeds Lazada (<= 45 req, bỏ qua model đã khớp từ inbox cục bộ)
    let lastAtLazFp = null;
    for (const cpsItem of models) {
      if (branches.lazada.stoppedReason) break;
      if (requestsUsed.at_lazada >= budgetLazada) break;
      if (requestsUsed.total >= budgetTotal) break;

      const existingRecord = matchedByCpsId.get(cpsItem.cps_id);
      if (existingRecord && existingRecord._externalByPlatform.has('lazada')) {
        continue;
      }

      const atUrl = `https://api.accesstrade.vn/v1/datafeeds?domain=lazada.vn&keyword=${encodeURIComponent(cpsItem.core_model)}&limit=10`;
      const atRes = await fetchJsonGuarded(
        atUrl,
        {
          Authorization: `token ${accessTradeToken}`,
          Accept: 'application/json',
        },
        'lazada',
        'at_lazada'
      );

      if (!atRes.ok || !atRes.data) continue;
      const nowIso = new Date(nowImpl()).toISOString();
      const rawCandidates = extractRawItemsArray(atRes.data);
      if (rawCandidates.length > 0) {
        const first = rawCandidates[0];
        const fp = `${first.sku ?? first.product_id ?? first.id ?? ''}|${String(first.name ?? first.title ?? '').slice(0, 80)}`;
        const firstMatchesCur = matchesCoreModelBoundary(String(first.name ?? first.title ?? ''), cpsItem.core_model);
        if (!firstMatchesCur && lastAtLazFp && lastAtLazFp === fp) {
          branches.lazada.stoppedReason = 'at_keyword_unsupported';
          break;
        }
        if (!firstMatchesCur) lastAtLazFp = fp;
      }
      for (const rawCand of rawCandidates) {
        const normalized = normalizeAtCandidate(rawCand, 'lazada');
        if (!normalized) continue;
        const evalRes = evaluateCandidateAgainstGates(cpsItem, normalized, 'lazada', { nowIso });
        if (evalRes.matched) {
          registerExternalMatch(cpsItem, evalRes.entry, nowIso);
        } else {
          incrementReason(rejectedReasons, evalRes.reason);
        }
      }
    }
  }

  // Đóng gói danh sách kết quả cuối cùng (chỉ giữ bản ghi có >= 2 sàn: CellphoneS + ít nhất 1 sàn ngoài)
  const items = [];
  let matchedPairs = 0;
  for (const record of matchedByCpsId.values()) {
    const externals = [...record._externalByPlatform.values()].sort((a, b) => a.price_vnd - b.price_vnd);
    if (externals.length === 0) continue;
    matchedPairs += externals.length;
    const { _externalByPlatform, ...cleanRecord } = record;
    cleanRecord.price_by_platform = [cleanRecord.price_by_platform[0], ...externals];
    items.push(cleanRecord);
  }

  const nowMs = nowImpl();
  const generatedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttlHours * 60 * 60 * 1000).toISOString();
  const stoppedEarlyByBranch = {
    hoanghamobile: branches.hoanghamobile.stoppedReason,
    tiki: branches.tiki.stoppedReason,
    lazada: branches.lazada.stoppedReason,
  };
  const stoppedEarly = summarizeStoppedEarly(stoppedEarlyByBranch);

  const output = {
    schema_version: 1,
    generated_at: generatedAt,
    expires_at: expiresAt,
    ttl_hours: ttlHours,
    models_scanned: enableHoangHa ? Math.max(models.length, merchantMatchModels.length) : models.length,
    requests_used: requestsUsed,
    matched_pairs: matchedPairs,
    matched_models: items.length,
    rejected_reasons: rejectedReasons,
    stopped_early: stoppedEarly,
    stopped_early_by_branch: stoppedEarlyByBranch,
    network_errors: networkErrors,
    items,
    ...(merchantCatalog.length > 0 ? { merchant_catalog: merchantCatalog } : {}),
  };

  let wroteFile = false;
  let preservedExisting = false;
  let warning = null;
  let exitCode = 0;

  const existingData = readJsonFileSafe(outputPath);
  const existingFresh = isOutputFresh(existingData, nowMs, ttlHours);
  const hadRuntimeFailure = networkErrors > 0 || stoppedEarly !== null;

  if (dryRun) {
    if (matchedPairs === 0 && hadRuntimeFailure) {
      warning = 'Chạy thử nghiệm không tìm thấy cặp khớp do lỗi mạng hoặc bị giới hạn tốc độ.';
    }
  } else if (matchedPairs === 0 && existingFresh) {
    preservedExisting = true;
    warning = hadRuntimeFailure
      ? 'Giữ nguyên tệp tra chéo cũ còn trong hạn 72 giờ do lượt chạy gặp lỗi mạng hoặc dừng sớm và có 0 cặp khớp.'
      : 'Giữ nguyên tệp tra chéo cũ còn trong hạn 72 giờ do lượt chạy mới có 0 cặp khớp.';
    exitCode = 2;
  } else if (matchedPairs === 0 && hadRuntimeFailure) {
    warning = 'Lượt chạy gặp lỗi mạng hoặc dừng sớm và có 0 cặp khớp, chưa có tệp cũ còn hạn để giữ lại.';
    exitCode = 2;
  } else {
    writeJsonAtomic(outputPath, output);
    wroteFile = true;
  }

  return {
    output,
    exitCode,
    wroteFile,
    preservedExisting,
    dryRun,
    warning,
  };
}

export function parseCliArgs(argv = []) {
  const args = Array.isArray(argv) ? argv : [];
  const parsed = {};

  for (const token of args) {
    if (token === '--dry-run') {
      parsed.dryRun = true;
      continue;
    }
    const match = String(token).match(/^--([a-z0-9-]+)=(.*)$/i);
    if (!match) continue;
    const [, key, rawVal] = match;
    switch (key) {
      case 'max-models':
        parsed.maxModels = Number(rawVal);
        break;
      case 'budget-tiki':
        parsed.budgetTiki = Number(rawVal);
        break;
      case 'budget-at-tiki':
        parsed.budgetAtTiki = Number(rawVal);
        break;
      case 'budget-tiki-pdp':
        parsed.budgetTikiPdp = Number(rawVal);
        break;
      case 'budget-lazada':
        parsed.budgetLazada = Number(rawVal);
        break;
      case 'budget-total':
        parsed.budgetTotal = Number(rawVal);
        break;
      case 'min-delay-ms':
        parsed.minDelayMs = Number(rawVal);
        break;
      case 'timeout-ms':
        parsed.timeoutMs = Number(rawVal);
        break;
      case 'input':
        parsed.inputPath = rawVal;
        break;
      case 'output':
        parsed.outputPath = rawVal;
        break;
      case 'lazada-inbox-dir':
        parsed.lazadaInboxDir = rawVal;
        break;
      case 'env-file':
        parsed.envFile = rawVal;
        break;
      case 'hoangha-file':
        parsed.hoanghaFile = rawVal;
        break;
      case 'catalog-input':
        parsed.catalogInputPath = rawVal;
        break;
      case 'budget-hoangha-pages':
        parsed.budgetHoangHaPages = Number(rawVal);
        break;
      default:
        break;
    }
  }
  return parsed;
}

async function main() {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  const result = await runCrossMarketLookup(cliOptions);

  const summary = {
    dry_run: result.dryRun,
    wrote_file: result.wroteFile,
    preserved_existing: result.preservedExisting,
    models_scanned: result.output.models_scanned,
    requests_used: result.output.requests_used,
    matched_pairs: result.output.matched_pairs,
    matched_models: result.output.matched_models,
    stopped_early: result.output.stopped_early,
    warning: result.warning,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (result.warning) {
    console.error(`Cảnh báo: ${result.warning}`);
  }
  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode;
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    console.error(`Lỗi khi chạy job tra chéo sàn: ${err?.message || String(err)}`);
    process.exitCode = 1;
  });
}
