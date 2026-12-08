#!/usr/bin/env node
// 08/12 TDH (Chu tich: "da lam buoc check gia va san pham con hang chua?"): truoc khi day live_deals_multi len D1,
// mo trang that cua tung san de soat GIA dang treo va CON HANG. Deal het hang / het ban / gia tang > 5% bi bo.
// San chan may doc (403, captcha) thi KHONG bo deal nao cua san do, chi ghi "khong soat duoc" vao bao cao.
// Khong di qua link theo doi (isclix/accesstrade): chi goi thang trang san pham (sourceUrl).
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

export const PRICE_TOLERANCE = 0.05; // gia trang cao hon gia JayT ghi qua 5% => bo
export const BLOCK_SHARE_LIMIT = 0.5; // > 50% luot soat bi chan => san coi nhu khong soat duoc, khong bo deal
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TRACKER_RE = /(^|\.)(isclix\.com|accesstrade\.vn)$/i;

function num(v) { const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; }
function ldBlocks(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); (Array.isArray(j) ? j : [j]).forEach((x) => out.push(x)); } catch {}
  }
  return out;
}
function availability(offers) {
  const a = String(offers?.availability || '');
  if (/InStock|PreOrder|LimitedAvailability/i.test(a)) return true;
  if (/OutOfStock|SoldOut|Discontinued/i.test(a)) return false;
  return null;
}

// Tiki: API cong khai /api/v2/products/{id}?spid=
export function tikiApiUrl(sourceUrl) {
  const u = String(sourceUrl || ''); const id = (u.match(/-p(\d+)\.html/) || [])[1]; if (!id) return null;
  const spid = (u.match(/[?&]spid=(\d+)/) || [])[1];
  return `https://tiki.vn/api/v2/products/${id}${spid ? `?spid=${spid}` : ''}`;
}
export function parseTiki(text) {
  let j; try { j = JSON.parse(text); } catch { return {state: 'blocked'}; }
  if (!j || typeof j !== 'object' || j.price === undefined) return {state: 'blocked'};
  const inStock = j.inventory_status === 'available';
  return {state: 'read', price: num(j.price), listPrice: num(j.list_price), inStock};
}
// CellphoneS: JSON-LD Product.offers {price, availability}
export function parseCellphones(html) {
  const p = ldBlocks(html).find((x) => x && x.offers && /Product/i.test(String(x['@type'])));
  if (!p) return {state: 'blocked'};
  const o = Array.isArray(p.offers) ? p.offers[0] : p.offers;
  return {state: 'read', price: num(o.price ?? o.lowPrice), inStock: availability(o)};
}
// Lazada: trang SSR khong co gia sau giam (tai sau bang API rieng) => soat CON HANG + gia goc (pdt_price) khop.
export function parseLazada(html) {
  const s = String(html);
  if (/<title>[^<]*(captcha|security|verify)/i.test(s) || /punish|x5sec/i.test(s.slice(0, 4000))) return {state: 'blocked'};
  const p = ldBlocks(s).find((x) => x && x.offers && /Product/i.test(String(x['@type'])));
  if (!p) return {state: 'blocked'};
  const o = Array.isArray(p.offers) ? p.offers[0] : p.offers;
  const pdt = (s.match(/pdt_price\\*"\s*:\s*\\*"([\d.,]+)/) || [])[1];
  const disabled = /"operation"\s*:\s*\{"disable"\s*:\s*true/.test(s);
  const inStock = disabled ? false : availability(o);
  return {state: 'read', price: null, listPrice: pdt ? num(pdt.replace(/[.,]/g, '')) : null, inStock};
}

export const CHECKERS = {
  Tiki: {url: (d) => tikiApiUrl(d.sourceUrl), parse: parseTiki},
  CellphoneS: {url: (d) => d.sourceUrl, parse: parseCellphones},
  Lazada: {url: (d) => d.sourceUrl, parse: parseLazada},
  // Shopee (403 API, can dang nhap) va TikTok (trang Security Check) chan may doc: chua soat duoc trang.
};

// Ket luan cho mot deal tu ket qua doc trang.
export function judge(deal, obs) {
  if (!obs || obs.state === 'blocked' || obs.state === 'error') return {verdict: 'khong-soat-duoc'};
  if (obs.state === 'gone') return {verdict: 'het-ban'};
  if (obs.inStock === false) return {verdict: 'het-hang'};
  const ours = num(deal.priceVnd);
  if (obs.price && ours && obs.price > ours * (1 + PRICE_TOLERANCE)) return {verdict: 'gia-tang', pagePrice: obs.price};
  if (!obs.price && obs.listPrice && num(deal.listingPriceVnd) && Math.abs(obs.listPrice - deal.listingPriceVnd) > deal.listingPriceVnd * PRICE_TOLERANCE)
    return {verdict: 'gia-goc-doi', pageListPrice: obs.listPrice};
  if (obs.inStock === null && !obs.price) return {verdict: 'khong-soat-duoc'};
  return {verdict: 'dung', pagePrice: obs.price || null};
}
const DROP = new Set(['het-ban', 'het-hang', 'gia-tang', 'gia-goc-doi']);

async function fetchObs(url, parse, timeoutMs) {
  if (!url || TRACKER_RE.test(new URL(url).hostname)) return {state: 'error'};
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {headers: {'user-agent': UA, 'accept-language': 'vi-VN,vi;q=0.9'}, redirect: 'follow', signal: ctl.signal});
    if (r.status === 404 || r.status === 410) return {state: 'gone'};
    if (r.status === 403 || r.status === 429 || r.status >= 500) return {state: 'blocked', status: r.status};
    return parse(await r.text());
  } catch { return {state: 'error'}; } finally { clearTimeout(t); }
}

