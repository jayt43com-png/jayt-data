// deal-gallery-job.mjs (29/11, TĐH): up to 5 official product pictures per live deal for the PDP gallery (spec: '≥ 3 ảnh thật, phóng to được').
// Sources (the platform's own data, same pictures the customer sees on the product page):
//   Tiki: public product API  api.tiki.vn/product-detail/api/v1/products/<product id>?spid=<spid>  -> images[].large_url (salt.tikicdn.com, CSP allowed), served at w750.
//   CellphoneS: the product page HTML -> cdn2.cellphones.com.vn pictures whose file name carries the product slug (excludes logos / banners).
// Output: state/cloud/images/deal-gallery.json {schema, generatedAt, items: {<deal id>: {urls, source_url, fetched_at}}}. The export attaches `gallery` (>= 2 urls) to the live deal rows.
// Usage: node scripts/deal-gallery-job.mjs --bundle <site-snapshot-bundle.json> [--max 160]
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'state', 'cloud', 'images', 'deal-gallery.json');
const LAZADA_STATE = join(dirname(OUT), 'deal-gallery-lazada-state.json');
export const LAZADA_BLOCK_MS = 12 * 3600000;
export const LAZADA_EMPTY_TTL_MS = 24 * 3600000;
export const GALLERY_FRESH_MS = 72 * 3600000;
export const DEFAULT_LAZADA_MAX = 30;
export const LAZADA_BLOCK_RE = /captcha|punish|x5secdata/i;
const BANNER_FILENAME_RE = /(?:^|[-_./])(banner|promo|promotion|khuyen[-_]?mai|flash[-_]?sale|sale[-_]?(?:tag|badge)|overlay|voucher|freeship)(?:[-_./]|$)/i;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };

