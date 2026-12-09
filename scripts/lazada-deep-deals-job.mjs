// lazada-deep-deals-job.mjs: lay deal Lazada giam sau tu AccessTrade datafeeds (+ fallback product_feeds),
// lat het trang theo total (luat 16), tinh % giam tu gia goc that, loai gia gach gia, ghi atomic JSON.
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const LAZADA_DEALS_SCHEMA = 'lazada-deals-v1';
export const ACCESSTRADE_ORIGIN = 'https://api.accesstrade.vn';
export const ACCESSTRADE_DATAFEEDS_PATH = '/v1/datafeeds';
export const ACCESSTRADE_PRODUCT_FEEDS_PATH = '/v1/product_feeds';
export const ACCESSTRADE_TOP_PRODUCTS_PATH = '/v1/top_products';
export const ACCESSTRADE_DATAFEEDS_ENDPOINT = `${ACCESSTRADE_ORIGIN}${ACCESSTRADE_DATAFEEDS_PATH}?domain=lazada.vn`;
export const LAZADA_PUBLISHER_ID = '7056405346456083290';
export const LAZADA_CAMPAIGN_ID = '5087153089503673507';
export const LAZADA_AFF_PREFIX = `https://go.isclix.com/deep_link/${LAZADA_PUBLISHER_ID}/${LAZADA_CAMPAIGN_ID}`;

const DEFAULT_MIN_DISCOUNT_PCT = 30;
const DEFAULT_MAX_DISCOUNT_PCT = 90;
const DEFAULT_MAX_DECLARED_DIFF_PCT = 2;
const DEFAULT_MIN_DEALS = 100;
const DEFAULT_LIMIT = 100;
const DEFAULT_MAX_PAGES = 20000;
const DEFAULT_MAX_AGE_HOURS = 72;
const DEFAULT_UPDATED_WITHIN_HOURS = 72;
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_RETRIES = 2;
const DEFAULT_DELAY_MS = 100;
const FUTURE_SKEW_MS = 5 * 60000;
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_FEED_BYTES = 32 * 1024 * 1024;

const ALLOWED_LAZADA_HOSTS = new Set(['lazada.vn', 'www.lazada.vn', 'm.lazada.vn']);
const ALLOWED_AFFILIATE_HOSTS = new Set([
 'go.isclix.com',
 'fast.accesstrade.com.vn',
 'click.accesstrade.vn',
 'pub.accesstrade.vn',
 'accesstrade.vn',
 'www.accesstrade.vn'
]);
const EXCLUDED_RE = /(?:thực\s*phẩm\s*chức\s*năng|thuốc|cá\s*cược|crypto|tiền\s*mã\s*hóa|cho\s*vay|hoa\s*hồng|commission)/iu;

const cleanText = value => typeof value === 'string'
 ? value.normalize('NFC').replace(/\s+/g, ' ').trim()
 : '';

const keyName = value => String(value || '').trim().toLowerCase().replace(/^g:/, '').replace(/[ -]/g, '_');

const inUseStatus = value => typeof value === 'string'
 && value.trim().toUpperCase().replace(/[_-]/g, ' ') === 'IN USE';

function firstDefined(obj, keys) {
 for (const k of keys) {
  if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
 }
 return undefined;
}

export function parseMoneyVnd(value) {
 if (value === null || value === undefined) return null;
 if (typeof value === 'number') {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
 }
 if (typeof value === 'string') {
  const m = /^\s*(\d+)(?:\.0+)?(?:\s+VND)?\s*$/i.exec(value);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
 }
 return null;
}

export function parseDeclaredDiscountPct(row) {
 if (!row || typeof row !== 'object' || Array.isArray(row)) {
  return {present: false, valid: true, value: null};
 }
 for (const key of ['discount_rate', 'discount_percent', 'discount_pct', 'percent_discount']) {
  const raw = row[key];
  if (raw === undefined || raw === null || raw === '') continue;
  if (typeof raw === 'number') {
   if (!Number.isFinite(raw)) return {present: true, valid: false, value: null};
   const pct = raw > 0 && raw < 1 ? raw * 100 : raw;
   return pct >= 0 && pct <= 100
    ? {present: true, valid: true, value: pct}
    : {present: true, valid: false, value: null};
  }
  if (typeof raw === 'string') {
   const m = /^\s*(-)?\s*(\d+(?:\.\d+)?)\s*(%)?\s*$/.exec(raw);
   if (!m || (m[1] && !m[3])) return {present: true, valid: false, value: null};
   const num = Number(m[2]);
   if (!Number.isFinite(num)) return {present: true, valid: false, value: null};
   const pct = !m[3] && num > 0 && num < 1 ? num * 100 : num;
   return pct >= 0 && pct <= 100
    ? {present: true, valid: true, value: pct}
    : {present: true, valid: false, value: null};
  }
  return {present: true, valid: false, value: null};
 }
 return {present: false, valid: true, value: null};
}

