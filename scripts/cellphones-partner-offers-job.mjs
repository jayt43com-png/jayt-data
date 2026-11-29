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

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const BASE = 'https://cellphones.com.vn/uu-dai-doi-tac/';
const decode = s => String(s).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
 .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** "500K" / "600.000 VND" / "2 TRIỆU" / "1.000.0000Đ" (typo on the page) -> VND integer or null. */
export function parseVndAmount(text) {
 const m = /(\d[\d.,]*)\s*(k\b|nghìn|ngàn|tr\b|triệu|vnđ|vnd|đ)/iu.exec(String(text || ''));
 if (!m) return null;
 const unit = m[2].toLowerCase();
 let raw = m[1];
 if (/^(k|nghìn|ngàn|tr|triệu)$/u.test(unit)) {
  const v = Number(raw.replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v * (/^(tr|triệu)$/u.test(unit) ? 1e6 : 1e3));
  return n >= 10000 && n <= 50e6 ? n : null;
 }
 if (/[.,]\d{4}$/.test(raw) && /0$/.test(raw)) raw = raw.slice(0, -1);   // '1.000.0000Đ' (typo on the JCB page) = 1.000.000
 raw = raw.replace(/[.,]/g, '');
 const n = Number(raw);
 return Number.isSafeInteger(n) && n >= 10000 && n <= 50e6 ? n : null;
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
 const endMs = latestEndDateMs(terms.slice(start).replace(/(\d{1,2}\/\d{1,2}\/)(20\d{2})/g, (m, dm, y) => (Date.UTC(Number(y), 0, 1) - now > 400 * 86400000 ? '' : m)));
 if (!endMs) return {slug, drop: 'NO_END_DATE'};
 if (endMs <= now + 24 * 3600000) return {slug, drop: 'ENDED_OR_ENDS_IN_24H'};
 const amount = parseVndAmount(title) ?? null;
 const pct = (/giảm\s*(?:đến\s*)?(\d{1,2})\s*%/iu.exec(title) || [])[1];
 if (!amount && !pct) return {slug, drop: 'NO_AMOUNT_IN_TITLE'};
 const minLine = /(?:đơn hàng|hóa đơn|hoá đơn)[^\n.]{0,40}?từ\s*(\d[\d.,]*\s*(?:k\b|triệu|tr\b|đ|vnđ|vnd))/iu.exec(terms);
 const how = /trả góp/iu.test(title) ? 'trả góp' : 'thanh toán';
 const partner = (/(?:thẻ|qua|bằng)\s+(?:tín dụng\s+|ghi nợ\s+)?([A-ZĐ][\w&.\- ]{1,40}?)(?:\s+(?:tại|cho|qua|khi)\b|$)/u.exec(title) || [])[1] || null;
 return {slug, offer: {
  id: `cellphones:partner-${slug}`, slug, title: title.length > 140 ? title.slice(0, 137) + '…' : title,
  partner: partner ? partner.trim() : null, kind: 'PAYMENT_OFFER', how,
  discount_vnd: amount, discount_pct: pct ? Number(pct) : null, upto: /\bđến\b/iu.test(title),
  min_spend_vnd: minLine ? parseVndAmount(minLine[1]) : null,
  expires_at: new Date(endMs).toISOString(), url: BASE + slug,
  terms_excerpt: terms.slice(start, start + 400).replace(/\n/g, ' · ')
 }};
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

export async function runCellphonesPartnerOffers({outDir = 'state/inbox/cellphones', now = Date.now(), fetchImpl = fetch, slugs: givenSlugs = null} = {}) {
 await mkdir(outDir, {recursive: true});
 let slugs = givenSlugs, via = 'GIVEN';
 if (!slugs) {
  ({slugs, via} = await discoverSlugs());
  if (!slugs.length) {
   const prev = (await readdir(outDir).catch(() => [])).filter(n => /^partner-offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().pop();
   if (prev) { slugs = (JSON.parse(await readFile(join(outDir, prev), 'utf8')).slugs || []); via += ' -> PREVIOUS_FILE ' + prev; }
  }
 }
 const offers = [], dropped = [];
 for (const slug of slugs) {
  try {
   const res = await fetchImpl(BASE + slug, {headers: {'user-agent': UA, 'accept-language': 'vi-VN'}, signal: AbortSignal.timeout(30000)});
   if (res.status !== 200) { dropped.push({slug, drop: 'HTTP_' + res.status}); continue; }
   const r = parseOfferPage(slug, await res.text(), {now});
   if (r.offer) offers.push(r.offer); else dropped.push(r);
  } catch (e) { dropped.push({slug, drop: 'ERROR ' + String(e.message).slice(0, 50)}); }
  await new Promise(r => setTimeout(r, 400));
 }
 const day = new Date(now).toISOString().slice(0, 10);
 const file = join(outDir, `partner-offers-${day}.json`);
 await writeFile(file, JSON.stringify({schema: 'cellphones-partner-offers-v1', platform: 'cellphones', observed_at: new Date(now).toISOString(), via, slugs, count: offers.length, offers, dropped}, null, 1));
 return {file, via, slugs: slugs.length, offers: offers.length, dropped};
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
 const i = process.argv.indexOf('--out-dir');
 const r = await runCellphonesPartnerOffers({outDir: i > 0 ? process.argv[i + 1] : 'state/inbox/cellphones'});
 const why = r.dropped.reduce((a, d) => (a[d.drop.split(' ')[0]] = (a[d.drop.split(' ')[0]] || 0) + 1, a), {});
 console.log(`cellphones-partner-offers: ${r.offers}/${r.slugs} (${r.via}) dropped ${JSON.stringify(why)} -> ${r.file}`);
 process.exit(r.offers ? 0 : 2);
}
