import {createHash} from 'node:crypto';
import {access, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {detectUsedCondition} from '../lib/deal-title-hygiene.mjs';
import {pickWithBookShare, pickWithCategoryShare} from '../lib/at-scan-live-pool.mjs';
import {loadDemandConfig, compileGroups, pickDemandExtra, demandGroupOf, priceOf} from '../lib/demand-groups.mjs';
import {suaDau} from '../lib/sua-dau.mjs';
const DEMAND = loadDemandConfig(), DEMAND_GROUPS = compileGroups(DEMAND.groups);

export const SCHEMA_IN = 'jayt-at-scan-v1';
export const SCHEMA_OUT = 'jayt-at-deep-deals-v1';
export const DEFAULT_CAP_PER_PLATFORM = 150;
export const DEFAULT_MIN_PCT = 30;
export const DEFAULT_MAX_PCT = 90;
export const MIN_PRICE_VND = 10_000;
export const MAX_PRICE_VND = 100_000_000;
export const DEFAULT_MAX_AGE_HOURS = 10;
export const DEFAULT_MAX_AGE_MS = DEFAULT_MAX_AGE_HOURS * 3_600_000;
export const DEFAULT_MAX_FUTURE_SKEW_MS = 5 * 60_000;
export const DEFAULT_OUT_FILE = 'state/out/at-deep-deals.json';
export const DEFAULT_GO_PREFIX = '/go/';
export const TARGET_MIN_PER_PLATFORM = 100;

const USED_TITLE_RE = /(?:^|[\s\-–(])cũ(?=$|[\s\-–),.])|đã\s+kích\s+hoạt|like\s*new|trưng\s+bày/iu;
export function isUsedCellphonesItem(platform, title, url) {
 return platform === 'cellphones' && (USED_TITLE_RE.test(String(title ?? '').normalize('NFC')) || Boolean(detectUsedCondition(url, title)));
}
export const PLATFORM_CONFIGS = Object.freeze([
 Object.freeze({
  platform: 'lazada',
  label: 'Lazada',
  merchant: 'lazada',
  domain: 'lazada.vn',
  files: Object.freeze(Array.from({length: 8}, (_, index) => `lazada.vn-${index}.json`)),
  allowedHosts: Object.freeze(['lazada.vn'])
 }),
 Object.freeze({
  platform: 'cellphones',
  label: 'CellphoneS',
  merchant: 'cellphones',
  domain: 'cellphones.com.vn',
  files: Object.freeze(['cellphones.com.vn.json']),
  allowedHosts: Object.freeze(['cellphones.com.vn'])
 }),
 Object.freeze({
  platform: 'tiki',
  label: 'Tiki',
  merchant: 'tiki',
  domain: 'tiki.vn',
  files: Object.freeze(['tiki-public.json']),
  allowedHosts: Object.freeze(['tiki.vn'])
 }),
 // 08/12: at-full-scan nay đọc đúng datafeed Shopee (price = giá đang bán, discount = % sàn khai) nên Shopee vào lại.
 Object.freeze({
  platform: 'shopee',
  label: 'Shopee',
  merchant: 'shopee',
  domain: 'shopee.vn',
  files: Object.freeze(['shopee.vn.json']),
  allowedHosts: Object.freeze(['shopee.vn'])
 }),
 // 08/12 V3 P0 Luật 15: nhận nguồn TikTok Shop deal sâu (>=30%) từ tiktok-deep-deals-cloud (state/at-scan/tiktok.com.json)
 // và xuất platform: 'tiktokshop' vào state/out/at-deep-deals.json để export-studio-bundle (e32bf774) nhận sẵn.
 Object.freeze({
  platform: 'tiktokshop',
  label: 'TikTok Shop',
  merchant: 'tiktokshop',
  domain: 'tiktok.com',
  files: Object.freeze(['tiktok.com.json']),
  allowedHosts: Object.freeze(['tiktok.com'])
 })
]);

export const SKIPPED_PLATFORMS = Object.freeze([]);

export const ALLOWED_AFFILIATE_HOSTS = Object.freeze([
 'go.isclix.com',
 'isclix.com',
 'fast.accesstrade.com.vn',
 'click.accesstrade.vn',
 'accesstrade.vn',
 'accesstrade.com.vn',
 's.lazada.vn',
 'c.lazada.vn',
 'ti.ki'
]);

const BLOCK_PREFIX = Object.freeze({shopee: 'shopee.vn', cellphones: 'cellphones.com.vn', lazada: 'lazada.vn', tiki: 'tiki.vn'});
const BLOCK_FILE_RE = /^(shopee\.vn|cellphones\.com\.vn|lazada\.vn|tiki\.vn)-b\d+\.json$/;
const EXPECTED_SCAN_FILES = Object.freeze(PLATFORM_CONFIGS.flatMap(config => config.files));
const EXCLUDED_TITLE_RE = /(?:thực phẩm chức năng|thuốc|cá cược|crypto|tiền mã hóa|cho vay)/iu;
const HELD_STATUS_RE = /^(?:HELD|FAIL|ERROR|NEEDS_DATA|NO_DATA|MISSING|SOURCE_.*(?:MISSING|NOT_STAGED))/;

const cleanText = value => typeof value === 'string'
 ? value.normalize('NFC').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim()
 : '';

function bump(counter, key, amount = 1) {
 counter[key] = (counter[key] ?? 0) + amount;
}

function hostMatches(hostname, allowedHosts) {
 const host = String(hostname || '').toLowerCase();
 return allowedHosts.some(domain => host === domain || host.endsWith('.' + domain));
}

function parseHttpsUrl(value) {
 if (typeof value !== 'string') return null;
 const trimmed = value.trim();
 if (!trimmed || /[\r\n\t\u0000-\u001F\u007F<>]/.test(trimmed)) return null;
 try {
  const url = new URL(trimmed);
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
  return url;
 } catch {
  return null;
 }
}

function parseStrictIsoMs(value) {
 if (typeof value !== 'string') return NaN;
 const trimmed = value.trim();
 if (!/(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed)) return NaN;
 return Date.parse(trimmed);
}

function parseItemUpdatedAtIso(raw, observedAtMs, observedAtIso) {
 if (raw === null || raw === undefined || raw === '') return observedAtIso;
 let ms = NaN;
 if (typeof raw === 'number' && Number.isFinite(raw)) {
  if (raw >= 1e12 && raw < 1e14) ms = Math.trunc(raw);
  else if (raw >= 1e9 && raw < 1e12) ms = Math.trunc(raw * 1000);
 } else if (typeof raw === 'string') {
  const trimmed = raw.trim();
  if (/^\d{10}$/.test(trimmed)) ms = Number(trimmed) * 1000;
  else if (/^\d{13}$/.test(trimmed)) ms = Number(trimmed);
  else if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed)) ms = Date.parse(trimmed);
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
   ms = Date.parse(trimmed.replace(' ', 'T') + '+07:00');
  }
 }
 if (!Number.isFinite(ms) || ms <= 0 || ms > observedAtMs) return observedAtIso;
 return new Date(ms).toISOString();
}

