// platform-coupons-job.mjs (02/12, B1): real public platform-wide copy-code monetary vouchers (Shopee, Tiki, Lazada, TikTok Shop).
// Why: AccessTrade /v1/offers_informations/coupon currently returns 100% shop-scoped monetary codes for Shopee and Tiki,
// leaving bestCouponByBasket (100K/300K/500K) empty. This job collects real, unmasked, non-shop platform vouchers
// with explicit min_spend, monetary benefit (amount or pct+max_discount), and real future expiry.
// Sources (100% public structured JSON, primary + fallback mirror):
//   1. api-portal.bloggiamgia.vn/api/voucher (real Shopee/Tiki/Lazada/TikTok platform vouchers with official shopee.vn/voucher/details links)
//   2. api.piggi.vn/api/voucher (mirror fallback if primary fails or returns incomplete)
// Hard honesty rules:
//   - NEVER count a shop voucher as platform_wide (reject isVoucherShop=true, shop_id>0, "[Shop]-" titles, or single-shop/bookstore/store text)
//   - NEVER invent codes, amounts, minimums, or expiry dates
//   - NEVER accept masked codes (XXX, ***, ???), freeship-only, upto-only, new-user-only, expired, or not-yet-started vouchers
//   - Every emitted record passes guardRecord() with JayT's approved AccessTrade affiliate deep link
// Output: state/inbox/platform-coupons/coupons-YYYY-MM-DD.json {schema: 'platform-coupons-v1', ...}.
// Usage: node scripts/platform-coupons-job.mjs [--out-dir state/inbox/platform-coupons]
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {isUptoAmountOnlyHeadline} from '../lib/coupon-upto-classifier.mjs';

export const PLATFORM_COUPONS_SCHEMA = 'platform-coupons-v1';
export const PUBLISHER_ID = String(permissions.publisherId || '7056405346456083290');

export const PLATFORM_COUPON_SOURCES = Object.freeze({
 primary: 'https://api-portal.bloggiamgia.vn/api/voucher?page=1&pageSize=100',
 mirror: 'https://api.piggi.vn/api/voucher?page=1&pageSize=100'
});

const PLATFORM_CONFIG = Object.freeze({
 shopee: {
  domain: 'shopee.vn',
  hostRe: /(?:^|\.)shopee\.vn$/i,
  campaignId: permissions.channels?.shopee?.campaignId || '4751584435713464237',
  defaultDest: 'https://shopee.vn/m/ma-giam-gia',
  displayName: 'Shopee'
 },
 tiki: {
  domain: 'tiki.vn',
  hostRe: /(?:^|\.)tiki\.vn$/i,
  campaignId: permissions.channels?.tiki?.campaignId || '4348614231480407268',
  defaultDest: 'https://tiki.vn/khuyen-mai/ma-giam-gia',
  displayName: 'Tiki'
 },
 lazada: {
  domain: 'lazada.vn',
  hostRe: /(?:^|\.)lazada\.vn$/i,
  campaignId: permissions.channels?.lazada?.campaignId || '5087153089503673507',
  defaultDest: 'https://www.lazada.vn/voucher/',
  displayName: 'Lazada'
 },
 tiktokshop: {
  domain: 'tiktok.com',
  hostRe: /(?:^|\.)tiktok\.com$/i,
  campaignId: permissions.channels?.tiktokshop?.campaignId || '6648523843406889655',
  defaultDest: 'https://shop.tiktok.com/vn/',
  displayName: 'TikTok Shop'
 }
});

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const DAY_MS = 24 * 3600000;
const MAX_FUTURE_MS = 400 * DAY_MS;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_RETRIES = 2;
const MIN_OFFERS_DEFAULT = 1;

const FORBIDDEN_RE = /(?:hoa\s*hồng|commission|thực\s*phẩm\s*chức\s*năng|\btpcn\b|cá\s*cược|crypto|cho\s*vay)/iu;
const NEW_USER_RE = /(?:bạn\s*mới|khách\s*(?:hàng\s*)?mới|đơn\s*(?:hàng\s*)?đầu(?:\s*tiên)?|lần\s*đầu\s*(?:mua|đặt|thanh\s*toán|liên\s*kết)|thành\s*viên\s*mới|tài\s*khoản\s*mới|mum'?s\s*club|new\s*user)/iu;
const FREESHIP_ONLY_RE = /(?:freeship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng)|phí\s*vận\s*chuyển|phí\s*ship)/iu;
const MASKED_CODE_RE = /(?:X{3,}|\*{2,}|\?{2,}|\.{3,})/i;
const VALID_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/i;

