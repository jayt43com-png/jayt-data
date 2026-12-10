// lazada-offers-job.mjs (02/12, B1): real public Lazada VN vouchers & bank payment offers for vouchers-lazada / liveCouponsMulti.
// Why: vouchers-lazada previously only had 2 generic campaign banners + 14 deal-derived cards (0/16 complete).
// Sources (100% public, verifiable, zero invented dates/amounts/minimums):
//   1. dorabot.io/ma-giam-gia/lazada/ (official bank-cited Lazada offers: VIB, Techcombank, VPBank with exact min_spend & expiry)
//   2. iprice.vn WP REST API (?dealstore=15, Lazada Max & Freeship & campaign offers with real countdown expiry)
//   3. dealngon.vn/ma-giam-gia-lazada/ (verified bank & Lazada 12.12 offers with explicit expiry & conditions)
// Every offer MUST have:
//   - real future expiry (> now + 24h, <= now + 400d) extracted directly from source
//   - real benefit (discount_vnd >= 10000, OR discount_pct 1..90, OR explicit freeship)
//   - approved JayT AccessTrade Lazada affiliate link (publisher 7056405346456083290, campaign 5087153089503673507)
// Output: state/inbox/lazada/offers-YYYY-MM-DD.json {schema: 'lazada-offers-v1', ...}.
// Usage: node scripts/lazada-offers-job.mjs [--out-dir state/inbox/lazada]
import {mkdir, readdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {isUptoAmountOnlyHeadline} from '../lib/coupon-upto-classifier.mjs';

export const LAZADA_OFFERS_SCHEMA = 'lazada-offers-v1';
export const LAZADA_PUBLISHER_ID = '7056405346456083290';
export const LAZADA_CAMPAIGN_ID = '5087153089503673507';
export const LAZADA_AFF_PREFIX = `https://go.isclix.com/deep_link/${LAZADA_PUBLISHER_ID}/${LAZADA_CAMPAIGN_ID}`;
export const LAZADA_DEFAULT_DEST = 'https://www.lazada.vn/voucher/';

export const LAZADA_OFFER_SOURCES = Object.freeze({
 dorabotPage: 'https://dorabot.io/ma-giam-gia/lazada/',
 ipriceWpApi: 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=15&per_page=50&_fields=id,date,link,title,offerexpiration',
 ipriceList: 'https://iprice.vn/coupons/lazada/',
 dealngonPage: 'https://dealngon.vn/ma-giam-gia-lazada/'
});

// 11/12 M2: Chrome/140 bị iPrice trả 403 trên runner GitHub (offer-sources-probe 48666488484); Chrome/131 như tiktok-offers đọc được
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DAY_MS = 24 * 3600000;
const MAX_FUTURE_MS = 400 * DAY_MS;
const MIN_OFFERS_DEFAULT = 10;
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_RETRIES = 2;
const DEFAULT_CONCURRENCY = 3;

const FORBIDDEN_RE = /\b(hoa\s*hồng|commission)\b/iu;
const NEW_USER_RE = /\b(bạn\s*mới|khách\s*(?:hàng\s*)?mới|đơn\s*đầu(?:\s*tiên)?|lần\s*đầu\s*(?:phát\s*sinh|mua|thanh\s*toán)|new\s*user)\b/iu;
const BANK_LIST = ['VPBank', 'VIB', 'Techcombank', 'JCB', 'HSBC', 'ACB', 'BIDV', 'Vietcombank', 'Sacombank', 'Shinhan', 'OCB', 'MSB', 'TPBank', 'MB', 'UOB', 'VNPT Money', 'ZaloPay', 'MoMo', 'VNPAY'];

const NAMED_ENTITIES = Object.freeze({
 nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '–', mdash: '—',
 aacute: 'á', agrave: 'à', atilde: 'ã', acirc: 'â',
 eacute: 'é', egrave: 'è', ecirc: 'ê',
 iacute: 'í', igrave: 'ì',
 oacute: 'ó', ograve: 'ò', otilde: 'õ', ocirc: 'ô',
 uacute: 'ú', ugrave: 'ù', yacute: 'ý',
 Aacute: 'Á', Agrave: 'À', Acirc: 'Â', Eacute: 'É', Ecirc: 'Ê', Oacute: 'Ó', Ocirc: 'Ô', Uacute: 'Ú'
});

const decodeHtml = s => String(s || '')
 .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
 .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
 .replace(/&([a-zA-Z]+);/g, (m, name) => (Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : m));

const stripTags = html => decodeHtml(
 String(html || '')
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, '\n')
);