export function evaluateDealPricing(row, {
 minDiscountPct = DEFAULT_MIN_DISCOUNT_PCT,
 maxDiscountPct = DEFAULT_MAX_DISCOUNT_PCT,
 maxDeclaredDiffPct = DEFAULT_MAX_DECLARED_DIFF_PCT
} = {}) {
 if (!row || typeof row !== 'object' || Array.isArray(row)) {
  return {ok: false, reason: 'ROW_INVALID'};
 }
 const explicitListRaw = firstDefined(row, ['original_price', 'list_price', 'listing_price', 'regular_price']);
 const explicitSaleRaw = firstDefined(row, ['sale_price', 'sales_price', 'discount_price', 'special_price']);
 let listPrice = null;
 let salePrice = null;
 if (explicitListRaw !== undefined) {
  listPrice = parseMoneyVnd(explicitListRaw);
  const saleRaw = explicitSaleRaw !== undefined ? explicitSaleRaw : (row.discount !== undefined ? row.discount : row.price);
  salePrice = parseMoneyVnd(saleRaw);
 } else {
  listPrice = parseMoneyVnd(row.price);
  const saleRaw = explicitSaleRaw !== undefined ? explicitSaleRaw : row.discount;
  salePrice = parseMoneyVnd(saleRaw);
 }
 if (listPrice === null || salePrice === null) {
  return {ok: false, reason: 'MISSING_PRICE_PAIR'};
 }
 if (salePrice === listPrice) {
  return {ok: false, reason: 'FAKE_STRIKETHROUGH_EQUAL_PRICE', listPrice, salePrice};
 }
 if (salePrice > listPrice) {
  return {ok: false, reason: 'FAKE_STRIKETHROUGH_SALE_ABOVE_LIST', listPrice, salePrice};
 }
 const discountVnd = listPrice - salePrice;
 const exactDiscountPct = (discountVnd / listPrice) * 100;
 const discountPct = Number((BigInt(discountVnd) * 100n) / BigInt(listPrice));
 const declared = parseDeclaredDiscountPct(row);
 if (declared.present) {
  if (!declared.valid || Math.abs(declared.value - exactDiscountPct) > maxDeclaredDiffPct) {
   return {
    ok: false,
    reason: 'FAKE_DISCOUNT_RATE_MISMATCH',
    listPrice,
    salePrice,
    discountPct,
    exactDiscountPct: Math.round(exactDiscountPct * 100) / 100,
    declaredDiscountPct: declared.value
   };
  }
 }
 const belowMin = Number.isInteger(minDiscountPct)
  ? BigInt(discountVnd) * 100n < BigInt(listPrice) * BigInt(minDiscountPct)
  : exactDiscountPct + 1e-12 < minDiscountPct;
 if (belowMin) {
  return {
   ok: false,
   reason: 'DISCOUNT_BELOW_THRESHOLD',
   listPrice,
   salePrice,
   discountPct,
   exactDiscountPct: Math.round(exactDiscountPct * 100) / 100
  };
 }
 const aboveMax = Number.isInteger(maxDiscountPct)
  ? BigInt(discountVnd) * 100n > BigInt(listPrice) * BigInt(maxDiscountPct)
  : exactDiscountPct - 1e-12 > maxDiscountPct;
 if (aboveMax) {
  return {
   ok: false,
   reason: 'SUSPECT_EXTREME_DISCOUNT',
   listPrice,
   salePrice,
   discountPct,
   exactDiscountPct: Math.round(exactDiscountPct * 100) / 100
  };
 }
 return {
  ok: true,
  listPrice,
  salePrice,
  discountVnd,
  discountPct,
  exactDiscountPct: Math.round(exactDiscountPct * 100) / 100,
  declaredDiscountPct: declared.present ? declared.value : null
 };
}

function validHttpsUrl(raw) {
 if (typeof raw !== 'string') return null;
 const trimmed = raw.trim();
 if (!trimmed) return null;
 let url;
 try { url = new URL(trimmed); } catch { return null; }
 if (url.protocol !== 'https:' || url.username || url.password) return null;
 return url;
}

export function normalizeLazadaProductUrl(rawUrl) {
 const url = validHttpsUrl(rawUrl);
 if (!url) return null;
 const host = url.hostname.toLowerCase();
 if (!ALLOWED_LAZADA_HOSTS.has(host)) return null;
 const canonical = new URL(url.href);
 if (host === 'm.lazada.vn') canonical.hostname = 'www.lazada.vn';
 canonical.search = '';
 canonical.hash = '';
 const withSku = /-i([1-9]\d*)-s([1-9]\d*)\.html$/i.exec(canonical.pathname);
 if (withSku) {
  return {href: canonical.href, itemId: withSku[1], skuId: withSku[2]};
 }
 const itemOnly = /-i([1-9]\d*)\.html$/i.exec(canonical.pathname);
 if (itemOnly) {
  return {href: canonical.href, itemId: itemOnly[1], skuId: null};
 }
 return null;
}

function resolveAffiliateLink(row, productHref) {
 const raw = row.aff_link ?? row.affiliate_url;
 if (raw === undefined || raw === null || String(raw).trim() === '') {
  return {ok: true, url: `${LAZADA_AFF_PREFIX}?url=${encodeURIComponent(productHref)}`};
 }
 const parsed = validHttpsUrl(String(raw));
 if (!parsed || !ALLOWED_AFFILIATE_HOSTS.has(parsed.hostname.toLowerCase())) {
  return {ok: false, reason: 'AFFILIATE_LINK_INVALID'};
 }
 return {ok: true, url: parsed.href};
}

function validCalendarDate(y, mo, d) {
 if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
 const check = new Date(Date.UTC(y, mo - 1, d));
 return check.getUTCFullYear() === y && check.getUTCMonth() + 1 === mo && check.getUTCDate() === d;
}

export function parseTimestampMs(raw) {
 if (raw === null || raw === undefined) return NaN;
 if (typeof raw === 'number') {
  if (!Number.isFinite(raw)) return NaN;
  if (raw >= 1e9 && raw < 1e11) return Math.trunc(raw * 1000);
  if (raw >= 1e12 && raw < 1e14) return Math.trunc(raw);
  return NaN;
 }
 if (typeof raw !== 'string') return NaN;
 const s = raw.trim();
 if (!s) return NaN;
 if (/^\d{10}$/.test(s)) return Number(s) * 1000;
 if (/^\d{13}$/.test(s)) return Number(s);
 const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(s);
 if (iso) {
  const y = Number(iso[1]), mo = Number(iso[2]), d = Number(iso[3]);
  const hh = Number(iso[4]), mi = Number(iso[5]), ss = Number(iso[6] ?? 0);
  if (!validCalendarDate(y, mo, d) || hh >= 24 || mi >= 60 || ss >= 60) return NaN;
  return Date.parse(s);
 }
 const vnLocal = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
 if (vnLocal) {
  const y = Number(vnLocal[1]), mo = Number(vnLocal[2]), d = Number(vnLocal[3]);
  const hh = Number(vnLocal[4]), mi = Number(vnLocal[5]), ss = Number(vnLocal[6] ?? 0);
  if (!validCalendarDate(y, mo, d) || hh >= 24 || mi >= 60 || ss >= 60) return NaN;
  const pad = n => String(n).padStart(2, '0');
  return Date.parse(`${y}-${pad(mo)}-${pad(d)}T${pad(hh)}:${pad(mi)}:${pad(ss)}+07:00`);
 }
 // AccessTrade datafeed Lazada: "15-09-2021T18:20:10" (ngay-thang-nam, gio Viet Nam)
 const dmy = /^(\d{2})-(\d{2})-(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
 if (dmy) {
  const d = Number(dmy[1]), mo = Number(dmy[2]), y = Number(dmy[3]);
  const hh = Number(dmy[4]), mi = Number(dmy[5]), ss = Number(dmy[6] ?? 0);
  if (!validCalendarDate(y, mo, d) || hh >= 24 || mi >= 60 || ss >= 60) return NaN;
  const pad = n => String(n).padStart(2, '0');
  return Date.parse(`${y}-${pad(mo)}-${pad(d)}T${pad(hh)}:${pad(mi)}:${pad(ss)}+07:00`);
 }
 return NaN;
}

function accessTradeDateInVietnam(ms) {
 const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
 }).formatToParts(new Date(ms));
 const part = type => parts.find(item => item.type === type)?.value;
 return `${part('day')}-${part('month')}-${part('year')}`;
}