// Strict single-shop detector: NEVER allow a shop/seller/bookstore/store voucher to be marked platform_wide.
// Uses negative Unicode letter/digit lookahead after "shop" so "Voucher Shopee" never false-positives.
const TITLE_SHOP_PREFIX_RE = /^\[(?!shopee\]|tiki\]|lazada\]|tiktok(?:\s*shop)?\]|toàn\s*sàn\]|mall\]|thanh\s*toán\])[^\]]+\]\s*-/iu;
const SINGLE_SHOP_TEXT_RE = /(?:^|\s)(?:mã\s+shop(?![\p{L}\d])|voucher\s+(?:của\s+)?shop(?![\p{L}\d])|chỉ\s+áp(?:\s+dụng)?\s+(?:cho|tại)\s+(?:shop(?![\p{L}\d])|gian\s+hàng|cửa\s+hàng|nhà\s+sách)|áp(?:\s+dụng)?\s+(?:cho|tại)\s+(?:sản\s+phẩm\s+của\s+)?(?:shop(?![\p{L}\d])\s+\S|gian\s+hàng|cửa\s+hàng|nhà\s+sách)|sản\s+phẩm\s+của\s+(?:shop(?![\p{L}\d])|gian\s+hàng|nhà\s+sách|cửa\s+hàng))/iu;

const cleanText = s => String(s ?? '')
 .replace(/<[^>]*>/g, ' ')
 .replace(/[!]+/g, '.')
 .replace(/\bnhé\b/giu, '')
 .replace(/\s+/g, ' ')
 .trim();

export function normalizePlatformKey(supplier) {
 const slug = String(supplier?.slug ?? supplier ?? '').trim().toLowerCase();
 const name = String(supplier?.name ?? '').trim().toLowerCase();
 if (slug === 'shopee' || name === 'shopee') return 'shopee';
 if (slug === 'tiki' || slug === 'tikivn' || name === 'tiki') return 'tiki';
 if (slug === 'lazada' || name === 'lazada') return 'lazada';
 if (slug === 'tiktok' || slug === 'tiktok-shop' || slug === 'tiktokshop' || name === 'tiktok shop') return 'tiktokshop';
 return null;
}

export function isShopScopedPortalVoucher(row) {
 if (!row || typeof row !== 'object') return true;
 if (row.isVoucherShop === true || row.is_voucher_shop === true) return true;
 const shopId = row.shopId ?? row.shop_id;
 if (shopId !== undefined && shopId !== null && String(shopId).trim() !== '' && String(shopId).trim() !== '0') return true;
 const title = cleanText(row.title || row.name || '');
 const note = cleanText(row.note || '');
 const longDesc = cleanText(row.longDescription || row.long_description || row.description || '');
 const terms = cleanText(row.usageTerms || row.terms || '');
 if (TITLE_SHOP_PREFIX_RE.test(title)) return true;
 if (SINGLE_SHOP_TEXT_RE.test(`${title} ${note} ${longDesc} ${terms}`)) return true;
 return false;
}

export function wrapPlatformAffiliateUrl(platform, detailUrl) {
 const cfg = PLATFORM_CONFIG[platform];
 if (!cfg) return null;
 let cleanDest = cfg.defaultDest;
 if (typeof detailUrl === 'string' && detailUrl.trim()) {
  try {
   const u = new URL(detailUrl.trim());
   if (u.protocol === 'https:' && !u.username && !u.password && !u.port && cfg.hostRe.test(u.hostname)) {
    u.hash = '';
    cleanDest = u.toString();
   }
  } catch { /* fallback to default platform voucher page */ }
 }
 return {
  destination_url: cleanDest,
  affiliate_url: `https://go.isclix.com/deep_link/${PUBLISHER_ID}/${cfg.campaignId}?url=${encodeURIComponent(cleanDest)}`
 };
}

function parseIntSafe(v) {
 if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
 const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.-]/g, ''));
 return Number.isSafeInteger(n) ? n : null;
}

function fmtVndVi(n) {
 return `${Number(n).toLocaleString('vi-VN')}đ`;
}

function fmtDateVn(ms) {
 const d = new Date(ms + 7 * 3600000);
 const dd = String(d.getUTCDate()).padStart(2, '0');
 const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
 const yyyy = d.getUTCFullYear();
 return `${dd}/${mm}/${yyyy}`;
}