const cleanOneLine = s => decodeHtml(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const foldVi = s => String(s || '')
 .normalize('NFD')
 .replace(/[\u0300-\u036f]/g, '')
 .replace(/đ/gi, 'd')
 .toLowerCase();

const slugify = s => foldVi(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72);

export function parseVndToken(text) {
 const m = /(\d+(?:[.,]\d+)*)\s*(tr\b|triệu|trieu|k\b|nghìn|ngàn|vnđ|vnd|đồng|đ)/iu.exec(String(text || ''));
 if (!m) return null;
 const raw = m[1];
 const unit = m[2].toLowerCase();
 if (/^(tr|triệu|trieu)$/u.test(unit)) {
  const v = Number(raw.replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v * 1e6);
  return n >= 10000 && n <= 100e6 ? n : null;
 }
 if (/^(k|nghìn|ngàn)$/u.test(unit)) {
  const v = Number(raw.replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v * 1e3);
  return n >= 5000 && n <= 100e6 ? n : null;
 }
 const n = Number(raw.replace(/[.,]/g, ''));
 return Number.isSafeInteger(n) && n >= 5000 && n <= 100e6 ? n : null;
}

export function parseVnDateEndMs(dateStr) {
 const m = /(\d{1,2})\/(\d{1,2})\/(20\d{2})/.exec(String(dateStr || ''));
 if (!m) return null;
 const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
 if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
 const ms = Date.UTC(y, mo - 1, d, 16, 59, 59); // 23:59:59 UTC+7
 const check = new Date(Date.UTC(y, mo - 1, d));
 if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
 return ms;
}

export function wrapLazadaAffiliateUrl(destUrl = LAZADA_DEFAULT_DEST) {
 let cleanDest = LAZADA_DEFAULT_DEST;
 try {
  const u = new URL(String(destUrl || LAZADA_DEFAULT_DEST));
  if (u.protocol === 'https:' && /(?:^|\.)lazada\.vn$/i.test(u.hostname)) {
   cleanDest = u.toString();
  }
 } catch { /* fallback to default Lazada voucher hub */ }
 return {
  destination_url: cleanDest,
  affiliate_url: `${LAZADA_AFF_PREFIX}?url=${encodeURIComponent(cleanDest)}`
 };
}

function detectPartner(text) {
 const folded = ` ${foldVi(text)} `;
 for (const bank of BANK_LIST) {
  if (folded.includes(` ${foldVi(bank)} `)) return bank;
 }
 return null;
}

function parseBenefitAndMin(text) {
 const s = cleanOneLine(text);
 const isFreeship = /\b(freeship|free\s*ship|miễn\s*phí\s*vận\s*chuyển)\b/iu.test(s);
 const pctM = /(?:giảm(?:\s+giá)?\s*(?:đến|tới|ngay)?|flash\s*sale)\s*(\d{1,2})\s*%(?:[^0-9]{0,25}tối\s*đa\s*(\d+(?:[.,]\d+)*\s*(?:tr\b|triệu|k\b|nghìn|ngàn|vnđ|vnd|đồng|đ)))?/iu.exec(s);
 const discountPct = pctM ? Number(pctM[1]) : null;
 let maxDiscountVnd = pctM?.[2] ? parseVndToken(pctM[2]) : null;
 if (discountPct && !maxDiscountVnd) {
  const capM = /tối\s*đa\s*(\d+(?:[.,]\d+)*\s*(?:tr\b|triệu|k\b|nghìn|ngàn|vnđ|vnd|đồng|đ))/iu.exec(s);
  if (capM) maxDiscountVnd = parseVndToken(capM[1]);
 }
 let parsedVnd = null;
 if (!discountPct) {
  const vndM = /(?:giảm(?:\s+giá)?|ưu\s*đãi|voucher(?:\s+max)?(?:\s+toàn\s+sàn)?(?:\s+giảm)?)\s*(?:ngay\s+|lên\s+)?(?:đến\s+|tới\s+|tối\s*đa\s+)?(\d+(?:[.,]\d+)*\s*(?:tr(?![\p{L}])|triệu|k(?![\p{L}])|nghìn|ngàn|vnđ|vnd|đồng|đ))/iu.exec(s);
  if (vndM) parsedVnd = parseVndToken(vndM[1]);
 }
 const minM = /(?:đơn(?:\s*hàng)?|hóa\s*đơn|hoá\s*đơn|lazada|sắm\s+đồ[^0-9]{0,25})\s*(?:lazada\s+)?(?:từ|tối\s*thiểu(?:\s+từ)?)\s*(\d+(?:[.,]\d+)*\s*(?:tr(?![\p{L}])|triệu|k(?![\p{L}])|nghìn|ngàn|vnđ|vnd|đồng|đ))/iu.exec(s);
 const minSpendVnd = minM ? parseVndToken(minM[1]) : null;
 const isUptoAmount = !discountPct && isUptoAmountOnlyHeadline(s, {isFreeship});
 // 02/12 (B1 honesty): "giảm đến X" (without %) is a ceiling, NEVER a fixed discount_vnd.
 const discountVnd = isUptoAmount ? null : parsedVnd;
 if (isUptoAmount && parsedVnd && !maxDiscountVnd) maxDiscountVnd = parsedVnd;
 const upto = isUptoAmount || Boolean(discountPct && (maxDiscountVnd || /(?:đến|tới)\s+\d{1,2}\s*%/iu.test(s)));
 return {discountVnd, discountPct, maxDiscountVnd, minSpendVnd, isFreeship, upto};
}

function validOfferWindow(endMs, now) {
 return Number.isFinite(endMs) && endMs > now + DAY_MS && endMs - now <= MAX_FUTURE_MS;
}

function buildValidatedOffer(raw, {now}) {
 const title = cleanOneLine(raw.title || '');
 if (!title || FORBIDDEN_RE.test(`${title} ${raw.terms || ''}`) || NEW_USER_RE.test(`${title} ${raw.terms || ''}`)) {
  return {drop: 'FORBIDDEN_OR_NEW_USER', title};
 }
 if (!validOfferWindow(raw.endMs, now)) {
  return {drop: 'EXPIRED_OR_INVALID_DATE', title};
 }
 const isUptoAmount = !raw.discount_pct && isUptoAmountOnlyHeadline(title, {isFreeship: raw.is_freeship === true});
 const cleanDiscVnd = isUptoAmount ? null : (Number.isSafeInteger(raw.discount_vnd) && raw.discount_vnd >= 10000 ? raw.discount_vnd : null);
 const cleanMaxDisc = Number.isSafeInteger(raw.max_discount_vnd) && raw.max_discount_vnd >= 10000
  ? raw.max_discount_vnd
  : (isUptoAmount && Number.isSafeInteger(raw.discount_vnd) && raw.discount_vnd >= 10000 ? raw.discount_vnd : null);
 const hasMoney = Boolean(cleanDiscVnd);
 const hasCapOnly = Boolean(cleanMaxDisc);
 const hasPct = Number.isSafeInteger(raw.discount_pct) && raw.discount_pct > 0 && raw.discount_pct <= 90;
 const hasShip = raw.is_freeship === true;
 if (!hasMoney && !hasCapOnly && !hasPct && !hasShip) {
  return {drop: 'BENEFIT_MISSING_OR_TOO_SMALL', title};
 }
 const wrapped = wrapLazadaAffiliateUrl(raw.destination_url);
 const obsIso = new Date(now).toISOString();
 const expIso = new Date(raw.endMs).toISOString();
 const guard = guardRecord({
  platform: 'lazada',
  product_url: wrapped.destination_url,
  aff_link: wrapped.affiliate_url,
  observed_at: obsIso,
  expires_at: expIso
 }, {now});
 if (guard.status !== 'AVAILABLE') {
  return {drop: `GUARD_${guard.reason || 'REJECTED'}`, title};
 }
 const slug = slugify(raw.slug || `${raw.source}-${title}`);
 const discountType = isUptoAmount
  ? 'auto_apply'
  : (hasShip && !hasMoney && !hasPct ? 'freeship' : (hasPct ? 'percent' : (hasMoney ? 'amount' : 'auto_apply')));
 return {
  offer: {
   id: `lazada:offer-${slug}`,
   slug,
   platform: 'lazada',
   title: title.length > 140 ? title.slice(0, 137) + '…' : title,
   code: null,
   kind: isUptoAmount ? 'AUTO_APPLY' : (hasShip && !hasMoney && !hasPct ? 'FREESHIP' : 'AUTO_APPLY'),
   discount_type: discountType,
   scope: raw.scope === 'shop' ? 'shop' : (raw.scope === 'category' ? 'category' : 'platform_wide'),
   partner: raw.partner || detectPartner(title),
   ...(cleanDiscVnd ? {discount_vnd: cleanDiscVnd} : {}),
   ...(hasPct ? {discount_pct: raw.discount_pct} : {}),
   ...(cleanMaxDisc ? {max_discount_vnd: cleanMaxDisc} : {}),
   upto: isUptoAmount || raw.upto === true,
   ...(Number.isSafeInteger(raw.min_spend_vnd) && raw.min_spend_vnd > 0 ? {min_spend_vnd: raw.min_spend_vnd} : {}),
   is_freeship: hasShip && !isUptoAmount,
   expires_at: expIso,
   observed_at: obsIso,
   source: raw.source,
   source_url: raw.source_url,
   destination_url: wrapped.destination_url,
   affiliate_url: wrapped.affiliate_url,
   terms: cleanOneLine(raw.terms || title).slice(0, 320)
  }
 };
}

/** Parse dorabot.io/ma-giam-gia/lazada/ official bank-cited Lazada cards. */
export function parseDorabotLazadaHtml(html, sourceUrl = LAZADA_OFFER_SOURCES.dorabotPage, {now = Date.now()} = {}) {
 const lines = stripTags(html).split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
 const offers = [], dropped = [];
 const startIdx = lines.findIndex(l => /Ưu đãi Lazada còn hạn/iu.test(l));
 const endIdx = lines.findIndex((l, i) => i > Math.max(0, startIdx) && /Đơn của bạn dùng mã nào lợi nhất|Cách dùng mã giảm giá Lazada/iu.test(l));
 const slice = startIdx >= 0 ? lines.slice(startIdx + 1, endIdx > startIdx ? endIdx : startIdx + 120) : lines;

 // Each card ends with "Không cần nhập mã" (or "Nguồn: <host>").
 let block = [];
 const blocks = [];
 for (const l of slice) {
  if (/^Không cần nhập mã$/iu.test(l)) {
   if (block.length) blocks.push(block);
   block = [];
  } else {
   block.push(l);
  }
 }
 if (block.length) blocks.push(block);

 for (const b of blocks) {
  const full = b.join(' · ');
  if (!/lazada|vpbank|vib|techcombank|jcb|hsbc|acb|sacombank|bidv|momo|zalopay|vnpay/i.test(full)) continue;
  if (NEW_USER_RE.test(full)) {
   dropped.push({drop: 'NEW_USER_ONLY', title: b[1] || b[0]});
   continue;
  }
  const expLine = b.find(l => /Đến\s*\d{1,2}\/\d{1,2}\/20\d{2}/iu.test(l));
  const endMs = expLine ? parseVnDateEndMs(expLine) : null;
  if (!endMs) continue;
  const srcLine = b.find(l => /^Nguồn:\s*([a-z0-9.-]+\.[a-z]{2,})/iu.test(l));
  const srcHost = srcLine ? (/^Nguồn:\s*([a-z0-9.-]+\.[a-z]{2,})/iu.exec(srcLine)[1]).toLowerCase() : 'dorabot.io';
  const titleLine = b.find(l => /:\s*giảm/iu.test(l)) || b[1] || b[0];
  const minLine = b.find(l => /^Đơn từ\s*\d/iu.test(l));
  const parsed = parseBenefitAndMin(`${titleLine} ${minLine || ''}`);
  const minFromLine = minLine ? parseVndToken(minLine) : null;
  const minSpend = minFromLine || parsed.minSpendVnd;
  const partner = detectPartner(titleLine) || detectPartner(full);
  const res = buildValidatedOffer({
   slug: `dorabot-lazada-${partner || 'offer'}-${parsed.discountVnd || parsed.discountPct || 0}-${minSpend || 0}`,
   title: `${titleLine} tại Lazada`,
   discount_vnd: parsed.discountVnd,
   discount_pct: parsed.discountPct,
   max_discount_vnd: parsed.maxDiscountVnd,
   min_spend_vnd: minSpend,
   is_freeship: parsed.isFreeship,
   upto: parsed.upto,
   partner,
   endMs,
   source: srcHost,
   source_url: sourceUrl,
   destination_url: LAZADA_DEFAULT_DEST,
   terms: b.filter(l => !/^·$/.test(l)).join('. ')
  }, {now});
  if (res.offer) offers.push(res.offer);
  else dropped.push(res);
 }
 return {offers, dropped};
}

/** Parse iPrice WP REST JSON (?dealstore=15) skipping expired posts. */
export function parseIpriceLazadaWpJson(posts) {
 if (!Array.isArray(posts)) return [];
 const out = [], seen = new Set();
 for (const p of posts) {
  if (!p || typeof p.link !== 'string') continue;
  if (Array.isArray(p.offerexpiration) && p.offerexpiration.length > 0) continue;
  if (seen.has(p.link)) continue;
  seen.add(p.link);
  out.push({
   link: p.link,
   title: cleanOneLine(p.title?.rendered || ''),
   dest: LAZADA_DEFAULT_DEST
  });
 }
 return out;
}

/** Fallback HTML list parser for iprice.vn/coupons/lazada/. */
export function parseIpriceLazadaListHtml(html) {
 const out = [], seen = new Set();
 const re = /<h2[^>]*>\s*<a[^>]+href="(https:\/\/iprice\.vn\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
 let m;
 while ((m = re.exec(String(html || '')))) {
  const link = m[1];
  const title = cleanOneLine(m[2]);
  if (!link || !title || !/lazada/i.test(title) || seen.has(link)) continue;
  seen.add(link);
  out.push({link, title, dest: LAZADA_DEFAULT_DEST});
 }
 return out;
}

/** Parse iPrice Lazada detail HTML for real countdown expiry, benefit, and min_spend. */
export function parseIpriceLazadaDetailHtml(html, card, {now = Date.now()} = {}) {
 const title = cleanOneLine((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || [])[1] || card?.title || '');
 if (!title || !/lazada/i.test(title)) return {drop: 'NON_LAZADA_TITLE', title};
 const cd = /data-day="(\d{1,2})"[^>]*data-month="(\d{1,2})"[^>]*data-year="(20\d{2})"(?:[^>]*data-hour="(\d{1,2})"[^>]*data-min="(\d{1,2})")?/i.exec(html);
 if (!cd) return {drop: 'NO_END_DATE', title};
 const d = Number(cd[1]), mo = Number(cd[2]), y = Number(cd[3]), hh = Number(cd[4] ?? 23), mm = Number(cd[5] ?? 59);
 const endMs = Date.UTC(y, mo - 1, d, hh - 7, mm, 0);
 const parsed = parseBenefitAndMin(title);
 const isCat = /\b(thời\s*trang|làm\s*đẹp|công\s*nghệ|mẹ\s*&\s*bé|lazbeauty)\b/iu.test(title);
 const expIso = validOfferWindow(endMs, now) ? new Date(endMs).toISOString() : '';
 const minPart = parsed.minSpendVnd ? ` cho đơn từ ${parsed.minSpendVnd.toLocaleString('vi-VN')}đ` : '';
 return buildValidatedOffer({
  slug: `iprice-${card?.link ? card.link.replace(/\/$/, '').split('/').pop() : title}`,
  title,
  discount_vnd: parsed.discountVnd,
  discount_pct: parsed.discountPct,
  max_discount_vnd: parsed.maxDiscountVnd,
  min_spend_vnd: parsed.minSpendVnd,
  is_freeship: parsed.isFreeship,
  upto: parsed.upto,
  scope: isCat ? 'category' : 'platform_wide',
  endMs,
  source: 'iprice.vn',
  source_url: card?.link || LAZADA_OFFER_SOURCES.ipriceList,
  destination_url: card?.dest || LAZADA_DEFAULT_DEST,
  terms: `${title}${minPart && !title.includes('từ') ? minPart : ''}. Hạn ${expIso ? `${expIso.slice(8, 10)}/${expIso.slice(5, 7)}/${expIso.slice(0, 4)}` : ''}, nguồn iprice.vn.`
 }, {now});
}

/** Parse dealngon.vn/ma-giam-gia-lazada/ cards with explicit Hạn sử dụng dd/mm/yyyy. */
export function parseDealNgonLazadaHtml(html, sourceUrl = LAZADA_OFFER_SOURCES.dealngonPage, {now = Date.now()} = {}) {
 const blocks = String(html || '').split(/<h3[^>]*>/i).slice(1);
 const offers = [], dropped = [];
 for (const b of blocks) {
  const seg = b.split(/<h2[^>]*>/i)[0];
  const titleM = /^([\s\S]*?)<\/h3>/i.exec(seg);
  const title = cleanOneLine(titleM ? titleM[1] : '');
  if (!title || !/lazada/i.test(title)) continue;
  const fullText = cleanOneLine(seg);
  if (NEW_USER_RE.test(fullText)) {
   dropped.push({drop: 'NEW_USER_ONLY', title});
   continue;
  }
  const expM = /Hạn\s*sử\s*dụng\s*:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(fullText);
  const endMs = expM ? parseVnDateEndMs(expM[1]) : null;
  if (!endMs) {
   dropped.push({drop: 'NO_END_DATE', title});
   continue;
  }
  const parsed = parseBenefitAndMin(title);
  const bodyMin = !parsed.minSpendVnd ? parseBenefitAndMin(fullText).minSpendVnd : null;
  const minSpend = parsed.minSpendVnd || bodyMin;
  const res = buildValidatedOffer({
   slug: `dealngon-lazada-${title}`,
   title,
   discount_vnd: parsed.discountVnd,
   discount_pct: parsed.discountPct,
   max_discount_vnd: parsed.maxDiscountVnd,
   min_spend_vnd: minSpend,
   is_freeship: parsed.isFreeship,
   upto: parsed.upto,
   endMs,
   source: 'dealngon.vn',
   source_url: sourceUrl,
   destination_url: LAZADA_DEFAULT_DEST,
   terms: `${title}. Hạn ${expM[1]}, nguồn dealngon.vn.`
  }, {now});
  if (res.offer) offers.push(res.offer);
  else dropped.push(res);
 }
 return {offers, dropped};
}

function isCompleteOffer(o) {
 if (!o) return false;
 const hasMin = Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd > 0;
 const hasBenefit = (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0)
  || (Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0 && Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0);
 return hasMin && hasBenefit && Boolean(o.expires_at);
}

function dedupKey(o) {
 const partner = foldVi(o.partner || 'platform');
 const ben = o.discount_vnd ? `v:${o.discount_vnd}` : (o.discount_pct ? `p:${o.discount_pct}:m:${o.max_discount_vnd || 0}` : (o.is_freeship ? 'fs' : 'o'));
 const min = o.min_spend_vnd || 0;
 return `${partner}|${ben}|${min}|${o.is_freeship ? 1 : 0}`;
}

async function fetchWithRetry(fetchImpl, url, {timeoutMs = DEFAULT_TIMEOUT_MS, retries = DEFAULT_RETRIES, sleepImpl = ms => new Promise(r => setTimeout(r, ms)), accept = 'text/html,application/json;q=0.9,*/*;q=0.8'} = {}) {
 let lastErr = null;
 for (let attempt = 0; attempt <= retries; attempt++) {
  try {
   const res = await fetchImpl(url, {
    headers: {'user-agent': UA, accept, 'accept-language': 'vi-VN,vi;q=0.9'},
    signal: AbortSignal.timeout(timeoutMs)
   });
   if (res.ok) return {ok: true, status: res.status, text: await res.text()};
   lastErr = `HTTP_${res.status}`;
   if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
  } catch (e) {
   lastErr = String(e?.message || e).slice(0, 80);
  }
  if (attempt < retries) await sleepImpl(500 * (attempt + 1));
 }
 return {ok: false, status: 0, error: lastErr};
}

export async function runLazadaOffersJob({
 outDir = 'state/inbox/lazada',
 now = Date.now(),
 fetchImpl = fetch,
 sleepImpl = ms => new Promise(r => setTimeout(r, ms)),
 minOffers = MIN_OFFERS_DEFAULT,
 timeoutMs = DEFAULT_TIMEOUT_MS,
 retries = DEFAULT_RETRIES,
 detailConcurrency = DEFAULT_CONCURRENCY
} = {}) {
 await mkdir(outDir, {recursive: true});
 const allOffers = [], dropped = [], warnings = [];
 const seenKeys = new Set();

 const pushOffer = o => {
  const k = dedupKey(o);
  if (seenKeys.has(k)) {
   dropped.push({drop: 'DUPLICATE_OFFER', title: o.title, source: o.source});
   return;
  }
  seenKeys.add(k);
  allOffers.push(o);
 };

 // 1. Official bank-cited Dorabot Lazada offers (highest priority for bank offers: VIB, Techcombank, VPBank).
 {
  const r = await fetchWithRetry(fetchImpl, LAZADA_OFFER_SOURCES.dorabotPage, {timeoutMs, retries, sleepImpl});
  if (r.ok) {
   const parsed = parseDorabotLazadaHtml(r.text, LAZADA_OFFER_SOURCES.dorabotPage, {now});
   for (const o of parsed.offers) pushOffer(o);
   dropped.push(...parsed.dropped);
  } else {
   warnings.push(`dorabot_lazada:${r.error}`);
  }
 }

 // 2. iPrice Lazada WP REST API (?dealstore=15) + HTML/previous-file fallback + batch-3 detail fetch.
 {
  let cards = [];
  const wpRes = await fetchWithRetry(fetchImpl, LAZADA_OFFER_SOURCES.ipriceWpApi, {timeoutMs, retries, sleepImpl, accept: 'application/json'});
  if (wpRes.ok) {
   try { cards = parseIpriceLazadaWpJson(JSON.parse(wpRes.text)); } catch { cards = []; }
  }
  if (!cards.length) {
   const htmlRes = await fetchWithRetry(fetchImpl, LAZADA_OFFER_SOURCES.ipriceList, {timeoutMs, retries, sleepImpl});
   if (htmlRes.ok) cards = parseIpriceLazadaListHtml(htmlRes.text);
   else warnings.push(`iprice_lazada_list:${htmlRes.error}`);
  }
  if (!cards.length) {
   const prev = (await readdir(outDir).catch(() => [])).filter(n => /^offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().pop();
   if (prev) {
    try {
     const prevData = JSON.parse(await readFile(join(outDir, prev), 'utf8'));
     cards = (prevData.offers || []).filter(o => o.source === 'iprice.vn' && o.source_url).map(o => ({link: o.source_url, title: o.title, dest: o.destination_url}));
    } catch { /* ignore */ }
   }
  }
  // Prioritize cards with explicit min_spend/Max/Freeship first so complete vouchers are always fetched cleanly.
  cards.sort((a, b) => Number(/từ\s*\d/i.test(b.title)) - Number(/từ\s*\d/i.test(a.title)));
  for (let i = 0; i < cards.length; i += detailConcurrency) {
   const batch = cards.slice(i, i + detailConcurrency);
   const results = await Promise.all(batch.map(async c => {
    const dr = await fetchWithRetry(fetchImpl, c.link, {timeoutMs, retries, sleepImpl});
    if (!dr.ok) return {drop: `DETAIL_${dr.error}`, title: c.title};
    return parseIpriceLazadaDetailHtml(dr.text, c, {now});
   }));
   for (const res of results) {
    if (res.offer) pushOffer(res.offer);
    else dropped.push(res);
   }
  }
 }

 // 3. DealNgon Lazada (backup & adds distinct offers like VPBank iPhone 18 2TR/25TR + 12.12 LazMall 20% max 260K).
 {
  const r = await fetchWithRetry(fetchImpl, LAZADA_OFFER_SOURCES.dealngonPage, {timeoutMs, retries, sleepImpl});
  if (r.ok) {
   const parsed = parseDealNgonLazadaHtml(r.text, LAZADA_OFFER_SOURCES.dealngonPage, {now});
   for (const o of parsed.offers) pushOffer(o);
   dropped.push(...parsed.dropped);
  } else {
   warnings.push(`dealngon_lazada:${r.error}`);
  }
 }

 // Sort complete offers (benefit + min_spend > 0 + real expiry) strictly first, everyday baskets before high-ticket.
 allOffers.sort((a, b) => {
  const ca = isCompleteOffer(a) ? 0 : 1;
  const cb = isCompleteOffer(b) ? 0 : 1;
  if (ca !== cb) return ca - cb;
  const minA = a.min_spend_vnd || 999999999;
  const minB = b.min_spend_vnd || 999999999;
  const pracA = minA <= 2000000 ? 0 : 1;
  const pracB = minB <= 2000000 ? 0 : 1;
  if (pracA !== pracB) return pracA - pracB;
  return Date.parse(a.expires_at) - Date.parse(b.expires_at);
 });

 const completeCount = allOffers.filter(isCompleteOffer).length;
 const effectiveMin = Math.max(1, Number.isInteger(minOffers) ? minOffers : MIN_OFFERS_DEFAULT);
 const ok = allOffers.length > 0 && allOffers.length >= effectiveMin;
 const code = allOffers.length === 0 ? 'ZERO_OFFERS' : (ok ? 'OK' : 'BELOW_MIN_OFFERS');
 const day = new Date(now).toISOString().slice(0, 10);
 const file = join(outDir, `offers-${day}.json`);
 const payload = {
  schema: LAZADA_OFFERS_SCHEMA,
  platform: 'lazada',
  observed_at: new Date(now).toISOString(),
  source: 'lazada-offers-job',
  fixtureOnly: false,
  status: code,
  count: allOffers.length,
  complete_count: completeCount,
  min_required: effectiveMin,
  offers: allOffers,
  dropped,
  warnings
 };
 if (ok) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, JSON.stringify(payload, null, 1) + '\n');
  await rename(tmp, file);
 }
 return {ok, code, file, count: allOffers.length, complete_count: completeCount, offers: allOffers, dropped, warnings};
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
 const idx = process.argv.indexOf('--out-dir');
 const outDir = idx > 0 ? process.argv[idx + 1] : 'state/inbox/lazada';
 const {makeOfferProxyFetch} = await import('../lib/offer-proxy-fetch.mjs'); // 11/12 M2: nguồn bị chặn IP GitHub đọc qua Worker jayt-offers-cron
 const fetchImpl = makeOfferProxyFetch(process.env.JAYT_OFFER_PROXY || '', {key: process.env.JAYT_OFFER_KEY || '', log: x => console.log('OFFER_PROXY ' + JSON.stringify(x))});
 const r = await runLazadaOffersJob({outDir, fetchImpl});
 const why = r.dropped.reduce((a, d) => {
  const k = String(d?.drop || 'OTHER').split(' ')[0];
  a[k] = (a[k] || 0) + 1;
  return a;
 }, {});
 console.log(JSON.stringify({
  job: 'lazada-offers',
  status: r.code,
  ok: r.ok,
  total_rows: r.count,
  records: r.count,
  offers: r.count,
  complete: r.complete_count,
  warnings: r.warnings,
  dropped: why,
  out: r.file
 }));
 process.exit(r.ok && r.count > 0 ? 0 : 2);
}