export function parsePositiveMoney(value) {
 if (value === null || value === undefined) return null;
 const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value).trim();
 if (!/^(?:\d+)(?:\.0+)?$/.test(raw)) return null;
 const num = Number(raw);
 return Number.isSafeInteger(num) && num > 0 ? num : null;
}

export function computeDeclaredDiscountPct(priceOriginal, priceVnd) {
 const orig = parsePositiveMoney(priceOriginal);
 const sale = parsePositiveMoney(priceVnd);
 if (!orig || !sale) return {ok: false, reason: 'PRICE_INVALID', pct: 0};
 if (orig < MIN_PRICE_VND || orig > MAX_PRICE_VND) return {ok: false, reason: 'PRICE_OUT_OF_RANGE', pct: 0};
 if (sale >= orig) return {ok: false, reason: 'NO_DISCOUNT', pct: 0};
 if (sale * 10 < orig) return {ok: false, reason: 'DISCOUNT_OVER_90_PCT', pct: 0};
  const pct = Math.floor(((orig - sale) / orig) * 100);
 return {ok: true, reason: null, pct, priceOriginal: orig, priceVnd: sale};
}

function normalizeProductId(value) {
 if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
 if (typeof value !== 'string') return '';
 const trimmed = value.trim();
 if (!trimmed || /[\s<>]/.test(trimmed) || trimmed.length > 128) return '';
 return trimmed;
}

function isInStock(row) {
 if (!row || typeof row !== 'object') return false;
 if (row.in_stock === false || row.in_stock === 0 || row.in_stock === '0' || row.in_stock === 'false') return false;
 if (row.out_of_stock === true || row.out_of_stock === 1 || row.out_of_stock === '1' || row.out_of_stock === 'true') return false;
 if (row.available === false || row.is_available === false) return false;
 if (row.stock !== undefined && row.stock !== null && row.stock !== '') {
  const stockNum = Number(row.stock);
  if (Number.isFinite(stockNum) && stockNum <= 0) return false;
 }
 if (typeof row.status_stock === 'string' && /^(?:0|false|out_of_stock|het_hang|unavailable)$/i.test(row.status_stock.trim())) return false;
 if (typeof row.status === 'string' && /^(?:out_of_stock|sold_out|inactive|deleted|unavailable)$/i.test(row.status.trim())) return false;
 return true;
}