export function cellphonesGallery(html, pageUrl) {
 const slug = new URL(pageUrl).pathname.replace(/^\//, '').replace(/\.html$/, '');
 if (!slug) return [];
 const all = [...new Set(String(html).match(/https:\/\/cdn2\.cellphones\.com\.vn\/[^"' )\\]+\.(?:jpe?g|png|webp)/gi) || [])];
 return all.filter(u => u.toLowerCase().includes(slug.toLowerCase())).slice(0, 5);
}
/** Lazada product page gallery thumbs (img.lazcdn.com ..._80x80q80...) -> same picture at 720px on lzd-img-global.slatic.net (CSP-allowed host). */
export function lazadaGallery(thumbs) {
 const out = [];
 for (const t of thumbs || []) {
  const m = /^https:\/\/(?:img\.lazcdn\.com|lzd-img-global\.slatic\.net)(\/g\/(?:p|ff\/kf)\/[A-Za-z0-9]+\.(?:jpg|jpeg|png))_\d+x\d+q\d+\.(?:jpg|jpeg|png)_\.webp$/i.exec(String(t));
  if (!m) continue;
  const u = `https://lzd-img-global.slatic.net${m[1]}_720x720q80.${m[1].split('.').pop()}_.webp`;
  if (!out.includes(u)) out.push(u);
 }
 return out.slice(0, 5);
}
export function orderGallery(urls, flags) {
 if (!Array.isArray(urls) || !urls.length) return [];
 const hasFlags = Array.isArray(flags) && flags.length === urls.length && flags.every(f => typeof f === 'boolean');
 const seen = new Set(), clean = [], banners = [], plain = [];
 for (let i = 0; i < urls.length; i++) {
  const u = urls[i];
  if (typeof u !== 'string' || !u || seen.has(u)) continue;
  seen.add(u);
  if (!hasFlags) plain.push(u);
  else if (flags[i]) banners.push(u);
  else clean.push(u);
 }
 return (hasFlags ? [...clean, ...banners] : plain).slice(0, 5);
}
export function hasBannerFilenameHint(url) {
 if (typeof url !== 'string' || !url) return false;
 let name = url;
 try { name = new URL(url).pathname.split('/').pop() || ''; } catch { name = url.split(/[?#]/)[0].split('/').pop() || ''; }
 return BANNER_FILENAME_RE.test(name);
}
export function defaultClassifyUrl(url) {
 return hasBannerFilenameHint(url) ? true : null;
}
export function classifyGallery(urls, classify) {
 const list = Array.isArray(urls) ? urls.filter(u => typeof u === 'string' && u) : [];
 if (!list.length) return {flags: null, unclassified: 0};
 if (typeof classify !== 'function') return {flags: null, unclassified: list.length};
 const raw = list.map(u => { try { return classify(u); } catch { return null; } });
 let classified = 0, unclassified = 0;
 const flags = raw.map(v => {
  if (typeof v === 'boolean') { classified++; return v; }
  unclassified++;
  return false;
 });
 return {flags: classified > 0 ? flags : null, unclassified};
}
export function buildGalleryItem(urls, sourceUrl, opts = {}) {
 const o = opts || {};
 const rawList = Array.isArray(urls) ? [...new Set(urls.filter(u => typeof u === 'string' && u))] : [];
 const {flags, unclassified} = classifyGallery(rawList, o.classify);
 const nowIso = new Date(o.now ?? Date.now()).toISOString();
 if (flags) {
  const ordered = orderGallery(rawList, flags);
  const flagMap = new Map();
  for (let i = 0; i < rawList.length; i++) flagMap.set(rawList[i], flags[i]);
  return {item: {urls: ordered, flags: ordered.map(u => flagMap.get(u)), source_url: sourceUrl, fetched_at: nowIso}, unclassified};
 }
 return {item: {urls: rawList.slice(0, 5), source_url: sourceUrl, fetched_at: nowIso}, unclassified};
}
export function isLazadaChallengeUrl(url) {
 return LAZADA_BLOCK_RE.test(String(url || ''));
}
export function isLazadaBlocked(state, now = Date.now()) {
 const until = Date.parse(state?.lazadaBlockedUntil || '');
 return Number.isFinite(until) && until > now;
}
export function isLazadaEmptyCached(state, id, now = Date.now(), ttlMs = LAZADA_EMPTY_TTL_MS) {
 if (!id || !state?.empty) return false;
 const entry = state.empty[id];
 if (!entry) return false;
 if (typeof entry === 'string') {
  const t = Date.parse(entry);
  return Number.isFinite(t) && (now - t) < ttlMs;
 }
 const until = Date.parse(entry.until || '');
 if (Number.isFinite(until)) return until > now;
 const at = Date.parse(entry.checkedAt || entry.checked_at || entry.at || '');
 return Number.isFinite(at) && (now - at) < ttlMs;
}
export function updateLazadaState(prevState, event = {}, now = Date.now()) {
 const ev = event || {};
 const blockMs = Number.isFinite(ev.blockMs) && ev.blockMs >= 0 ? ev.blockMs : LAZADA_BLOCK_MS;
 const emptyTtlMs = Number.isFinite(ev.emptyTtlMs) && ev.emptyTtlMs >= 0 ? ev.emptyTtlMs : LAZADA_EMPTY_TTL_MS;
 const empty = {};
 for (const [id, entry] of Object.entries(prevState?.empty || {})) {
  if (isLazadaEmptyCached({empty: {[id]: entry}}, id, now, emptyTtlMs)) empty[id] = typeof entry === 'object' && entry ? {...entry} : entry;
 }
 for (const id of ev.okIds || []) {
  if (id) delete empty[id];
 }
 const nowIso = new Date(now).toISOString();
 const emptyUntilIso = new Date(now + emptyTtlMs).toISOString();
 for (const id of ev.emptyIds || []) {
  if (id) empty[id] = {status: 'empty', checkedAt: nowIso, until: emptyUntilIso};
 }
 let lazadaBlockedUntil = isLazadaBlocked(prevState, now) ? prevState.lazadaBlockedUntil : null;
 if (ev.blocked === true) lazadaBlockedUntil = new Date(now + blockMs).toISOString();
 else if (ev.blocked === false && !isLazadaBlocked(prevState, now)) lazadaBlockedUntil = null;
 return {schema: 'deal-gallery-lazada-state-v1', updatedAt: nowIso, lazadaBlockedUntil, empty};
}
export function selectLazadaQueue(rows, items = {}, state = {}, opts = {}) {
 const o = opts || {};
 const now = o.now ?? Date.now();
 const max = Number.isFinite(o.max) ? Math.max(0, Math.floor(o.max)) : DEFAULT_LAZADA_MAX;
 const freshMs = Number.isFinite(o.freshMs) ? o.freshMs : GALLERY_FRESH_MS;
 const emptyTtlMs = Number.isFinite(o.emptyTtlMs) ? o.emptyTtlMs : LAZADA_EMPTY_TTL_MS;
 if (!Array.isArray(rows) || max <= 0 || isLazadaBlocked(state, now)) return [];
 const seen = new Set(), eligible = [];
 for (const r of rows) {
  if (!r || r.platform !== 'Lazada' || !r.id || seen.has(r.id)) continue;
  seen.add(r.id);
  const old = items?.[r.id];
  const oldUrls = Array.isArray(old?.urls) ? old.urls : [];
  const oldFetchedMs = Date.parse(old?.fetched_at || '');
  if (oldUrls.length > 0 && Number.isFinite(oldFetchedMs) && (now - oldFetchedMs) < freshMs) continue;
  if (isLazadaEmptyCached(state, r.id, now, emptyTtlMs)) continue;
  const isBanner = r.imageKind === 'banner' || r.image_kind === 'banner';
  const hasGallery = (Array.isArray(r.gallery) && r.gallery.length >= 2) || oldUrls.length >= 2;
  const rank = isBanner ? (hasGallery ? 1 : 0) : (hasGallery ? 3 : 2);
  eligible.push({r, rank});
 }
 eligible.sort((a, b) => a.rank - b.rank);
 return eligible.slice(0, max).map(x => x.r);
}
async function lazadaGalleries(rows, items, stats, opts = {}) {
 const o = opts || {};
 const {createRequire} = await import('node:module');
 const require = createRequire(import.meta.url);
 let pw = null;
 for (const c of [process.env.PLAYWRIGHT_DIR, 'playwright', 'D:\\Công Việc MMO\\OPC JayT\\JayT-Dự Án Giá Trị Cộng Đồng\\node_modules\\playwright'].filter(Boolean)) { try { pw = require(c); break; } catch { /* next */ } }
 if (!pw) { stats.lazada = 'NO_PLAYWRIGHT'; return {blocked: false, blockedAt: null, emptyIds: [], okIds: [], skipped: true}; }
 const emptyIds = [], okIds = [];
 let blocked = false, blockedAt = null;
 const browser = await pw.chromium.launch({headless: true});
 try {
  const ctx = await browser.newContext({locale: 'vi-VN', userAgent: UA});
  for (const r of rows) {
   let target; try { target = new URL(r.affiliateUrl).searchParams.get('url'); } catch { continue; }
   if (!target) continue;
   stats.checked++;
   stats.lazada_checked++;
   const page = await ctx.newPage();
   try {
    await page.goto(target, {waitUntil: 'domcontentloaded', timeout: 40000});
    await page.waitForTimeout(5000);
    if (isLazadaChallengeUrl(page.url())) { stats.lazadaBlocked = true; stats.err++; blocked = true; blockedAt = Date.now(); break; }
    const thumbs = await page.evaluate(() => [...document.querySelectorAll('.item-gallery__thumbnail img')].map(i => i.currentSrc || i.src));
    const urls = lazadaGallery(thumbs);
    if (urls.length) {
     const built = buildGalleryItem(urls, target, {now: Date.now(), classify: o.classify});
     items[r.id] = built.item;
     stats.unclassified_images += built.unclassified;
     stats.ok++;
     stats.lazada_ok++;
     okIds.push(r.id);
    } else {
     stats.empty++;
     stats.lazada_empty++;
     emptyIds.push(r.id);
    }
   } catch { stats.err++; }
   finally { await page.close().catch(() => {}); }
   await new Promise(x => setTimeout(x, 4000));
  }
 } finally { await browser.close().catch(() => {}); }
 return {blocked, blockedAt, emptyIds, okIds, skipped: false};
}
export function tikiIds(productUrl) {
 const u = new URL(productUrl), m = /-p(\d+)\.html$/.exec(u.pathname);
 return m ? {pid: m[1], spid: u.searchParams.get('spid')} : null;
}

async function main() {
 const bundle = JSON.parse(await readFile(arg('--bundle'), 'utf8'));
 const max = Number(arg('--max', 160));
 const allRows = bundle?.snapshot?.liveDealsMulti || bundle?.liveDealsMulti || [];
 const rows = allRows.filter(r => r && (r.platform === 'Tiki' || r.platform === 'CellphoneS')).slice(0, max);
 let prev = {items: {}}, prevExists = false, prevReadErr = false;
 try {
  const parsedPrev = JSON.parse(await readFile(OUT, 'utf8'));
  if (!parsedPrev || typeof parsedPrev !== 'object' || Array.isArray(parsedPrev) || (parsedPrev.items !== undefined && (!parsedPrev.items || typeof parsedPrev.items !== 'object' || Array.isArray(parsedPrev.items)))) throw new Error('INVALID_PREV_SHAPE');
  prev = parsedPrev;
  prevExists = true;
 } catch (e) { if (e?.code !== 'ENOENT') { prevExists = true; prevReadErr = true; console.error('deal-gallery read prev failed: ' + String(e?.message || e).slice(0, 80)); } }
 if (prevReadErr) process.exit(2);
 const items = {...(prev?.items || {})}, stats = {checked: 0, ok: 0, empty: 0, err: 0, reused: 0, lazada_checked: 0, lazada_ok: 0, lazada_empty: 0, lazada_blocked_until: null, unclassified_images: 0};
 const now = Date.now();
 for (const r of rows) {
  if (stats.tikiBlocked && r.platform === 'Tiki') continue;
  const old = items[r.id];
  if (old && now - Date.parse(old.fetched_at) < 72 * 3600000) { stats.reused++; continue; }
  let target; try { target = new URL(r.affiliateUrl).searchParams.get('url'); } catch { continue; }
  if (!target) continue;
  stats.checked++;
  try {
   let urls = [];
   if (r.platform === 'Tiki') {
    const ids = tikiIds(target); if (!ids) { stats.empty++; continue; }
    const res = await fetch(`https://api.tiki.vn/product-detail/api/v1/products/${ids.pid}${ids.spid ? '?spid=' + ids.spid : ''}`, {headers: {'user-agent': UA, accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
    // Tiki answers an HTML challenge page once it throttles (29/11: after ~60 calls): stop asking Tiki this run, the next run continues (results are kept 72 h).
    if (!/json/i.test(res.headers.get('content-type') || '')) { stats.tikiBlocked = true; stats.err++; continue; }
    const j = res.status === 200 ? await res.json() : null;
    urls = (j?.images || []).map(i => String(i.large_url || i.base_url || '')).filter(u => /^https:\/\/salt\.tikicdn\.com\//.test(u)).map(u => u.replace('/cache/w1200/', '/cache/w750/')).slice(0, 5);
   } else {
    const res = await fetch(target, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
    if (res.status === 200) urls = cellphonesGallery(await res.text(), target);
   }
   if (urls.length) { const built = buildGalleryItem(urls, target, {now: Date.now(), classify: defaultClassifyUrl}); items[r.id] = built.item; stats.unclassified_images += built.unclassified; stats.ok++; } else stats.empty++;
  } catch { stats.err++; }
  await new Promise(x => setTimeout(x, r.platform === 'Tiki' ? 1200 : 400));
 }
 // Lazada (29/11): product page read in Chromium, gallery thumbs -> 720px; polite (4 s per page), stops at the first challenge page.
 let lazadaState = {}, lazadaStateReadErr = false;
 try {
  const parsedLz = JSON.parse(await readFile(LAZADA_STATE, 'utf8'));
  if (!parsedLz || typeof parsedLz !== 'object' || Array.isArray(parsedLz) || (parsedLz.empty !== undefined && (!parsedLz.empty || typeof parsedLz.empty !== 'object' || Array.isArray(parsedLz.empty)))) throw new Error('INVALID_LAZADA_STATE');
  lazadaState = parsedLz;
 } catch (e) { if (e?.code !== 'ENOENT') { lazadaStateReadErr = true; console.error('deal-gallery read lazada state failed: ' + String(e?.message || e).slice(0, 80)); } }
 const rawLzMax = Number(arg('--lazada-max', DEFAULT_LAZADA_MAX));
 const lzMax = Number.isFinite(rawLzMax) ? Math.max(0, Math.floor(rawLzMax)) : DEFAULT_LAZADA_MAX;
 const lzNow = Date.now();
 if (lazadaStateReadErr) {
  stats.lazada = 'STATE_READ_ERR';
 } else if (isLazadaBlocked(lazadaState, lzNow)) {
  stats.lazada_blocked_until = lazadaState.lazadaBlockedUntil;
 } else {
  const lzRows = selectLazadaQueue(allRows, items, lazadaState, {now: lzNow, max: lzMax});
  if (lzRows.length) {
   const lzRes = await lazadaGalleries(lzRows, items, stats, {classify: defaultClassifyUrl});
   if (!lzRes.skipped) {
    const nextLzState = updateLazadaState(lazadaState, {blocked: lzRes.blocked, emptyIds: lzRes.emptyIds, okIds: lzRes.okIds}, lzRes.blockedAt || Date.now());
    stats.lazada_blocked_until = nextLzState.lazadaBlockedUntil;
    await mkdir(dirname(LAZADA_STATE), {recursive: true});
    await writeFile(LAZADA_STATE, JSON.stringify(nextLzState, null, 1) + '\n');
   }
  } else if (lazadaState?.lazadaBlockedUntil) {
   const nextLzState = updateLazadaState(lazadaState, {blocked: false}, lzNow);
   stats.lazada_blocked_until = nextLzState.lazadaBlockedUntil;
   await mkdir(dirname(LAZADA_STATE), {recursive: true});
   await writeFile(LAZADA_STATE, JSON.stringify(nextLzState, null, 1) + '\n');
  }
 }
 if (!prevReadErr && (stats.ok > 0 || !prevExists)) {
  await mkdir(dirname(OUT), {recursive: true});
  await writeFile(OUT, JSON.stringify({schema: 'deal-gallery-v1', generatedAt: new Date().toISOString(), items}, null, 1) + '\n');
 }
 const withThree = Object.values(items).filter(v => Array.isArray(v?.urls) && v.urls.length >= 3).length;
 console.log(`deal-gallery: ${JSON.stringify(stats)} total ${Object.keys(items).length}, >=3 pictures ${withThree}`);
 process.exit(stats.ok + stats.reused ? 0 : 2);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) await main();
