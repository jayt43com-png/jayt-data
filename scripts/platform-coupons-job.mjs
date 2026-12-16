// platform-coupons-job.mjs (02-03/12, B1): official-first platform & program copy-code vouchers + Tiki platform Freeship offers.
// Source priority (100% real public data, explicit source attribution):
//   1. Official feeds FIRST (AccessTrade local captures: state/cloud/results/coupon-shopee-gates.json, state/raw-feed-samples/vouchers-tikivn.json)
//   2. Public structured aggregators SECOND (api-portal.bloggiamgia.vn/api/voucher, mirror api.piggi.vn/api/voucher)
//   3. Public Tiki platform-wide Freeship offers (iprice.vn WP REST ?dealstore=24 -> platform_freeship_offers[], shipping_only, never in bestCouponByBasket)
// Hard honesty rules (TĐH 03/12):
//   - Selective-program vouchers ("một số sản phẩm", "sản phẩm nhất định", "sản phẩm tham gia", "có nhãn", "chương trình", "Shopee Xử Lý", "Shop nổi bật", "Shop triển vọng")
//     MUST be classified as scope: 'chuong_trinh', NEVER 'platform_wide' and NEVER eligible for bestCouponByBasket.
//   - Only vouchers explicitly applying to whole-platform orders without selective/shop/club/new-user restriction get scope: 'platform_wide'.
//   - Single-shop vouchers are strictly rejected (SHOP_VOUCHER).
//   - Masked codes (XXX/***/???), new-user-only, freeship-only (in copy-code list), upto-only, expired, or not-yet-started vouchers are strictly rejected.
// Output: state/inbox/platform-coupons/coupons-YYYY-MM-DD.json {schema: 'platform-coupons-v1', ...}.
// Usage: node scripts/platform-coupons-job.mjs [--out-dir state/inbox/platform-coupons]
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {isSelectiveProgramText, isUptoAmountOnlyHeadline, parseVndMoneyToken} from '../lib/coupon-upto-classifier.mjs';
import {normalizeVoucherConditions, voucherConditionCoverage} from '../lib/voucher-conditions.mjs';

export const PLATFORM_COUPONS_SCHEMA = 'platform-coupons-v1';
export const PUBLISHER_ID = String(permissions.publisherId || '7056405346456083290');

export const PLATFORM_COUPON_SOURCES = Object.freeze({
 officialShopeeGates: 'state/cloud/results/coupon-shopee-gates.json',
 officialTikiVouchers: 'state/raw-feed-samples/vouchers-tikivn.json',
 aggregatorPrimary: 'https://api-portal.bloggiamgia.vn/api/voucher?page=1&pageSize=100',
 aggregatorMirror: 'https://api.piggi.vn/api/voucher?page=1&pageSize=100',
 ipriceTikiWpApi: 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=24&per_page=30&_fields=id,link,title'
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
const NEW_USER_RE = /(?:bạn\s*mới|khách\s*(?:hàng\s*)?mới|đơn\s*(?:hàng\s*)?đầu(?:\s*tiên)?|lần\s*đầu\s*(?:mua|đặt|thanh\s*toán|liên\s*kết)|thành\s*viên\s*mới|tài\s*khoản\s*mới|mum'?s\s*club|beauty\s*club|home\s*club|new\s*user)/iu;
const FREESHIP_ONLY_RE = /(?:freeship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng)|phí\s*vận\s*chuyển|phí\s*ship)/iu;
const MASKED_CODE_RE = /(?:X{3,}|\*{2,}|\?{2,}|\.{3,})/i;
const VALID_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/i;
const EXPLICIT_PLATFORM_WIDE_RE = /(?:toàn\s*sàn|mọi\s*đơn(?:\s*hàng)?|tất\s*cả\s*(?:sản\s*phẩm|đơn\s*hàng))/iu;

// Strict single-shop detector: NEVER allow a shop/seller/bookstore/store voucher to pass as platform_wide or chuong_trinh.
// Uses negative Unicode letter/digit lookahead after "shop" so "Voucher Shopee" never false-positives.
const TITLE_SHOP_PREFIX_RE = /^\[(?!shopee\]|tiki\]|lazada\]|tiktok(?:\s*shop)?\]|toàn\s*sàn\]|mall\]|thanh\s*toán\])[^\]]+\]\s*-/iu;
const SINGLE_SHOP_TEXT_RE = /(?:^|\s)(?:mã\s+shop(?![\p{L}\d])|voucher\s+(?:của\s+)?shop(?![\p{L}\d])|chỉ\s+áp(?:\s+dụng)?\s+(?:cho|tại)\s+(?:shop(?![\p{L}\d])|gian\s+hàng|cửa\s+hàng|nhà\s+sách)|áp(?:\s+dụng)?\s+(?:cho|tại)\s+(?:sản\s+phẩm\s+của\s+)?(?:shop(?![\p{L}\d])\s+\S|gian\s+hàng|cửa\s+hàng|nhà\s+sách)|sản\s+phẩm\s+của\s+(?:shop(?![\p{L}\d])|gian\s+hàng|nhà\s+sách|cửa\s+hàng))/iu;

