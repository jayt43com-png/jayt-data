import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const LAZADA_CATALOG_CLOUD_SCHEMA = 'lazada-deals-v1';
export const LAZADA_CATALOG_QUERIES = [
 'khăn giấy', 'nước giặt', 'nước rửa chén', 'dầu gội', 'sữa rửa mặt', 'kem chống nắng', 'kem đánh răng', 'bàn chải điện', 'sữa tắm', 'nước tẩy trang',
 'tai nghe bluetooth', 'sạc dự phòng', 'cáp sạc', 'chuột không dây', 'bàn phím', 'loa bluetooth', 'bình giữ nhiệt', 'nồi chiên không dầu', 'quạt mini', 'đèn bàn',
 'cà phê', 'sữa hạt', 'bánh snack', 'mì ăn liền', 'balo', 'dép',
 // 10/12 M1: thêm nhóm hàng hay giảm sâu (Lazada >= 300 deal ≥30%)
 'ốp lưng', 'áo thun', 'son môi', 'kính mát', 'đồng hồ', 'túi xách', 'giày thể thao', 'chảo chống dính', 'hộp đựng thực phẩm', 'máy sấy tóc', 'serum', 'nước hoa', 'gối', 'đồ chơi trẻ em',
 // 15/12 S66 (TĐH): đồ ăn vặt và đồ tiêu dùng, hai nhóm khách hỏi mà kệ còn mỏng
 'bánh quy', 'giấy vệ sinh', 'kẹo', 'khăn ướt', 'hạt điều', 'nước xả vải', 'khô gà', 'túi rác', 'trà túi lọc', 'băng vệ sinh', 'ngũ cốc', 'nước lau sàn', 'rong biển', 'xà phòng', 'sô cô la', 'nước súc miệng', 'trái cây sấy', 'dầu xả'
];
export const DEFAULT_MIN_PCT = 30;
export const MAX_DEEP_PCT = 90;
export const CATALOG_OUTPUT = 'state/inbox/lazada/lazada-catalog-cloud.json';