export function buildAccessTradeUpdateRange(now = Date.now(), hours = DEFAULT_UPDATED_WITHIN_HOURS) {
 if (!Number.isFinite(now) || !Number.isSafeInteger(hours) || hours < 1) {
  throw Error('LAZADA_UPDATE_RANGE_INVALID');
 }
 return {
  update_from: accessTradeDateInVietnam(now - hours * 3600000),
  update_to: accessTradeDateInVietnam(now)
 };
}

function productIdMatches(rawProductId, itemId, skuId) {
 if (rawProductId === undefined || rawProductId === null || String(rawProductId).trim() === '') return true;
 const pid = String(rawProductId).trim();
 if (pid === itemId) return true;
 if (skuId && (pid === `${itemId}-${skuId}` || pid === `${itemId}_${skuId}` || pid === `${itemId}:${skuId}`)) return true;
 // AccessTrade datafeed Lazada: product_id = "<ma chien dich>_<skuId>", vd "476_5959244752" voi url ...-i1265830883-s5959244752.html
 const campaignSku = /^\d+_([1-9]\d*)$/.exec(pid);
 if (skuId && campaignSku && campaignSku[1] === skuId) return true;
 return false;
}

const heldSampleCount = {};

export function normalizeLazadaDealRow(row, {
 now = Date.now(),
 observedAt = null,
 sourceUrl = ACCESSTRADE_DATAFEEDS_ENDPOINT,
 sourceKind = 'ACCESSTRADE_DATAFEED',
 minDiscountPct = DEFAULT_MIN_DISCOUNT_PCT,
 maxDiscountPct = DEFAULT_MAX_DISCOUNT_PCT,
 maxDeclaredDiffPct = DEFAULT_MAX_DECLARED_DIFF_PCT,
 maxAgeHours = DEFAULT_MAX_AGE_HOURS,
 guardRecordImpl = null,
 requireAffiliateLink = false,
 useObservedAtForMissingSourceTime = true
} = {}) {
 if (!Number.isFinite(now)) throw Error('LAZADA_CLOCK_INVALID');
 if (!row || typeof row !== 'object' || Array.isArray(row)) return {held: 'ROW_INVALID'};
 if (row.domain && String(row.domain).trim().toLowerCase() !== 'lazada.vn') {
  return {held: 'PRODUCT_IDENTITY_INVALID'};
 }
 const product = normalizeLazadaProductUrl(row.product_url ?? row.url ?? row.link);
 if (!product || !productIdMatches(row.product_id ?? row.id, product.itemId, product.skuId)) {
  return {held: 'PRODUCT_IDENTITY_INVALID'};
 }
 const name = cleanText(row.name ?? row.title);
 const category = cleanText(row.category ?? row.cate ?? row.product_type);
 if (!name || /[<>]/.test(name) || /[<>]/.test(category)) return {held: 'TITLE_OR_CATEGORY_INVALID'};
 if (EXCLUDED_RE.test(name) || EXCLUDED_RE.test(category)) return {held: 'EXCLUDED_PRODUCT'};
 const rawCurrency = firstDefined(row, ['currency', 'currency_code', 'price_currency']);
 if (rawCurrency !== undefined && String(rawCurrency).trim().toUpperCase() !== 'VND') {
  return {held: 'NOT_VND'};
 }
 const image = validHttpsUrl(row.image ?? row.image_url ?? row.image_link);
 if (!image) return {held: 'IMAGE_REQUIRED'};
 if (requireAffiliateLink && !cleanText(row.aff_link ?? row.affiliate_url)) return {held: 'AFFILIATE_LINK_REQUIRED'};
 const pricing = evaluateDealPricing(row, {minDiscountPct, maxDiscountPct, maxDeclaredDiffPct});
 if (!pricing.ok) return {held: pricing.reason};
 const obsMs = observedAt ? parseTimestampMs(observedAt) : now;
 if (!Number.isFinite(obsMs) || obsMs > now + FUTURE_SKEW_MS) return {held: 'SOURCE_TIME_INVALID'};
 const obsIso = new Date(obsMs).toISOString();
 const rawUpdated = firstDefined(row, ['update_time', 'updated_at', 'last_updated', 'modified_at', 'source_updated_at']);
 let sourceUpdatedIso = useObservedAtForMissingSourceTime ? obsIso : null;
 if (rawUpdated !== undefined) {
  const updMs = parseTimestampMs(rawUpdated);
  if (!Number.isFinite(updMs)) return {held: 'SOURCE_TIME_INVALID'};
  if (updMs > obsMs + FUTURE_SKEW_MS) return {held: 'SOURCE_TIME_FUTURE'};
  if (obsMs - updMs > maxAgeHours * 3600000) return {held: 'SOURCE_TIME_STALE'};
  sourceUpdatedIso = new Date(updMs).toISOString();
 }
 const aff = resolveAffiliateLink(row, product.href);
 if (!aff.ok) return {held: aff.reason};
 const id = product.skuId ? `lazada:${product.itemId}:${product.skuId}` : `lazada:${product.itemId}`;
 const record = {
  id,
  product_id: product.itemId,
  platform: 'lazada',
  merchant: 'lazada',
  domain: 'lazada.vn',
  name,
  category: category || null,
  sellerName: cleanText(row.seller_name ?? row.shop_name) || null,
  image: image.href,
  currency: 'VND',
  observedPrice: pricing.salePrice,
  salePrice: pricing.salePrice,
  sale_price: pricing.salePrice,
  listPrice: pricing.listPrice,
  original_price: pricing.listPrice,
  discount_vnd: pricing.discountVnd,
  discountPct: pricing.discountPct,
  discount_pct: pricing.discountPct,
  priceScope: 'PARTNER_FEED_NOT_WALLET_PRICE',
  observedAt: obsIso,
  observed_at: obsIso,
  source_updated_at: sourceUpdatedIso,
  priceSource: {
   provider: 'ACCESSTRADE',
   source_kind: sourceKind,
   source_url: sourceUrl,
   observed_at: obsIso,
   source_updated_at: sourceUpdatedIso
  },
  product_url: product.href,
  aff_link: aff.url,
  affiliate_url: aff.url,
  publicLinks: {source: aff.url},
  marketplaceEvidence: null,
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED',
  sourceWalletOffers: null,
  fixtureOnly: false
 };
 if (typeof guardRecordImpl === 'function') {
  const guard = guardRecordImpl(record, {now});
  if (guard && guard.status !== 'AVAILABLE') {
   const detail = Array.isArray(guard.reasons) && guard.reasons.length
    ? guard.reasons.join(',')
    : (guard.reason || 'REJECTED');
   return {held: `GUARD_${detail}`};
  }
 }
 return {record};
}

