// tiktok-offers-job.mjs (02/12, B1): real public TikTok Shop vouchers & bank payment offers for vouchers-tiktokshop / liveCouponsMulti.
// Why: AccessTrade /v1/offers_informations/coupon returns 0 rows for merchant=tiktok_cps/tiktokshop, leaving vouchers-tiktokshop
// with only 6 deal-derived placeholder cards (< 10 floor). This job checks AccessTrade first (in case coupons appear later),
// then reads verified public TikTok Shop offer pages (iPrice VN, VPBank Mastercard official promo, DealNgon, Riokupon),
// keeps ONLY offers with an explicit future expiry (> 6h, <= 400d), real discount/terms, and approved JayT AT affiliate links.
// Never invents coupon codes or extends expired dates. Exits 2 if < minOffers (default 10) active offers.
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {mkdir, readdir, readFile, writeFile, rename} from 'node:fs/promises';
import path, {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {isUptoAmountOnlyHeadline} from '../lib/coupon-upto-classifier.mjs';

export const TIKTOK_OFFERS_SCHEMA = 'tiktokshop-public-offers-v1';
export const DEFAULT_MIN_TIKTOK_OFFERS = 10;
export const DEFAULT_CLEAN_MIN_TIKTOK_OFFERS = 8;
const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
const VN_OFFSET_MS = 7 * HOUR_MS;
export const MIN_REMAINING_MS = 6 * HOUR_MS;
const MAX_HORIZON_MS = 400 * DAY_MS;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIKTOK_DEST = 'https://www.tiktok.com/shop/vn';
const BANNED_OFFER_RE = /hoa\s*h[oồ]ng|hoa\s*hong|commission|thực\s*phẩm\s*chức\s*năng|\btpcn\b|cá\s*cược|crypto|cho\s*vay/iu;
const NEW_USER_ONLY_RE = /thành\s*viên\s*mới|khách\s*(?:hàng\s*)?mới|bạn\s*mới|người\s*dùng\s*mới|đơn\s*đầu\s*tiên/iu;
const EXPIRED_TEXT_RE = /đã\s*hết\s*hạn|hết\s*hiệu\s*lực|hết\s*lượt|ngừng\s*áp\s*dụng/iu;
const PARTNER_RE = /(VPBank\s*Mastercard|VPBank|JCB|MoMo|ZaloPay|Mastercard|Visa|VIB|BIDV|TPBank|MBBank|Techcombank|Vietcombank|ACB|HSBC|Shinhan|Sacombank|VNPay|ShopeePay)/i;
const EXPLICIT_CODE_RE = /(?:[Mm][ãa](?:\s*[Gg]iảm\s*[Gg]iá)?|[Cc][Oo][Dd][Ee])\s*:\s*([A-Z0-9_-]{4,24})(?![A-Za-zÀ-ỹ0-9_-])/u;

export const TIKTOK_OFFER_SOURCES = Object.freeze({
 ipriceWpApi: 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=25&per_page=50&_fields=id,date,link,title,offerexpiration',
 ipriceList: 'https://iprice.vn/coupons/tiktok-shop/',
 vpbankPromo: 'https://www.vpbank.com.vn/uu-dai/retail/special-promotion-category-folder/goi-tron-uu-dai-cham-moi-trai-nghiem-cung-vpbank-mastercard',
 dealngonPage: 'https://dealngon.vn/ma-giam-gia-tiktok-shop',
 riokuponPage: 'https://riokupon.com/vn/ma-giam-gia/tiktok/',
 dorabotPage: 'https://dorabot.io/ma-giam-gia/tiktok-shop/',
 magiamgiaPage: 'https://magiamgia.com/ma-giam-gia-tiktok-shop/',
 bloggiamgiaPage: 'https://bloggiamgia.vn/ma-giam-gia-tiktok-shop'
});

const NAMED_ENTITIES = Object.freeze({
 nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '–', mdash: '—',
 aacute: 'á', agrave: 'à', acirc: 'â', atilde: 'ã', eacute: 'é', egrave: 'è', ecirc: 'ê',
 iacute: 'í', igrave: 'ì', oacute: 'ó', ograve: 'ò', ocirc: 'ô', otilde: 'õ', uacute: 'ú', ugrave: 'ù', yacute: 'ý',
 Aacute: 'Á', Agrave: 'À', Acirc: 'Â', Atilde: 'Ã', Eacute: 'É', Egrave: 'È', Ecirc: 'Ê',
 Iacute: 'Í', Igrave: 'Ì', Oacute: 'Ó', Ograve: 'Ò', Ocirc: 'Ô', Otilde: 'Õ', Uacute: 'Ú', Ugrave: 'Ù', Yacute: 'Ý'
});

export function decodeHtml(str) {
 return String(str || '')
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&([A-Za-z]+);/g, (m, name) => NAMED_ENTITIES[name] ?? m);
}

export function cleanOfferTitle(raw) {
 return decodeHtml(String(raw || '').replace(/<[^>]+>/g, ' '))
  .replace(/[!🔥⚡💥🎯🏷️🕒]+/gu, ' ')
  .replace(/\bsiêu\s+voucher\b/giu, 'Voucher')
  .replace(/\bsiêu\s+sale\b/giu, 'Sale')
  .replace(/\bsiêu\s+rẻ\b/giu, 'giá tốt')
  .replace(/\bhời\b/giu, '')
  .replace(/\bnhé\b/giu, '')
  .replace(/\s+/g, ' ')
  .trim();
}

export function slugify(text) {
 return String(text || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 72);
}

/** Strictly infer expiry year for DD/MM without year: only allow year rollover at year-end boundary (refMonth >= 11 and endMo <= 2). */
function inferExpiryYear(explicitYear, endMo, refYear, refMonth, startYear = null, startMo = null) {
 if (explicitYear) return Number(explicitYear);
 if (startYear) {
  const sy = Number(startYear);
  return startMo >= 11 && endMo >= 1 && endMo <= 2 ? sy + 1 : sy;
 }
 return refMonth >= 11 && endMo >= 1 && endMo <= 2 ? refYear + 1 : refYear;
}

const VND_AMOUNT_SRC = '(?<![\\p{L}\\d])(?:(?:\\d+(?:[.,]\\d{3})+|\\d+(?:[.,]\\d+)?)\\s*(?:k(?![\\p{L}\\d])|nghìn(?![\\p{L}\\d])|ngàn(?![\\p{L}\\d])|tr(?![\\p{L}\\d])|triệu(?![\\p{L}\\d])|vnđ(?![\\p{L}\\d])|vnd(?![\\p{L}\\d])|đồng(?![\\p{L}\\d])|đ(?![\\p{L}\\d])|₫)|\\d{1,3}(?:[.,]\\d{3})+\\s*d(?![\\p{L}\\d]))';
const PCT_DISCOUNT_RE = /(?:giảm(?:\s+(?:giá|ngay|thêm|liền|sốc|mạnh|trực\s*tiếp))?(?:\s+lên)?(?:\s+đến|\s+tới|\s+tối\s*đa)?|hoàn(?:\s+(?:tiền|xu|ngay))?(?:\s+lên)?(?:\s+đến|\s+tới|\s+tối\s*đa)?|ưu\s*đãi(?:\s+lên)?(?:\s+đến|\s+tới)?|(?:flash\s*)?sale(?:\s+lên)?(?:\s+đến|\s+tới)?|(?:chiết\s*khấu|trợ\s*giá)(?:\s+lên)?(?:\s+đến|\s+tới)?|(?:voucher|mã(?:\s*giảm(?:\s*giá)?)?)(?:\s+(?:tiktok(?:\s*shop)?|toàn\s*sàn|live|video|mall|extra|xtra)){0,3}(?:\s+giảm)?(?:\s+lên)?(?:\s+đến|\s+tới|\s+tối\s*đa)?)\s*:?\s*(\d{1,2})\s*%/iu;
const MAX_DISCOUNT_RE = new RegExp(`(?:giảm\\s+)?(?:tối\\s*đa|max)\\s*:?\\s*(${VND_AMOUNT_SRC})`, 'iu');
const AMT_DISCOUNT_RE = new RegExp(`(?:giảm(?:\\s+(?:giá|ngay|thêm|liền|sốc|mạnh|trực\\s*tiếp))?(?:\\s+lên)?(?:\\s+đến|\\s+tới|\\s+tối\\s*đa)?|hoàn(?:\\s+(?:tiền|xu|ngay))?(?:\\s+lên)?(?:\\s+đến|\\s+tới|\\s+tối\\s*đa)?|tặng(?:\\s+(?:voucher|ngay))?(?:\\s+lên)?(?:\\s+đến|\\s+tới)?|(?:ưu\\s*đãi|trợ\\s*giá|chiết\\s*khấu)(?:\\s+ngay)?(?:\\s+lên)?(?:\\s+đến|\\s+tới)?|(?:voucher|mã(?:\\s*giảm(?:\\s*giá)?)?)(?:\\s+(?:tiktok(?:\\s*shop)?|toàn\\s*sàn|live|video|mall|extra|xtra|freeship)){0,3}(?:\\s+giảm)?(?:\\s+lên)?(?:\\s+đến|\\s+tới|\\s+tối\\s*đa)?|free\\s*ship(?:\\s+(?:xtra|extra))?(?:\\s+lên)?(?:\\s+đến|\\s+tới|\\s+tối\\s*đa)?)\\s*:?\\s*(${VND_AMOUNT_SRC})`, 'iu');
const MIN_SPEND_EXPLICIT_RE = new RegExp(`(?:đơn(?:\\s+hàng)?|đh(?![\\p{L}\\d])|hóa\\s*đơn|hoá\\s*đơn|giá\\s*trị\\s*đơn(?:\\s+hàng)?|mua|thanh\\s*toán)[^.,;\\n]{0,30}?(?:từ|tối\\s*thiểu)\\s*:?\\s*(${VND_AMOUNT_SRC})`, 'iu');
const MIN_SPEND_COMPACT_RE = new RegExp(`(?:đơn(?:\\s+hàng)?|đh(?![\\p{L}\\d])|hóa\\s*đơn|hoá\\s*đơn)\\s*:?\\s*(${VND_AMOUNT_SRC})|(?:^|[\\s,(·-])tối\\s*thiểu\\s*:?\\s*(${VND_AMOUNT_SRC})`, 'iu');

