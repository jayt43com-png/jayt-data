// cellphones-partner-offers-job.mjs (29/11, TĐH): real CellphoneS payment offers ("Ưu đãi đối tác": bank cards, wallets, BNPL) for the CellphoneS voucher shelf.
// Why: the CellphoneS voucher shelf only held 6 cards re-made from product deals (2 of them labelled free shipping with no evidence). CellphoneS has no public coupon codes,
// but it publishes ~35 partner payment offers at cellphones.com.vn/uu-dai-doi-tac/<slug>, each with a headline amount, conditions and an end date. They apply at payment (no code to copy).
// Discovery: the list page /danh-sach-khuyen-mai renders its links client-side, so it is read in Chromium (Playwright); when that fails the slugs of the last good file are reused.
// Each offer page is server-rendered: <title> = headline, body = conditions; the end date is the LATEST dd/mm/yyyy written on the page (programme periods / phases). No date -> dropped (never invented).
// Output: state/inbox/cellphones/partner-offers-YYYY-MM-DD.json {schema: 'cellphones-partner-offers-v1', observed_at, offers[]}. Exit 2 when 0 offers (a source job with 0 rows is an error).
// Usage: node scripts/cellphones-partner-offers-job.mjs [--out-dir state/inbox/cellphones]
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {isUptoAmountOnlyHeadline} from '../lib/coupon-upto-classifier.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const BASE = 'https://cellphones.com.vn/uu-dai-doi-tac/';
const IPRICE_CPS_WP_API = 'https://iprice.vn/wp-json/wp/v2/posts?dealstore=26&per_page=50&_fields=id,date,link,title,offerexpiration';
const NEW_USER_RE = /\b(khách\s*hàng\s*mới|khách\s*mới|bạn\s*mới|đơn\s*đầu\s*tiên|lần\s*đầu\s*(?:thanh\s*toán|mua|xác\s*thực)|new\s*user)\b/iu;
const decode = s => String(s).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
 .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** "500K" / "600.000 VND" / "2 TRIỆU" / "50 triệu đồng" / "1.000.0000Đ" (typo on the page) -> VND integer or null. */
export function parseVndAmount(text) {
 const m = /(\d[\d.,]*)\s*(k\b|nghìn|ngàn|tr\b|triệu|vnđ|vnd|đồng|đ)/iu.exec(String(text || ''));
 if (!m) return null;
 const unit = m[2].toLowerCase();
 let raw = m[1];
 if (/^(k|nghìn|ngàn|tr|triệu)$/u.test(unit)) {
  const v = Number(raw.replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v * (/^(tr|triệu)$/u.test(unit) ? 1e6 : 1e3));
  return n >= 10000 && n <= 100e6 ? n : null;
 }
 if (/[.,]\d{4}$/.test(raw) && /0$/.test(raw)) raw = raw.slice(0, -1);   // '1.000.0000Đ' (typo on the JCB page) = 1.000.000
 raw = raw.replace(/[.,]/g, '');
 const n = Number(raw);
 return Number.isSafeInteger(n) && n >= 10000 && n <= 100e6 ? n : null;
}

/** Extract explicitly stated minimum spend VND from CellphoneS offer terms (never invented). */
export function parseMinSpendFromTerms(terms, discountVnd = 0) {
 const patterns = [
  /(?:đơn hàng|hóa đơn|hoá đơn|giá trị thanh toán(?:\s+sau cùng)?|giá trị giao dịch|giao dịch(?:\s+thanh toán|\s+trả góp)?)[^\n.]{0,55}?(?:tối thiểu(?:\s+từ)?|từ)\s*(\d[\d.,]*\s*(?:k\b|triệu|tr\b|đồng|vnđ|vnd|đ))/iu,
  /(?:giá trị|mức chi tiêu|thanh toán)\s+tối thiểu[^\n.]{0,20}?(\d[\d.,]*\s*(?:k\b|triệu|tr\b|đồng|vnđ|vnd|đ))/iu
 ];
 for (const line of String(terms || '').split('\n')) {
  if (/miễn\s*phí\s*cho\s*đơn\s*300k|tổng ngân sách|mức giảm|giảm tối đa/iu.test(line)) continue;
  for (const re of patterns) {
   const m = re.exec(line);
   if (!m) continue;
   const val = parseVndAmount(m[1]);
   if (val && val > (discountVnd || 0)) return val;
  }
 }
 return null;
}