export function collectLazadaDeepDeals(rawRows, options = {}) {
 const rows = Array.isArray(rawRows) ? rawRows : [];
 const records = [], held = [], heldSummary = {}, seen = new Set();
 for (let i = 0; i < rows.length; i++) {
  const res = normalizeLazadaDealRow(rows[i], options);
  const reason = res.held || (seen.has(res.record.id) ? 'DUPLICATE_PRODUCT' : null);
  if (reason) {
   held.push({row: i + 1, reason});
   heldSummary[reason] = (heldSummary[reason] || 0) + 1;
   // In 3 dong mau dau tien bi loai (chi duong dan, ma mon, ten mien) de do dinh dang nguon that.
   if ((heldSampleCount[reason] || 0) < 2 && rows[i] && typeof rows[i] === 'object') {
    heldSampleCount[reason] = (heldSampleCount[reason] || 0) + 1;
    const r0 = rows[i];
    process.stderr.write('HELD_SAMPLE ' + JSON.stringify({reason, product_id: r0.product_id ?? r0.id ?? null, domain: r0.domain ?? null, update_time: r0.update_time ?? null, price: r0.price ?? null, discount: r0.discount ?? null, discount_rate: r0.discount_rate ?? null, url: String(r0.product_url ?? r0.url ?? r0.link ?? '').slice(0, 160), keys: Object.keys(r0).slice(0, 30)}) + '\n');
   }
   continue;
  }
  seen.add(res.record.id);
  records.push(res.record);
 }
 records.sort((a, b) => {
  if (b.discountPct !== a.discountPct) return b.discountPct - a.discountPct;
  const dt = Date.parse(b.source_updated_at) - Date.parse(a.source_updated_at);
  if (dt !== 0) return dt;
  return a.id.localeCompare(b.id);
 });
 return {records, held, heldSummary};
}

function extractRows(body) {
 if (body?.success === false || body?.data?.success === false) throw Error('ACCESSTRADE_API_REJECTED');
 const data = body?.data ?? body;
 const rows = Array.isArray(data)
  ? data
  : (data?.data ?? data?.product_feeds ?? data?.feeds ?? data?.campaigns);
 if (!Array.isArray(rows)) throw Error('ACCESSTRADE_SCHEMA_UNKNOWN');
 return rows;
}

function extractTotal(body) {
 const candidates = [
  body?.total,
  body?.data?.total,
  body?.meta?.total,
  body?.pagination?.total,
  body?.count
 ];
 for (const c of candidates) {
  if (typeof c === 'number' && Number.isSafeInteger(c) && c >= 0) return c;
  if (typeof c === 'string' && /^\d+$/.test(c.trim())) {
   const n = Number(c.trim());
   if (Number.isSafeInteger(n) && n >= 0) return n;
  }
 }
 return null;
}

async function readBoundedText(response, maxBytes) {
 if (response?.body && typeof response.body.getReader === 'function') {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
   while (true) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > maxBytes) throw Error('MAX_BYTES');
    text += decoder.decode(part.value, {stream: true});
   }
   return text + decoder.decode();
  } finally {
   await reader.cancel().catch(() => {});
  }
 }
 const text = await response.text();
 if (Buffer.byteLength(text, 'utf8') > maxBytes) throw Error('MAX_BYTES');
 return text;
}

async function fetchJsonPageWithRetry(fetchImpl, url, token, {
 timeoutMs = DEFAULT_TIMEOUT_MS,
 retries = DEFAULT_RETRIES,
 sleepImpl = ms => new Promise(r => setTimeout(r, ms))
} = {}) {
 let lastErr = null;
 for (let attempt = 0; attempt <= retries; attempt++) {
  try {
   const res = await fetchImpl(url, {
    headers: {Authorization: 'token ' + token, Accept: 'application/json'},
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.timeout(timeoutMs)
   });
   if (res.status === 401 || res.status === 403) {
    await res.body?.cancel?.().catch(() => {});
    throw Error(`ACCESSTRADE_AUTH_FAILED_${res.status}`);
   }
   if (res.status === 200) {
    const ct = res.headers?.get?.('content-type') || '';
    if (ct && !/^application\/json\b/i.test(ct)) {
     await res.body?.cancel?.().catch(() => {});
     throw Error('ACCESSTRADE_CONTENT_TYPE_REJECTED');
    }
    const rawText = await readBoundedText(res, MAX_JSON_BYTES);
    try { return JSON.parse(rawText); } catch { throw Error('ACCESSTRADE_JSON_INVALID'); }
   }
   await res.body?.cancel?.().catch(() => {});
   if (res.status >= 400 && res.status < 500 && res.status !== 429) {
    throw Error(`ACCESSTRADE_HTTP_${res.status}`);
   }
   lastErr = Error(`ACCESSTRADE_HTTP_${res.status}`);
   const retryAfter = Number(res.headers?.get?.('retry-after'));
   const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
    ? Math.min(retryAfter * 1000, 30000)
    : 500 * (attempt + 1);
   if (attempt < retries) await sleepImpl(waitMs);
  } catch (err) {
   const code = String(err?.message || '');
   if (/^ACCESSTRADE_(?:AUTH_FAILED|HTTP_4|CONTENT_TYPE_REJECTED|JSON_INVALID)|^MAX_BYTES$/.test(code)) {
    throw err;
   }
   lastErr = err instanceof Error ? err : Error('ACCESSTRADE_TRANSPORT_FAILED');
   if (attempt < retries) await sleepImpl(500 * (attempt + 1));
  }
 }
 throw lastErr || Error('ACCESSTRADE_TRANSPORT_FAILED');
}

function pageSignature(rows) {
 return rows
  .map(r => String(r?.product_id ?? r?.id ?? r?.url ?? r?.product_url ?? r?.sku ?? r?.name ?? ''))
  .join('|');
}