function makeGoId(platform, productId) {
 if (/^[a-z0-9_-]{1,64}$/.test(productId)) return `at-${platform}-${productId}`;
 const slug = productId.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'item';
 const hash = createHash('sha256').update(`${platform}:${productId}`).digest('hex').slice(0, 10);
 return `at-${platform}-${slug}-${hash}`;
}

function resolveAffLink(row, productUrl, {deepLinkBase, allowedAffiliateHosts}) {
 const raw = typeof row?.aff_link === 'string' ? row.aff_link.trim() : '';
 if (raw) {
  const parsed = parseHttpsUrl(raw);
  if (parsed && hostMatches(parsed.hostname, allowedAffiliateHosts)) return parsed.href;
  return null;
 }
 if (deepLinkBase) {
  const base = parseHttpsUrl(deepLinkBase);
  if (!base) return null;
  base.searchParams.set('url', productUrl);
  return base.href;
 }
 return null;
}

export function normalizeScanRow(row, config, {
 observedAtIso,
 scanFile = '',
 minPct = DEFAULT_MIN_PCT,
 goPrefix = DEFAULT_GO_PREFIX,
 deepLinkBase = '',
 allowedAffiliateHosts = ALLOWED_AFFILIATE_HOSTS
} = {}) {
 const reject = reason => ({held: reason});
 if (!row || typeof row !== 'object' || Array.isArray(row)) return reject('ROW_INVALID');
 if (!config || !config.platform || !config.domain) return reject('PLATFORM_CONFIG_INVALID');
 if (row.domain && cleanText(String(row.domain)).toLowerCase() !== config.domain) return reject('DOMAIN_MISMATCH');
 if (!isInStock(row)) return reject('OUT_OF_STOCK');

 const productId = normalizeProductId(row.product_id);
 if (!productId) return reject('PRODUCT_ID_REQUIRED');

 const title = suaDau(cleanText(row.name ?? row.title)); // 12/12 M1: ten roi dau thanh
 if (!title || /[<>]/.test(title)) return reject('TITLE_INVALID');
 if (EXCLUDED_TITLE_RE.test(title)) return reject('EXCLUDED_PRODUCT');
 // 08/12: hang cu so voi gia may moi la giam gia khong that va chiem het 200 cho cua hang moi.
 if (isUsedCellphonesItem(config.platform, title, row.url ?? row.product_url)) return reject('USED_ITEM');

 const category = cleanText(row.cate ?? row.category);
 if (/[<>]/.test(category)) return reject('CATEGORY_INVALID');
 const shopName = cleanText(row.shop_name ?? row.seller_name).replace(/[<>]/g, '').trim();

  if (config.platform === 'shopee' && (row.price_evidence_kind !== 'EXPLICIT_PRICE_PAIR' || row.price_original == null)) return reject('ORIGINAL_PRICE_UNVERIFIED');
  const priceCheck = computeDeclaredDiscountPct(row.price_original ?? row.price, row.price_vnd ?? row.discount);
 if (!priceCheck.ok) return reject(priceCheck.reason);
 if (priceCheck.pct < minPct) return reject('DISCOUNT_BELOW_THRESHOLD');

 const productUrl = parseHttpsUrl(row.url ?? row.product_url);
 if (!productUrl || !hostMatches(productUrl.hostname, config.allowedHosts)) return reject('PRODUCT_URL_INVALID');

 const imageUrl = parseHttpsUrl(row.image ?? row.image_url);
 if (!imageUrl) return reject('IMAGE_REQUIRED');

 const affLink = resolveAffLink(row, productUrl.href, {deepLinkBase, allowedAffiliateHosts});
 if (!affLink) return reject('AFF_LINK_INVALID');

 const observedMs = parseStrictIsoMs(observedAtIso);
 if (!Number.isFinite(observedMs)) return reject('OBSERVED_AT_INVALID');
 const sourceUpdatedAtIso = parseItemUpdatedAtIso(row.update_time ?? row.source_updated_at, observedMs, observedAtIso);

 const id = `${config.platform}:${productId}`;
 const goId = makeGoId(config.platform, productId);
 const normalizedGoPrefix = goPrefix.endsWith('/') ? goPrefix : `${goPrefix}/`;

 return {
  record: {
   id,
   product_id: productId,
   platform: config.platform,
   merchant: config.merchant,
   domain: config.domain,
   title,
   category: category || null,
   shop_name: shopName || null,
   currency: 'VND',
   price_vnd: priceCheck.priceVnd,
   price_original: priceCheck.priceOriginal,
   sale_pct_declared: priceCheck.pct,
   price_tier: 'B',
   // 11/12 M4: món TikTok giảm so TRUNG VỊ giá JayT tự theo dõi (lib/tiktok-price-days.mjs) ghi đúng căn cứ, không gọi là "sàn khai".
   ...(row.evidence_basis === 'MEDIAN_30D_SELF_OBSERVED' && row.discount_evidence?.median_vnd ? {
    price_evidence_tier: 'TIER_A_SELF_HISTORY',
    is_historical_low: false,
    discount_label: `Thấp hơn giá thường ${priceCheck.pct}%`,
    price_note: `So giá thường ${row.discount_evidence.points} ngày JayT theo dõi (${row.discount_evidence.from} đến ${row.discount_evidence.to})`,
    price_scope: 'SELF_OBSERVED_MEDIAN_30D',
    discount_evidence: row.discount_evidence,
   } : {
    price_evidence_tier: 'TIER_B_DECLARED_ONLY',
    is_historical_low: false,
    discount_label: `Sàn khai giảm ${priceCheck.pct}%`,
    price_note: 'Giá gốc do sàn tự khai trên nguồn dữ liệu đối tác, chưa có lịch sử giá đối chiếu',
    price_scope: 'PARTNER_FEED_DECLARED_DISCOUNT',
   }),
   image: imageUrl.href,
   url: productUrl.href,
   aff_link: affLink,
   go_id: goId,
   go_link: `${normalizedGoPrefix}${goId}`,
   observed_at: observedAtIso,
   source_updated_at: sourceUpdatedAtIso,
   source: {
    provider: 'ACCESSTRADE',
    schema: SCHEMA_IN,
    scan_file: scanFile || null,
    observed_at: observedAtIso,
    source_updated_at: sourceUpdatedAtIso
   }
  }
 };
}