const decodeHtml = s => String(s ?? '')
 .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
 .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
 .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#039;/g, "'");

const cleanText = s => decodeHtml(s)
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

export function isSelectiveProgramVoucher(row) {
 if (!row || typeof row !== 'object') return true;
 if (row.isSelectiveVoucher === true || row.is_selective_voucher === true) return true;
 const parts = [
  row.title, row.name, row.note, row.longDescription, row.long_description,
  row.description, row.usageTerms, row.terms, row.voucherCategory?.title, row.voucherCategory?.slug
 ].map(cleanText).join(' ');
 return isSelectiveProgramText(parts);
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

export function parsePortalVoucherRow(row, {
 now = Date.now(),
 sourceLabel = 'bloggiamgia.vn (tổng hợp)',
 sourceUrl = PLATFORM_COUPON_SOURCES.aggregatorPrimary,
 sourceTier = 'aggregator'
} = {}) {
 if (!row || typeof row !== 'object') return {dropped: 'INVALID_ROW'};
 const platform = normalizePlatformKey(row.supplier ?? row.platform ?? row.merchant);
 if (!platform) return {dropped: 'UNSUPPORTED_PLATFORM'};

 const rawCode = typeof (row.voucherCode ?? row.code ?? row.coupons?.[0]?.coupon_code) === 'string'
  ? String(row.voucherCode ?? row.code ?? row.coupons?.[0]?.coupon_code).trim()
  : '';
 if (!rawCode) return {dropped: 'NO_CODE'};
 if (!VALID_CODE_RE.test(rawCode) || MASKED_CODE_RE.test(rawCode)) return {dropped: 'INVALID_OR_MASKED_CODE'};

 if (row.status != null && typeof row.status === 'string' && !['publish', 'active', 'available'].includes(row.status.toLowerCase())) {
  return {dropped: 'INACTIVE_STATUS'};
 }

 if (isShopScopedPortalVoucher(row)) return {dropped: 'SHOP_VOUCHER'};

 const title = cleanText(row.title || row.name || '');
 const note = cleanText(row.note || '');
 const longDesc = cleanText(row.longDescription || row.long_description || row.description || row.content || row.coupons?.[0]?.coupon_desc || '');
 const catTitle = cleanText(row.voucherCategory?.title || '');
 const catSlug = String(row.voucherCategory?.slug || '').toLowerCase();
 const fullBlob = `${title} ${note} ${longDesc} ${catTitle}`;

 if (!title) return {dropped: 'TITLE_MISSING'};
 if (FORBIDDEN_RE.test(fullBlob)) return {dropped: 'FORBIDDEN_CONTENT'};
 if (NEW_USER_RE.test(fullBlob) || (row.targetUser && NEW_USER_RE.test(String(row.targetUser)))) {
  return {dropped: 'NEW_USER_ONLY'};
 }
 if (catSlug === 'freeship' || /^FSV-/i.test(rawCode) || (FREESHIP_ONLY_RE.test(`${title} ${catTitle}`) && !/giảm\s+\d+\s*%/iu.test(title))) {
  return {dropped: 'FREESHIP_ONLY'};
 }

 const rawEnd = String(row.expiredAt ?? row.expires_at ?? row.end_time ?? '').trim().replace(/\//g, '-');
 const expMs = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? Date.parse(`${rawEnd}T16:59:59.000Z`) : Date.parse(rawEnd);
 if (!Number.isFinite(expMs) || expMs <= now + DAY_MS || expMs > now + MAX_FUTURE_MS) {
  return {dropped: 'EXPIRY_OUT_OF_WINDOW'};
 }
 const startRaw = row.startAt ?? row.start_at ?? row.start_time;
 if (startRaw) {
  const startMs = Date.parse(String(startRaw).replace(/\//g, '-'));
  if (Number.isFinite(startMs) && startMs > now) return {dropped: 'NOT_STARTED'};
 }

 const rawType = String(row.voucherType ?? row.discount_type ?? '').toLowerCase();
 const rawPct = parseIntSafe(row.discount_percentage ?? (rawType === 'percent' || rawType === 'percentage' ? row.voucherAmount : null));
 const isPct = rawType === 'percent' || rawType === 'percentage' || (Number.isSafeInteger(rawPct) && rawPct > 0);
 const amount = parseIntSafe(row.voucherAmount ?? row.discount_value);
 const maxDiscount = parseIntSafe(row.maxDiscount ?? row.max_discount ?? row.max_value);
 const minSpend = parseIntSafe(row.minSpend ?? row.min_spend ?? row.minimum_spend);

 if (minSpend === null || minSpend < 0 || minSpend > 100000000) return {dropped: 'MIN_SPEND_INVALID'};

 let discount_vnd = null;
 let discount_pct = null;
 let max_discount_vnd = null;

 if (isPct) {
  const pctVal = Number.isSafeInteger(rawPct) && rawPct > 0 ? rawPct : amount;
  if (!Number.isSafeInteger(pctVal) || pctVal < 1 || pctVal > 90) return {dropped: 'PERCENT_INVALID'};
  if (!Number.isSafeInteger(maxDiscount) || maxDiscount < 5000 || maxDiscount > 50000000) return {dropped: 'PERCENT_CAP_MISSING'};
  discount_pct = pctVal;
  max_discount_vnd = maxDiscount;
 } else {
  if (isUptoAmountOnlyHeadline(title)) return {dropped: 'UPTO_ONLY'};
  const fixedVal = (Number.isSafeInteger(amount) && amount >= 5000) ? amount : null;
  if (!fixedVal || fixedVal > 50000000) return {dropped: 'AMOUNT_INVALID'};
  if (minSpend > 0 && fixedVal >= minSpend) return {dropped: 'DISCOUNT_EXCEEDS_MIN'};
  discount_vnd = fixedVal;
 }

 // Strict honesty scope rule (TĐH 03/12):
 // Selective/program restrictions -> 'chuong_trinh' (NEVER 'platform_wide', NEVER enters bestCouponByBasket).
 // 'platform_wide' requires zero selective restrictions AND explicit whole-platform proof (or official non-shop feed).
 const isSelective = isSelectiveProgramVoucher(row);
 const hasExplicitWholePlatform = catSlug === 'toan-san' || EXPLICIT_PLATFORM_WIDE_RE.test(`${title} ${note} ${longDesc} ${catTitle}`);
 const scope = isSelective ? 'chuong_trinh' : ((hasExplicitWholePlatform || sourceTier === 'official') ? 'platform_wide' : 'chuong_trinh');

 const wrapped = wrapPlatformAffiliateUrl(platform, row.detailLink ?? row.detail_link ?? row.source_url ?? row.link);
 if (!wrapped) return {dropped: 'AFFILIATE_WRAP_FAILED'};

 const cfg = PLATFORM_CONFIG[platform];
 const observedIso = new Date(now).toISOString();
 const expIso = new Date(expMs).toISOString();
 const benefitText = isPct
  ? `Giảm ${discount_pct}% tối đa ${fmtVndVi(max_discount_vnd)}`
  : `Giảm ${fmtVndVi(discount_vnd)}`;
 const minText = minSpend > 0 ? `đơn từ ${fmtVndVi(minSpend)}` : 'đơn từ 0đ';
 const programLabel = catTitle && !/^toàn\s*sàn$/iu.test(catTitle) ? catTitle : (scope === 'platform_wide' ? 'Toàn sàn' : 'Theo chương trình');
 const cleanTitle = scope === 'chuong_trinh'
  ? `Mã ${cfg.displayName} ${rawCode} (${programLabel}) · ${benefitText} ${minText}`
  : `Mã ${cfg.displayName} ${rawCode} · ${benefitText} ${minText}`;
 // Keep original condition wording intact so customers see exact applicability.
 // 16/12 M2: nguồn ghi "gần toàn sàn" ở note riêng thì phải giữ cho khách, không để mất khi đã có longDescription.
 const ganToanSan = /gần toàn sàn/iu.test(note) && !/gần toàn sàn/iu.test(longDesc) ? note.replace(/\.+$/, '') + '. ' : '';
 const rawCondition = ganToanSan && longDesc ? ganToanSan + longDesc : longDesc || note || `Áp cho nhóm ${programLabel} trên ${cfg.displayName}.`;
 const cleanTerms = /hsd|hạn\s+\d/iu.test(rawCondition)
  ? rawCondition.replace(/\.\.+/g, '.').trim()
  : `${rawCondition} Hạn ${fmtDateVn(expMs)}.`.replace(/\.\.+/g, '.').trim();

 const effectiveLabel = row.__sourceLabel || sourceLabel;
 const effectiveTier = row.__sourceTier || sourceTier;
 const effectiveSourceUrl = wrapped.destination_url || row.__sourceUrl || sourceUrl;

 // Verify with JayT truth & affiliate guard before accepting.
 const guardInput = {
  id: `${platform}:${scope === 'platform_wide' ? 'platform' : 'program'}-${rawCode.toLowerCase()}`,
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
  scope: scope === 'platform_wide' ? 'toan_san' : 'chuong_trinh',
  shop_id: null
 };
 const gate = guardRecord(guardInput, {now, config: permissions});
 if (gate.status !== 'AVAILABLE') return {dropped: `GUARD_${gate.reasons.join('_')}`};

 return {
  offer: {
   id: `${platform}:${scope === 'platform_wide' ? 'platform' : 'program'}-${rawCode.toLowerCase()}`,
   slug: `${platform}-${rawCode.toLowerCase()}`,
   platform,
   code: rawCode,
   title: cleanTitle,
   terms: cleanTerms,
   scope,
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
   source: effectiveLabel,
   source_tier: effectiveTier,
   source_url: effectiveSourceUrl,
   provider_id: row.id != null ? String(row.id) : null,
   ...(() => {
    const normalized = normalizeVoucherConditions({...row, platform, min_spend: minSpend,
     discount_type: isPct ? 'percent' : 'amount', discount_percentage: discount_pct, discount_value: discount_vnd,
     max_discount: max_discount_vnd, start_at: row.startAt ?? row.start_at ?? row.start_time, end_at: expIso,
     scope: scope === 'platform_wide' ? 'platform_wide' : null});
    return {conditions: normalized.conditions, unknown_condition_reasons: normalized.unknown_reasons};
   })()
  }
 };
}

export function collectPlatformCouponsFromRows(rows, opts = {}) {
 const now = opts.now ?? Date.now();
 const seen = new Set();
 const offers = [];
 const dropped = {};
 const bump = reason => { dropped[reason] = (dropped[reason] || 0) + 1; };

 // Official sources always come first so deduplication preserves official records over aggregators.
 const ordered = [...(Array.isArray(rows) ? rows : [])].sort((a, b) => {
  const ta = (a?.__sourceTier || opts.sourceTier || 'aggregator') === 'official' ? 0 : 1;
  const tb = (b?.__sourceTier || opts.sourceTier || 'aggregator') === 'official' ? 0 : 1;
  return ta - tb;
 });

 for (const row of ordered) {
  const res = parsePortalVoucherRow(row, {
   now,
   sourceLabel: row?.__sourceLabel ?? opts.sourceLabel ?? 'bloggiamgia.vn (tổng hợp)',
   sourceUrl: row?.__sourceUrl ?? opts.sourceUrl ?? PLATFORM_COUPON_SOURCES.aggregatorPrimary,
   sourceTier: row?.__sourceTier ?? opts.sourceTier ?? 'aggregator'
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
  const scopeDiff = Number(a.scope !== 'platform_wide') - Number(b.scope !== 'platform_wide');
  if (scopeDiff !== 0) return scopeDiff;
  if (a.platform !== b.platform) return a.platform.localeCompare(b.platform);
  const minDiff = (a.min_spend_vnd ?? 0) - (b.min_spend_vnd ?? 0);
  if (minDiff !== 0) return minDiff;
  const valA = a.discount_vnd ?? a.max_discount_vnd ?? 0;
  const valB = b.discount_vnd ?? b.max_discount_vnd ?? 0;
  return valB - valA || a.code.localeCompare(b.code);
 });

 // Separate strict counts: counts_by_platform ONLY counts true scope === 'platform_wide' (applies to any order).
 const counts_by_platform = {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0};
 const program_counts_by_platform = {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0};
 for (const o of offers) {
  if (o.scope === 'platform_wide') counts_by_platform[o.platform] = (counts_by_platform[o.platform] || 0) + 1;
  else program_counts_by_platform[o.platform] = (program_counts_by_platform[o.platform] || 0) + 1;
 }
 const counts_by_scope = {
  platform_wide: offers.filter(o => o.scope === 'platform_wide').length,
  chuong_trinh: offers.filter(o => o.scope === 'chuong_trinh').length
 };

 return {offers, dropped, counts_by_platform, program_counts_by_platform, counts_by_scope,
  condition_coverage: voucherConditionCoverage(offers.map(offer => offer.conditions))};
}

/**
 * Parse a real public iPrice Tiki Freeship post HTML (countdown expiry + explicit VND amount + explicit min_spend).
 * Strictly shipping-only (code: null, is_freeship: true, scope: 'platform_wide'); NEVER enters bestCouponByBasket.
 */
export function parseIpriceTikiFreeshipHtml(html, {title = '', link = '', id = ''} = {}, {now = Date.now()} = {}) {
 const cleanT = cleanText(title);
 if (!cleanT || !/tiki/iu.test(cleanT) || !FREESHIP_ONLY_RE.test(cleanT)) return {dropped: 'NOT_TIKI_FREESHIP'};
 if (NEW_USER_RE.test(cleanT) || FORBIDDEN_RE.test(cleanT)) return {dropped: 'NEW_USER_OR_FORBIDDEN'};
 if (isUptoAmountOnlyHeadline(cleanT, {isFreeship: false})) return {dropped: 'UPTO_ONLY'};

 const dM = /data-day="(\d{1,2})"[^>]*data-month="(\d{1,2})"[^>]*data-year="(\d{4})"/i.exec(String(html || ''));
 if (!dM) return {dropped: 'EXPIRY_MISSING'};
 const expMs = Date.UTC(Number(dM[3]), Number(dM[2]) - 1, Number(dM[1]), 16, 59, 59);
 if (!Number.isFinite(expMs) || expMs <= now + DAY_MS || expMs > now + MAX_FUTURE_MS) return {dropped: 'EXPIRY_OUT_OF_WINDOW'};

 const amtM = /giảm(?:\s+giá)?\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|k|nghìn|đ|vnđ)/iu.exec(cleanT);
 const minM = /(?:đơn(?:\s+hàng)?\s*từ|tối\s*thiểu)\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|k|nghìn|đ|vnđ)/iu.exec(cleanT);
 const discVnd = amtM ? parseVndMoneyToken(amtM[1], amtM[2]) : null;
 const minSpend = minM ? parseVndMoneyToken(minM[1], minM[2]) : null;
 if (!Number.isSafeInteger(discVnd) || discVnd < 5000 || !Number.isSafeInteger(minSpend) || minSpend < 0) {
  return {dropped: 'AMOUNT_OR_MIN_MISSING'};
 }

 const wrapped = wrapPlatformAffiliateUrl('tiki', 'https://tiki.vn/khuyen-mai/ma-giam-gia');
 const expIso = new Date(expMs).toISOString();
 const observedIso = new Date(now).toISOString();
 const slug = `iprice-tiki-freeship-${discVnd}-${minSpend}`;
 const terms = `Miễn phí vận chuyển Tiki giảm ${fmtVndVi(discVnd)} cho đơn từ ${fmtVndVi(minSpend)}. Lưu và áp trực tiếp trên Tiki (nguồn tổng hợp iprice.vn). Hạn ${fmtDateVn(expMs)}.`;

 return {
  offer: {
   id: `tiki:${slug}`,
   slug,
   platform: 'tiki',
   code: null,
   title: `Freeship Tiki giảm ${fmtVndVi(discVnd)} đơn từ ${fmtVndVi(minSpend)}`,
   terms,
   scope: 'platform_wide',
   kind: 'FREESHIP',
   discount_vnd: discVnd,
   discount_pct: null,
   max_discount_vnd: discVnd,
   min_spend_vnd: minSpend,
   min_known: true,
   is_freeship: true,
   upto: false,
   expires_at: expIso,
   observed_at: observedIso,
   destination_url: wrapped.destination_url,
   affiliate_url: wrapped.affiliate_url,
   source: 'iprice.vn (tổng hợp)',
   source_tier: 'aggregator',
   source_url: link || PLATFORM_COUPON_SOURCES.ipriceTikiWpApi,
   provider_id: id ? String(id) : null
  }
 };
}

async function fetchWithRetry(url, {fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, retries = DEFAULT_RETRIES, accept = 'application/json'} = {}) {
 let lastErr = null;
 for (let attempt = 0; attempt <= retries; attempt++) {
  try {
   const res = await fetchImpl(url, {
    headers: {'User-Agent': UA, Accept: accept, 'Accept-Language': 'vi-VN,vi;q=0.9'},
    signal: AbortSignal.timeout(timeoutMs)
   });
   if (!res.ok) throw new Error(`HTTP_${res.status}`);
   return accept === 'application/json' ? await res.json() : await res.text();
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

async function readLocalOfficialRows(sourceRoot) {
 const rows = [];
 const stats = [];
 const readOptional = async rel => {
  try { return JSON.parse((await readFile(join(sourceRoot, rel), 'utf8')).replace(/^\uFEFF/, '')); }
  catch { return null; }
 };
 const shGates = await readOptional(PLATFORM_COUPON_SOURCES.officialShopeeGates);
 if (shGates && Array.isArray(shGates.acceptedRecords)) {
  const nonShop = shGates.acceptedRecords.filter(r => (!r?.shop_id || String(r.shop_id) === '0') && r?.scope !== 'shop');
  stats.push({source: 'accesstrade-shopee-gates', tier: 'official', ok: true, raw_rows: shGates.acceptedRecords.length, non_shop_candidates: nonShop.length});
  for (const r of nonShop) rows.push({...r, merchant: 'shopee', __sourceLabel: 'accesstrade.vn (chính thức)', __sourceTier: 'official', __sourceUrl: r.source_url || 'https://shopee.vn'});
 }
 const tkRaw = await readOptional(PLATFORM_COUPON_SOURCES.officialTikiVouchers);
 if (tkRaw && Array.isArray(tkRaw.rows)) {
  const nonShop = tkRaw.rows.filter(r => !r?.shop_id || String(r.shop_id) === '0');
  stats.push({source: 'accesstrade-tiki-vouchers', tier: 'official', ok: true, raw_rows: tkRaw.rows.length, non_shop_candidates: nonShop.length});
  for (const r of nonShop) rows.push({...r, merchant: 'tiki', __sourceLabel: 'accesstrade.vn (chính thức)', __sourceTier: 'official', __sourceUrl: r.link || 'https://tiki.vn'});
 }
 return {rows, stats};
}

export async function runPlatformCouponsJob({
 outDir = 'state/inbox/platform-coupons',
 sourceRoot = process.cwd(),
 accessTradeRows = null,
 now = Date.now(),
 minOffers = MIN_OFFERS_DEFAULT,
 fetchImpl = globalThis.fetch,
 includeTikiFreeship = true,
 timeoutMs = DEFAULT_TIMEOUT_MS,
 retries = DEFAULT_RETRIES,
 writeOutput = true
} = {}) {
 const observedIso = new Date(now).toISOString();
 const vnDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now));
 const warnings = [];
 const sourceStats = [];
 const mergedRows = [];

 // 1. Official AccessTrade rows FIRST (explicit priority over aggregators).
 if (Array.isArray(accessTradeRows)) {
  sourceStats.push({source: 'accesstrade-injected', tier: 'official', ok: true, raw_rows: accessTradeRows.length});
  for (const r of accessTradeRows) mergedRows.push({...r, __sourceLabel: 'accesstrade.vn (chính thức)', __sourceTier: 'official'});
 } else {
  const localOff = await readLocalOfficialRows(sourceRoot);
  sourceStats.push(...localOff.stats);
  mergedRows.push(...localOff.rows);
 }

 // 2. Public structured aggregators SECOND (explicitly labeled as 'tổng hợp').
 const aggRows = [];
 const feedSpecs = [
  {name: 'bloggiamgia-portal', label: 'bloggiamgia.vn (tổng hợp)', url: PLATFORM_COUPON_SOURCES.aggregatorPrimary},
  {name: 'piggi-portal', label: 'piggi.vn (tổng hợp)', url: PLATFORM_COUPON_SOURCES.aggregatorMirror}
 ];
 for (const spec of feedSpecs) {
  if (spec.name === 'piggi-portal' && aggRows.length > 0) {
   sourceStats.push({source: spec.name, tier: 'aggregator', skipped: true, reason: 'PRIMARY_OK'});
   continue;
  }
  try {
   const payload = await fetchWithRetry(spec.url, {fetchImpl, timeoutMs, retries, accept: 'application/json'});
   const rows = extractPortalRows(payload);
   sourceStats.push({source: spec.name, tier: 'aggregator', ok: true, raw_rows: rows.length});
   for (const r of rows) aggRows.push({...r, __sourceLabel: spec.label, __sourceTier: 'aggregator', __sourceUrl: spec.url});
  } catch (err) {
   const msg = `${spec.name}:${String(err?.message || err).slice(0, 80)}`;
   warnings.push(msg);
   sourceStats.push({source: spec.name, tier: 'aggregator', ok: false, error: msg});
  }
 }
 mergedRows.push(...aggRows);

 const collected = collectPlatformCouponsFromRows(mergedRows, {now});

 // 3. Public Tiki platform-wide Freeship offers (for CT-03 item-coupon matching, shipping_only, never in bestCouponByBasket).
 const platformFreeshipOffers = [];
 if (includeTikiFreeship) {
  try {
   const posts = await fetchWithRetry(PLATFORM_COUPON_SOURCES.ipriceTikiWpApi, {fetchImpl, timeoutMs, retries, accept: 'application/json'});
   const fsPosts = (Array.isArray(posts) ? posts : []).filter(p => {
    const t = cleanText(p?.title?.rendered || '');
    return /tiki/iu.test(t) && FREESHIP_ONLY_RE.test(t) && !NEW_USER_RE.test(t);
   });
   const seenFs = new Set();
   for (const p of fsPosts.slice(0, 6)) {
    try {
     const html = await fetchWithRetry(p.link, {fetchImpl, timeoutMs, retries, accept: 'text/html'});
     const parsed = parseIpriceTikiFreeshipHtml(html, {id: p.id, title: p.title?.rendered, link: p.link}, {now});
     if (parsed.offer && !seenFs.has(parsed.offer.slug)) {
      seenFs.add(parsed.offer.slug);
      platformFreeshipOffers.push(parsed.offer);
     }
    } catch (err) {
     warnings.push(`iprice-tiki-detail:${p.id}:${String(err?.message || err).slice(0, 60)}`);
    }
   }
   sourceStats.push({source: 'iprice-tiki-freeship', tier: 'aggregator', ok: true, candidates: fsPosts.length, accepted: platformFreeshipOffers.length});
  } catch (err) {
   const msg = `iprice-tiki-freeship:${String(err?.message || err).slice(0, 80)}`;
   warnings.push(msg);
   sourceStats.push({source: 'iprice-tiki-freeship', tier: 'aggregator', ok: false, error: msg});
  }
 }

 const freeship_counts_by_platform = {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0};
 for (const f of platformFreeshipOffers) freeship_counts_by_platform[f.platform] = (freeship_counts_by_platform[f.platform] || 0) + 1;

 const totalCollected = collected.offers.length + platformFreeshipOffers.length;
 const ok = totalCollected >= minOffers;
 const status = ok ? 'OK' : 'BELOW_MIN_OFFERS';
 const code = ok ? 'OK' : (totalCollected === 0 ? 'ZERO_OFFERS' : 'BELOW_MIN_OFFERS');

 const doc = {
  schema: PLATFORM_COUPONS_SCHEMA,
  observed_at: observedIso,
  date_vn: vnDate,
  fixtureOnly: false,
  status,
  code,
  count: collected.offers.length,
  platform_wide_count: collected.counts_by_scope.platform_wide,
  program_count: collected.counts_by_scope.chuong_trinh,
  freeship_count: platformFreeshipOffers.length,
  counts_by_scope: collected.counts_by_scope,
  counts_by_platform: collected.counts_by_platform,
  program_counts_by_platform: collected.program_counts_by_platform,
  condition_coverage: collected.condition_coverage,
  freeship_counts_by_platform,
  sources: sourceStats,
  dropped: collected.dropped,
  warnings,
  offers: collected.offers,
  platform_freeship_offers: platformFreeshipOffers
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
  platform_wide_count: collected.counts_by_scope.platform_wide,
  program_count: collected.counts_by_scope.chuong_trinh,
  freeship_count: platformFreeshipOffers.length,
  counts_by_scope: collected.counts_by_scope,
  counts_by_platform: collected.counts_by_platform,
  program_counts_by_platform: collected.program_counts_by_platform,
  condition_coverage: collected.condition_coverage,
  freeship_counts_by_platform,
  dropped: collected.dropped,
  warnings,
  offers: collected.offers,
  platform_freeship_offers: platformFreeshipOffers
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
    platform_wide_count: res.platform_wide_count,
    program_count: res.program_count,
    freeship_count: res.freeship_count,
    counts_by_platform: res.counts_by_platform,
    program_counts_by_platform: res.program_counts_by_platform,
    freeship_counts_by_platform: res.freeship_counts_by_platform,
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