export async function fetchAccessTradePaged({
 path = ACCESSTRADE_DATAFEEDS_PATH,
 query = {domain: 'lazada.vn'},
 token,
 fetchImpl = globalThis.fetch,
 limit = DEFAULT_LIMIT,
 maxPages = DEFAULT_MAX_PAGES,
 timeoutMs = DEFAULT_TIMEOUT_MS,
 retries = DEFAULT_RETRIES,
 delayMs = DEFAULT_DELAY_MS,
 sleepImpl = ms => new Promise(r => setTimeout(r, ms)),
 strictPagination = false,
 fromEnd = false,
 shouldStop = () => false
} = {}) {
 if (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token)) {
  throw Error('ACCESSTRADE_TOKEN_REQUIRED');
 }
 const cleanToken = token.trim();
 const safeLimit = Number.isInteger(limit) && limit >= 1 && limit <= 500 ? limit : DEFAULT_LIMIT;
 const safeMaxPages = Number.isInteger(maxPages) && maxPages >= 1 ? maxPages : DEFAULT_MAX_PAGES;
 const rows = [], warnings = [];
 let total = null, fetched = 0, pagesFetched = 0, prevSig = null, incomplete = false;
 // fromEnd: kho AccessTrade Lazada xep tu cu den moi (trang dau la gia 2021): doc trang 1 lay total roi lat tu trang cuoi nguoc len.
 let lastPage = null;
 for (let page = 1, step = 0; step < safeMaxPages; step++) {
  if (shouldStop()) {
   warnings.push('MAX_RUNTIME_REACHED');
   incomplete = true;
   break;
  }
  const url = new URL(path, ACCESSTRADE_ORIGIN);
  for (const [k, v] of Object.entries(query || {})) {
   if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  url.searchParams.set('limit', String(safeLimit));
  url.searchParams.set('page', String(page));
  let body;
  try {
   body = await fetchJsonPageWithRetry(fetchImpl, url.href, cleanToken, {timeoutMs, retries, sleepImpl});
  } catch (err) {
   if (page === 1 || strictPagination || /^ACCESSTRADE_AUTH_FAILED/.test(String(err?.message || ''))) {
    throw err;
   }
   warnings.push(`PAGE_${page}_FAILED:${String(err?.message || 'UNKNOWN').slice(0, 60)}`);
   incomplete = true;
   break;
  }
  const pageRows = extractRows(body);
  const pageTotal = extractTotal(body);
  if (total === null && pageTotal !== null) total = pageTotal;
  pagesFetched++;
  if (pageRows.length === 0) {
   if (total !== null && fetched < total) {
    warnings.push('PAGINATION_SHORT_READ');
    incomplete = true;
   }
   break;
  }
  const sig = pageSignature(pageRows);
  if (page > 1 && sig && sig === prevSig) {
   warnings.push('PAGINATION_STALLED');
   incomplete = true;
   break;
  }
  prevSig = sig;
  rows.push(...pageRows);
  fetched += pageRows.length;
  if (total !== null) {
   if (fetched >= total) break;
  } else if (pageRows.length < safeLimit) {
   break;
  }
  if (step + 1 >= safeMaxPages) {
   warnings.push('MAX_PAGES_REACHED');
   incomplete = true;
   break;
  }
  if (delayMs > 0) await sleepImpl(delayMs);
  if (fromEnd && total !== null) {
   if (lastPage === null) {
    lastPage = Math.ceil(total / safeLimit);
    page = lastPage + 1;
   }
   page--;
   if (page < 2) break;
  } else {
   page++;
  }
 }
 return {rows, total, fetched, pagesFetched, warnings, incomplete};
}

export function summarizeUpdateTimeProbe(sampledPages, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(sampledPages)) throw Error('LAZADA_PROBE_INPUT_INVALID');
 const summary = {pages: sampledPages.length, rows: 0, with_update_time: 0, missing_update_time: 0,
  within_72h: 0, within_7d: 0, within_30d: 0, invalid_update_time: 0,
  by_year_month: {}, sampled_pages: [], fresh_sampled_page_ranges_30d: []};
 const freshPages = [];
 for (const page of sampledPages) {
  if (!Number.isInteger(page?.page) || page.page < 1 || !Array.isArray(page.rows)) throw Error('LAZADA_PROBE_INPUT_INVALID');
  const counts = {page: page.page, rows: page.rows.length, with_update_time: 0, within_72h: 0, within_7d: 0, within_30d: 0};
  for (const row of page.rows) {
   summary.rows++;
   const raw = row?.update_time ?? row?.updated_at ?? row?.last_updated ?? row?.modified_at ?? row?.source_updated_at;
   if (raw === undefined || raw === null || raw === '') { summary.missing_update_time++; continue; }
   const ms = parseTimestampMs(raw);
   if (!Number.isFinite(ms) || ms > now + FUTURE_SKEW_MS) { summary.invalid_update_time++; continue; }
   counts.with_update_time++; summary.with_update_time++;
   const ym = new Date(ms).toISOString().slice(0, 7);
   summary.by_year_month[ym] = (summary.by_year_month[ym] || 0) + 1;
   const age = Math.max(0, now - ms);
   for (const [key, duration] of [['within_72h', 72 * 3600000], ['within_7d', 7 * 86400000], ['within_30d', 30 * 86400000]]) {
    if (age <= duration) { counts[key]++; summary[key]++; }
   }
   if (age <= 30 * 86400000) freshPages.push(page.page);
  }
  summary.sampled_pages.push(counts);
 }
 const denominator = summary.rows || 0;
 summary.percent_of_rows = Object.fromEntries(['within_72h', 'within_7d', 'within_30d'].map(key =>
  [key, denominator ? Math.round(summary[key] / denominator * 10000) / 100 : 0]));
 const sortedFresh = [...new Set(freshPages)].sort((a, b) => a - b);
 for (const page of sortedFresh) {
  const last = summary.fresh_sampled_page_ranges_30d.at(-1);
  if (last && page <= last[1] + 1) last[1] = page;
  else summary.fresh_sampled_page_ranges_30d.push([page, page]);
 }
 return summary;
}

export async function probeAccessTradeUpdateTimes({token, fetchImpl = globalThis.fetch, limit = 100,
 stride = 200, timeoutMs = 30000, retries = 2, delayMs = 200,
 sleepImpl = ms => new Promise(r => setTimeout(r, ms)), now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isInteger(limit) || limit < 1 || limit > 500 ||
  !Number.isInteger(stride) || stride < 1) throw Error('LAZADA_PROBE_OPTIONS_INVALID');
 const first = await fetchJsonPageWithRetry(fetchImpl,
  `${ACCESSTRADE_DATAFEEDS_ENDPOINT}&limit=${limit}&page=1`, token,
  {timeoutMs, retries, sleepImpl});
 const firstRows = extractRows(first), total = extractTotal(first);
 if (!Number.isSafeInteger(total) || total < 0) throw Error('LAZADA_PROBE_TOTAL_MISSING');
 const totalPages = Math.ceil(total / limit);
 const pages = [...new Set([1, ...Array.from({length: Math.floor((totalPages - 1) / stride)}, (_, i) => (i + 1) * stride + 1), ...(totalPages ? [totalPages] : [])])]
  .filter(page => page >= 1 && page <= totalPages);
 const sampled = [{page: 1, rows: firstRows}], errors = [];
 for (const page of pages.slice(1)) {
  if (delayMs > 0) await sleepImpl(delayMs);
  const url = `${ACCESSTRADE_DATAFEEDS_ENDPOINT}&limit=${limit}&page=${page}`;
  try { sampled.push({page, rows: extractRows(await fetchJsonPageWithRetry(fetchImpl, url, token, {timeoutMs, retries, sleepImpl}))}); }
  catch (err) { errors.push({page, reason: String(err?.message || 'UNKNOWN').slice(0, 60)}); }
 }
 return {domain: 'lazada.vn', total, total_pages: totalPages, limit, stride_pages: stride,
  sampled_page_count: sampled.length, sample_errors: errors, ...summarizeUpdateTimeProbe(sampled, {now})};
}