function compareDeals(a, b) {
 if (b.sale_pct_declared !== a.sale_pct_declared) return b.sale_pct_declared - a.sale_pct_declared;
 const savingsA = a.price_original - a.price_vnd;
 const savingsB = b.price_original - b.price_vnd;
 if (savingsB !== savingsA) return savingsB - savingsA;
 if (a.price_vnd !== b.price_vnd) return a.price_vnd - b.price_vnd;
 return a.id.localeCompare(b.id);
}

function shouldReplaceDuplicate(existing, candidate) {
 const existingMs = Date.parse(existing.observed_at);
 const candidateMs = Date.parse(candidate.observed_at);
 if (candidateMs !== existingMs) return candidateMs > existingMs;
 return compareDeals(candidate, existing) < 0;
}

function toScanEntryMap(input) {
 const map = new Map();
 if (!input) return map;
 if (Array.isArray(input)) {
  for (const entry of input) {
   if (entry && typeof entry.fileName === 'string') map.set(entry.fileName, entry);
  }
  return map;
 }
 const entries = input instanceof Map ? input.entries() : typeof input === 'object' ? Object.entries(input) : [];
 for (const [fileName, value] of entries) {
  const isWrapper = value && typeof value === 'object' && !('schema' in value) && !('items' in value) &&
   ('data' in value || 'missing' in value || 'error' in value || 'ignored' in value);
  map.set(fileName, isWrapper ? {fileName, ...value} : {fileName, data: value, missing: value == null, error: null});
 }
 return map;
}