export function parsePortalVoucherRow(row, {now = Date.now(), sourceLabel = 'bloggiamgia.vn', sourceUrl = PLATFORM_COUPON_SOURCES.primary} = {}) {
 if (!row || typeof row !== 'object') return {dropped: 'INVALID_ROW'};
 const platform = normalizePlatformKey(row.supplier ?? row.platform);
 if (!platform) return {dropped: 'UNSUPPORTED_PLATFORM'};

 const rawCode = typeof (row.voucherCode ?? row.code) === 'string' ? String(row.voucherCode ?? row.code).trim() : '';
 if (!rawCode) return {dropped: 'NO_CODE'};
 if (!VALID_CODE_RE.test(rawCode) || MASKED_CODE_RE.test(rawCode)) return {dropped: 'INVALID_OR_MASKED_CODE'};

 if (row.status && String(row.status).toLowerCase() !== 'publish' && String(row.status).toLowerCase() !== 'active') {
  return {dropped: 'INACTIVE_STATUS'};
 }

 if (isShopScopedPortalVoucher(row)) return {dropped: 'SHOP_VOUCHER'};

 const title = cleanText(row.title || row.name || '');
 const note = cleanText(row.note || '');
 const longDesc = cleanText(row.longDescription || row.long_description || '');
 const catTitle = cleanText(row.voucherCategory?.title || '');
 const catSlug = String(row.voucherCategory?.slug || '').toLowerCase();
 const fullBlob = `${title} ${note} ${longDesc} ${catTitle}`;

 if (!title) return {dropped: 'TITLE_MISSING'};
 if (FORBIDDEN_RE.test(fullBlob)) return {dropped: 'FORBIDDEN_CONTENT'};
 if (NEW_USER_RE.test(fullBlob) || (row.targetUser && NEW_USER_RE.test(String(row.targetUser)))) {
  return {dropped: 'NEW_USER_ONLY'};
 }
 if (catSlug === 'freeship' || (FREESHIP_ONLY_RE.test(`${title} ${catTitle}`) && !/giảm\s+\d+\s*%/iu.test(title))) {
  return {dropped: 'FREESHIP_ONLY'};
 }

 const expMs = Date.parse(row.expiredAt ?? row.expires_at ?? '');
 if (!Number.isFinite(expMs) || expMs <= now + DAY_MS || expMs > now + MAX_FUTURE_MS) {
  return {dropped: 'EXPIRY_OUT_OF_WINDOW'};
 }
 const startRaw = row.startAt ?? row.start_at;
 if (startRaw) {
  const startMs = Date.parse(startRaw);
  if (Number.isFinite(startMs) && startMs > now) return {dropped: 'NOT_STARTED'};
 }

 const rawType = String(row.voucherType ?? row.discount_type ?? '').toLowerCase();
 const isPct = rawType === 'percent' || rawType === 'percentage';
 const amount = parseIntSafe(row.voucherAmount ?? row.discount_value);
 const maxDiscount = parseIntSafe(row.maxDiscount ?? row.max_discount);
 const minSpend = parseIntSafe(row.minSpend ?? row.min_spend);

 if (minSpend === null || minSpend < 0 || minSpend > 100000000) return {dropped: 'MIN_SPEND_INVALID'};

 let discount_vnd = null;
 let discount_pct = null;
 let max_discount_vnd = null;

 if (isPct) {
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 90) return {dropped: 'PERCENT_INVALID'};
  if (!Number.isSafeInteger(maxDiscount) || maxDiscount < 5000 || maxDiscount > 50000000) return {dropped: 'PERCENT_CAP_MISSING'};
  discount_pct = amount;
  max_discount_vnd = maxDiscount;
 } else {
  if (isUptoAmountOnlyHeadline(title)) return {dropped: 'UPTO_ONLY'};
  const fixedVal = (Number.isSafeInteger(amount) && amount >= 5000) ? amount : null;
  if (!fixedVal || fixedVal > 50000000) return {dropped: 'AMOUNT_INVALID'};
  if (minSpend > 0 && fixedVal >= minSpend) return {dropped: 'DISCOUNT_EXCEEDS_MIN'};
  discount_vnd = fixedVal;
 }

 const wrapped = wrapPlatformAffiliateUrl(platform, row.detailLink ?? row.detail_link);
 if (!wrapped) return {dropped: 'AFFILIATE_WRAP_FAILED'};

 const cfg = PLATFORM_CONFIG[platform];
 const observedIso = new Date(now).toISOString();
 const expIso = new Date(expMs).toISOString();
 const benefitText = isPct
  ? `Giảm ${discount_pct}% tối đa ${fmtVndVi(max_discount_vnd)}`
  : `Giảm ${fmtVndVi(discount_vnd)}`;
 const minText = minSpend > 0 ? `đơn từ ${fmtVndVi(minSpend)}` : 'đơn từ 0đ';
 const programLabel = catTitle && !/^toàn\s*sàn$/iu.test(catTitle) ? catTitle : 'Toàn sàn';
 const cleanTitle = `Mã ${cfg.displayName} ${rawCode} · ${benefitText} ${minText}`;
 const applicability = longDesc || note || `Áp cho nhóm ${programLabel} trên ${cfg.displayName}.`;
 const cleanTerms = /hsd|hạn\s+\d/iu.test(applicability)
  ? applicability.replace(/\.\.+/g, '.').trim()
  : `${applicability} Hạn ${fmtDateVn(expMs)}.`.replace(/\.\.+/g, '.').trim();

 // Verify with JayT truth & affiliate guard before accepting.
 const guardInput = {
  id: `${platform}:platform-${rawCode.toLowerCase()}`,
  platform,
  merchant: platform,
  code: rawCode,
  title: cleanTitle,
  description: cleanTerms,
  affiliate_url: wrapped.affiliate_url,
  source_url: wrapped.destination_url,
  observed_at: observedIso,
  expires_at: expIso,
  expiry_known: true,
  discount_value: discount_vnd,
  discount_percentage: discount_pct,
  max_value: max_discount_vnd,
  minimum_spend: minSpend,
  scope: 'toan_san',
  shop_id: null
 };
 const gate = guardRecord(guardInput, {now, config: permissions});
 if (gate.status !== 'AVAILABLE') return {dropped: `GUARD_${gate.reasons.join('_')}`};

 return {
  offer: {
   id: `${platform}:platform-${rawCode.toLowerCase()}`,
   slug: `${platform}-${rawCode.toLowerCase()}`,
   platform,
   code: rawCode,
   title: cleanTitle,
   terms: cleanTerms,
   scope: 'platform_wide',
   program: programLabel,
   kind: isPct ? 'PERCENT' : 'AMOUNT',
   discount_vnd,
   discount_pct,
   max_discount_vnd,
   min_spend_vnd: minSpend,
   min_known: true,
   is_freeship: false,
   upto: false,
   expires_at: expIso,
   observed_at: observedIso,
   destination_url: wrapped.destination_url,
   affiliate_url: wrapped.affiliate_url,
   source: sourceLabel,
   source_url: wrapped.destination_url || sourceUrl,
   provider_id: row.id != null ? String(row.id) : null
  }
 };
}