function publicFeedUrl(value) {
 const url = validHttpsUrl(value);
 if (!url) return null;
 const host = url.hostname.toLowerCase();
 if ((url.port && url.port !== '443') || !host.includes('.') || host.endsWith('.local') ||
  host.endsWith('.localhost') || host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
  /(?:^|\/)(?:login|signin|sign-in|auth)(?:\/|$)/i.test(url.pathname)) return null;
 return url;
}

function parseCsvFeed(input) {
 const rows = [];
 let cells = [], cell = '', quoted = false, pendingQuote = false, cr = false;
 let header = null;
 const pushRow = () => {
  cells.push(cell);
  const line = cells;
  cells = [];
  cell = '';
  if (!line.some(Boolean)) return;
  if (!header) {
   header = line.map((name, i) => keyName(i === 0 ? name.replace(/^\uFEFF/, '') : name));
   if (new Set(header).size !== header.length || header.some(n => !n)) throw Error('CSV_HEADER_REJECTED');
   return;
  }
  if (line.length !== header.length) return;
  rows.push(Object.fromEntries(header.map((name, i) => [name, line[i].trim()])));
 };
 for (const c of String(input || '')) {
  if (cr) { cr = false; if (c === '\n') continue; }
  if (quoted) {
   if (pendingQuote) {
    if (c === '"') { cell += '"'; pendingQuote = false; continue; }
    quoted = false;
    pendingQuote = false;
   } else {
    if (c === '"') pendingQuote = true;
    else cell += c;
    continue;
   }
  }
  if (c === '"' && !cell) quoted = true;
  else if (c === ',') { cells.push(cell); cell = ''; }
  else if (c === '\n' || c === '\r') { cr = c === '\r'; pushRow(); }
  else cell += c;
 }
 if (quoted && !pendingQuote) throw Error('CSV_UNCLOSED_QUOTE');
 if (cell || cells.length) pushRow();
 return rows;
}

function parseXmlFeed(input) {
 const text = String(input || '');
 if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('XML_ENTITIES_REJECTED');
 const rows = [];
 const itemRe = /<(item|product|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
 let match;
 while ((match = itemRe.exec(text))) {
  const row = {};
  const tagRe = /<([\w:-]+)\b[^>]*>([\s\S]*?)<\/\1\s*>/g;
  for (const tag of match[2].matchAll(tagRe)) {
   row[keyName(tag[1])] = tag[2]
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  }
  rows.push(row);
 }
 return rows;
}

async function fetchProductFeedFallbackRows({
 token,
 fetchImpl = globalThis.fetch,
 timeoutMs = DEFAULT_TIMEOUT_MS,
 retries = DEFAULT_RETRIES,
 delayMs = DEFAULT_DELAY_MS,
 sleepImpl = ms => new Promise(r => setTimeout(r, ms))
}) {
 const warnings = [];
 const rows = [];
 let feedsResp;
 try {
  feedsResp = await fetchAccessTradePaged({
   path: ACCESSTRADE_PRODUCT_FEEDS_PATH,
   query: {campaign_id: LAZADA_CAMPAIGN_ID},
   token,
   fetchImpl,
   limit: 50,
   maxPages: 20,
   timeoutMs,
   retries,
   delayMs,
   sleepImpl
  });
 } catch (err) {
  warnings.push(`PRODUCT_FEEDS_LIST_FAILED:${String(err?.message || 'UNKNOWN').slice(0, 60)}`);
  return {rows, warnings};
 }
 const seenUrls = new Set();
 for (const feed of feedsResp.rows) {
  if (!feed || !inUseStatus(feed.status)) continue;
  const rawUrl = feed.feed_url ?? feed.url ?? feed.download_url;
  const url = publicFeedUrl(rawUrl);
  if (!url || seenUrls.has(url.href)) continue;
  seenUrls.add(url.href);
  if (seenUrls.size > 5) break;
  try {
   // Tuyet doi khong gui Authorization/token sang host tai feed ngoai AccessTrade API.
   const res = await fetchImpl(url.href, {
    headers: {Accept: 'text/csv, application/xml, text/xml'},
    credentials: 'omit',
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs)
   });
   if (res.status !== 200) {
    await res.body?.cancel?.().catch(() => {});
    warnings.push(`PRODUCT_FEED_HTTP_${res.status}`);
    continue;
   }
   const ct = res.headers?.get?.('content-type') || '';
   const format = /(?:application|text)\/(?:[\w.+-]*\+)?xml\b/i.test(ct)
    ? 'xml'
    : (/(?:text\/csv|application\/csv)\b/i.test(ct) || /\.csv$/i.test(url.pathname) ? 'csv' : null);
   if (!format) {
    await res.body?.cancel?.().catch(() => {});
    warnings.push('PRODUCT_FEED_CONTENT_TYPE_REJECTED');
    continue;
   }
   const bodyText = await readBoundedText(res, MAX_FEED_BYTES);
   const parsed = format === 'xml' ? parseXmlFeed(bodyText) : parseCsvFeed(bodyText);
   for (const r of parsed) {
    if (!r.updated_at && !r.update_time && (feed.updated_at || feed.last_updated)) {
     r.updated_at = feed.updated_at || feed.last_updated;
    }
    rows.push(r);
   }
  } catch (err) {
   warnings.push(`PRODUCT_FEED_READ_FAILED:${String(err?.message || 'UNKNOWN').slice(0, 60)}`);
  }
 }
 return {rows, warnings};
}

async function loadOptionalExport(specifier, exportName) {
 try {
  const mod = await import(specifier);
  return typeof mod?.[exportName] === 'function' ? mod[exportName] : null;
 } catch (err) {
  if (err?.code === 'ERR_MODULE_NOT_FOUND' || /Cannot find module/i.test(String(err?.message || ''))) {
   return null;
  }
  throw err;
 }
}

async function writeJsonAtomic(filePath, payload) {
 await mkdir(dirname(filePath), {recursive: true});
 const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
 await writeFile(tmp, JSON.stringify(payload, null, 1) + '\n', 'utf8');
 await rename(tmp, filePath);
}