/** Latest dd/mm/yyyy on the page (programme end); dd/mm without year takes the year of the nearest following full date. */
export function latestEndDateMs(text) {
 let best = null;
 const re = /(\d{1,2})\/(\d{1,2})\/(20\d{2})/g;
 for (const m of String(text).matchAll(re)) {
  const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) continue;
  const ms = Date.UTC(y, mo - 1, d, 16, 59, 59);   // 23:59:59 Vietnam time
  if (best === null || ms > best) best = ms;
 }
 return best;
}

export function parseOfferPage(slug, html, {now = Date.now()} = {}) {
 const title = decode((/<title>([^<]*)<\/title>/i.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim();
 const body = decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n')).split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
 const qa = body.findIndex(l => /^Hỏi và đáp$/i.test(l));
 const terms = body.slice(0, qa > 0 ? qa : body.length).join('\n');
 const start = terms.search(/thời gian/i);
 if (!title || start < 0) return {slug, drop: 'NO_TITLE_OR_PERIOD'};
 // 29/11: a page wrote 2036 (typo); dates more than 400 days ahead are not believed, the next latest date is used.
 const termsSection = terms.slice(start);
 const endMs = latestEndDateMs(termsSection.replace(/(\d{1,2}\/\d{1,2}\/)(20\d{2})/g, (m, dm, y) => (Date.UTC(Number(y), 0, 1) - now > 400 * 86400000 ? '' : m)));
 if (!endMs) return {slug, drop: 'NO_END_DATE'};
 if (endMs <= now + 24 * 3600000) return {slug, drop: 'ENDED_OR_ENDS_IN_24H'};
 // 02/12 (B1 honesty): drop offers whose ENTIRE total quota is marked exhausted (e.g. MSB 5M "Tổng số lượng ưu đãi: 37 suất (Hết suất)"), while keeping multi-phase programs with active later phases.
 if (/tổng\s+số\s+lượng(?:\s+ưu\s+đãi)?\s*:?\s*\n?\s*\d+\s*suất\s*\(\s*(?:đã\s+)?hết\s+suất\s*\)/iu.test(termsSection) && !/giai\s+đoạn\s+\d/iu.test(termsSection)) {
  return {slug, drop: 'OUT_OF_QUOTA'};
 }
 const amount = parseVndAmount(title) ?? null;
 const pct = (/giảm\s*(?:đến\s*)?(\d{1,2})\s*%/iu.exec(title) || [])[1];
 if (!amount && !pct) return {slug, drop: 'NO_AMOUNT_IN_TITLE'};
 const isUptoAmount = !pct && isUptoAmountOnlyHeadline(title);
 const minSpendVnd = parseMinSpendFromTerms(terms, amount || 0);
 const how = /trả góp/iu.test(title) ? 'trả góp' : 'thanh toán';
 const partner = (/(?:thẻ|qua|bằng)\s+(?:tín dụng\s+|ghi nợ\s+)?([A-ZĐ][\w&.\- ]{1,40}?)(?:\s+(?:tại|cho|qua|khi)\b|$)/u.exec(title) || [])[1] || null;
 return {slug, offer: {
  id: `cellphones:partner-${slug}`, slug, title: title.length > 140 ? title.slice(0, 137) + '…' : title,
  partner: partner ? partner.trim() : null, kind: 'PAYMENT_OFFER', how,
  discount_vnd: isUptoAmount ? null : amount,
  discount_pct: pct ? Number(pct) : null,
  ...(isUptoAmount && amount ? {max_discount_vnd: amount} : {}),
  upto: isUptoAmount || Boolean(pct && /(?:đến|tới|tối\s*đa)/iu.test(title)),
  min_spend_vnd: minSpendVnd,
  expires_at: new Date(endMs).toISOString(), url: BASE + slug,
  source: 'cellphones.com.vn', source_url: BASE + slug,
  terms_excerpt: termsSection.slice(0, 400).replace(/\n/g, ' · ')
 }};
}

/** Parse verified public CellphoneS payment offers from iPrice detail HTML (only complete offers: benefit + min_spend > 0 + real countdown expiry). */
export function parseIpriceCellphonesDetail(html, meta, {now = Date.now()} = {}) {
 const title = decode((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || [])[1]?.replace(/<[^>]+>/g, ' ') || meta?.title || '').replace(/\s+/g, ' ').trim();
 if (!title || !/cellphones/i.test(title) || NEW_USER_RE.test(title)) return {slug: meta?.slug, drop: 'FILTERED_OR_NEW_USER'};
 const cd = /data-day="(\d{1,2})"[^>]*data-month="(\d{1,2})"[^>]*data-year="(20\d{2})"(?:[^>]*data-hour="(\d{1,2})"[^>]*data-min="(\d{1,2})")?/i.exec(html);
 if (!cd) return {slug: meta?.slug, drop: 'NO_END_DATE'};
 const d = Number(cd[1]), mo = Number(cd[2]), y = Number(cd[3]), hh = Number(cd[4] ?? 23), mm = Number(cd[5] ?? 59);
 const endMs = Date.UTC(y, mo - 1, d, hh - 7, mm, 0);
 if (!Number.isFinite(endMs) || endMs <= now + 24 * 3600000 || endMs - now > 400 * 86400000) return {slug: meta?.slug, drop: 'ENDED_OR_INVALID_DATE'};
 const pctM = /giảm\s*(?:giá\s*)?(?:đến\s+|tới\s+)?(\d{1,2})\s*%(?:[^0-9]*tối\s*đa\s*(\d[\d.,]*\s*(?:k(?![\p{L}])|triệu|tr(?![\p{L}])|vnđ|vnd|đ)))?/iu.exec(title);
 const discPct = pctM ? Number(pctM[1]) : null;
 const maxDisc = pctM?.[2] ? parseVndAmount(pctM[2]) : null;
 const rawDiscM = !discPct ? /(?:giảm(?:\s+giá)?|lên\s+đến|ưu\s*đãi)\s*(?:lên\s+)?(?:đến\s+|tới\s+|tối\s*đa\s+)?(\d[\d.,]*\s*(?:k(?![\p{L}])|triệu|tr(?![\p{L}])|vnđ|vnd|đ))/iu.exec(title) : null;
 const parsedVnd = rawDiscM?.[1] ? parseVndAmount(rawDiscM[1]) : null;
 const isUptoAmount = !discPct && isUptoAmountOnlyHeadline(title);
 const discVnd = isUptoAmount ? null : parsedVnd;
 const finalMaxDisc = maxDisc || (isUptoAmount ? parsedVnd : null);
 const minM = /(?:đơn\s*hàng|hóa\s*đơn|hoá\s*đơn|trả\s*góp(?:\s+trực\s*tiếp)?)[^0-9]{0,25}từ\s*(\d[\d.,]*\s*(?:k(?![\p{L}])|triệu|tr(?![\p{L}])|vnđ|vnd|đ))/iu.exec(title);
 const minSpend = minM ? parseVndAmount(minM[1]) : null;
 const hasBenefit = (Number.isSafeInteger(discVnd) && discVnd > 0) || (Number.isSafeInteger(discPct) && discPct > 0 && Number.isSafeInteger(finalMaxDisc) && finalMaxDisc > 0);
 if (!hasBenefit || !Number.isSafeInteger(minSpend) || minSpend <= 0) return {slug: meta?.slug, drop: 'INCOMPLETE_FIELDS'};
 const partnerM = /^\[([^\]]+)\]/.exec(title);
 const partner = partnerM ? partnerM[1].trim() : null;
 const slug = 'iprice-' + String(meta?.slug || title.toLowerCase().replace(/[^a-z0-9]+/g, '-')).replace(/^-|-$/g, '').slice(0, 64);
 const how = /trả góp/iu.test(title) ? 'trả góp' : 'thanh toán';
 const expIso = new Date(endMs).toISOString();
 return {
  slug,
  offer: {
   id: `cellphones:partner-${slug}`,
   slug,
   title: title.length > 140 ? title.slice(0, 137) + '…' : title,
   partner,
   kind: 'PAYMENT_OFFER',
   how,
   discount_vnd: discVnd,
   discount_pct: discPct,
   max_discount_vnd: finalMaxDisc,
   upto: isUptoAmount || Boolean(discPct && finalMaxDisc),
   min_spend_vnd: minSpend,
   expires_at: expIso,
   url: 'https://cellphones.com.vn/danh-sach-khuyen-mai',
   source: 'iprice.vn',
   source_url: meta?.link || 'https://iprice.vn/coupons/cellphones/',
   terms_excerpt: `${title}. Nguồn iprice.vn, hạn ${expIso.slice(8, 10)}/${expIso.slice(5, 7)}/${expIso.slice(0, 4)}.`
  }
 };
}

function partnerFingerprint(o) {
 const p = String(o?.partner || o?.title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
 const bank = ['techcombank', 'vikki', 'acb', 'jcb', 'hsbc', 'vpbank', 'vib', 'bidv', 'sacombank', 'msb', 'ncb', 'uob', 'shinhan', 'pvcombank', 'vietbank', 'mb bank', 'home credit', 'vnpay', 'nam a', 'momo'].find(b => p.includes(b)) || '';
 const amt = o?.discount_vnd || o?.max_discount_vnd || 0;
 return bank ? `${bank}:${amt}` : `${amt}:${o?.min_spend_vnd || 0}`;
}

async function discoverIpriceCellphonesOffers({now, fetchImpl}) {
 const added = [], warnings = [];
 try {
  const res = await fetchImpl(IPRICE_CPS_WP_API, {headers: {'user-agent': UA, accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
  if (!res.ok) return {added, warnings: [`iprice_cps_http_${res.status}`]};
  const posts = (await res.json()).filter(p => p && (!Array.isArray(p.offerexpiration) || p.offerexpiration.length === 0));
  const candidates = posts.filter(p => {
   const t = decode(p.title?.rendered || '');
   return /cellphones/i.test(t) && !NEW_USER_RE.test(t) && /(?:đơn|hóa đơn|hoá đơn|trả góp)[^0-9]{0,25}từ\s*\d/iu.test(t);
  });
  for (let i = 0; i < candidates.length; i += 3) {
   const batch = candidates.slice(i, i + 3);
   const results = await Promise.all(batch.map(async p => {
    try {
     const dr = await fetchImpl(p.link, {headers: {'user-agent': UA, 'accept-language': 'vi-VN'}, signal: AbortSignal.timeout(20000)});
     if (!dr.ok) return null;
     const slug = String(p.link || '').replace(/\/$/, '').split('/').pop() || String(p.id);
     const parsed = parseIpriceCellphonesDetail(await dr.text(), {slug, link: p.link, title: p.title?.rendered}, {now});
     return parsed.offer || null;
    } catch { return null; }
   }));
   for (const o of results) if (o) added.push(o);
  }
 } catch (e) {
  warnings.push('iprice_cps_err_' + String(e?.message || e).slice(0, 50));
 }
 return {added, warnings};
}

async function discoverSlugs() {
 const require = createRequire(import.meta.url);
 let pw = null;
 for (const c of [process.env.PLAYWRIGHT_DIR, 'playwright', 'D:\\Công Việc MMO\\OPC JayT\\JayT-Dự Án Giá Trị Cộng Đồng\\node_modules\\playwright'].filter(Boolean)) { try { pw = require(c); break; } catch { /* next */ } }
 if (!pw) return {slugs: [], via: 'NO_PLAYWRIGHT'};
 const browser = await pw.chromium.launch({headless: true});
 try {
  const page = await (await browser.newContext({locale: 'vi-VN', userAgent: UA})).newPage();
  await page.goto('https://cellphones.com.vn/danh-sach-khuyen-mai', {waitUntil: 'domcontentloaded', timeout: 45000});
  await page.waitForTimeout(5000);
  const hrefs = await page.evaluate(() => [...document.querySelectorAll('a[href*="/uu-dai-doi-tac/"]')].map(a => a.href));
  const slugs = [...new Set(hrefs.map(h => (/\/uu-dai-doi-tac\/([a-z0-9-]+)/.exec(h) || [])[1]).filter(Boolean))];
  return {slugs, via: 'LIST_PAGE'};
 } catch (e) { return {slugs: [], via: 'LIST_PAGE_ERROR ' + String(e.message).slice(0, 60)}; }
 finally { await browser.close().catch(() => {}); }
}

export async function runCellphonesPartnerOffers({outDir = 'state/inbox/cellphones', now = Date.now(), fetchImpl = fetch, slugs: givenSlugs = null, includeIprice = true} = {}) {
 await mkdir(outDir, {recursive: true});
 let slugs = givenSlugs, via = 'GIVEN';
 if (!slugs) {
  ({slugs, via} = await discoverSlugs());
  if (!slugs.length) {
   const prev = (await readdir(outDir).catch(() => [])).filter(n => /^partner-offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().pop();
   if (prev) { slugs = (JSON.parse(await readFile(join(outDir, prev), 'utf8')).slugs || []); via += ' -> PREVIOUS_FILE ' + prev; }
  }
 }
 const offers = [], dropped = [], warnings = [];
 const seenFp = new Set();
 for (const slug of slugs) {
  try {
   const res = await fetchImpl(BASE + slug, {headers: {'user-agent': UA, 'accept-language': 'vi-VN'}, signal: AbortSignal.timeout(30000)});
   if (res.status !== 200) { dropped.push({slug, drop: 'HTTP_' + res.status}); continue; }
   const r = parseOfferPage(slug, await res.text(), {now});
   if (r.offer) {
    offers.push(r.offer);
    seenFp.add(partnerFingerprint(r.offer));
   } else dropped.push(r);
  } catch (e) { dropped.push({slug, drop: 'ERROR ' + String(e.message).slice(0, 50)}); }
  await new Promise(r => setTimeout(r, 250));
 }
 if (includeIprice) {
  const ip = await discoverIpriceCellphonesOffers({now, fetchImpl});
  warnings.push(...ip.warnings);
  for (const o of ip.added) {
   const fp = partnerFingerprint(o);
   if (seenFp.has(fp)) continue;
   seenFp.add(fp);
   offers.push(o);
  }
 }
 // Complete offers (explicit min_spend_vnd > 0 + benefit + real expiry) sort first.
 const isComplete = o => Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd > 0 && ((Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0) || (Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0 && Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0));
 offers.sort((a, b) => Number(isComplete(b)) - Number(isComplete(a)) || Date.parse(a.expires_at) - Date.parse(b.expires_at));
 const completeCount = offers.filter(isComplete).length;
 const day = new Date(now).toISOString().slice(0, 10);
 const file = join(outDir, `partner-offers-${day}.json`);
 await writeFile(file, JSON.stringify({schema: 'cellphones-partner-offers-v1', platform: 'cellphones', observed_at: new Date(now).toISOString(), source: 'cellphones-partner-offers-job', via, slugs, count: offers.length, complete_count: completeCount, offers, dropped, warnings}, null, 1));
 return {file, via, slugs: slugs.length, offers: offers.length, complete_count: completeCount, dropped, warnings};
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
 const i = process.argv.indexOf('--out-dir');
 const r = await runCellphonesPartnerOffers({outDir: i > 0 ? process.argv[i + 1] : 'state/inbox/cellphones'});
 const why = r.dropped.reduce((a, d) => (a[d.drop.split(' ')[0]] = (a[d.drop.split(' ')[0]] || 0) + 1, a), {});
 console.log(`cellphones-partner-offers: ${r.offers}/${r.slugs} complete=${r.complete_count} (${r.via}) dropped ${JSON.stringify(why)} -> ${r.file}`);
 process.exit(r.offers ? 0 : 2);
}