export function collectAtDeepDeals(scanFiles, {
 now = Date.now(),
 maxAgeMs = DEFAULT_MAX_AGE_MS,
 maxFutureSkewMs = DEFAULT_MAX_FUTURE_SKEW_MS,
 capPerPlatform = DEFAULT_CAP_PER_PLATFORM,
 minPct = DEFAULT_MIN_PCT,
 goPrefix = DEFAULT_GO_PREFIX,
 deepLinkBase = '',
 allowedAffiliateHosts = ALLOWED_AFFILIATE_HOSTS,
 scanDir = null
} = {}) {
 const nowMs = typeof now === 'number' ? now : parseStrictIsoMs(now);
 if (!Number.isFinite(nowMs)) throw Error('AT_DEEP_DEALS_CLOCK_INVALID');
 if (!Number.isSafeInteger(capPerPlatform) || capPerPlatform < 1) throw Error('AT_DEEP_DEALS_CAP_INVALID');
 if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) throw Error('AT_DEEP_DEALS_MAX_AGE_INVALID');
 if (!Number.isFinite(minPct) || minPct < 1 || minPct > DEFAULT_MAX_PCT) throw Error('AT_DEEP_DEALS_MIN_PCT_INVALID');

 const generatedAtIso = new Date(nowMs).toISOString();
 const maxAgeHours = Math.round((maxAgeMs / 3_600_000) * 10) / 10;
 const entryMap = toScanEntryMap(scanFiles);
 const warnings = [];
 const dropped = {};
 const usedFiles = [];
 const staleFiles = [];
 const missingFiles = [];
 const invalidFiles = [];
 const platforms = {};
 const countByPlatform = {};
 const deep50ByPlatform = {};
 const allKept = [];
 let latestObservedMs = -Infinity;

 for (const config of PLATFORM_CONFIGS) {
  let filesUsed = 0, filesStale = 0, filesMissing = 0, filesInvalid = 0, scannedItems = 0;
  let latestPlatformMs = -Infinity;
  const byProductId = new Map();
  const platformDropped = {};

  const availableNames = [...entryMap.keys()];
  // 12/12 M1 (TĐH P0): at-full-scan nay ghi Lazada và Tiki theo khối <domain>-b<k>.json; tệp cũ lazada.vn-N.json đã quá 10 giờ nên Lazada về 0.
  const blockPrefix = BLOCK_PREFIX[config.platform] || '';
  const blockRe = blockPrefix ? new RegExp('^' + blockPrefix.replace(/\./g, '\\.') + '-b\\d+\\.json$') : null;
  const shopeeBlocks = blockRe ? availableNames.filter(name => blockRe.test(name)) : [];
  shopeeBlocks.sort((a, b) =>
   Number(a.match(/-b(\d+)\.json$/)[1]) - Number(b.match(/-b(\d+)\.json$/)[1]));
  let fileNames = config.files;
  if (shopeeBlocks.length) {
   const declaredPages = Math.max(0, ...shopeeBlocks.map(name => Number(entryMap.get(name)?.data?.total_pages) || 0));
   const expectedBlocks = declaredPages ? Math.ceil(declaredPages / 20) : Math.max(...shopeeBlocks.map(name => Number(name.match(/-b(\d+)\.json$/)[1]) + 1));
   fileNames = Array.from({length: expectedBlocks}, (_, index) => `${blockPrefix}-b${index}.json`);
  }
  for (const fileName of fileNames) {
   const entry = entryMap.get(fileName);
   if (!entry || entry.missing) {
    filesMissing++;
    missingFiles.push(fileName);
    continue;
   }
   if (entry.error) {
    filesInvalid++;
    invalidFiles.push({file: fileName, reason: String(entry.error)});
    continue;
   }
   const data = entry.data;
   if (!data || typeof data !== 'object' || Array.isArray(data)) {
    filesInvalid++;
    invalidFiles.push({file: fileName, reason: 'PAYLOAD_INVALID'});
    continue;
   }
   if (data.schema && data.schema !== SCHEMA_IN) {
    filesInvalid++;
    invalidFiles.push({file: fileName, reason: 'SCHEMA_UNSUPPORTED'});
    continue;
   }
   if (!Array.isArray(data.items)) {
    filesInvalid++;
    invalidFiles.push({file: fileName, reason: 'ITEMS_INVALID'});
    continue;
   }
   const atMs = parseStrictIsoMs(data.at);
   if (!Number.isFinite(atMs)) {
    filesInvalid++;
    invalidFiles.push({file: fileName, reason: 'SCAN_TIME_INVALID'});
    continue;
   }
   if (atMs > nowMs + maxFutureSkewMs) {
    filesInvalid++;
    invalidFiles.push({file: fileName, reason: 'SCAN_TIME_FUTURE'});
    continue;
   }
   if (nowMs - atMs > maxAgeMs) {
    filesStale++;
    staleFiles.push({file: fileName, at: data.at, age_hours: Math.round(((nowMs - atMs) / 3_600_000) * 10) / 10});
    continue;
   }

   filesUsed++;
   const observedAtIso = new Date(atMs).toISOString();
   if (atMs > latestPlatformMs) latestPlatformMs = atMs;
   if (atMs > latestObservedMs) latestObservedMs = atMs;
   usedFiles.push({file: fileName, at: observedAtIso, items: data.items.length});

   for (const row of data.items) {
    scannedItems++;
    const result = normalizeScanRow(row, config, {
     observedAtIso, scanFile: fileName, minPct, goPrefix, deepLinkBase, allowedAffiliateHosts
    });
    if (result.held) {
     bump(dropped, result.held);
     bump(platformDropped, result.held);
     continue;
    }
    const existing = byProductId.get(result.record.product_id);
    if (existing) {
     bump(dropped, 'DUPLICATE_PRODUCT_ID');
     bump(platformDropped, 'DUPLICATE_PRODUCT_ID');
     if (shouldReplaceDuplicate(existing, result.record)) byProductId.set(result.record.product_id, result.record);
    } else {
     byProductId.set(result.record.product_id, result.record);
    }
   }
  }

  const qualified = Array.from(byProductId.values()).sort(compareDeals);
  // 09/12 TĐH: sách giảm sâu từng chiếm 154/200 suất Tiki, lưới deal loại sách nên chip Tiki còn 31 món.
  const withoutBooks = pickWithBookShare(qualified, capPerPlatform, {titleOf: r => r.title});
  const keptBase = config.platform === 'cellphones'
   ? pickWithCategoryShare(withoutBooks, capPerPlatform, {titleOf: r => r.title})
   : withoutBooks;
  // 11/12 M1 (TĐH, radar nhóm săn sale: 4/1.121 món là công nghệ): giữ THÊM món khớp nhóm nhu cầu bị trần loại (luật 22: chỉ thêm).
  // TĐH 11/12: tổng deals:* sát trần đọc của Worker -> món thêm TẮT tới khi M6 đo và bật (DEMAND_EXTRA=1).
  const demandExtra = pickDemandExtra(qualified, keptBase, {extra: process.env.DEMAND_EXTRA === '1' ? DEMAND.extra_per_platform : 0, compiled: DEMAND_GROUPS, titleOf: r => r.title});
  const kept = [...keptBase, ...demandExtra];
  if (process.env.DEMAND_EXTRA === '1') for (const r of kept) { const g = demandGroupOf(r.title, DEMAND_GROUPS, priceOf(r)); if (g) r.demand_group = g; }
  const cappedOut = qualified.length - kept.length;
  if (cappedOut > 0) {
   bump(dropped, 'CAPPED_OVER_LIMIT', cappedOut);
   bump(platformDropped, 'CAPPED_OVER_LIMIT', cappedOut);
  }
  const deep50 = kept.filter(record => record.sale_pct_declared >= 50).length;
  allKept.push(...kept);
  countByPlatform[config.platform] = kept.length;
  deep50ByPlatform[config.platform] = deep50;

   const filesExpected = fileNames.length;
  const platformStatus = kept.length === 0 ? 'NO_DATA'
   : (filesUsed === filesExpected && kept.length >= TARGET_MIN_PER_PLATFORM ? 'READY' : 'PARTIAL');
  platforms[config.platform] = {
   domain: config.domain,
   status: platformStatus,
   files_expected: filesExpected,
   files_used: filesUsed,
   files_stale: filesStale,
   files_missing: filesMissing,
   files_invalid: filesInvalid,
   scanned: scannedItems,
   qualified: qualified.length,
   kept: kept.length,
   deep50,
   target_min_met: kept.length >= TARGET_MIN_PER_PLATFORM,
   latest_scan_at: Number.isFinite(latestPlatformMs) ? new Date(latestPlatformMs).toISOString() : null,
   dropped: platformDropped
  };

  if (filesStale > 0) warnings.push(`Đã bỏ qua ${filesStale} tệp quét cũ hơn ${maxAgeHours} giờ của sàn ${config.label}`);
  if (filesInvalid > 0) warnings.push(`Đã bỏ qua ${filesInvalid} tệp quét không hợp lệ của sàn ${config.label}`);
  if (filesMissing > 0 && filesUsed > 0) warnings.push(`Sàn ${config.label} thiếu ${filesMissing}/${filesExpected} tệp quét trong đợt này`);
  if (filesUsed === 0) warnings.push(`Chưa có tệp quét còn hạn cho sàn ${config.label}`);
  else if (kept.length < TARGET_MIN_PER_PLATFORM) {
   warnings.push(`Sàn ${config.label} hiện có ${kept.length} sản phẩm giảm từ ${minPct}%, thấp hơn mức mục tiêu ${TARGET_MIN_PER_PLATFORM}`);
  }
 }

 allKept.sort(compareDeals);
 const goLinks = {};
 for (const record of allKept) {
  goLinks[record.go_id] = {
   id: record.id,
   platform: record.platform,
   go_link: record.go_link,
   aff_link: record.aff_link,
   url: record.url,
   observed_at: record.observed_at
  };
 }

 const activePlatforms = PLATFORM_CONFIGS.filter(config => platforms[config.platform].kept > 0).length;
 const status = allKept.length === 0 ? 'NO_DATA'
  : (activePlatforms === PLATFORM_CONFIGS.length && warnings.length === 0 ? 'READY' : 'PARTIAL');
 const observedAtIso = Number.isFinite(latestObservedMs) ? new Date(latestObservedMs).toISOString() : generatedAtIso;

 return {
  schema: SCHEMA_OUT,
  job: 'at-deep-deals',
  status,
  observed_at: observedAtIso,
  generated_at: generatedAtIso,
  max_age_hours: maxAgeHours,
  cap_per_platform: capPerPlatform,
  min_discount_pct: minPct,
  max_discount_pct: DEFAULT_MAX_PCT,
  counts: {
   total: allKept.length,
   by_platform: countByPlatform,
   deep50_by_platform: deep50ByPlatform
  },
  platforms,
  skipped_platforms: SKIPPED_PLATFORMS,
  warnings,
  diagnostics: {
   scan_dir: scanDir,
   shopee_file_ignored: false,
   used_files: usedFiles,
   stale_files: staleFiles,
   missing_files: missingFiles,
   invalid_files: invalidFiles,
   dropped
  },
  go_links: goLinks,
  records: allKept
 };
}