export async function runLazadaDeepDealsJob({
 env = process.env,
 token,
 outDir = 'state/inbox/lazada',
 outFile = null,
 minDiscountPct = DEFAULT_MIN_DISCOUNT_PCT,
 maxDiscountPct = DEFAULT_MAX_DISCOUNT_PCT,
 maxDeclaredDiffPct = DEFAULT_MAX_DECLARED_DIFF_PCT,
 minDeals = DEFAULT_MIN_DEALS,
 limit = DEFAULT_LIMIT,
 maxPages = DEFAULT_MAX_PAGES,
 maxAgeHours = DEFAULT_MAX_AGE_HOURS,
 updatedWithinHours = DEFAULT_UPDATED_WITHIN_HOURS,
 maxRuntimeMs = Infinity,
 timeoutMs = DEFAULT_TIMEOUT_MS,
 retries = DEFAULT_RETRIES,
 delayMs = DEFAULT_DELAY_MS,
 now = Date.now(),
 fetchImpl = globalThis.fetch,
 sleepImpl = ms => new Promise(r => setTimeout(r, ms)),
 guardRecordImpl,
 appendPriceHistoryImpl,
 source = 'datafeeds',
 enableProductFeedFallback = true,
 fromEnd = false,
 dryRun = false
} = {}) {
 if (!Number.isFinite(now)) throw Error('LAZADA_CLOCK_INVALID');
 if (!Number.isSafeInteger(updatedWithinHours) || updatedWithinHours < 1) throw Error('LAZADA_UPDATE_RANGE_INVALID');
 if (maxRuntimeMs !== Infinity && (!Number.isSafeInteger(maxRuntimeMs) || maxRuntimeMs < 1)) throw Error('LAZADA_RUNTIME_LIMIT_INVALID');
 const runtimeDeadline = Number.isFinite(maxRuntimeMs) ? Date.now() + maxRuntimeMs : Infinity;
 const shouldStop = () => Date.now() >= runtimeDeadline;
 const updateRange = buildAccessTradeUpdateRange(now, updatedWithinHours);
 if (!['datafeeds', 'top_products'].includes(source)) throw Error('LAZADA_SOURCE_INVALID');
 const resolvedToken = token ?? env?.ACCESSTRADE_TOKEN ?? env?.ACCESSTRADE_API_TOKEN;
 if (typeof resolvedToken !== 'string' || !resolvedToken.trim() || /[\r\n]/.test(resolvedToken)) {
  throw Error('ACCESSTRADE_TOKEN_REQUIRED');
 }
 const guardFn = guardRecordImpl !== undefined
  ? guardRecordImpl
  : await loadOptionalExport('../lib/truth-and-affiliate-guard.mjs', 'guardRecord');
 const historyFn = appendPriceHistoryImpl !== undefined
  ? appendPriceHistoryImpl
  : await loadOptionalExport('../lib/feed-price-history.mjs', 'appendFeedPriceHistory');

 const topProductsRange = source === 'top_products'
  ? {
   date_from: new Date(now - 30 * 86400000).toISOString().slice(0, 10).split('-').reverse().join('-'),
   date_to: new Date(now).toISOString().slice(0, 10).split('-').reverse().join('-')
  }
  : null;
 const fetched = await fetchAccessTradePaged({
  path: source === 'top_products' ? ACCESSTRADE_TOP_PRODUCTS_PATH : ACCESSTRADE_DATAFEEDS_PATH,
  query: source === 'top_products'
   ? {merchant: process.env.LAZADA_TOP_MERCHANT || 'lazada', ...topProductsRange}
   : {domain: 'lazada.vn', ...updateRange},
  token: resolvedToken,
  fetchImpl,
  limit: source === 'top_products' ? 16 : limit,
  maxPages,
  timeoutMs,
  retries,
  delayMs,
  sleepImpl,
  fromEnd: source === 'datafeeds' && fromEnd,
  shouldStop
 });
 const warnings = [...fetched.warnings];
 const sourceRows = source === 'top_products'
  ? fetched.rows.map(row => ({
   ...row,
   product_id: row?.product_id ?? row?.id,
   product_url: row?.link ?? row?.product_url ?? row?.url,
   image: row?.image ?? row?.image_url,
   // AccessTrade top_products publishes price (before sale) and discount (sale price).
   original_price: row?.price,
   sale_price: row?.discount
  }))
  : fetched.rows;
 const primary = collectLazadaDeepDeals(sourceRows, {
  now,
  sourceUrl: source === 'top_products'
   ? `${ACCESSTRADE_ORIGIN}${ACCESSTRADE_TOP_PRODUCTS_PATH}?merchant=${process.env.LAZADA_TOP_MERCHANT || 'lazada'}&date_from=${topProductsRange.date_from}&date_to=${topProductsRange.date_to}`
   : `${ACCESSTRADE_DATAFEEDS_ENDPOINT}&update_from=${updateRange.update_from}&update_to=${updateRange.update_to}`,
  sourceKind: source === 'top_products' ? 'ACCESSTRADE_TOP_PRODUCTS' : 'ACCESSTRADE_DATAFEED',
  minDiscountPct,
  maxDiscountPct,
  maxDeclaredDiffPct,
  maxAgeHours: Math.min(maxAgeHours, updatedWithinHours),
  guardRecordImpl: guardFn,
  requireAffiliateLink: source === 'top_products',
  useObservedAtForMissingSourceTime: source !== 'top_products'
 });
 const records = [...primary.records];
 const heldSummary = {...primary.heldSummary};
 const seenIds = new Set(records.map(r => r.id));
 let fallbackFetched = 0;
 let sourceUsed = source === 'top_products' ? 'accesstrade-top-products' : 'accesstrade-datafeed';

 if (source === 'datafeeds' && enableProductFeedFallback && records.length < minDeals && !shouldStop()) {
  const fb = await fetchProductFeedFallbackRows({
   token: resolvedToken,
   fetchImpl,
   timeoutMs,
   retries,
   delayMs,
   sleepImpl
  });
  warnings.push(...fb.warnings);
  fallbackFetched = fb.rows.length;
  if (fb.rows.length > 0) {
   const extra = collectLazadaDeepDeals(fb.rows, {
    now,
    sourceUrl: `${ACCESSTRADE_ORIGIN}${ACCESSTRADE_PRODUCT_FEEDS_PATH}?campaign_id=${LAZADA_CAMPAIGN_ID}`,
    sourceKind: 'ACCESSTRADE_PRODUCT_FEED',
    minDiscountPct,
    maxDiscountPct,
    maxDeclaredDiffPct,
    maxAgeHours: Math.min(maxAgeHours, updatedWithinHours),
    guardRecordImpl: guardFn
   });
   let added = 0;
   for (const rec of extra.records) {
    if (seenIds.has(rec.id)) {
     heldSummary.DUPLICATE_PRODUCT = (heldSummary.DUPLICATE_PRODUCT || 0) + 1;
     continue;
    }
    seenIds.add(rec.id);
    records.push(rec);
    added++;
   }
   for (const [k, v] of Object.entries(extra.heldSummary)) {
    heldSummary[k] = (heldSummary[k] || 0) + v;
   }
   if (added > 0) {
    sourceUsed = primary.records.length > 0
     ? 'accesstrade-datafeed+product-feed'
     : 'accesstrade-product-feed';
    records.sort((a, b) => {
     if (b.discountPct !== a.discountPct) return b.discountPct - a.discountPct;
     const dt = Date.parse(b.source_updated_at) - Date.parse(a.source_updated_at);
     if (dt !== 0) return dt;
     return a.id.localeCompare(b.id);
    });
   }
  }
 }

 const effectiveMin = Math.max(1, Number.isInteger(minDeals) ? minDeals : DEFAULT_MIN_DEALS);
 const status = records.length === 0
  ? 'ZERO_DEALS'
  : (records.length >= effectiveMin ? 'OK' : 'BELOW_MIN_DEALS');
 const ok = records.length >= effectiveMin;
 const obsIso = new Date(now).toISOString();
 const day = obsIso.slice(0, 10);
 const dailyFile = join(outDir, `deals-${day}.json`);
 const latestFile = join(outDir, 'deals-latest.json');
 const payload = {
  schema: LAZADA_DEALS_SCHEMA,
  job: 'deal-lazada',
  platform: 'lazada',
  domain: 'lazada.vn',
  observed_at: obsIso,
  update_from: updateRange.update_from,
  update_to: updateRange.update_to,
  source: sourceUsed,
  fixtureOnly: false,
  status,
  min_discount_pct: minDiscountPct,
  max_discount_pct: maxDiscountPct,
  min_required: effectiveMin,
  api_total: fetched.total,
  pages_fetched: fetched.pagesFetched,
  total_fetched: fetched.fetched + fallbackFetched,
  count: records.length,
  records,
  held_summary: heldSummary,
  warnings
 };

 const writtenFiles = [];
 if (!dryRun && records.length > 0) {
  await writeJsonAtomic(dailyFile, payload);
  writtenFiles.push(dailyFile);
  await writeJsonAtomic(latestFile, payload);
  writtenFiles.push(latestFile);
  if (outFile && resolve(outFile) !== resolve(dailyFile) && resolve(outFile) !== resolve(latestFile)) {
   await writeJsonAtomic(outFile, payload);
   writtenFiles.push(outFile);
  }
  if (typeof historyFn === 'function') {
   try {
    await historyFn(records);
   } catch (err) {
    warnings.push(`PRICE_HISTORY_APPEND_FAILED:${String(err?.message || 'UNKNOWN').slice(0, 60)}`);
   }
  }
 }

 return {
  ok,
  status,
  count: records.length,
  min_required: effectiveMin,
  api_total: fetched.total,
  pages_fetched: fetched.pagesFetched,
  total_fetched: fetched.fetched + fallbackFetched,
  file: dailyFile,
  latestFile,
  writtenFiles,
  records,
  held_summary: heldSummary,
  warnings
 };
}