// Ap ket qua vao danh sach deal. Tra danh sach giu lai + bao cao theo san.
export function applyResults(deals, results, nowIso) {
  const per = {};
  const blockedShare = {};
  for (const [p, rs] of Object.entries(results)) {
    const n = rs.length; const b = rs.filter((x) => x.j.verdict === 'khong-soat-duoc').length;
    blockedShare[p] = n ? b / n : 1;
  }
  const byId = new Map(); for (const rs of Object.values(results)) for (const x of rs) byId.set(x.id, x);
  const kept = [];
  for (const d of deals) {
    const p = d.platform; const s = (per[p] ??= {total: 0, checked: 0, dung: 0, bo: 0, khongSoatDuoc: 0, lyDo: {}, nguon: CHECKERS[p] ? 'trang-san' : 'chua-soat-trang'});
    s.total++;
    const x = byId.get(d.id);
    if (!x) { kept.push(d); continue; }
    s.checked++;
    const v = x.j.verdict;
    const platformBlocked = blockedShare[p] > BLOCK_SHARE_LIMIT;
    if (DROP.has(v) && !platformBlocked) { s.bo++; s.lyDo[v] = (s.lyDo[v] || 0) + 1; continue; }
    if (v === 'dung') {
      s.dung++;
      const out = {...d, verifiedAt: nowIso};
      if (x.j.pagePrice && x.j.pagePrice < num(d.priceVnd)) {
        out.priceVnd = x.j.pagePrice;
        if (num(d.listingPriceVnd)) out.discountRate = Math.round((1 - x.j.pagePrice / d.listingPriceVnd) * 100);
      }
      kept.push(out); continue;
    }
    s.khongSoatDuoc++; kept.push(d);
  }
  for (const [p, s] of Object.entries(per)) s.sanBiChan = (blockedShare[p] ?? 0) > BLOCK_SHARE_LIMIT;
  return {kept, per};
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({length: Math.min(n, items.length)}, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function verifyBundle(bundle, {maxPerPlatform = 400, concurrency = 4, timeoutMs = 15000, fetcher = fetchObs, now = new Date()} = {}) {
  const deals = Array.isArray(bundle?.liveDealsMulti) ? bundle.liveDealsMulti : [];
  const results = {};
  await Promise.all(Object.entries(CHECKERS).map(async ([p, c]) => {
    const list = deals.filter((d) => d.platform === p).slice(0, maxPerPlatform);
    results[p] = await pool(list, concurrency, async (d) => ({id: d.id, j: judge(d, await fetcher(c.url(d), c.parse, timeoutMs))}));
  }));
  const {kept, per} = applyResults(deals, results, now.toISOString());
  return {kept, report: {generatedAt: now.toISOString(), priceTolerance: PRICE_TOLERANCE, before: deals.length, after: kept.length, perPlatform: per}};
}

async function main() {
  const bundlePath = process.argv[2]; const reportPath = process.argv[3] || 'state/cloud/live-deal-verify.json';
  if (!bundlePath) { console.error('usage: live-deal-verify.mjs <bundle.json> [report.json]'); process.exit(2); }
  const bundle = JSON.parse(await readFile(bundlePath, 'utf8'));
  const {kept, report} = await verifyBundle(bundle);
  bundle.liveDealsMulti = kept;
  await writeFile(bundlePath, JSON.stringify(bundle));
  await mkdir(dirname(reportPath), {recursive: true});
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  for (const [p, s] of Object.entries(report.perPlatform))
    console.log(`${p}: ${s.total} deal, soat ${s.checked}, dung ${s.dung}, bo ${s.bo} ${JSON.stringify(s.lyDo)}, khong soat duoc ${s.khongSoatDuoc}${s.sanBiChan ? ' (SAN CHAN MAY DOC)' : ''} [${s.nguon}]`);
  console.log(`live-deal-verify: ${report.before} -> ${report.after}`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error(e); process.exit(1); });