export function mergeAtDeepDealsIntoCatalog(existingDeals, atDeepDeals) {
 const base = Array.isArray(existingDeals) ? [...existingDeals] : [];
 if (!atDeepDeals || typeof atDeepDeals !== 'object' || !Array.isArray(atDeepDeals.records)) {
  return {deals: base, added: 0, skippedDuplicates: 0};
 }
 if (typeof atDeepDeals.status === 'string' && HELD_STATUS_RE.test(atDeepDeals.status)) {
  return {deals: base, added: 0, skippedDuplicates: 0};
 }
 const seen = new Set();
 for (const item of base) {
  if (!item || typeof item !== 'object') continue;
  if (typeof item.id === 'string' && item.id) seen.add(item.id);
  if (item.platform && item.product_id) seen.add(`${item.platform}:${item.product_id}`);
 }
 let added = 0, skippedDuplicates = 0;
 for (const record of atDeepDeals.records) {
  if (!record || typeof record !== 'object') continue;
  const key = record.platform && record.product_id ? `${record.platform}:${record.product_id}` : record.id;
  if ((record.id && seen.has(record.id)) || (key && seen.has(key))) {
   skippedDuplicates++;
   continue;
  }
  if (record.id) seen.add(record.id);
  if (key) seen.add(key);
  base.push(record);
  added++;
 }
 return {deals: base, added, skippedDuplicates};
}