const clean = value => typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
const money = value => {
 if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
 const digits = String(value ?? '').replace(/[^\d]/g, '');
 if (!digits) return null;
 const parsed = Number(digits);
 return Number.isSafeInteger(parsed) ? parsed : null;
};
const validImage = raw => {
 try {
  const url = new URL(String(raw ?? '').replace(/^\/\//, 'https://'));
  return url.protocol === 'https:' && !url.username && !url.password && (url.hostname === 'filebroker-cdn.lazada.vn' || url.hostname === 'slatic.net' || url.hostname.endsWith('.slatic.net')) ? url.href : null;
 } catch { return null; }
};
const validProduct = raw => {
 try {
  const url = new URL(String(raw ?? '').replace(/^\/\//, 'https://'));
  return url.protocol === 'https:' && url.hostname === 'www.lazada.vn' && /^\/products\/[^/]*i\d+/.test(url.pathname) ? url : null;
 } catch { return null; }
};
const domestic = value => value === 'Vietnam' || /Việt Nam|Hà Nội|Hồ Chí Minh/i.test(String(value ?? ''));

export function normalizeCatalogItems(listItems, {
 minPct = DEFAULT_MIN_PCT,
 observedAt = new Date().toISOString(),
 query = '',
 page = 1
} = {}) {
 const records = [], held = {};
 const drop = reason => { held[reason] = (held[reason] ?? 0) + 1; };
 if (!Array.isArray(listItems)) return {records, held: {ITEMS_INVALID: 1}};
 for (const item of listItems) {
  if (!item || typeof item !== 'object') { drop('ITEM_INVALID'); continue; }
  const productId = String(item.itemId ?? item.nid ?? '').trim();
  const price = money(item.price), listPrice = money(item.originalPrice);
  const rating = Number(item.ratingScore), reviews = money(item.review);
  const product = validProduct(item.itemUrl), image = validImage(item.image);
  const name = clean(item.name);
  if (!/^\d{5,}$/.test(productId)) { drop('PRODUCT_ID_INVALID'); continue; }
  if (!domestic(item.location)) { drop('NOT_DOMESTIC'); continue; }
  if (!product || !image) { drop('URL_INVALID'); continue; }
  if (!name) { drop('NAME_MISSING'); continue; }
  if (!Number.isSafeInteger(price) || price < 20000 || price >= 2000000 || !Number.isSafeInteger(listPrice) || listPrice <= price) { drop('PRICE_INVALID'); continue; }
  const exactPct = 100 * (listPrice - price) / listPrice;
  if (exactPct > MAX_DEEP_PCT) { drop('SUSPECT_PRICE'); continue; }
  const pct = Math.round(exactPct);
  if (pct < minPct) { drop('BELOW_MIN_PCT'); continue; }
  if (!Number.isFinite(rating) || rating < 4.6 || !Number.isSafeInteger(reviews) || reviews < 50) { drop('SOCIAL_PROOF_LOW'); continue; }
  const observedIso = new Date(observedAt).toISOString();
  const skuId = item.skuId == null ? null : String(item.skuId).trim() || null;
  const id = skuId ? `lazada:${productId}:${skuId}` : `lazada:${productId}`;
  records.push({
   id, product_id: productId, sku_id: skuId, platform: 'lazada', merchant: 'lazada', domain: 'lazada.vn',
   name: name.slice(0, 160), category: Array.isArray(item.categories) && item.categories.length ? String(item.categories.at(-1)) : null,
   sellerName: clean(item.sellerName) || null, image, currency: 'VND', price_vnd: price,
   observedPrice: price, salePrice: price, sale_price: price, listPrice, original_price: listPrice,
   listing_price_vnd: listPrice, discount_vnd: listPrice - price, discountPct: pct, discount_pct: pct, sale_pct_declared: pct,
   price_kind: 'LISTING_DISPLAYED_PRICE', price_verification: 'LAZADA_SEARCH_LISTING_READ', priceScope: 'LAZADA_PUBLIC_LISTING',
   rating, review_count: reviews, reviews, observedAt: observedIso, observed_at: observedIso, source_updated_at: observedIso,
   priceSource: {provider: 'LAZADA', source_kind: 'LAZADA_PUBLIC_CATALOG', source_url: `https://www.lazada.vn/catalog/?ajax=true&q=${encodeURIComponent(query)}&page=${page}`, observed_at: observedIso, source_updated_at: observedIso},
   product_url: `https://www.lazada.vn${product.pathname}`, aff_link: null, affiliate_url: null,
   affiliateVerification: 'PENDING_EXISTING_LAZADA_WRAPPER', source: 'LAZADA_PUBLIC_CATALOG', fixtureOnly: false
  });
 }
 return {records, held};
}

export function parseCliArgs(argv = []) {
 const opts = {minPct: DEFAULT_MIN_PCT, pages: 2, perRun: 3, gapMs: 1500, maxRuntimeMs: 20 * 60 * 1000, out: CATALOG_OUTPUT, queries: 0};
 const values = {'--min-pct': 'minPct', '--pages': 'pages', '--per-run': 'perRun', '--gap-ms': 'gapMs', '--max-runtime-ms': 'maxRuntimeMs', '--out': 'out', '--queries': 'queries'};
 for (let i = 0; i < argv.length; i++) {
  const key = values[argv[i]];
  if (!key || !argv[i + 1] || argv[i + 1].startsWith('--')) throw Error('LAZADA_CATALOG_ARGUMENT_INVALID');
  const value = argv[++i];
  if (key === 'out') { opts.out = value; continue; }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || (key !== 'minPct' && number === 0) || (key === 'minPct' && (number < 1 || number > MAX_DEEP_PCT))) throw Error('LAZADA_CATALOG_ARGUMENT_INVALID');
  opts[key] = number;
 }
 if (opts.perRun !== 3) throw Error('LAZADA_CATALOG_SESSION_LIMIT_INVALID');
 return opts;
}

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));
const totalFrom = json => {
 const mods = json?.mods ?? {};
 const candidates = [mods.pagination?.totalCount, mods.pagination?.total, mods.mainInfo?.totalResults, mods.listItems?.length];
 return candidates.map(Number).find(value => Number.isSafeInteger(value) && value >= 0) ?? 0;
};

// 10/12 M1: lazada.vn chan khi goi day -> moi luot it truy van (6 luot/ngay so le), cong don mon con <= 24 gio (luat 19g)
// tu ban truoc, va giu phan da doc khi bi chan giua chung thay vi bo ca luot.
export const CARRY_MAX_AGE_MS = 24 * 3600000;
export function mergeCatalogRecords(previous, fresh, now = Date.now()) {
 const byId = new Map();
 for (const r of Array.isArray(previous) ? previous : []) {
  const at = Date.parse(r?.observed_at ?? '');
  if (r?.id && r.fixtureOnly !== true && Number.isFinite(at) && at <= now && now - at <= CARRY_MAX_AGE_MS) byId.set(r.id, r);
 }
 for (const r of Array.isArray(fresh) ? fresh : []) if (r?.id) byId.set(r.id, r);
 return [...byId.values()].sort((a, b) => b.discountPct - a.discountPct || b.review_count - a.review_count);
}
async function readPrevious(file) {
 try { const j = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, '')); return j?.schema === LAZADA_CATALOG_CLOUD_SCHEMA && Array.isArray(j.records) ? j.records : []; } catch { return []; }
}