export function parseCliArgs(argv) {
 const opts = {};
 const valueFlags = {
  '--out-dir': 'outDir',
  '--source': 'source',
  '--out': 'outFile',
  '--min-discount': 'minDiscountPct',
  '--max-discount': 'maxDiscountPct',
  '--min-deals': 'minDeals',
  '--limit': 'limit',
  '--max-pages': 'maxPages',
  '--max-age-hours': 'maxAgeHours',
  '--updated-within-hours': 'updatedWithinHours',
  '--max-runtime-ms': 'maxRuntimeMs',
  '--delay-ms': 'delayMs',
  '--probe-stride': 'probeStride',
  '--now': 'now'
 };
 const boolFlags = {
  '--dry-run': 'dryRun',
  '--strict-min': 'strictMin',
  '--no-product-feed-fallback': 'noProductFeedFallback',
  '--from-end': 'fromEnd',
  '--probe': 'probe'
 };
 for (let i = 0; i < argv.length; i++) {
  const flag = argv[i];
  if (Object.hasOwn(boolFlags, flag)) {
   opts[boolFlags[flag]] = true;
   continue;
  }
  const key = valueFlags[flag];
  const val = argv[++i];
  if (!key || !val || val.startsWith('--')) throw Error('LAZADA_DEALS_ARGUMENT_INVALID');
  if (key === 'now') {
   const ms = parseTimestampMs(val);
   if (!Number.isFinite(ms)) throw Error('LAZADA_DEALS_ARGUMENT_INVALID');
   opts.now = ms;
  } else if (['minDiscountPct', 'maxDiscountPct', 'minDeals', 'limit', 'maxPages', 'maxAgeHours', 'updatedWithinHours', 'maxRuntimeMs', 'delayMs', 'probeStride'].includes(key)) {
   const n = Number(val);
   if (!Number.isSafeInteger(n) || n < 0 || (key !== 'delayMs' && n === 0)) {
    throw Error('LAZADA_DEALS_ARGUMENT_INVALID');
   }
   opts[key] = n;
  } else {
   opts[key] = val;
  }
 }
 if (opts.noProductFeedFallback) {
  opts.enableProductFeedFallback = false;
  delete opts.noProductFeedFallback;
 }
 return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
 try {
  const cli = parseCliArgs(process.argv.slice(2));
   if (cli.probe) {
    const token = process.env.ACCESSTRADE_TOKEN ?? process.env.ACCESSTRADE_API_TOKEN;
    const {probeStride = 200, limit = DEFAULT_LIMIT, now = Date.now(), timeoutMs = 30000, retries = 2, delayMs = 200} = cli;
    const result = await probeAccessTradeUpdateTimes({token, stride: probeStride, limit, now, timeoutMs, retries, delayMs});
    process.stdout.write(JSON.stringify({job: 'lazada-update-time-probe', ...result}) + '\n');
    process.exitCode = result.sample_errors.length ? 2 : 0;
   } else {
  const strictMin = cli.strictMin === true;
  delete cli.strictMin;
  const r = await runLazadaDeepDealsJob(cli);
  process.stdout.write(JSON.stringify({
   job: 'lazada-deep-deals',
   status: r.status,
   ok: r.ok,
   api_total: r.api_total,
   pages_fetched: r.pages_fetched,
   update_from: r.update_from,
   update_to: r.update_to,
   total_fetched: r.total_fetched,
   count: r.count,
   records: r.count,
   min_required: r.min_required,
   held_summary: r.held_summary,
   warnings: r.warnings,
   out: r.writtenFiles
  }) + '\n');
  if (r.count === 0 || (strictMin && !r.ok)) {
   process.exitCode = 2;
  } else {
   process.exitCode = 0;
  }
   }
 } catch (err) {
  const safeCode = /^[A-Z0-9_]+$/.test(String(err?.message || '')) ? err.message : 'LAZADA_DEEP_DEALS_FAILED';
  process.stderr.write(`${safeCode}\n`);
  process.exitCode = 1;
 }
}