async function pathExists(targetPath) {
 try {
  await access(targetPath);
  return true;
 } catch {
  return false;
 }
}

async function hasAnyExpectedScanFile(dirPath) {
 for (const fileName of EXPECTED_SCAN_FILES) {
  if (await pathExists(path.join(dirPath, fileName))) return true;
 }
 return false;
}

export async function resolveScanDir(explicitDir) {
 if (explicitDir) {
  if (await hasAnyExpectedScanFile(explicitDir)) return explicitDir;
  const nested = path.join(explicitDir, 'state', 'at-scan');
  if (await hasAnyExpectedScanFile(nested) || await pathExists(nested)) return nested;
  return explicitDir;
 }
 const candidates = [process.env.AT_SCAN_DIR, path.join('at-scan', 'state', 'at-scan'), 'at-scan', path.join('state', 'at-scan')].filter(Boolean);
 for (const candidate of candidates) {
  if (await hasAnyExpectedScanFile(candidate)) return candidate;
 }
 for (const candidate of candidates) {
  if (await pathExists(candidate)) return candidate;
 }
 return candidates[0] ?? path.join('at-scan', 'state', 'at-scan');
}

export async function readScanDirectory(scanDir) {
 const entries = [];
 const fileNames = new Set(EXPECTED_SCAN_FILES);
 try {
  for (const name of await readdir(scanDir)) if (BLOCK_FILE_RE.test(name)) fileNames.add(name);
 } catch { /* static expected names below report a missing scan directory */ }
 for (const fileName of fileNames) {
  const fullPath = path.join(scanDir, fileName);
  try {
   const raw = (await readFile(fullPath, 'utf8')).replace(/^\uFEFF/, '');
   try {
    entries.push({fileName, data: JSON.parse(raw), missing: false, error: null});
   } catch {
    entries.push({fileName, data: null, missing: false, error: 'JSON_PARSE_ERROR'});
   }
  } catch (error) {
   if (error && error.code === 'ENOENT') {
    entries.push({fileName, data: null, missing: true, error: null});
   } else {
    entries.push({fileName, data: null, missing: false, error: 'READ_ERROR'});
   }
  }
 }
 return entries;
}