export function collectPlatformCouponsFromRows(rows, opts = {}) {
 const now = opts.now ?? Date.now();
 const seen = new Set();
 const offers = [];
 const dropped = {};
 const bump = reason => { dropped[reason] = (dropped[reason] || 0) + 1; };

 for (const row of Array.isArray(rows) ? rows : []) {
  const res = parsePortalVoucherRow(row, {
   now,
   sourceLabel: opts.sourceLabel ?? 'bloggiamgia.vn',
   sourceUrl: opts.sourceUrl ?? PLATFORM_COUPON_SOURCES.primary
  });
  if (res.dropped) {
   bump(res.dropped);
   continue;
  }
  const key = `${res.offer.platform}:${res.offer.code.toUpperCase()}`;
  if (seen.has(key)) {
   bump('DUPLICATE_CODE');
   continue;
  }
  seen.add(key);
  offers.push(res.offer);
 }

 offers.sort((a, b) => {
  if (a.platform !== b.platform) return a.platform.localeCompare(b.platform);
  const minDiff = (a.min_spend_vnd ?? 0) - (b.min_spend_vnd ?? 0);
  if (minDiff !== 0) return minDiff;
  const valA = a.discount_vnd ?? a.max_discount_vnd ?? 0;
  const valB = b.discount_vnd ?? b.max_discount_vnd ?? 0;
  return valB - valA || a.code.localeCompare(b.code);
 });

 const counts_by_platform = {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0};
 for (const o of offers) counts_by_platform[o.platform] = (counts_by_platform[o.platform] || 0) + 1;

 return {offers, dropped, counts_by_platform};
}