export async function runCatalogCloudJob({chromium, minPct = DEFAULT_MIN_PCT, pages = 2, gapMs = 1500, maxRuntimeMs = 20 * 60 * 1000, out = CATALOG_OUTPUT, now = Date.now(), sleepImpl = sleep, queries: queriesPerRun = 0} = {}) {
 if (!chromium?.launch) throw Error('PLAYWRIGHT_MISSING');
 const started = Date.now(), observedAt = new Date(now).toISOString();
 const watchdog = setTimeout(() => { process.stderr.write('LZC_WATCHDOG_EXIT\n'); process.exit(4); }, maxRuntimeMs + 120000);
 watchdog.unref?.();
 process.stderr.write('LZC_LAUNCH\n');
 let failStreak = 0;
 const browser = await chromium.launch({headless: true});
 process.stderr.write('LZC_LAUNCHED\n');
 const rowsById = new Map(), queryStats = {}, held = {};
 let blocked = false, captchaSeen = false, requests = 0, rawRows = 0, sessions = 0;
 // 15/12 M1: lượt sau đọc tiếp từ khóa lượt trước dừng. Trước đây xoay theo giờ (mỗi giờ 1 từ khóa) nên hai lượt cách 2 giờ đọc trùng 7/9 từ khóa.
 const offset = await viTriBatDau(resolve(out), now);
 const rotated = [...LAZADA_CATALOG_QUERIES.slice(offset), ...LAZADA_CATALOG_QUERIES.slice(0, offset)];
 const queries = queriesPerRun > 0 ? rotated.slice(0, queriesPerRun) : rotated;
 try {
  for (let offsetQuery = 0; offsetQuery < queries.length && Date.now() - started < maxRuntimeMs; offsetQuery += 3) {
   const context = await browser.newContext({locale: 'vi-VN', extraHTTPHeaders: {'accept-language': 'vi-VN,vi;q=0.9'}});
   sessions++;
   try {
    await context.addCookies([{name: 'hng', value: 'VN|vi|VND|704', domain: '.lazada.vn', path: '/'}]);
    const page = await context.newPage();
    process.stderr.write(`LZC_SESSION offset=${offsetQuery} t=${Date.now() - started}\n`);
    await page.goto('https://www.lazada.vn/', {waitUntil: 'domcontentloaded', timeout: 45000}).catch(error => process.stderr.write(`LZC_GOTO_FAIL ${String(error?.message || error).slice(0, 120)}\n`));
    await page.waitForTimeout(2500);
    for (const query of queries.slice(offsetQuery, offsetQuery + 3)) {
     const stat = queryStats[query] = {pages: 0, total: 0, fetched: 0};
     for (let pageNo = 1; pageNo <= pages && Date.now() - started < maxRuntimeMs; pageNo++) {
      const result = await Promise.race([new Promise(resolveRace => setTimeout(() => resolveRace({ok: false, captcha: false, timeout: true}), 25000)), page.evaluate(async ({q, pageNo}) => {
       try {
        const response = await fetch(`/catalog/?ajax=true&q=${encodeURIComponent(q)}&page=${pageNo}`, {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
        const body = await response.text();
        try { const json = JSON.parse(body); return {ok: response.ok, status: response.status, json, captcha: !Array.isArray(json?.mods?.listItems) && /captcha|robot|verify|punish/i.test(body.slice(0, 2000))}; }
        catch { return {ok: false, status: response.status, captcha: /captcha|robot|verify/i.test(body.slice(0, 2000))}; }
       } catch { return {ok: false, captcha: false}; }
      }, {q: query, pageNo}).catch(() => ({ok: false, captcha: false}))]);
      process.stderr.write(`LZC_QUERY ${query} p=${pageNo} ok=${result.ok} status=${result.status ?? ''} captcha=${result.captcha} timeout=${Boolean(result.timeout)} items=${Array.isArray(result.json?.mods?.listItems) ? result.json.mods.listItems.length : -1}\n`);
      requests++;
      if (result.captcha) captchaSeen = true;
      if (!result.ok || result.captcha) { failStreak++; if (failStreak >= 3) blocked = true; break; }
      failStreak = 0;
      const items = result.json?.mods?.listItems;
      if (!Array.isArray(items)) { blocked = true; break; }
      stat.pages++;
      stat.fetched += items.length;
      stat.total = Math.max(stat.total, totalFrom(result.json), stat.fetched);
      rawRows += items.length;
      const normalized = normalizeCatalogItems(items, {minPct, observedAt, query, page: pageNo});
      for (const [reason, count] of Object.entries(normalized.held)) held[reason] = (held[reason] ?? 0) + count;
      for (const record of normalized.records) {
       const previous = rowsById.get(record.id);
       if (!previous || record.rating * record.review_count > previous.rating * previous.review_count) rowsById.set(record.id, record);
      }
      if (!items.length) break;
      if (gapMs) await sleepImpl(gapMs);
     }
     if (blocked || Date.now() - started >= maxRuntimeMs) break;
    }
   } finally { await context.close().catch(() => {}); }
   if (blocked) break;
  }
 } finally { await browser.close().catch(() => {}); }
 const timedOut = Object.keys(queryStats).length < queries.length;
 const freshRecords = [...rowsById.values()];
 const records = mergeCatalogRecords(await readPrevious(resolve(out)), freshRecords, now);
 const payload = {
  schema: LAZADA_CATALOG_CLOUD_SCHEMA, job: 'lazada-catalog-cloud', platform: 'lazada', domain: 'lazada.vn',
  observed_at: observedAt, source: 'LAZADA_PUBLIC_CATALOG', price_verification: 'LAZADA_SEARCH_LISTING_READ',
  status: blocked ? 'BLOCKED' : timedOut ? 'TIME_LIMIT' : freshRecords.length ? 'OK' : 'ZERO_DEALS', min_pct: minPct, max_suspect_pct: MAX_DEEP_PCT,
  next_query: (offset + Object.keys(queryStats).length) % LAZADA_CATALOG_QUERIES.length, captcha_seen: captchaSeen, pages_fetched: requests, total_fetched: rawRows, fresh_count: freshRecords.length, count: records.length, records, query_stats: queryStats, sessions, held_summary: held
 };
 // Luot moi doc duoc mon (ke ca bi chan giua chung) thi ghi ban cong don; 0 mon moi = loi, giu ban cu.
 const ok = freshRecords.length > 0;
 if (ok) await writeJsonAtomic(resolve(out), payload);
 return {...payload, ok, file: ok ? resolve(out) : null};
}

export async function viTriBatDau(file, now = Date.now()) {
 const n = LAZADA_CATALOG_QUERIES.length;
 try { const v = JSON.parse(await readFile(file, 'utf8')).next_query; if (Number.isInteger(v) && v >= 0 && v < n) return v; } catch {}
 return Math.floor(now / 3600000) % n;
}

async function writeJsonAtomic(file, payload) {
 await mkdir(dirname(file), {recursive: true});
 const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
 await writeFile(temporary, JSON.stringify(payload, null, 1) + '\n', 'utf8');
 await rename(temporary, file);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
 try {
  const opts = parseCliArgs(process.argv.slice(2));
  const {chromium} = await import('playwright');
  let result = await runCatalogCloudJob({...opts, chromium});
  // 11/12 M1 (M3 báo 2/6 lượt đỏ): Lazada không trả lời IP GitHub (timeout, không captcha) thì đợi 90 giây thử lại một lần với trình duyệt mới.
  // Vẫn 0 món mà không có captcha: giữ bản cũ, lượt xanh kèm cảnh báo (::warning), không báo đỏ. Có captcha hoặc lỗi khác vẫn đỏ.
  if (!result.ok && result.status === 'BLOCKED' && !result.captcha_seen) {
   process.stderr.write('LZC_TIMEOUT_RETRY\n');
   await new Promise(r => setTimeout(r, 90000));
   result = await runCatalogCloudJob({...opts, chromium, now: Date.now()});
  }
  const timeoutHeld = !result.ok && result.status === 'BLOCKED' && !result.captcha_seen;
  if (timeoutHeld) process.stdout.write('::warning::LAZADA_TIMEOUT_HELD: Lazada khong tra loi IP GitHub sau 2 lan, giu ban cu\n');
  process.stdout.write(JSON.stringify({job: 'lazada-catalog-cloud', status: timeoutHeld ? 'TIMEOUT_HELD' : result.status, ok: result.ok, min_pct: result.min_pct, requests: result.pages_fetched, sessions: result.sessions, total_fetched: result.total_fetched, count: result.count, query_stats: result.query_stats, held_summary: result.held_summary, out: result.file}) + '\n');
  if (!result.ok && !timeoutHeld) process.exitCode = 2;
 } catch (error) {
  const code = /^[A-Z0-9_]+$/.test(String(error?.message ?? '')) ? error.message : 'LAZADA_CATALOG_CLOUD_FAILED';
  process.stderr.write(`${code}\n`);
  process.exitCode = 1;
 }
}