export async function runAtDeepDealsJob({
 scanDir,
 outFile = DEFAULT_OUT_FILE,
 now = Date.now(),
 maxAgeMs = DEFAULT_MAX_AGE_MS,
 capPerPlatform = DEFAULT_CAP_PER_PLATFORM,
 minPct = DEFAULT_MIN_PCT,
 goPrefix = DEFAULT_GO_PREFIX,
 deepLinkBase = process.env.AT_DEEP_LINK_BASE ?? '',
 allowedAffiliateHosts = ALLOWED_AFFILIATE_HOSTS,
 dryRun = false
} = {}) {
 const resolvedDir = await resolveScanDir(scanDir);
 const scanEntries = await readScanDirectory(resolvedDir);
 const result = collectAtDeepDeals(scanEntries, {
  now,
  maxAgeMs,
  capPerPlatform,
  minPct,
  goPrefix,
  deepLinkBase,
  allowedAffiliateHosts,
  scanDir: resolvedDir
 });
 if (!dryRun) {
  await mkdir(path.dirname(outFile), {recursive: true});
  await writeFile(outFile, JSON.stringify(result, null, 1) + '\n', 'utf8');
 }
 return result;
}

export function parseArgs(argv) {
 const options = {};
 const valueFlags = {
  '--scan-dir': 'scanDir',
  '--out': 'outFile',
  '--now': 'now',
  '--cap': 'capPerPlatform',
  '--max-age-hours': 'maxAgeMs',
  '--min-pct': 'minPct',
  '--go-prefix': 'goPrefix',
  '--deep-link-base': 'deepLinkBase'
 };
 for (let index = 0; index < argv.length; index++) {
  const flag = argv[index];
  if (flag === '--dry-run' && !options.dryRun) { options.dryRun = true; continue; }
  if (flag === '--strict' && !options.strict) { options.strict = true; continue; }
  const key = valueFlags[flag];
  const value = argv[++index];
  if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('AT_DEEP_DEALS_ARGUMENT_INVALID');
  if (key === 'now') {
   const parsed = parseStrictIsoMs(value);
   if (!Number.isFinite(parsed)) throw Error('AT_DEEP_DEALS_ARGUMENT_INVALID');
   options.now = parsed;
  } else if (key === 'capPerPlatform' || key === 'minPct') {
   const num = Number(value);
   if (!Number.isSafeInteger(num) || num < 1) throw Error('AT_DEEP_DEALS_ARGUMENT_INVALID');
   options[key] = num;
  } else if (key === 'maxAgeMs') {
   const hours = Number(value);
   if (!Number.isFinite(hours) || hours <= 0) throw Error('AT_DEEP_DEALS_ARGUMENT_INVALID');
   options.maxAgeMs = hours * 3_600_000;
  } else if (key === 'goPrefix') {
   if (!value.startsWith('/')) throw Error('AT_DEEP_DEALS_ARGUMENT_INVALID');
   options.goPrefix = value;
  } else if (key === 'deepLinkBase') {
   if (!parseHttpsUrl(value)) throw Error('AT_DEEP_DEALS_ARGUMENT_INVALID');
   options.deepLinkBase = value;
  } else {
   options[key] = value;
  }
 }
 return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const opts = parseArgs(process.argv.slice(2));
  const result = await runAtDeepDealsJob(opts);
  process.stdout.write(JSON.stringify({
   job: result.job,
   status: result.status,
   observed_at: result.observed_at,
   counts: result.counts,
   warnings: result.warnings
  }) + '\n');
  process.exitCode = opts.strict && result.status === 'NO_DATA' ? 2 : 0;
 } catch (error) {
  process.stderr.write(`AT_DEEP_DEALS_JOB_FAILED: ${error instanceof Error ? error.message : 'UNKNOWN'}\n`);
  process.exitCode = 1;
 }
}
