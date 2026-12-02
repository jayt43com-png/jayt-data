// tiktok-offers-job.mjs (02/12, B1): real public TikTok Shop vouchers & bank payment offers for vouchers-tiktokshop / liveCouponsMulti.
// Why: AccessTrade /v1/offers_informations/coupon returns 0 rows for merchant=tiktok_cps/tiktokshop, leaving vouchers-tiktokshop
// with only 6 deal-derived placeholder cards (< 10 floor). This job checks AccessTrade first (in case coupons appear later),
// then reads verified public TikTok Shop offer pages (iPrice VN, VPBank Mastercard official promo, DealNgon, Riokupon),
// keeps ONLY offers with an explicit future expiry (> 24h, <= 400d), real discount/terms, and approved JayT AT affiliate links.
// Never invents coupon codes or extends expired dates. Exits 2 if < minOffers (default 10) active offers.
import fs from 'node:fs';
import {mkdir, readdir, readFile, writeFile, rename} from 'node:fs/promises';
import path, {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {isUptoAmountOnlyHeadline} from '../lib/coupon-upto-classifier.mjs';

export const TIKTOK_OFFERS_SCHEMA = 'tiktokshop-public-offers-v1';
export const DEFAULT_MIN_TIKTOK_OFFERS = 10;
const DAY_MS = 24 * 3600000;
const MAX_HORIZON_MS = 400 * DAY_MS;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIKTOK_DEST = 'https://www.tiktok.com/shop/vn';
const BANNED_OFFER_RE = /hoa\s*h[oồ]ng|hoa\s*hong|commission|thực\s*phẩm\s*chức\s*năng|\btpcn\b|cá\s*cược|crypto|cho\s*vay/iu;
const NEW_USER_ONLY_RE = /thành\s*viên\s*mới|khách\s*(?:hàng\s*)?mới|bạn\s*mới|người\s*dùng\s*mới|đơn\s*đầu\s*tiên/iu;

export const TIKTOK_OFFER_SOURCES = Object.freeze({
 ipriceWpApi: 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=25&per_page=50&_fields=id,date,link,title,offerexpiration',
 ipriceList: 'https://iprice.vn/coupons/tiktok-shop/',
 vpbankPromo: 'https://www.vpbank.com.vn/uu-dai/retail/special-promotion-category-folder/goi-tron-uu-dai-cham-moi-trai-nghiem-cung-vpbank-mastercard',
 dealngonPage: 'https://dealngon.vn/ma-giam-gia-tiktok-shop',
 riokuponPage: 'https://riokupon.com/vn/ma-giam-gia/tiktok/',
 dorabotPage: 'https://dorabot.io/ma-giam-gia/tiktok-shop/'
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

/** Parse Vietnamese monetary amount ("50K", "80.000VNĐ", "2TR", "12 Triệu", "1,11TR") -> VND integer or null. */
export function parseVndAmount(text) {
 const m = /(\d+(?:[.,]\d+)?(?:\.\d{3})*)\s*(k\b|nghìn|ngàn|tr\b|triệu|vnđ|vnd|đ|₫)/iu.exec(String(text || ''));
 if (!m) return null;
 const unit = m[2].toLowerCase();
 const raw = m[1];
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
 const pctM = /(?:giảm(?:\s+giá)?(?:\s+đến|\s+tới)?|flash\s*sale(?:\s+đến)?)\s+(\d{1,2})\s*%/iu.exec(s);
 const discountPct = pctM ? Number(pctM[1]) : null;
 const maxM = /(?:tối\s*đa|max)\s*(\d+(?:[.,]\d+)?(?:\.\d{3})*\s*(?:k(?![\p{L}])|nghìn|tr(?![\p{L}])|triệu|vnđ|vnd|đ|₫))/iu.exec(s);
 const maxDiscountVnd = maxM ? parseVndAmount(maxM[1]) : null;
 const amtM = !discountPct
  ? /(?:giảm(?:\s+giá)?(?:\s+trực\s*tiếp)?(?:\s+lên)?(?:\s+đến|\s+tới|\s+tối\s*đa)?|ưu\s*đãi(?:\s+lên)?(?:\s+đến|\s+tới)?|voucher(?:\s+toàn\s*sàn)?(?:\s+đến|\s+tới)?)\s+(\d+(?:[.,]\d+)?(?:\.\d{3})*\s*(?:k(?![\p{L}])|nghìn|tr(?![\p{L}])|triệu|vnđ|vnd|đ|₫))/iu.exec(s)
  : null;
 const parsedAmtVnd = amtM ? parseVndAmount(amtM[1]) : null;
 const minM = /(?:đơn(?:\s+hàng)?|hóa\s*đơn|hoá\s*đơn)[^.,;\n]{0,30}?(?:từ|tối\s*thiểu)\s*(\d+(?:[.,]\d+)?(?:\.\d{3})*\s*(?:k(?![\p{L}])|nghìn|tr(?![\p{L}])|triệu|vnđ|vnd|đ|₫))/iu.exec(s);
 const minSpendVnd = minM ? parseVndAmount(minM[1]) : null;
 const isFreeship = /\bfreeship\b|miễn\s*phí\s*(?:vận\s*chuyển|giao\s*hàng)/iu.test(s);
 const isUptoAmount = !discountPct && isUptoAmountOnlyHeadline(s, {isFreeship});
 // 02/12 (B1 honesty): "giảm đến X" (without %) is a ceiling, NEVER a fixed discount_vnd.
 const discountVnd = isUptoAmount ? null : parsedAmtVnd;
 const upto = isUptoAmount || Boolean(discountPct && (maxDiscountVnd || /(?:đến|tới)\s+\d{1,2}\s*%/iu.test(s)));
 return {
  discount_vnd: discountVnd,
  discount_pct: discountPct,
  max_discount_vnd: maxDiscountVnd || (isUptoAmount ? parsedAmtVnd : null),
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

export function isValidFutureExpiry(iso, now = Date.now()) {
 const ms = Date.parse(String(iso || ''));
 return Number.isFinite(ms) && ms > now + DAY_MS && ms - now <= MAX_HORIZON_MS;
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
 if (!isValidFutureExpiry(raw.expires_at, now)) return {drop: 'EXPIRED_OR_INVALID_DATE', raw_id: raw.slug};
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
  if (!title) continue;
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
 const cdM = rawHtml.match(/data-day="(\d{1,2})"[^>]*data-month="(\d{1,2})"[^>]*data-year="(20\d{2})"(?:[^>]*data-hour="(\d{1,2})"[^>]*data-min="(\d{1,2})")?/i);
 if (!cdM) return {drop: 'NO_COUNTDOWN_DATE', raw_id: card?.pageUrl};
 const d = Number(cdM[1]), mo = Number(cdM[2]), y = Number(cdM[3]);
 const hh = cdM[4] ? Number(cdM[4]) : 23, mm = cdM[5] ? Number(cdM[5]) : 59;
 const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+07:00`;
 const ms = Date.parse(iso);
 if (!Number.isFinite(ms)) return {drop: 'INVALID_COUNTDOWN_DATE', raw_id: card?.pageUrl};

 const groguM = rawHtml.match(/url=(https%3A%2F%2Fshop\.tiktok\.com[^"&]+)/i);
 const dest = (groguM ? decodeURIComponent(groguM[1]) : card?.dest) || DEFAULT_TIKTOK_DEST;
 const nums = parseDiscountFields(title);
 const partnerM = /^\[([A-Za-zÀ-ỹ0-9 ]{2,20})\]/.exec(title);
 const partner = partnerM && /^(?:JCB|Visa|Mastercard|VPBank|MoMo|ZaloPay|VIB|BIDV)$/i.test(partnerM[1].trim()) ? partnerM[1].trim() : null;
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

 for (let i = 0; i < lines.length; i++) {
  const expM = /Hạn\s*sử\s*dụng\s*:\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})/iu.exec(lines[i]);
  if (!expM) continue;
  const titleLine = lines[i - 1] || '';
  const descLine = lines[i + 1] || '';
  if (!titleLine || titleLine.length < 10) continue;
  const expIso = vnEndOfDayIso(expM[1], expM[2], expM[3]);
  const combined = `${titleLine} ${descLine}`;
  const nums = parseDiscountFields(combined);
  const partnerM = /(VPBank\s*Mastercard|VPBank|JCB|MoMo|ZaloPay|Mastercard|Visa)/i.exec(combined);
  const r = finalizeOffer({
   slug: `dealngon-${slugify(titleLine)}`,
   title: titleLine,
   ...nums,
   partner: partnerM ? partnerM[1] : null,
   scope: 'platform_wide',
   terms: descLine ? `${descLine} (Hạn sử dụng: ${expM[1]}/${expM[2]}/${expM[3]}).` : `Hạn sử dụng đến ${expM[1]}/${expM[2]}/${expM[3]} trên ứng dụng TikTok Shop.`,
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
 const plain = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
 const offers = [], dropped = [];
 const m = /(\d{1,2})\/(\d{1,2})\s*[–-]\s*(\d{1,2})\/(\d{1,2})[^.]{0,120}?Giảm\s*(\d{1,2})%\s*cho\s*đơn\s*từ\s*(\d[\d.,]*\s*(?:k\b|đ|tr))[^.]{0,60}?tối\s*đa\s*(\d[\d.,]*\s*(?:k\b|đ|tr))/iu.exec(plain);
 if (m) {
  const refYear = new Date(now + 7 * 3600000).getUTCFullYear();
  const endMo = Number(m[4]);
  const startMo = Number(m[2]);
  const endYear = endMo < startMo ? refYear + 1 : refYear;
  const expIso = vnEndOfDayIso(m[3], m[4], endYear);
  const pct = Number(m[5]);
  const minS = parseVndAmount(m[6]);
  const maxD = parseVndAmount(m[7]);
  const r = finalizeOffer({
   slug: `riokupon-tiktok-${pct}pct-${maxD || 0}`,
   title: `Voucher TikTok Shop giảm ${pct}% tối đa ${maxD ? maxD.toLocaleString('vi-VN') + 'đ' : m[7]} cho đơn từ ${minS ? minS.toLocaleString('vi-VN') + 'đ' : m[6]}`,
   discount_pct: pct,
   max_discount_vnd: maxD,
   min_spend_vnd: minS,
   upto: true,
   scope: 'platform_wide',
   terms: `Áp dụng từ ${m[1]}/${m[2]} đến ${m[3]}/${m[4]}/${endYear} trên TikTok Shop cho đơn từ ${minS ? minS.toLocaleString('vi-VN') + 'đ' : m[6]}, giảm ${pct}% tối đa ${maxD ? maxD.toLocaleString('vi-VN') + 'đ' : m[7]}.`,
   expires_at: expIso,
   source: 'riokupon.com',
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) offers.push(r.offer); else dropped.push(r);
 }
 return {offers, dropped};
}

/** Parse Dorabot verified TikTok Shop payment offers (backup for official bank pages with explicit "Đến DD/MM/YYYY"). */
export function parseDorabotTikTokHtml(html, sourceUrl = TIKTOK_OFFER_SOURCES.dorabotPage, {now = Date.now(), config = permissions} = {}) {
 const plain = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n'));
 const lines = plain.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
 const offers = [], dropped = [];

 for (let i = 0; i < lines.length; i++) {
  const expM = /^Đến\s+(\d{1,2})\/(\d{1,2})\/(20\d{2})$/iu.exec(lines[i]);
  if (!expM) continue;
  const expIso = vnEndOfDayIso(expM[1], expM[2], expM[3]);
  const windowLines = [];
  for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
   if (/^Đến\s+\d{1,2}\/\d{1,2}\/20\d{2}$/iu.test(lines[j])) break;
   windowLines.unshift(lines[j]);
  }
  const titleLine = windowLines.find(l => /(?:VPBank|JCB|MoMo|ZaloPay|Visa|Mastercard|TikTok)/i.test(l) && /(?:giảm|hoàn|trả góp)/i.test(l)) || '';
  if (!titleLine) continue;
  const combined = windowLines.join(' · ');
  const nums = parseDiscountFields(combined);
  const partnerM = /(VPBank\s*Mastercard|VPBank|JCB|MoMo|ZaloPay|Mastercard|Visa)/i.exec(titleLine);
  const r = finalizeOffer({
   slug: `dorabot-${slugify(titleLine)}`,
   title: titleLine,
   ...nums,
   partner: partnerM ? partnerM[1] : null,
   scope: 'platform_wide',
   terms: `${combined} (Hạn đến ${expM[1]}/${expM[2]}/${expM[3]}).`,
   expires_at: expIso,
   source: 'dorabot.io',
   source_url: sourceUrl,
   destination_url: DEFAULT_TIKTOK_DEST
  }, {now, config});
  if (r.offer) offers.push(r.offer); else dropped.push(r);
 }
 return {offers, dropped};
}

function dedupKeyForOffer(o) {
 const t = String(o.title || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
 if (t.includes('jcb') && o.discount_vnd === 50000) return 'jcb-50k-500k';
 if (t.includes('vpbank') && o.discount_vnd === 80000) return 'vpbank-80k-400k';
 if (t.includes('vpbank') && o.discount_vnd === 500000) return 'vpbank-500k-2m';
 if (t.includes('thu 2') && o.discount_vnd === 222000) return 'mon-222k';
 if (t.includes('thu 6') && o.discount_pct === 50) return 'fri-50pct';
 if (t.includes('thu 7') && o.discount_pct === 50) return 'sat-mall-50pct';
 if (t.includes('12.12') && (t.includes('12 trieu') || t.includes('12tr'))) return '1212-12m';
 if (t.includes('12.12') && o.discount_pct === 90) return '1212-90pct';
 return `${o.code || 'auto'}:${o.partner || 'plat'}:${o.discount_vnd || 0}:${o.discount_pct || 0}:${o.min_spend_vnd || 0}:${slugify(o.title).slice(0, 32)}`;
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

async function readPreviousIpriceUrls(outDir) {
 try {
  const names = (await readdir(outDir)).filter(n => /^offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  const latest = names.at(-1);
  if (!latest) return [];
  const parsed = JSON.parse(await readFile(join(outDir, latest), 'utf8'));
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
 let ipDiscoverVia = 'NONE';
 const ipWpRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.ipriceWpApi, {...headers, Accept: 'application/json'}, fetchOpts);
 if (ipWpRes.status === 200) {
  try {
   const wpCards = parseIpriceTikTokWpJson(JSON.parse(ipWpRes.text));
   if (wpCards.length) { addCards(wpCards); ipDiscoverVia = 'WP_REST'; }
  } catch { /* fallback to HTML */ }
 }
 if (cardMap.size === 0) {
  const ipListRes = await fetchSafe(fetchImpl, TIKTOK_OFFER_SOURCES.ipriceList, headers, fetchOpts);
  if (ipListRes.status === 200) {
   const htmlCards = parseIpriceTikTokListHtml(ipListRes.text);
   if (htmlCards.length) { addCards(htmlCards); ipDiscoverVia = 'HTML_LIST'; }
  } else {
   warnings.push({source_id: 'iprice-tiktok', status: ipListRes.status, reason: ipListRes.error || `HTTP_${ipListRes.status}`});
  }
 }
 if (cardMap.size === 0) {
  const prevCards = await readPreviousIpriceUrls(outDir);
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

 // Deduplicate (earlier sources win: official VPBank > iPrice > Riokupon > DealNgon)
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

 const ok = offers.length >= minOffers;
 const day = new Date(now).toISOString().slice(0, 10);
 const file = join(outDir, `offers-${day}.json`);
 const payload = {
  schema: TIKTOK_OFFERS_SCHEMA,
  platform: 'tiktokshop',
  fixtureOnly: false,
  source: 'tiktok-offers-job',
  observed_at: new Date(now).toISOString(),
  min_offers: minOffers,
  count: offers.length,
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

 return {ok, code: ok ? 'OK' : (offers.length === 0 ? 'ZERO_OFFERS' : 'BELOW_MIN_OFFERS'), file, count: offers.length, offers, dropped, sourceStats, warnings, payload};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
 const args = process.argv.slice(2);
 const getArg = flag => { const i = args.indexOf(flag); return i > -1 && args[i + 1] ? args[i + 1] : ''; };
 const outDir = getArg('--out-dir') || 'state/inbox/tiktokshop';
 const envFile = getArg('--env-file') || process.env.ACCESSTRADE_ENV_FILE || '';
 const minOffersArg = Number(getArg('--min-offers'));
 const r = await runTikTokOffersJob({
  outDir,
  envFile,
  ...(Number.isInteger(minOffersArg) && minOffersArg >= 1 ? {minOffers: minOffersArg} : {})
 });
 const why = r.dropped.reduce((a, d) => { const k = String(d.drop || 'UNKNOWN').split(' ')[0]; a[k] = (a[k] || 0) + 1; return a; }, {});
 console.log(`[tiktok-offers] status=${r.code} ok=${r.ok} offers=${r.count} dropped=${JSON.stringify(why)} out=${r.file}`);
 if (!r.ok) process.exit(2);
}