async function fetchJsonWithRetry(url, {fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, retries = DEFAULT_RETRIES} = {}) {
 let lastErr = null;
 for (let attempt = 0; attempt <= retries; attempt++) {
  try {
   const res = await fetchImpl(url, {
    headers: {'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'vi-VN,vi;q=0.9'},
    signal: AbortSignal.timeout(timeoutMs)
   });
   if (!res.ok) throw new Error(`HTTP_${res.status}`);
   return await res.json();
  } catch (err) {
   lastErr = err;
   if (attempt < retries) await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
  }
 }
 throw lastErr;
}

function extractPortalRows(payload) {
 if (Array.isArray(payload?.data?.data)) return payload.data.data;
 if (Array.isArray(payload?.data)) return payload.data;
 if (Array.isArray(payload)) return payload;
 return [];
}

export async function runPlatformCouponsJob({
 outDir = 'state/inbox/platform-coupons',
 now = Date.now(),
 minOffers = MIN_OFFERS_DEFAULT,
 fetchImpl = globalThis.fetch,
 timeoutMs = DEFAULT_TIMEOUT_MS,
 retries = DEFAULT_RETRIES,
 writeOutput = true
} = {}) {
 const observedIso = new Date(now).toISOString();
 const vnDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now));
 const warnings = [];
 const sourceStats = [];
 const mergedRows = [];

 const feedSpecs = [
  {name: 'bloggiamgia-portal', label: 'bloggiamgia.vn', url: PLATFORM_COUPON_SOURCES.primary},
  {name: 'piggi-portal', label: 'piggi.vn', url: PLATFORM_COUPON_SOURCES.mirror}
 ];

 for (const spec of feedSpecs) {
  // Query mirror only if primary failed or returned 0 rows (both share the same upstream catalog).
  if (spec.name === 'piggi-portal' && mergedRows.length > 0) {
   sourceStats.push({source: spec.name, skipped: true, reason: 'PRIMARY_OK'});
   continue;
  }
  try {
   const payload = await fetchJsonWithRetry(spec.url, {fetchImpl, timeoutMs, retries});
   const rows = extractPortalRows(payload);
   sourceStats.push({source: spec.name, ok: true, raw_rows: rows.length});
   for (const r of rows) mergedRows.push({...r, __sourceLabel: spec.label, __sourceUrl: spec.url});
  } catch (err) {
   const msg = `${spec.name}:${String(err?.message || err).slice(0, 80)}`;
   warnings.push(msg);
   sourceStats.push({source: spec.name, ok: false, error: msg});
  }
 }

 const primaryLabel = mergedRows[0]?.__sourceLabel || 'bloggiamgia.vn';
 const primaryUrl = mergedRows[0]?.__sourceUrl || PLATFORM_COUPON_SOURCES.primary;
 const collected = collectPlatformCouponsFromRows(mergedRows, {now, sourceLabel: primaryLabel, sourceUrl: primaryUrl});

 const ok = collected.offers.length >= minOffers;
 const status = ok ? 'OK' : 'BELOW_MIN_OFFERS';
 const code = ok ? 'OK' : (collected.offers.length === 0 ? 'ZERO_OFFERS' : 'BELOW_MIN_OFFERS');

 const doc = {
  schema: PLATFORM_COUPONS_SCHEMA,
  observed_at: observedIso,
  date_vn: vnDate,
  fixtureOnly: false,
  status,
  code,
  count: collected.offers.length,
  counts_by_platform: collected.counts_by_platform,
  sources: sourceStats,
  dropped: collected.dropped,
  warnings,
  offers: collected.offers
 };

 let file = null;
 if (writeOutput) {
  const dir = resolve(outDir);
  await mkdir(dir, {recursive: true});
  file = join(dir, `coupons-${vnDate}.json`);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(doc, null, 1) + '\n', 'utf8');
  await rename(tmp, file);
 }

 return {
  ok,
  status,
  code,
  file,
  count: collected.offers.length,
  counts_by_platform: collected.counts_by_platform,
  dropped: collected.dropped,
  warnings,
  offers: collected.offers
 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
 const args = process.argv.slice(2);
 const getArg = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
 };
 const outDir = getArg('--out-dir', 'state/inbox/platform-coupons');
 const minOffers = Number(getArg('--min-offers', String(MIN_OFFERS_DEFAULT)));
 runPlatformCouponsJob({outDir, minOffers})
  .then(res => {
   console.log(JSON.stringify({
    schema: PLATFORM_COUPONS_SCHEMA,
    status: res.status,
    code: res.code,
    count: res.count,
    counts_by_platform: res.counts_by_platform,
    dropped: res.dropped,
    warnings: res.warnings,
    file: res.file
   }));
   if (!res.ok) process.exitCode = 2;
  })
  .catch(err => {
   console.error('PLATFORM_COUPONS_FAILED', err?.message || err);
   process.exitCode = 1;
  });
}