/** Parse Vietnamese monetary amount ("50K", "80.000VNĐ", "2TR", "12 Triệu", "1,11TR") -> VND integer or null. */
export function parseVndAmount(text) {
 const m = /(?<![\p{L}\d])(?:(\d+(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(k(?![\p{L}\d])|nghìn(?![\p{L}\d])|ngàn(?![\p{L}\d])|tr(?![\p{L}\d])|triệu(?![\p{L}\d])|vnđ(?![\p{L}\d])|vnd(?![\p{L}\d])|đồng(?![\p{L}\d])|đ(?![\p{L}\d])|₫)|(\d{1,3}(?:[.,]\d{3})+)\s*(d(?![\p{L}\d])))/iu.exec(String(text || ''));
 if (!m) return null;
 const raw = m[1] || m[3];
 const rawUnit = m[2] || m[4];
 if (rawUnit === 'D') return null;
 const unit = rawUnit.toLowerCase();
 if (/^(k|nghìn|ngàn|tr|triệu)$/u.test(unit)) {
  const num = Number(raw.replace(',', '.'));
  if (!Number.isFinite(num)) return null;
  const v = Math.round(num * (/^(tr|triệu)$/u.test(unit) ? 1000000 : 1000));
  return v >= 1000 && v <= 50000000 ? v : null;
 }
 const v = Number(raw.replace(/[.,]/g, ''));
 return Number.isSafeInteger(v) && v >= 1000 && v <= 50000000 ? v : null;
}

export function parseDiscountFields(text) {
 const s = String(text || '');
 const pctM = PCT_DISCOUNT_RE.exec(s);
 const pctVal = pctM ? Number(pctM[1]) : null;
 const discountPct = Number.isSafeInteger(pctVal) && pctVal > 0 && pctVal <= 95 ? pctVal : null;
 const maxM = MAX_DISCOUNT_RE.exec(s);
 const maxDiscountVnd = maxM ? parseVndAmount(maxM[1]) : null;
 const amtM = !discountPct ? AMT_DISCOUNT_RE.exec(s) : null;
 const parsedAmtVnd = amtM ? parseVndAmount(amtM[1]) : null;
 const amtPrefix = amtM ? amtM[0].slice(0, amtM[0].length - amtM[1].length) : '';
 const isCeilingAmt = Boolean(amtM && /(?:đến|tới|tối\s*đa)\s*:?\s*$/iu.test(amtPrefix));
 const minExplicitM = MIN_SPEND_EXPLICIT_RE.exec(s);
 const minCompactM = !minExplicitM ? MIN_SPEND_COMPACT_RE.exec(s) : null;
 const minSpendVnd = minExplicitM
  ? parseVndAmount(minExplicitM[1])
  : (minCompactM ? parseVndAmount(minCompactM[1] || minCompactM[2]) : null);
 const isFreeship = /\bfree\s*ship\b|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship/iu.test(s);
 const isUptoAmount = !discountPct && isUptoAmountOnlyHeadline(s, {isFreeship});
 // 02/12 (B1 honesty): "giảm đến X" / "tối đa X" (without %) is a ceiling, NEVER a fixed discount_vnd.
 const discountVnd = (isUptoAmount || isCeilingAmt) ? null : parsedAmtVnd;
 const upto = isUptoAmount || isCeilingAmt || Boolean(discountPct && (maxDiscountVnd || /(?:đến|tới|tối\s*đa)\s+\d{1,2}\s*%/iu.test(s)));
 return {
  discount_vnd: discountVnd,
  discount_pct: discountPct,
  max_discount_vnd: maxDiscountVnd || ((isUptoAmount || isCeilingAmt) ? parsedAmtVnd : null),
  min_spend_vnd: minSpendVnd,
  is_freeship: isFreeship,
  upto
 };
}

export function vnEndOfDayIso(day, month, year) {
 const d = Number(day), mo = Number(month), y = Number(year);
 if (!Number.isInteger(d) || !Number.isInteger(mo) || !Number.isInteger(y)) return null;
 if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 2024 || y > 2035) return null;
 const ms = Date.UTC(y, mo - 1, d, 16, 59, 59); // 23:59:59 +07:00
 return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function classifyExpiry(iso, now = Date.now(), minRemainingMs = MIN_REMAINING_MS) {
 const ms = Date.parse(String(iso || ''));
 const nowMs = Number.isFinite(now) ? now : Date.now();
 const minMs = Number.isFinite(minRemainingMs) && minRemainingMs >= 0 ? minRemainingMs : MIN_REMAINING_MS;
 if (!Number.isFinite(ms) || ms <= nowMs || ms - nowMs > MAX_HORIZON_MS) return 'EXPIRED_OR_INVALID_DATE';
 if (ms - nowMs <= minMs) return 'EXPIRES_WITHIN_24H';
 return 'VALID';
}

export function isValidFutureExpiry(iso, now = Date.now(), minRemainingMs = MIN_REMAINING_MS) {
 return classifyExpiry(iso, now, minRemainingMs) === 'VALID';
}

export function describeOfferExpiry(iso, now = Date.now()) {
 const ms = Date.parse(String(iso || ''));
 const nowMs = Number.isFinite(now) ? now : Date.now();
 if (!Number.isFinite(ms)) {
  return {expires_at_vn: null, expires_within_24h: false, expires_tonight: false, expiry_badge: null};
 }
 const remMs = ms - nowMs;
 const expVn = new Date(ms + VN_OFFSET_MS);
 const nowVn = new Date(nowMs + VN_OFFSET_MS);
 const pad2 = n => String(n).padStart(2, '0');
 const hh = pad2(expVn.getUTCHours());
 const mm = pad2(expVn.getUTCMinutes());
 const dd = pad2(expVn.getUTCDate());
 const mo = pad2(expVn.getUTCMonth() + 1);
 const yyyy = expVn.getUTCFullYear();
 const expiresAtVn = `${hh}:${mm} ${dd}/${mo}/${yyyy}`;
 const sameVnDay = expVn.getUTCFullYear() === nowVn.getUTCFullYear() &&
  expVn.getUTCMonth() === nowVn.getUTCMonth() &&
  expVn.getUTCDate() === nowVn.getUTCDate();
 const nextMidnightVnMs = Date.UTC(nowVn.getUTCFullYear(), nowVn.getUTCMonth(), nowVn.getUTCDate() + 1) - VN_OFFSET_MS;
 const isMidnightTonight = ms === nextMidnightVnMs;
 const expiresWithin24h = remMs > 0 && remMs <= DAY_MS;
 const expiresTonight = remMs > 0 && ((sameVnDay && expVn.getUTCHours() >= 18) || isMidnightTonight);
 let expiryBadge = null;
 if (expiresTonight) {
  expiryBadge = isMidnightTonight
   ? `Hết hạn tối nay lúc ${hh}:${mm} ${dd}/${mo}`
   : `Hết hạn tối nay lúc ${hh}:${mm}`;
 } else if (remMs > 0 && sameVnDay) {
  expiryBadge = `Hết hạn hôm nay lúc ${hh}:${mm}`;
 } else if (expiresWithin24h) {
  expiryBadge = `Hết hạn lúc ${hh}:${mm} ${dd}/${mo}`;
 }
 return {
  expires_at_vn: expiresAtVn,
  expires_within_24h: expiresWithin24h,
  expires_tonight: expiresTonight,
  expiry_badge: expiryBadge
 };
}

export function wrapTikTokAffiliateUrl(destUrl, config = permissions) {
 const policy = config?.channels?.tiktokshop;
 if (!policy || policy.campaign !== 'APPROVED') return null;
 let cleanDest = DEFAULT_TIKTOK_DEST;
 if (typeof destUrl === 'string' && destUrl.trim()) {
  try {
   const u = new URL(destUrl.trim());
   if (u.protocol === 'https:' && !u.username && !u.password && !u.port && ['shop.tiktok.com', 'www.tiktok.com', 'tiktok.com'].includes(u.hostname)) {
    u.hash = '';
    cleanDest = u.href;
   }
  } catch { /* fall back to DEFAULT_TIKTOK_DEST */ }
 }
 const wrapped = `https://go.isclix.com/deep_link/${config.publisherId}/${policy.campaignId}?url=${encodeURIComponent(cleanDest)}`;
 const check = guardRecord({platform: 'tiktokshop', product_url: cleanDest, aff_link: wrapped}, {config});
 return check.status === 'AVAILABLE' ? {destination_url: cleanDest, affiliate_url: wrapped} : null;
}

function finalizeOffer(raw, {now, config}) {
 const title = cleanOfferTitle(raw.title);
 const terms = cleanOfferTitle(raw.terms || title);
 if (!title || title.length < 8) return {drop: 'MISSING_TITLE', raw_id: raw.slug};
 if (BANNED_OFFER_RE.test(`${title} ${terms}`)) return {drop: 'BANNED_CONTENT', raw_id: raw.slug};
 if (NEW_USER_ONLY_RE.test(`${title} ${terms}`)) return {drop: 'NEW_USER_ONLY', raw_id: raw.slug};
 if (EXPIRED_TEXT_RE.test(`${title} ${terms}`)) return {drop: 'EXPIRED_OR_INVALID_DATE', raw_id: raw.slug, ...(raw.expires_at ? {expires_at: raw.expires_at} : {})};
 const expiryStatus = classifyExpiry(raw.expires_at, now);
 if (expiryStatus !== 'VALID') return {drop: expiryStatus, raw_id: raw.slug, ...(raw.expires_at ? {expires_at: raw.expires_at} : {})};
 const isUptoAmount = !raw.discount_pct && isUptoAmountOnlyHeadline(title, {isFreeship: raw.is_freeship === true});
 const cleanDiscVnd = isUptoAmount ? null : (Number.isSafeInteger(raw.discount_vnd) && raw.discount_vnd > 0 ? raw.discount_vnd : null);
 const cleanMaxDisc = Number.isSafeInteger(raw.max_discount_vnd) && raw.max_discount_vnd > 0
  ? raw.max_discount_vnd
  : (isUptoAmount && Number.isSafeInteger(raw.discount_vnd) && raw.discount_vnd > 0 ? raw.discount_vnd : null);
 const hasBenefit = (Number.isSafeInteger(cleanDiscVnd) && cleanDiscVnd >= 10000) ||
  (Number.isSafeInteger(cleanMaxDisc) && cleanMaxDisc >= 10000) ||
  (Number.isSafeInteger(raw.discount_pct) && raw.discount_pct > 0 && raw.discount_pct <= 95) ||
  raw.is_freeship === true;
 if (!hasBenefit) return {drop: 'BENEFIT_MISSING_OR_TOO_SMALL', raw_id: raw.slug};

 const wrapped = wrapTikTokAffiliateUrl(raw.destination_url, config);
 if (!wrapped) return {drop: 'AFFILIATE_WRAP_FAILED', raw_id: raw.slug};

 const slug = raw.slug || slugify(title);
 const observedAt = new Date(now).toISOString();
 const expiryMeta = describeOfferExpiry(raw.expires_at, now);
 const rec = {
  id: `tiktokshop:offer-${slug}`,
  slug,
  platform: 'tiktokshop',
  title: title.slice(0, 160),
  code: typeof raw.code === 'string' && /^[A-Za-z0-9_-]{3,40}$/.test(raw.code.trim()) ? raw.code.trim() : null,
  kind: raw.code ? 'COPY_CODE' : (isUptoAmount ? 'AUTO_APPLY' : (raw.is_freeship && !cleanDiscVnd && !raw.discount_pct ? 'FREESHIP' : (raw.discount_pct ? 'PERCENT' : 'AUTO_APPLY'))),
  scope: raw.scope === 'shop' ? 'shop' : 'platform_wide',
  ...(raw.partner ? {partner: raw.partner} : {}),
  ...(cleanDiscVnd ? {discount_vnd: cleanDiscVnd} : {}),
  ...(Number.isSafeInteger(raw.discount_pct) && raw.discount_pct > 0 ? {discount_pct: raw.discount_pct} : {}),
  ...(cleanMaxDisc ? {max_discount_vnd: cleanMaxDisc} : {}),
  ...(Number.isSafeInteger(raw.min_spend_vnd) && raw.min_spend_vnd >= 0 ? {min_spend_vnd: raw.min_spend_vnd} : {}),
  is_freeship: raw.is_freeship === true && !isUptoAmount,
  upto: isUptoAmount || raw.upto === true,
  terms: terms.slice(0, 320),
  expires_at: raw.expires_at,
  expires_at_vn: expiryMeta.expires_at_vn,
  expires_within_24h: expiryMeta.expires_within_24h,
  expires_tonight: expiryMeta.expires_tonight,
  ...(expiryMeta.expiry_badge ? {expiry_badge: expiryMeta.expiry_badge} : {}),
  source: raw.source,
  source_url: raw.source_url,
  destination_url: wrapped.destination_url,
  affiliate_url: wrapped.affiliate_url,
  observed_at: observedAt
 };

 const gate = guardRecord({
  platform: 'tiktokshop',
  product_url: rec.destination_url,
  aff_link: rec.affiliate_url,
  observed_at: rec.observed_at,
  expires_at: rec.expires_at
 }, {now, config});
 if (gate.status !== 'AVAILABLE') return {drop: `GUARD_${gate.reasons.join('_')}`, raw_id: slug};
 return {offer: rec};
}

/** Parse active TikTok Shop offer cards from fast iPrice WP REST API (?dealstore=25). */
export function parseIpriceTikTokWpJson(posts) {
 const cards = [];
 const seen = new Set();
 for (const post of Array.isArray(posts) ? posts : []) {
  if (!post || typeof post !== 'object') continue;
  if (Array.isArray(post.offerexpiration) && post.offerexpiration.length > 0) continue;
  const pageUrl = typeof post.link === 'string' ? post.link.trim() : '';
  if (!pageUrl || !pageUrl.startsWith('https://iprice.vn/') || seen.has(pageUrl)) continue;
  seen.add(pageUrl);
  const title = cleanOfferTitle(post?.title?.rendered || '');
  cards.push({pageUrl, title, dest: null});
 }
 return cards;
}

/** Parse listing cards from https://iprice.vn/coupons/tiktok-shop/ */
export function parseIpriceTikTokListHtml(html) {
 const cards = [];
 const seen = new Set();
 const blocks = String(html || '').split('<div class="rh_offer_list ').slice(1);
 for (const blk of blocks) {
  const h2 = blk.match(/<h2[^>]*>\s*<a[^>]+href="(https:\/\/iprice\.vn\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
  if (!h2) continue;
  const pageUrl = h2[1].trim();
  if (seen.has(pageUrl)) continue;
  seen.add(pageUrl);
  const title = cleanOfferTitle(h2[2]);
  const groguM = blk.match(/url=(https%3A%2F%2Fshop\.tiktok\.com[^"&]+)/i);
  const dest = groguM ? decodeURIComponent(groguM[1]) : null;
  cards.push({pageUrl, title, dest});
 }
 return cards;
}

/** Parse exact countdown expiry & TikTok Shop destination URL from an iPrice coupon detail page. */
export function parseIpriceTikTokDetailHtml(html, card, {now = Date.now(), config = permissions} = {}) {
 const rawHtml = String(html || '');
 const h1M = rawHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
 const title = cleanOfferTitle(h1M ? h1M[1] : card?.title);
 const cdTag = rawHtml.match(/<[^>]+data-year="20\d{2}"[^>]*>/i)?.[0] || '';
 const dM = cdTag.match(/data-day="(\d{1,2})"/i);
 const moM = cdTag.match(/data-month="(\d{1,2})"/i);
 const yM = cdTag.match(/data-year="(20\d{2})"/i);
 if (!dM || !moM || !yM) return {drop: 'NO_COUNTDOWN_DATE', raw_id: card?.pageUrl};
 const hM = cdTag.match(/data-hour="(\d{1,2})"/i);
 const minM = cdTag.match(/data-min="(\d{1,2})"/i);
 const d = Number(dM[1]), mo = Number(moM[1]), y = Number(yM[1]);
 const hh = hM ? Number(hM[1]) : 23, mm = minM ? Number(minM[1]) : 59;
 const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+07:00`;
 const ms = Date.parse(iso);
 if (!Number.isFinite(ms)) return {drop: 'INVALID_COUNTDOWN_DATE', raw_id: card?.pageUrl};

 const groguM = rawHtml.match(/url=(https%3A%2F%2Fshop\.tiktok\.com[^"&]+)/i);
 const dest = (groguM ? decodeURIComponent(groguM[1]) : card?.dest) || DEFAULT_TIKTOK_DEST;
 const metaDescM = rawHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{10,320})["']/i)
  || rawHtml.match(/<meta[^>]+content=["']([^"']{10,320})["'][^>]+name=["']description["']/i);
 const metaDesc = metaDescM ? cleanOfferTitle(metaDescM[1]) : '';
 const titleNums = parseDiscountFields(title);
 const metaNums = metaDesc && /tiktok/iu.test(metaDesc) ? parseDiscountFields(metaDesc) : null;
 const nums = {
  ...titleNums,
  max_discount_vnd: titleNums.max_discount_vnd || metaNums?.max_discount_vnd || null,
  min_spend_vnd: titleNums.min_spend_vnd || metaNums?.min_spend_vnd || null
 };
 const partnerM = /^\[([A-Za-zÀ-ỹ0-9 ]{2,20})\]/.exec(title);
 const partner = (partnerM && PARTNER_RE.exec(partnerM[1])?.[1]) || PARTNER_RE.exec(title)?.[1] || null;
 const isBrandShop = /\b(?:Anessa|Enchanteur|Sensodyne|Deli|L'Oreal|Unilever|Samsung|Xiaomi)\b/i.test(title);
 const expLabel = `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}`;
 const minPart = nums.min_spend_vnd ? ` cho đơn từ ${nums.min_spend_vnd.toLocaleString('vi-VN')}đ` : '';
 const terms = `Lưu và áp trực tiếp trên TikTok Shop${minPart}. Hạn ghi nhận từ nguồn đến ${expLabel}; kiểm tra điều kiện áp dụng tại giỏ hàng TikTok Shop.`;

 return finalizeOffer({
  slug: `iprice-${slugify(title)}`,
  title,
  ...nums,
  partner,
  scope: isBrandShop ? 'shop' : 'platform_wide',
  terms,
  expires_at: new Date(ms).toISOString(),
  source: 'iprice.vn',
  source_url: card?.pageUrl || TIKTOK_OFFER_SOURCES.ipriceList,
  destination_url: dest
 }, {now, config});
}

/** Parse official VPBank Mastercard TikTok Shop offers (daily 80K/400K + double-day 500K/2TR). */
export function parseVpbankTikTokOffersHtml(html, sourceUrl = TIKTOK_OFFER_SOURCES.vpbankPromo, {now = Date.now(), config = permissions} = {}) {
 const plain = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n'));
 const idx = plain.search(/Ưu\s*đãi\s*TikTok\s*Shop/iu);
 if (idx < 0) return {offers: [], dropped: [{raw_id: 'vpbank', drop: 'NO_TIKTOK_SECTION'}]};
 const section = plain.slice(idx, idx + 900).split(/7\.\s*Ưu\s*đãi/i)[0];
 const offers = [], dropped = [];

 // 1. Daily offer: Giảm 80.000VNĐ cho hóa đơn từ 400.000VNĐ - Áp dụng từ ngày 15/11/2026 - 31/01/2027
 const dailyM = /Ưu\s*đãi\s*mỗi\s*ngày[^.\n]*?Giảm\s*([\d.,]+\s*(?:VNĐ|VND|đ|k))[^.\n]*?hóa\s*đơn\s*từ\s*([\d.,]+\s*(?:VNĐ|VND|đ|k))[^.\n]*?(\d{1,2})\/(\d{1,2})\/(20\d{2})\s*[-–]\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})/iu.exec(section.replace(/\n+/g, ' '));
 if (dailyM) {
  const disc = parseVndAmount(dailyM[1]);
  const minS = parseVndAmount(dailyM[2]);
  const expIso = vnEndOfDayIso(dailyM[6], dailyM[7], dailyM[8]);
  const r = finalizeOffer({
   slug: 'vpbank-mastercard-tiktok-hang-ngay',
   title: `Ưu đãi thẻ VPBank Mastercard tại TikTok Shop giảm ${disc ? disc.toLocaleString('vi-VN') + 'đ' : dailyM[1]} đơn từ ${minS ? minS.toLocaleString('vi-VN') + 'đ' : dailyM[2]}`,
   discount_vnd: disc,
   min_spend_vnd: minS,
   partner: 'VPBank Mastercard',
   scope: 'platform_wide',
   terms: `Chủ thẻ tín dụng VPBank Mastercard thanh toán trên TikTok Shop cho hóa đơn từ ${minS ? minS.toLocaleString('vi-VN') + 'đ' : dailyM[2]}. Áp dụng từ ${dailyM[3]}/${dailyM[4]}/${dailyM[5]} đến ${dailyM[6]}/${dailyM[7]}/${dailyM[8]}.`,
   expires_at: expIso,
   source: 'vpbank.com.vn',
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) offers.push(r.offer); else dropped.push(r);
 }

 // 2. Double-day offer: Giảm 500.000VNĐ cho hóa đơn từ 2.000.000VNĐ – Áp dụng các ngày 11/11/2026, 12/12/2026, 01/01/2027
 const dblM = /Ưu\s*đãi\s*ngày\s*đôi[^.\n]*?Giảm\s*([\d.,]+\s*(?:VNĐ|VND|đ|k))[^.\n]*?hóa\s*đơn\s*từ\s*([\d.,]+\s*(?:VNĐ|VND|đ|k))([^\n]+)/iu.exec(section.replace(/\n+/g, ' '));
 if (dblM) {
  const disc = parseVndAmount(dblM[1]);
  const minS = parseVndAmount(dblM[2]);
  const dates = [...dblM[3].matchAll(/(\d{1,2})\/(\d{1,2})\/(20\d{2})/g)].map(m => vnEndOfDayIso(m[1], m[2], m[3])).filter(Boolean).sort();
  const expIso = dates.at(-1) || null;
  const r = finalizeOffer({
   slug: 'vpbank-mastercard-tiktok-ngay-doi',
   title: `Ưu đãi thẻ VPBank Mastercard ngày đôi TikTok Shop giảm ${disc ? disc.toLocaleString('vi-VN') + 'đ' : dblM[1]} đơn từ ${minS ? minS.toLocaleString('vi-VN') + 'đ' : dblM[2]}`,
   discount_vnd: disc,
   min_spend_vnd: minS,
   partner: 'VPBank Mastercard',
   scope: 'platform_wide',
   terms: `Áp dụng ngày đôi (12/12/2026, 01/01/2027) cho chủ thẻ tín dụng VPBank Mastercard thanh toán trên TikTok Shop hóa đơn từ ${minS ? minS.toLocaleString('vi-VN') + 'đ' : dblM[2]}.`,
   expires_at: expIso,
   source: 'vpbank.com.vn',
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) offers.push(r.offer); else dropped.push(r);
 }

 return {offers, dropped};
}

/** Parse DealNgon TikTok Shop structured offers with explicit "Hạn sử dụng: DD/MM/YYYY". */
export function parseDealNgonTikTokHtml(html, sourceUrl = TIKTOK_OFFER_SOURCES.dealngonPage, {now = Date.now(), config = permissions} = {}) {
 const plain = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n'));
 const lines = plain.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
 const offers = [], dropped = [];

 const EXP_RE = /(?:Hạn\s*(?:sử\s*dụng|dùng)|HSD|Hết\s*hạn|Hiệu\s*lực\s*đến|Áp\s*dụng\s*đến|Kết\s*thúc)\s*:?\s*(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?/iu;
 const COND_HEADER_RE = /^điều\s*kiện\s*áp\s*dụng$/iu;
 const TEMPLATE_EXPIRED_BADGE_RE = /^đã\s*hết\s*hạn$/iu;
 const UI_NOISE_RE = /^(?:copy\s*mã|lấy\s*mã|lưu\s*mã|xem\s*ngay|👉\s*xem\s*ngay|xem\s*chi\s*tiết|còn\s*hiệu\s*lực|đã\s*xác\s*minh|mã\s*giảm\s*giá|tiktok\s*shop|điều\s*kiện\s*áp\s*dụng)$/iu;
 const CARD_CTA_RE = /^(?:copy\s*mã|lấy\s*mã|lưu\s*mã|xem\s*ngay|👉\s*xem\s*ngay|xem\s*chi\s*tiết|mua\s*ngay|đến\s*trang)$/iu;
 const BENEFIT_HINT_RE = /(?:giảm|hoàn|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship|voucher|ưu\s*đãi|trợ\s*giá|trả\s*góp|flash\s*sale)/iu;
 const CAMPAIGN_ROUNDUP_RE = /(?<![\p{L}\d])(?:sale\s*to|chốt\s*năm|đại\s*tiệc|siêu\s*sale|tổng\s*hợp|bùng\s*nổ|lịch\s*săn\s*sale|tung\s+(?:loạt\s+|siêu\s+)?(?:voucher|ưu\s*đãi|mã))(?![\p{L}\d])/iu;
 const DIRECT_VOUCHER_VERB_RE = /(?<![\p{L}\d])(?:giảm|hoàn|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship)(?![\p{L}\d])/iu;
 const DIRECT_PCT_VERB_RE = /(?<![\p{L}\d])(?:giảm|hoàn|chiết\s*khấu|trợ\s*giá)[^.,;\n]{0,24}\d{1,2}\s*%/iu;
 const refYear = new Date(now + 7 * 3600000).getUTCFullYear();
 const refMonth = new Date(now + 7 * 3600000).getUTCMonth() + 1;

 for (let i = 0; i < lines.length; i++) {
  if (lines[i].length > 120 || COND_HEADER_RE.test(lines[i - 1] || '')) continue;
  const expM = EXP_RE.exec(lines[i]);
  if (!expM) continue;
  const endMo = Number(expM[2]);
  const endYear = inferExpiryYear(expM[3], endMo, refYear, refMonth);
  const prevWindow = [];
  for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
   if ((lines[j].length <= 120 && EXP_RE.test(lines[j])) || COND_HEADER_RE.test(lines[j]) || CARD_CTA_RE.test(lines[j])) break;
   prevWindow.unshift(lines[j]);
  }
  const directTitle = lines[i - 1] || '';
  const titleLine = (directTitle.length >= 10 && !UI_NOISE_RE.test(directTitle) && !TEMPLATE_EXPIRED_BADGE_RE.test(directTitle))
   ? directTitle
   : (prevWindow.slice().reverse().find(l => l.length >= 10 && !UI_NOISE_RE.test(l) && !TEMPLATE_EXPIRED_BADGE_RE.test(l) && BENEFIT_HINT_RE.test(l)) || '');
  if (!titleLine || titleLine.length < 10) continue;
  let condIdx = -1;
  for (let k = i + 1; k <= Math.min(lines.length - 1, i + 4); k++) {
   if (lines[k].length <= 120 && EXP_RE.test(lines[k])) break;
   if (COND_HEADER_RE.test(lines[k])) { condIdx = k; break; }
  }
  let descLine = '';
  if (condIdx >= 0) {
   const condText = lines[condIdx + 1] || '';
   if (condText && !(condText.length <= 120 && EXP_RE.test(condText)) && !UI_NOISE_RE.test(condText)) {
    descLine = condText;
   }
  } else {
   const next1 = lines[i + 1] && !(lines[i + 1].length <= 120 && EXP_RE.test(lines[i + 1])) ? lines[i + 1] : '';
   const next2 = next1 && lines[i + 2] && !(lines[i + 2].length <= 120 && EXP_RE.test(lines[i + 2])) && EXPIRED_TEXT_RE.test(lines[i + 2]) ? lines[i + 2] : '';
   descLine = [next1, next2].filter(Boolean).join(' ');
  }
  const expIso = vnEndOfDayIso(expM[1], expM[2], endYear);
  const cardText = `${titleLine} ${descLine}`;
  const shortPrev = prevWindow
   .filter(l => l !== titleLine && l.length <= 30 && !TEMPLATE_EXPIRED_BADGE_RE.test(l) && !UI_NOISE_RE.test(l))
   .join(' ');
  const nums = parseDiscountFields(cardText);
  const partnerM = PARTNER_RE.exec(cardText) || (shortPrev ? PARTNER_RE.exec(shortPrev) : null);
  const codeM = EXPLICIT_CODE_RE.exec(cardText) || (shortPrev ? EXPLICIT_CODE_RE.exec(shortPrev) : null);
  const isCampaignRoundup = !codeM && (
   (CAMPAIGN_ROUNDUP_RE.test(titleLine) && (/\bflash\s*sale\b/iu.test(titleLine) || !DIRECT_VOUCHER_VERB_RE.test(titleLine))) ||
   (nums.discount_pct && !nums.max_discount_vnd && /\bflash\s*sale\b/iu.test(cardText) && !DIRECT_PCT_VERB_RE.test(cardText))
  );
  if (isCampaignRoundup) {
   dropped.push({drop: 'CAMPAIGN_ROUNDUP_NOT_VOUCHER', raw_id: `dealngon-${slugify(titleLine)}`});
   continue;
  }
  const minSuffix = nums.min_spend_vnd && !slugify(titleLine).includes(String(Math.round(nums.min_spend_vnd / 1000))) ? `-min-${nums.min_spend_vnd}` : '';
  const r = finalizeOffer({
   slug: `dealngon-${slugify(titleLine)}${minSuffix}`,
   title: titleLine,
   code: codeM ? codeM[1] : null,
   ...nums,
   partner: partnerM ? partnerM[1] : null,
   scope: 'platform_wide',
   terms: descLine ? `${descLine} (Hạn sử dụng: ${expM[1]}/${expM[2]}/${endYear}).` : `Hạn sử dụng đến ${expM[1]}/${expM[2]}/${endYear} trên ứng dụng TikTok Shop.`,
   expires_at: expIso,
   source: 'dealngon.vn',
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) offers.push(r.offer); else dropped.push(r);
 }
 return {offers, dropped};
}

/** Parse Riokupon exclusive TikTok Shop promo (explicit dd/mm – dd/mm period + %/max/min). */
export function parseRiokuponTikTokHtml(html, sourceUrl = TIKTOK_OFFER_SOURCES.riokuponPage, {now = Date.now(), config = permissions} = {}) {
 const stripped = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n'));
 const plain = stripped.replace(/\s+/g, ' ');
 const offers = [], dropped = [];
 const seenSlugs = new Set();
 const refYear = new Date(now + 7 * 3600000).getUTCFullYear();
 const refMonth = new Date(now + 7 * 3600000).getUTCMonth() + 1;

 const rangeRe = /(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?\s*(?:[–-]|đến|tới)\s*(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?/giu;
 const CONT_PART_RE = /^(?:tối\s*đa(?![\p{L}\d])|max(?![\p{L}\d])|cho\s+đơn(?![\p{L}\d])|đơn(?:\s+hàng)?(?![\p{L}\d])|đh(?![\p{L}\d])|hóa\s*đơn(?![\p{L}\d])|hoá\s*đơn(?![\p{L}\d])|từ\s+\d|áp\s*dụng(?![\p{L}\d])|khi\s+|trên\s+|thanh\s*toán(?![\p{L}\d])|mã\s*:)/iu;
 const seenSlugMin = new Map();
 const rangeMatches = [...stripped.matchAll(rangeRe)];
 for (let idx = 0; idx < rangeMatches.length; idx++) {
  const m = rangeMatches[idx];
  const nextStart = rangeMatches[idx + 1]?.index ?? stripped.length;
  const rawSlice = stripped.slice(m.index + m[0].length, Math.min(nextStart, m.index + m[0].length + 480));
  const startMo = Number(m[2]), endMo = Number(m[5]);
  const endYear = inferExpiryYear(m[6], endMo, refYear, refMonth, m[3], startMo);
  const expIso = vnEndOfDayIso(m[4], m[5], endYear);
  const rawParts = rawSlice
   .split(/\n+|;\s+|\s+[•▪▸]\s+|\s+-\s+(?=(?:giảm|hoàn|free\s*ship|miễn\s*phí|miễn\s*ship|voucher|mã|ưu\s*đãi))/iu)
   .map(p => p.replace(/\s+/g, ' ').trim())
   .filter(Boolean);
  const mergedParts = [];
  for (const p of rawParts) {
   if (mergedParts.length && mergedParts[mergedParts.length - 1].length >= 8 && CONT_PART_RE.test(p)) {
    mergedParts[mergedParts.length - 1] = `${mergedParts[mergedParts.length - 1]} ${p}`;
   } else {
    mergedParts.push(p);
   }
  }
  const parts = mergedParts.filter(p => p.length >= 8);
  const fallbackClause = rawSlice.replace(/\s+/g, ' ').trim().slice(0, 240).split(/\.\s+(?!\d)/)[0].trim();
  const candidates = parts.length ? parts : (fallbackClause.length >= 8 ? [fallbackClause] : []);
  for (let pIdx = 0; pIdx < candidates.length; pIdx++) {
   const clause = candidates[pIdx].split(/\.\s+(?!\d)/)[0].trim();
   if (clause.length < 8) continue;
   if (NEW_USER_ONLY_RE.test(clause)) { dropped.push({drop: 'NEW_USER_ONLY', raw_id: `riokupon-range-${idx}-${pIdx}`}); continue; }
   if (EXPIRED_TEXT_RE.test(clause)) { dropped.push({drop: 'EXPIRED_OR_INVALID_DATE', raw_id: `riokupon-range-${idx}-${pIdx}`}); continue; }
   const nums = parseDiscountFields(clause);
   if (!nums.discount_pct && !nums.discount_vnd && !nums.max_discount_vnd && !nums.is_freeship) continue;
   if (nums.discount_pct && !nums.max_discount_vnd && !nums.upto) {
    dropped.push({drop: 'UNCAPPED_PERCENT_OFFER', raw_id: `riokupon-range-${idx}-${pIdx}`});
    continue;
   }
   const codeM = EXPLICIT_CODE_RE.exec(clause);
   const partnerM = PARTNER_RE.exec(clause);
   const codeTag = codeM ? `-${slugify(codeM[1])}` : '';
   const minKey = nums.min_spend_vnd || 0;
   let title, slug, baseSlug = null;
   if (nums.discount_pct) {
    const pctUptoWord = !nums.max_discount_vnd && nums.upto ? ' đến' : '';
    const maxPart = nums.max_discount_vnd ? ` tối đa ${nums.max_discount_vnd.toLocaleString('vi-VN')}đ` : '';
    const minPart = nums.min_spend_vnd ? ` cho đơn từ ${nums.min_spend_vnd.toLocaleString('vi-VN')}đ` : '';
    title = `Voucher TikTok Shop giảm${pctUptoWord} ${nums.discount_pct}%${maxPart}${minPart}`;
    baseSlug = `riokupon-tiktok-${nums.discount_pct}pct-${nums.max_discount_vnd || 0}${nums.min_spend_vnd && !nums.max_discount_vnd ? `-${nums.min_spend_vnd}` : ''}${codeTag}`;
    if (seenSlugMin.has(baseSlug)) {
     if (seenSlugMin.get(baseSlug) === minKey) continue;
     slug = `${baseSlug}-${minKey}`;
    } else {
     slug = baseSlug;
    }
   } else if (nums.discount_vnd || nums.max_discount_vnd) {
    const amt = nums.discount_vnd || nums.max_discount_vnd;
    const uptoWord = nums.discount_vnd ? '' : ' đến';
    const minPart = nums.min_spend_vnd ? ` cho đơn từ ${nums.min_spend_vnd.toLocaleString('vi-VN')}đ` : '';
    title = `Voucher TikTok Shop giảm${uptoWord} ${amt.toLocaleString('vi-VN')}đ${minPart}`;
    slug = `riokupon-tiktok-${amt}d-${minKey}${codeTag}`;
   } else {
    const minPart = nums.min_spend_vnd ? ` cho đơn từ ${nums.min_spend_vnd.toLocaleString('vi-VN')}đ` : '';
    title = `Voucher Freeship TikTok Shop${minPart}`;
    slug = `riokupon-tiktok-freeship-${minKey}${codeTag}`;
   }
   if (seenSlugs.has(slug)) continue;
   const pctUptoWord = nums.discount_pct && !nums.max_discount_vnd && nums.upto ? ' đến' : '';
   const benefitLabel = nums.discount_pct
    ? `giảm${pctUptoWord} ${nums.discount_pct}%${nums.max_discount_vnd ? ` tối đa ${nums.max_discount_vnd.toLocaleString('vi-VN')}đ` : ''}`
    : (nums.discount_vnd || nums.max_discount_vnd
     ? `giảm ${nums.discount_vnd ? '' : 'đến '}${(nums.discount_vnd || nums.max_discount_vnd).toLocaleString('vi-VN')}đ`
     : 'miễn phí vận chuyển');
   const minClause = nums.min_spend_vnd ? ` cho đơn từ ${nums.min_spend_vnd.toLocaleString('vi-VN')}đ` : '';
   const r = finalizeOffer({
    slug,
    title,
    code: codeM ? codeM[1] : null,
    ...nums,
    partner: partnerM ? partnerM[1] : null,
    scope: 'platform_wide',
    terms: `Áp dụng từ ${m[1]}/${m[2]} đến ${m[4]}/${m[5]}/${endYear} trên TikTok Shop${minClause}, ${benefitLabel}.`,
    expires_at: expIso,
    source: 'riokupon.com',
    source_url: sourceUrl,
    destination_url: DEFAULT_TIKTOK_DEST
   }, {now, config});
   if (r.offer) {
    seenSlugs.add(slug);
    if (baseSlug && !seenSlugMin.has(baseSlug)) seenSlugMin.set(baseSlug, minKey);
    offers.push(r.offer);
   } else {
    dropped.push(r);
   }
  }
 }

 const lines = stripped.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
 const cardExpRe = /(?:HSD|Hạn\s*(?:sử\s*dụng|dùng)|Hết\s*hạn|Hiệu\s*lực\s*đến|Áp\s*dụng\s*đến|Kết\s*thúc)\s*:?\s*(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?/iu;
 for (let i = 0; i < lines.length; i++) {
  if (lines[i].length > 120) continue;
  const expM = cardExpRe.exec(lines[i]);
  if (!expM) continue;
  const endMo = Number(expM[2]);
  const endYear = inferExpiryYear(expM[3], endMo, refYear, refMonth);
  const expIso = vnEndOfDayIso(expM[1], expM[2], endYear);
  const win = [];
  for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
   if (lines[j].length <= 120 && cardExpRe.test(lines[j])) break;
   win.unshift(lines[j]);
  }
  for (let k = i + 1; k <= Math.min(lines.length - 1, i + 3); k++) {
   if (lines[k].length <= 120 && cardExpRe.test(lines[k])) break;
   win.push(lines[k]);
  }
  const titleLine = win.find(l => l.length >= 10 && !cardExpRe.test(l) && /(?:giảm|hoàn|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship|voucher|ưu\s*đãi|trợ\s*giá)/iu.test(l)) || '';
  if (!titleLine) continue;
  const combined = win.join(' · ');
  const nums = parseDiscountFields(combined);
  if (!nums.discount_pct && !nums.discount_vnd && !nums.max_discount_vnd && !nums.is_freeship) continue;
  if (nums.discount_pct && !nums.max_discount_vnd && !nums.upto) {
   dropped.push({drop: 'UNCAPPED_PERCENT_OFFER', raw_id: `riokupon-card-${i}`});
   continue;
  }
  const baseCardSlug = `riokupon-${slugify(titleLine)}`;
  const cardMinKey = nums.min_spend_vnd || 0;
  let slug;
  if (seenSlugMin.has(baseCardSlug)) {
   if (seenSlugMin.get(baseCardSlug) === cardMinKey) continue;
   slug = `${baseCardSlug}-${cardMinKey}`;
  } else {
   slug = baseCardSlug;
  }
  if (seenSlugs.has(slug)) continue;
  const codeM = EXPLICIT_CODE_RE.exec(combined);
  const partnerM = PARTNER_RE.exec(combined);
  const r = finalizeOffer({
   slug,
   title: titleLine,
   code: codeM ? codeM[1] : null,
   ...nums,
   partner: partnerM ? partnerM[1] : null,
   scope: 'platform_wide',
   terms: `${combined} (Hạn đến ${expM[1]}/${expM[2]}/${endYear}).`,
   expires_at: expIso,
   source: 'riokupon.com',
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) {
   seenSlugs.add(slug);
   if (!seenSlugMin.has(baseCardSlug)) seenSlugMin.set(baseCardSlug, cardMinKey);
   offers.push(r.offer);
  } else {
   dropped.push(r);
  }
 }
 const cappedPctKeys = new Set(
  offers
   .filter(o => o.discount_pct > 0 && o.max_discount_vnd > 0)
   .map(o => `${o.discount_pct}:${o.code || ''}:${o.partner || ''}`)
 );
 if (cappedPctKeys.size) {
  for (let k = offers.length - 1; k >= 0; k--) {
   const o = offers[k];
   if (o.discount_pct > 0 && !o.max_discount_vnd && cappedPctKeys.has(`${o.discount_pct}:${o.code || ''}:${o.partner || ''}`)) {
    dropped.push({drop: 'DUPLICATE_OFFER', raw_id: o.slug});
    offers.splice(k, 1);
   }
  }
 }
 return {offers, dropped};
}

/** Parse Dorabot verified TikTok Shop payment offers (backup for official bank pages with explicit "Đến DD/MM/YYYY"). */
export function parseDorabotTikTokHtml(html, sourceUrl = TIKTOK_OFFER_SOURCES.dorabotPage, {now = Date.now(), config = permissions} = {}) {
 const plain = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n'));
 const lines = plain.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
 const offers = [], dropped = [];

 const EXP_RE = /(?:^|\b)(?:Đến|Áp\s*dụng\s*đến|Hiệu\s*lực\s*đến|HSD|Hạn\s*(?:sử\s*dụng|dùng)|Hết\s*hạn|Kết\s*thúc)\s*:?\s*(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?(?:\b|$)/iu;
 const UI_NOISE_RE = /^(?:lấy\s*mã|copy\s*mã|sao\s*chép|lưu\s*mã|mua\s*ngay|xem\s*thêm|đến\s*trang|áp\s*dụng)$/iu;
 const refYear = new Date(now + 7 * 3600000).getUTCFullYear();
 const refMonth = new Date(now + 7 * 3600000).getUTCMonth() + 1;

 for (let i = 0; i < lines.length; i++) {
  if (lines[i].length > 120) continue;
  const expM = EXP_RE.exec(lines[i]);
  if (!expM) continue;
  if (!expM[3] && !/(?:HSD|Hạn\s*(?:sử\s*dụng|dùng)|Hết\s*hạn|Áp\s*dụng\s*đến|Hiệu\s*lực\s*đến|Kết\s*thúc)/iu.test(lines[i])) continue;
  const endMo = Number(expM[2]);
  const endYear = inferExpiryYear(expM[3], endMo, refYear, refMonth);
  const expIso = vnEndOfDayIso(expM[1], expM[2], endYear);
  const windowLines = [];
  for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
   if (lines[j].length <= 120 && EXP_RE.test(lines[j])) break;
   windowLines.unshift(lines[j]);
  }
  for (let k = i + 1; k <= Math.min(lines.length - 1, i + 2); k++) {
   if ((lines[k].length <= 120 && EXP_RE.test(lines[k])) || UI_NOISE_RE.test(lines[k])) break;
   windowLines.push(lines[k]);
  }
  const titleLine =
   windowLines.find(l => PARTNER_RE.test(l) && /(?:giảm|hoàn|trả góp|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship)/iu.test(l)) ||
   windowLines.find(l => l.length >= 10 && !UI_NOISE_RE.test(l) && /(?:giảm|hoàn|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship|voucher|ưu\s*đãi|trợ\s*giá)/iu.test(l) && /(?:\d+\s*(?:%|k(?![\p{L}\d])|tr(?![\p{L}\d])|triệu|nghìn|ngàn|vnđ|vnd|đồng|đ(?![\p{L}\d])|₫)|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship)/iu.test(l)) ||
   '';
  if (!titleLine) continue;
  const combined = windowLines.filter(l => !UI_NOISE_RE.test(l)).join(' · ');
  const nums = parseDiscountFields(combined);
  const partnerM = PARTNER_RE.exec(combined);
  const codeM = EXPLICIT_CODE_RE.exec(combined);
  const r = finalizeOffer({
   slug: `dorabot-${slugify(titleLine)}`,
   title: titleLine,
   code: codeM ? codeM[1] : null,
   ...nums,
   partner: partnerM ? partnerM[1] : null,
   scope: 'platform_wide',
   terms: `${combined} (Hạn đến ${expM[1]}/${expM[2]}/${endYear}).`,
   expires_at: expIso,
   source: 'dorabot.io',
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) offers.push(r.offer); else dropped.push(r);
 }
 return {offers, dropped};
}

/** Parse public Vietnamese TikTok Shop voucher aggregator pages (magiamgia.com, bloggiamgia.vn) with strict expiry & platform guards. */
export function parsePublicVoucherPageHtml(html, {source = 'public', sourceUrl = DEFAULT_TIKTOK_DEST, slugPrefix = 'pub'} = {}, {now = Date.now(), config = permissions} = {}) {
 const stripped = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<[^>]+>/g, '\n'));
 const lines = stripped.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
 const offers = [], dropped = [];
 const seenSlugs = new Set();

 const EXP_RE = /(?:HSD|Hạn\s*(?:sử\s*dụng|dùng)|Hết\s*hạn|Hiệu\s*lực\s*đến|Áp\s*dụng\s*đến|Kết\s*thúc)\s*:?\s*(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?/iu;
 const RANGE_RE = /(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?\s*(?:[–-]|đến|tới)\s*(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?/iu;
 const UI_NOISE_RE = /^(?:copy\s*mã|sao\s*chép(?:\s*mã)?|lấy\s*mã|lưu\s*mã|dùng\s*ngay|mua\s*ngay|xem\s*ngay|xem\s*thêm|xem\s*chi\s*tiết|đến\s*trang(?:\s*ưu\s*đãi)?|áp\s*dụng|lưu\s*trên\s*banner|mở\s*ứng\s*dụng|còn\s*hiệu\s*lực|đã\s*xác\s*minh|điều\s*kiện\s*áp\s*dụng|tiktok\s*shop|mã\s*giảm\s*giá)$/iu;
 const BENEFIT_HINT_RE = /(?:giảm|hoàn|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship|voucher|ưu\s*đãi|trợ\s*giá)/iu;
 const BENEFIT_VAL_RE = /(?:\d+\s*(?:%|k(?![\p{L}\d])|tr(?![\p{L}\d])|triệu|nghìn|ngàn|vnđ|vnd|đồng|đ(?![\p{L}\d])|₫)|free\s*ship|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng|ship)|miễn\s*ship)/iu;
 const NEW_CARD_HEAD_RE = /^(?:mã\s*giảm(?:\s*giá)?|voucher|khuyến\s*mãi|ưu\s*đãi|free\s*ship)\b/iu;
 const OTHER_PLATFORM_RE = /\b(?:shopee|lazada|tiki|sendo|grab|gojek|traveloka|agoda|klook)\b/iu;
 const SHOP_SCOPE_RE = /\b(?:voucher\s*shop|mã\s*shop|gian\s*hàng)\b/iu;
 const refYear = new Date(now + 7 * 3600000).getUTCFullYear();
 const refMonth = new Date(now + 7 * 3600000).getUTCMonth() + 1;

 const emitCandidate = ({titleLine, combined, expIso, expLabel}) => {
  if (!titleLine || titleLine.length < 8) return;
  if (OTHER_PLATFORM_RE.test(titleLine)) return;
  if (OTHER_PLATFORM_RE.test(combined) && !/tiktok/iu.test(titleLine)) return;
  const nums = parseDiscountFields(combined);
  if (!nums.discount_pct && !nums.discount_vnd && !nums.max_discount_vnd && !nums.is_freeship) {
   if (NEW_USER_ONLY_RE.test(combined)) dropped.push({drop: 'NEW_USER_ONLY', raw_id: `${slugPrefix}-${slugify(titleLine)}`});
   return;
  }
  const codeM = EXPLICIT_CODE_RE.exec(combined);
  const partnerM = PARTNER_RE.exec(combined);
  const scope = SHOP_SCOPE_RE.test(combined) ? 'shop' : 'platform_wide';
  let finalTitle = titleLine;
  if (!/tiktok/iu.test(finalTitle)) finalTitle = `TikTok Shop ${finalTitle}`;
  if (nums.min_spend_vnd && !/(?:đơn|đh|tối\s*thiểu)/iu.test(finalTitle)) {
   finalTitle = `${finalTitle} cho đơn từ ${nums.min_spend_vnd.toLocaleString('vi-VN')}đ`;
  }
  const slug = `${slugPrefix}-${slugify(finalTitle)}-${nums.min_spend_vnd || 0}${codeM ? `-${slugify(codeM[1])}` : ''}`;
  if (seenSlugs.has(slug)) return;
  seenSlugs.add(slug);
  const r = finalizeOffer({
   slug,
   title: finalTitle,
   code: codeM ? codeM[1] : null,
   ...nums,
   partner: partnerM ? partnerM[1] : null,
   scope,
   terms: `${combined} (Hạn đến ${expLabel}).`,
   expires_at: expIso,
   source,
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) offers.push(r.offer); else dropped.push(r);
 };

 for (let i = 0; i < lines.length; i++) {
  if (lines[i].length > 140) continue;
  const expM = EXP_RE.exec(lines[i]);
  const rangeM = !expM ? RANGE_RE.exec(lines[i]) : null;
  if (!expM && !rangeM) continue;
  let day, month, year;
  if (expM) {
   day = expM[1]; month = expM[2];
   year = inferExpiryYear(expM[3], Number(month), refYear, refMonth);
  } else {
   day = rangeM[4]; month = rangeM[5];
   year = inferExpiryYear(rangeM[6], Number(month), refYear, refMonth, rangeM[3], Number(rangeM[2]));
  }
  const expIso = vnEndOfDayIso(day, month, year);
  const expLabel = `${day}/${month}/${year}`;
  const preWin = [];
  for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
   if (lines[j].length <= 140 && (EXP_RE.test(lines[j]) || RANGE_RE.test(lines[j]))) break;
   if (!UI_NOISE_RE.test(lines[j])) preWin.unshift(lines[j]);
  }
  const preRev = preWin.slice().reverse();
  const preTitle = preRev.find(l => l.length >= 10 && BENEFIT_HINT_RE.test(l) && BENEFIT_VAL_RE.test(l))
   || preRev.find(l => l.length >= 12 && BENEFIT_HINT_RE.test(l))
   || preRev.find(l => BENEFIT_HINT_RE.test(l))
   || '';
  const preHasVal = Boolean(preTitle && BENEFIT_VAL_RE.test(preTitle));
  const postWin = [];
  for (let k = i + 1; k <= Math.min(lines.length - 1, i + 3); k++) {
   if (lines[k].length <= 140 && (EXP_RE.test(lines[k]) || RANGE_RE.test(lines[k]))) break;
   if (UI_NOISE_RE.test(lines[k])) continue;
   if (OTHER_PLATFORM_RE.test(lines[k]) && /tiktok/iu.test(preTitle)) break;
   if (preHasVal && NEW_CARD_HEAD_RE.test(lines[k]) && BENEFIT_VAL_RE.test(lines[k])) break;
   postWin.push(lines[k]);
  }
  const win = [...preWin, ...(BENEFIT_HINT_RE.test(lines[i]) ? [lines[i]] : []), ...postWin];
  const benefitLines = win.filter(l => BENEFIT_HINT_RE.test(l) && !EXP_RE.test(l));
  let titleLine = preTitle
   || postWin.find(l => l.length >= 10 && BENEFIT_HINT_RE.test(l) && BENEFIT_VAL_RE.test(l))
   || benefitLines.find(l => l.length >= 12)
   || benefitLines[0]
   || '';
  if (!titleLine && BENEFIT_HINT_RE.test(lines[i])) titleLine = lines[i].replace(EXP_RE, '').replace(RANGE_RE, '').replace(/[\s·–-]+$/g, '').trim();
  const combined = win.join(' · ') || lines[i];
  if (titleLine && titleLine.length < 18 && benefitLines.length > 1 && !OTHER_PLATFORM_RE.test(combined)) {
   const extra = benefitLines.find(l => l !== titleLine && !OTHER_PLATFORM_RE.test(l));
   if (extra) titleLine = `${titleLine} ${extra}`;
  }
  emitCandidate({titleLine, combined, expIso, expLabel});
 }
 return {offers, dropped};
}

export function parseMagiamgiaTikTokHtml(html, sourceUrl = TIKTOK_OFFER_SOURCES.magiamgiaPage, opts = {}) {
 return parsePublicVoucherPageHtml(html, {source: 'magiamgia.com', sourceUrl, slugPrefix: 'magiamgia'}, opts);
}

export function parseBloggiamgiaTikTokHtml(html, sourceUrl = TIKTOK_OFFER_SOURCES.bloggiamgiaPage, opts = {}) {
 return parsePublicVoucherPageHtml(html, {source: 'bloggiamgia.vn', sourceUrl, slugPrefix: 'bloggiamgia'}, opts);
}

function normalizeDedupText(text) {
 return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}

const DEDUP_BANK_WALLET_RE = /\b(vpbank|jcb|momo|zalopay|vib|bidv|tpbank|mbbank|techcombank|vietcombank|acb|hsbc|shinhan|sacombank|vnpay|shopeepay)\b/;
const DEDUP_CARD_NETWORK_RE = /\b(mastercard|visa)\b/;
const DEDUP_SLOT_RE = /\b(?:(?:khung(?:\s*gio)?|luc)\s*([01]?\d|2[0-3])\s*(?:h|gio|:00)|(0|9|12|15|18|20|21|22)\s*(?:h|:00))\b/;
const DEDUP_DAY_RE = /\b(thu\s*[2-7]|chu\s*nhat|ngay\s*doi|luong\s*ve|giua\s*thang|11\.11|12\.12|01\.01)\b/;
const DEDUP_CAT_RE = /\b(thoi\s*trang|lam\s*dep|my\s*pham|dien\s*tu|cong\s*nghe|gia\s*dung|me\s*va\s*be|bach\s*hoa|nha\s*cua|suc\s*khoe|the\s*thao|thu\s*cung)\b/;

function canonicalPartner(partnerRaw, ctx) {
 const p = normalizeDedupText(partnerRaw || '');
 const bankFromPartner = DEDUP_BANK_WALLET_RE.exec(p)?.[1];
 if (bankFromPartner) return bankFromPartner;
 const bankFromCtx = DEDUP_BANK_WALLET_RE.exec(ctx)?.[1];
 if (bankFromCtx) return bankFromCtx;
 const netFromPartner = DEDUP_CARD_NETWORK_RE.exec(p)?.[1];
 if (netFromPartner) return netFromPartner;
 const pCompact = p.replace(/[^a-z0-9]/g, '');
 if (pCompact) return pCompact;
 return DEDUP_CARD_NETWORK_RE.exec(ctx)?.[1] || 'plat';
}

export function dedupKeyForOffer(o) {
 if (!o || typeof o !== 'object') return 'invalid';
 const t = normalizeDedupText(o.title);
 const ctx = `${t} ${normalizeDedupText(o.terms)}`;
 const code = typeof o.code === 'string' && o.code.trim() ? o.code.trim().toUpperCase() : '';
 const bankHint = canonicalPartner(o.partner, ctx);
 const scope = o.scope === 'shop' ? 'shop' : 'platform_wide';
 const discVnd = Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? o.discount_vnd : 0;
 const maxDisc = Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0 ? o.max_discount_vnd : 0;
 const pct = Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0 ? o.discount_pct : 0;
 const minS = Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd > 0 ? o.min_spend_vnd : 0;
 const fs = o.is_freeship === true ? 1 : 0;
 const upto = o.upto === true ? 1 : 0;
 const amt = discVnd || maxDisc || 0;

 const slotMatch = DEDUP_SLOT_RE.exec(t) || DEDUP_SLOT_RE.exec(ctx);
 const slotTag = slotMatch ? `${Number(slotMatch[1] ?? slotMatch[2])}h` : '';
 const channelTags = [];
 if (/\blive(?:stream)?\b/.test(ctx)) channelTags.push('live');
 if (/\bvideo\b/.test(ctx)) channelTags.push('video');
 if (/\bmall\b/.test(ctx)) channelTags.push('mall');
 if (/\b(?:xtra|extra)\b/.test(ctx)) channelTags.push('xtra');
 const channelTag = channelTags.join('+');
 const dayM = DEDUP_DAY_RE.exec(t) || DEDUP_DAY_RE.exec(ctx);
 const dayTag = dayM ? dayM[1].replace(/\s+/g, '') : '';
 const catM = DEDUP_CAT_RE.exec(t) || DEDUP_CAT_RE.exec(ctx);
 const catTag = catM ? catM[1].replace(/\s+/g, '') : '';

 if (!code && scope === 'platform_wide') {
  if (bankHint === 'jcb' && amt === 50000 && (!minS || minS === 500000) && !slotTag && !catTag) return 'jcb-50k-500k';
  if (bankHint === 'vpbank' && amt === 80000 && (!minS || minS === 400000) && !slotTag && !catTag) return 'vpbank-80k-400k';
  if (bankHint === 'vpbank' && amt === 500000 && (!minS || minS === 2000000) && !slotTag && !catTag) return 'vpbank-500k-2m';
  if (ctx.includes('thu 2') && amt === 222000 && !minS && !slotTag && !catTag) return 'mon-222k';
  if (ctx.includes('thu 6') && pct === 50 && !maxDisc && !minS && !slotTag && !catTag) return 'fri-50pct';
  if (ctx.includes('thu 7') && pct === 50 && !maxDisc && !minS && !slotTag && !catTag) return 'sat-mall-50pct';
  if (ctx.includes('12.12') && (ctx.includes('12 trieu') || ctx.includes('12tr')) && !minS && !slotTag && !catTag) return '1212-12m';
  if (ctx.includes('12.12') && pct === 90 && !maxDisc && !minS && !slotTag && !catTag) return '1212-90pct';
 }

 if (code) {
  return `code:${code}:${bankHint}:${scope}:${discVnd}:${pct}:${maxDisc}:${minS}:${fs}`;
 }
 const shopPart = scope === 'shop' ? `:${slugify(o.title)}` : '';
 return `auto:${bankHint}:${scope}:${discVnd}:${pct}:${maxDisc}:${minS}:${fs}:${upto}:${channelTag}:${slotTag}:${dayTag}:${catTag}${shopPart}`;
}

export function computeOffersFingerprint(offers) {
 const canonical = (Array.isArray(offers) ? offers : [])
  .filter(o => o && typeof o === 'object')
  .map(o => ({
   id: o.id || '',
   title: o.title || '',
   code: o.code || null,
   discount_vnd: o.discount_vnd || null,
   discount_pct: o.discount_pct || null,
   max_discount_vnd: o.max_discount_vnd || null,
   min_spend_vnd: o.min_spend_vnd || null,
   is_freeship: Boolean(o.is_freeship),
   expires_at: o.expires_at || ''
  }))
  .sort((a, b) => a.id.localeCompare(b.id) || a.expires_at.localeCompare(b.expires_at));
 return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function evaluateFreshnessContract({
 now = Date.now(),
 offers = [],
 minOffers = DEFAULT_MIN_TIKTOK_OFFERS,
 cleanMinOffers = Math.min(minOffers, DEFAULT_CLEAN_MIN_TIKTOK_OFFERS),
 sourceStats = {},
 offersFingerprint,
 prevState = null,
 staleAfterHours = 24,
 maxStableHours = 168,
 minLiveSources = 2
} = {}) {
 const list = Array.isArray(offers) ? offers : [];
 const stats = sourceStats && typeof sourceStats === 'object' ? sourceStats : {};
 const fp = offersFingerprint || computeOffersFingerprint(list);
 const nowIso = new Date(now).toISOString();

 const publicSourceKeys = ['vpbank_official', 'iprice_tiktok', 'riokupon_tiktok', 'dealngon_tiktok', 'dorabot_tiktok', 'magiamgia_tiktok', 'bloggiamgia_tiktok'];
 let liveSourcesOk = 0;
 const failedSources = [];
 const usedPreviousCache = stats.iprice_tiktok?.via === 'PREVIOUS_URLS';
 for (const k of publicSourceKeys) {
  const s = stats[k];
  if (!s) continue;
  const isLive = Number(s.status) === 200 && !(k === 'iprice_tiktok' && s.via === 'PREVIOUS_URLS');
  if (isLive) liveSourcesOk += 1;
  else failedSources.push(k);
 }

 const allOffersValidFuture = list.length > 0 && list.every(o => isValidFutureExpiry(o?.expires_at, now));
 const prevFp = prevState?.freshness?.offers_fingerprint || (Array.isArray(prevState?.offers) ? computeOffersFingerprint(prevState.offers) : null);
 const changed = !prevFp || prevFp !== fp;
 const prevSinceRaw = prevState?.freshness?.unchanged_since || prevState?.observed_at || null;
 const prevSinceMs = prevSinceRaw ? Date.parse(prevSinceRaw) : NaN;
 const unchangedSince = !changed && Number.isFinite(prevSinceMs) && prevSinceMs <= now ? new Date(prevSinceMs).toISOString() : nowIso;
 const unchangedHours = changed ? 0 : Math.max(0, Math.round(((now - Date.parse(unchangedSince)) / 3600000) * 100) / 100);

 const effectiveCleanMin = Number.isInteger(cleanMinOffers) && cleanMinOffers >= 1
  ? Math.min(cleanMinOffers, minOffers)
  : Math.min(minOffers, DEFAULT_CLEAN_MIN_TIKTOK_OFFERS);
 const canDegradedCleanPublish = list.length >= effectiveCleanMin &&
  list.length < minOffers &&
  allOffersValidFuture &&
  liveSourcesOk >= minLiveSources &&
  !usedPreviousCache;

 let status = 'OK_CHANGED';
 let contractViolation = false;
 let reason = 'OFFERS_UPDATED';

 if (list.length > 0 && !allOffersValidFuture) {
  status = 'JOB_BROKEN';
  contractViolation = true;
  reason = 'EXPIRED_OFFER_IN_OUTPUT';
 } else if (list.length < minOffers && !canDegradedCleanPublish) {
  status = 'JOB_BROKEN';
  contractViolation = true;
  reason = 'BELOW_MIN_OFFERS';
 } else if (canDegradedCleanPublish) {
  status = 'OK_DEGRADED';
  contractViolation = false;
  reason = 'BELOW_TARGET_MIN_OFFERS_CLEAN';
 } else if (liveSourcesOk === 0) {
  status = 'JOB_BROKEN';
  contractViolation = true;
  reason = usedPreviousCache ? 'STALE_CACHE_FALLBACK' : 'NO_LIVE_SOURCE_OK';
 } else if (changed) {
  status = 'OK_CHANGED';
  contractViolation = false;
  reason = 'OFFERS_UPDATED';
 } else if (unchangedHours <= staleAfterHours) {
  status = 'OK_FRESH';
  contractViolation = false;
  reason = 'WITHIN_FRESHNESS_WINDOW';
 } else if (usedPreviousCache) {
  status = 'JOB_BROKEN';
  contractViolation = true;
  reason = 'STALE_CACHE_FALLBACK';
 } else if (liveSourcesOk < minLiveSources) {
  status = 'JOB_BROKEN';
  contractViolation = true;
  reason = 'INSUFFICIENT_LIVE_SOURCES';
 } else if (unchangedHours > maxStableHours) {
  status = 'UPSTREAM_STALE_LIMIT';
  contractViolation = true;
  reason = 'UNCHANGED_EXCEEDS_MAX_STABLE_HOURS';
 } else {
  status = 'UPSTREAM_UNCHANGED';
  contractViolation = false;
  reason = 'LIVE_VERIFIED_NO_NEW_OFFERS';
 }

 return {
  status,
  contract_violation: contractViolation,
  reason,
  offers_fingerprint: fp,
  changed,
  unchanged_since: unchangedSince,
  unchanged_hours: unchangedHours,
  stale_after_hours: staleAfterHours,
  max_stable_hours: maxStableHours,
  live_sources_ok: liveSourcesOk,
  min_live_sources: minLiveSources,
  used_previous_cache: usedPreviousCache,
  failed_sources: failedSources,
  last_live_verified_at: liveSourcesOk >= minLiveSources && !usedPreviousCache ? nowIso : null
 };
}

async function fetchSafe(fetchImpl, url, headers = {}, {timeoutMs = 20000, retries = 2, sleepImpl = ms => new Promise(r => setTimeout(r, ms))} = {}) {
 let last = {status: 0, text: '', error: 'UNKNOWN'};
 for (let attempt = 0; attempt <= retries; attempt++) {
  if (attempt > 0) await sleepImpl(1000 * attempt);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
   const res = await fetchImpl(url, {headers, signal: ctrl.signal});
   const status = Number(res?.status || 0);
   const text = typeof res?.text === 'function' ? await res.text() : '';
   last = {status, text};
   if (status === 200 || (status >= 400 && status < 429 && status !== 408)) return last;
  } catch (e) {
   last = {status: 0, text: '', error: String(e?.message || e)};
  } finally {
   clearTimeout(timer);
  }
 }
 return last;
}

async function readPreviousPayload(outDir) {
 try {
  const names = (await readdir(outDir)).filter(n => /^offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  const latest = names.at(-1);
  if (!latest) return null;
  return JSON.parse(await readFile(join(outDir, latest), 'utf8'));
 } catch {
  return null;
 }
}

async function readPreviousIpriceUrls(outDir, prevPayload = undefined) {
 try {
  const parsed = prevPayload !== undefined ? prevPayload : await readPreviousPayload(outDir);
  const urls = [];
  const seen = new Set();
  for (const o of Array.isArray(parsed?.offers) ? parsed.offers : []) {
   if (o?.source === 'iprice.vn' && typeof o.source_url === 'string' && o.source_url.startsWith('https://iprice.vn/') && !seen.has(o.source_url)) {
    seen.add(o.source_url);
    urls.push({pageUrl: o.source_url, title: o.title || '', dest: o.destination_url || null});
   }
  }
  return urls;
 } catch {
  return [];
 }
}

function readTokenFromEnvFile(envFile) {
 if (!envFile || !fs.existsSync(envFile)) return '';
 try {
  const m = fs.readFileSync(envFile, 'utf8').match(/^ACCESSTRADE_API_TOKEN\s*=\s*(.+)$/m);
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
 } catch { return ''; }
}

export async function runTikTokOffersJob({
 outDir = 'state/inbox/tiktokshop',
 now = Date.now(),
 minOffers = DEFAULT_MIN_TIKTOK_OFFERS,
 cleanMinOffers = Math.min(minOffers, DEFAULT_CLEAN_MIN_TIKTOK_OFFERS),
 fetchImpl = globalThis.fetch,
 sleepImpl = ms => new Promise(r => setTimeout(r, ms)),
 timeoutMs = 20000,
 retries = 2,
 detailConcurrency = 3,
 envFile = '',
 accessTradeToken,
 config = permissions,
 write = true
} = {}) {
 const headers = {'User-Agent': UA, 'Accept-Language': 'vi-VN,vi;q=0.9'};
 const fetchOpts = {timeoutMs, retries, sleepImpl};
 const sourceStats = {};
 const warnings = [];
 const rawOffers = [];
 const dropped = [];

 // 1. Probe AccessTrade Coupon API first (merchant=tiktok_cps, limit=50)
 const token = accessTradeToken !== undefined
  ? accessTradeToken
  : (readTokenFromEnvFile(envFile) || process.env.ACCESSTRADE_API_TOKEN || '');
 if (token) {
  const atUrl = 'https://api.accesstrade.vn/v1/offers_informations/coupon?merchant=tiktok_cps&is_next_day_coupon=false&limit=50';
  const atRes = await fetchSafe(fetchImpl, atUrl, {Authorization: `Token ${token}`, Accept: 'application/json'}, {timeoutMs: Math.min(timeoutMs, 12000), retries: 1, sleepImpl});
  if (atRes.status === 200) {
   let rows = [];
   try {
    const j = JSON.parse(atRes.text);
    rows = Array.isArray(j?.data) ? j.data : (Array.isArray(j?.data?.data) ? j.data.data : []);
   } catch { rows = []; }
   sourceStats.accesstrade_tiktok_cps = {status: 200, raw_rows: rows.length};
  } else {
   sourceStats.accesstrade_tiktok_cps = {status: atRes.status, raw_rows: 0};
   warnings.push({source_id: 'accesstrade-coupon-tiktok', status: atRes.status, reason: atRes.error || `HTTP_${atRes.status}`});
  }
 } else {
  sourceStats.accesstrade_tiktok_cps = {status: 0, raw_rows: 0, note: 'NO_TOKEN'};
 }

 // 2. Official VPBank Mastercard promo page (highest priority for VPBank TikTok offers)
 const vpRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.vpbankPromo, headers, fetchOpts);
 if (vpRes.status === 200) {
  const parsed = parseVpbankTikTokOffersHtml(vpRes.text, TIKTOK_OFFER_SOURCES.vpbankPromo, {now, config});
  rawOffers.push(...parsed.offers);
  dropped.push(...parsed.dropped);
  sourceStats.vpbank_official = {status: 200, accepted: parsed.offers.length, dropped: parsed.dropped.length};
 } else {
  sourceStats.vpbank_official = {status: vpRes.status, accepted: 0};
  warnings.push({source_id: 'vpbank-official', status: vpRes.status, reason: vpRes.error || `HTTP_${vpRes.status}`});
 }

 // 3. iPrice VN TikTok Shop vouchers: fast WP REST discovery (dealstore=25) + HTML listing fallback + previous-file URL reuse for live detail re-check
 const cardMap = new Map();
 const addCards = list => {
  for (const c of list) {
   if (!c?.pageUrl) continue;
   const prev = cardMap.get(c.pageUrl);
   if (!prev) cardMap.set(c.pageUrl, {...c});
   else {
    if (!prev.dest && c.dest) prev.dest = c.dest;
    if (!prev.title && c.title) prev.title = c.title;
   }
  }
 };
 const prevPayload = await readPreviousPayload(outDir);
 let ipDiscoverVia = 'NONE';
 const ipWpRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.ipriceWpApi, {...headers, Accept: 'application/json'}, fetchOpts);
 if (ipWpRes.status === 200) {
  try {
   const wpCards = parseIpriceTikTokWpJson(JSON.parse(ipWpRes.text));
   if (wpCards.length) { addCards(wpCards); ipDiscoverVia = 'WP_REST'; }
  } catch { /* fallback to HTML */ }
 }
 const ipListRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.ipriceList, headers, fetchOpts);
 if (ipListRes.status === 200) {
  const htmlCards = parseIpriceTikTokListHtml(ipListRes.text);
  if (htmlCards.length) {
   addCards(htmlCards);
   ipDiscoverVia = ipDiscoverVia === 'WP_REST' ? 'WP_REST+HTML_LIST' : 'HTML_LIST';
  }
 } else if (cardMap.size === 0) {
  warnings.push({source_id: 'iprice-tiktok', status: ipListRes.status, reason: ipListRes.error || `HTTP_${ipListRes.status}`});
 }
 if (cardMap.size === 0) {
  const prevCards = await readPreviousIpriceUrls(outDir, prevPayload);
  if (prevCards.length) { addCards(prevCards); ipDiscoverVia = 'PREVIOUS_URLS'; }
 }
 const cards = [...cardMap.values()];
 if (cards.length > 0) {
  let ipOk = 0, ipDrop = 0;
  const step = Math.max(1, detailConcurrency);
  for (let i = 0; i < cards.length; i += step) {
   const batch = cards.slice(i, i + step);
   const detailResults = await Promise.all(batch.map(async card => {
    const dRes = await fetchSafe(fetchImpl, card.pageUrl, headers, fetchOpts);
    if (dRes.status !== 200) return {drop: dRes.error ? 'TIMEOUT' : `HTTP_${dRes.status}`, raw_id: card.pageUrl};
    return parseIpriceTikTokDetailHtml(dRes.text, card, {now, config});
   }));
   for (const r of detailResults) {
    if (r.offer) { rawOffers.push(r.offer); ipOk += 1; }
    else { dropped.push(r); ipDrop += 1; }
   }
  }
  sourceStats.iprice_tiktok = {status: 200, via: ipDiscoverVia, cards: cards.length, accepted: ipOk, dropped: ipDrop};
 } else {
  sourceStats.iprice_tiktok = {status: ipWpRes.status || 0, via: ipDiscoverVia, cards: 0, accepted: 0};
 }

 // 4. Riokupon exclusive TikTok Shop promo
 const rioRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.riokuponPage, headers, fetchOpts);
 if (rioRes.status === 200) {
  const parsed = parseRiokuponTikTokHtml(rioRes.text, TIKTOK_OFFER_SOURCES.riokuponPage, {now, config});
  rawOffers.push(...parsed.offers);
  dropped.push(...parsed.dropped);
  sourceStats.riokupon_tiktok = {status: 200, accepted: parsed.offers.length, dropped: parsed.dropped.length};
 } else {
  sourceStats.riokupon_tiktok = {status: rioRes.status, accepted: 0};
  warnings.push({source_id: 'riokupon-tiktok', status: rioRes.status, reason: rioRes.error || `HTTP_${rioRes.status}`});
 }

 // 5. DealNgon TikTok Shop structured offers (deduplicated against VPBank + iPrice)
 const dgRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.dealngonPage, headers, fetchOpts);
 if (dgRes.status === 200) {
  const parsed = parseDealNgonTikTokHtml(dgRes.text, TIKTOK_OFFER_SOURCES.dealngonPage, {now, config});
  rawOffers.push(...parsed.offers);
  dropped.push(...parsed.dropped);
  sourceStats.dealngon_tiktok = {status: 200, accepted: parsed.offers.length, dropped: parsed.dropped.length};
 } else {
  sourceStats.dealngon_tiktok = {status: dgRes.status, accepted: 0};
  warnings.push({source_id: 'dealngon-tiktok', status: dgRes.status, reason: dgRes.error || `HTTP_${dgRes.status}`});
 }

 // 6. Dorabot verified TikTok Shop payment offers (backup for official bank pages)
 const dbRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.dorabotPage, headers, fetchOpts);
 if (dbRes.status === 200) {
  const parsed = parseDorabotTikTokHtml(dbRes.text, TIKTOK_OFFER_SOURCES.dorabotPage, {now, config});
  rawOffers.push(...parsed.offers);
  dropped.push(...parsed.dropped);
  sourceStats.dorabot_tiktok = {status: 200, accepted: parsed.offers.length, dropped: parsed.dropped.length};
 } else {
  sourceStats.dorabot_tiktok = {status: dbRes.status, accepted: 0};
  warnings.push({source_id: 'dorabot-tiktok', status: dbRes.status, reason: dbRes.error || `HTTP_${dbRes.status}`});
 }

 // 7. Magiamgia.com public TikTok Shop vouchers
 const mggRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.magiamgiaPage, headers, fetchOpts);
 if (mggRes.status === 200) {
  const parsed = parseMagiamgiaTikTokHtml(mggRes.text, TIKTOK_OFFER_SOURCES.magiamgiaPage, {now, config});
  rawOffers.push(...parsed.offers);
  dropped.push(...parsed.dropped);
  sourceStats.magiamgia_tiktok = {status: 200, accepted: parsed.offers.length, dropped: parsed.dropped.length};
 } else {
  sourceStats.magiamgia_tiktok = {status: mggRes.status, accepted: 0};
  warnings.push({source_id: 'magiamgia-tiktok', status: mggRes.status, reason: mggRes.error || `HTTP_${mggRes.status}`});
 }

 // 8. Bloggiamgia.vn public TikTok Shop vouchers
 const bggRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.bloggiamgiaPage, headers, fetchOpts);
 if (bggRes.status === 200) {
  const parsed = parseBloggiamgiaTikTokHtml(bggRes.text, TIKTOK_OFFER_SOURCES.bloggiamgiaPage, {now, config});
  rawOffers.push(...parsed.offers);
  dropped.push(...parsed.dropped);
  sourceStats.bloggiamgia_tiktok = {status: 200, accepted: parsed.offers.length, dropped: parsed.dropped.length};
 } else {
  sourceStats.bloggiamgia_tiktok = {status: bggRes.status, accepted: 0};
  warnings.push({source_id: 'bloggiamgia-tiktok', status: bggRes.status, reason: bggRes.error || `HTTP_${bggRes.status}`});
 }

 // Deduplicate (earlier sources win: official VPBank > iPrice > Riokupon > DealNgon > Dorabot > Magiamgia > Bloggiamgia)
 const seenKeys = new Set();
 const offers = [];
 for (const o of rawOffers) {
  const key = dedupKeyForOffer(o);
  if (seenKeys.has(key)) {
   dropped.push({raw_id: o.slug, drop: 'DUPLICATE_OFFER'});
   continue;
  }
  seenKeys.add(key);
  offers.push(o);
 }
 offers.sort((a, b) => Date.parse(a.expires_at) - Date.parse(b.expires_at));

 const effectiveCleanMin = Number.isInteger(cleanMinOffers) && cleanMinOffers >= 1
  ? Math.min(cleanMinOffers, minOffers)
  : Math.min(minOffers, DEFAULT_CLEAN_MIN_TIKTOK_OFFERS);
 const freshness = evaluateFreshnessContract({
  now,
  offers,
  minOffers,
  cleanMinOffers: effectiveCleanMin,
  sourceStats,
  prevState: prevPayload
 });
 const degradedClean = freshness.status === 'OK_DEGRADED';
 if (degradedClean) {
  warnings.push({
   source_id: 'tiktok-offers-floor',
   status: offers.length,
   reason: 'BELOW_TARGET_MIN_OFFERS',
   target_min_offers: minOffers,
   clean_min_offers: effectiveCleanMin,
   notice: 'Số ưu đãi TikTok Shop công khai còn hạn hiện ít hơn mức chuẩn; chỉ hiển thị các ưu đãi đã xác minh còn hiệu lực.'
  });
 }
 const ok = offers.length >= minOffers || degradedClean;
 const code = offers.length >= minOffers
  ? 'OK'
  : (degradedClean ? 'OK_DEGRADED' : (offers.length === 0 ? 'ZERO_OFFERS' : 'BELOW_MIN_OFFERS'));
 const day = new Date(now).toISOString().slice(0, 10);
 const file = join(outDir, `offers-${day}.json`);
 const payload = {
  schema: TIKTOK_OFFERS_SCHEMA,
  platform: 'tiktokshop',
  fixtureOnly: false,
  source: 'tiktok-offers-job',
  observed_at: new Date(now).toISOString(),
  min_offers: minOffers,
  clean_min_offers: effectiveCleanMin,
  count: offers.length,
  freshness,
  source_stats: sourceStats,
  warnings,
  offers,
  dropped
 };

 if (ok && write) {
  await mkdir(dirname(file), {recursive: true});
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await rename(tmp, file);
 }

 return {ok, code, file, count: offers.length, offers, dropped, sourceStats, warnings, freshness, payload};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
 const args = process.argv.slice(2);
 const getArg = flag => { const i = args.indexOf(flag); return i > -1 && args[i + 1] ? args[i + 1] : ''; };
 const outDir = getArg('--out-dir') || 'state/inbox/tiktokshop';
 const envFile = getArg('--env-file') || process.env.ACCESSTRADE_ENV_FILE || '';
 const minOffersArg = Number(getArg('--min-offers'));
 const cleanMinOffersArg = Number(getArg('--clean-min-offers'));
 const {makeOfferProxyFetch} = await import('../lib/offer-proxy-fetch.mjs'); // 11/12 M2: nguồn bị chặn IP GitHub đọc qua Worker jayt-offers-cron
 const fetchImpl = makeOfferProxyFetch(process.env.JAYT_OFFER_PROXY || '', {key: process.env.JAYT_OFFER_KEY || '', log: x => console.log('OFFER_PROXY ' + JSON.stringify(x))});
 const r = await runTikTokOffersJob({
  fetchImpl,
  outDir,
  envFile,
  ...(Number.isInteger(minOffersArg) && minOffersArg >= 1 ? {minOffers: minOffersArg} : {}),
  ...(Number.isInteger(cleanMinOffersArg) && cleanMinOffersArg >= 1 ? {cleanMinOffers: cleanMinOffersArg} : {})
 });
 const why = r.dropped.reduce((a, d) => { const k = String(d.drop || 'UNKNOWN').split(' ')[0]; a[k] = (a[k] || 0) + 1; return a; }, {});
 console.log(`[tiktok-offers] status=${r.code} ok=${r.ok} offers=${r.count} freshness=${r.freshness?.status || 'UNKNOWN'} unchanged_h=${r.freshness?.unchanged_hours ?? 0} live_ok=${r.freshness?.live_sources_ok ?? 0} dropped=${JSON.stringify(why)} out=${r.file}`);
 if (!r.ok) process.exit(2);
}
