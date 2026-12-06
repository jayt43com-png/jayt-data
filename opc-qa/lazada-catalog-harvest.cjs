#!/usr/bin/env node
'use strict';
// lazada-catalog-harvest.cjs (29/11, TĐH): Lazada deals with REAL prices, refreshed by the machine, no portal login.
// Why: the only Lazada price source was a raw LazAffiliate portal capture done by hand on 23/11 (never refreshed -> 8 Lazada deals on the web);
// the Open API product feed is unusable (cross-border items, page prices in the billions, checked 29/11 with qa\lazada-pdp-harvest.cjs: 0/12).
// Source: lazada.vn's own search listing (/catalog/?ajax=true&q=..), read in a real Chromium after opening the home page: name, price, originalPrice, image, ratingScore, review, location.
// These are the numbers the customer sees on the listing. Discount = (originalPrice - price) / originalPrice, i.e. the platform's declared discount (sale_pct_declared), same as every other platform.
// Keep: seller location Vietnam, product URL www.lazada.vn/products/pdp-i<id>, image on *.slatic.net / filebroker-cdn.lazada.vn, price 20,000..<2,000,000, discount 10..50%, rating >= 4.6, reviews >= 50.
// Output: jayt-data\state\inbox\lazada-affiliate\lazada-portal-offers-<day>-catalog.json (schema the loader reads; verified_at = read time; the loader builds the AccessTrade deep link).
// Polite: <= QUERIES x PAGES requests (default 24 x 1), GAP ms apart, stops at the first non-JSON (captcha) answer. Exit 2 when 0 kept (LUAT_CUNG 3: a source job with 0 rows is an error).
// Usage: node qa/lazada-catalog-harvest.cjs [--pages N] [--gap ms] [--max N]
const fs = require('node:fs'), path = require('node:path');
let pw; for (const c of [process.env.PLAYWRIGHT_DIR, 'playwright', 'D:\\Công Việc MMO\\OPC JayT\\JayT-Dự Án Giá Trị Cộng Đồng\\node_modules\\playwright'].filter(Boolean)) { try { pw = require(c); break; } catch { /* next */ } }
if (!pw) { console.error('NO_PLAYWRIGHT'); process.exit(3); }
const V = path.resolve(__dirname, '..'), INBOX = process.env.OPC_LAZADA_OUT || path.join(V, 'jayt-data', 'state', 'inbox', 'lazada-affiliate');
const argv = process.argv, num = (k, d) => { const i = argv.indexOf(k); return i > 0 ? Number(argv[i + 1]) : d; };
const PAGES = num('--pages', 1), GAP = num('--gap', 2500), MAX = num('--max', 120);
// Everyday buys of the JayT customer (Đà Nẵng, 20–35): personal care, home, desk/tech accessories, snacks/drinks, small kitchen.
const QUERIES = ['khăn giấy', 'nước giặt', 'nước rửa chén', 'dầu gội', 'sữa rửa mặt', 'kem chống nắng', 'kem đánh răng', 'bàn chải điện', 'sữa tắm', 'nước tẩy trang',
  'tai nghe bluetooth', 'sạc dự phòng', 'cáp sạc', 'chuột không dây', 'bàn phím', 'loa bluetooth', 'bình giữ nhiệt', 'nồi chiên không dầu', 'quạt mini', 'đèn bàn',
  'cà phê', 'sữa hạt', 'bánh snack', 'mì ăn liền', 'balo', 'dép'];
// Lazada throttles after ~3 search calls per session (25 s hangs), so each run takes PER_RUN queries, rotating by the hour slot; 6 runs a day cover 18 queries.
// 03/12 Chủ tịch: kệ sách cần sách hot giảm sâu từ cả Lazada. --books: truy vấn sách giới trẻ, bớt 20..50% (trần loader), sao >= 4.5, >= 20 đánh giá; tệp -books.
const BOOKS = argv.includes('--books');
const BOOK_QUERIES = ['sách kỹ năng sống', 'sách tâm lý học', 'tiểu thuyết', 'manga', 'sách kinh tế', 'sách phát triển bản thân', 'light novel', 'sách ielts', 'sách tài chính cá nhân', 'truyện ngôn tình'];
const BOOK_WORD = /(^|[\s[(])(sách|tiểu thuyết|truyện|manga|light novel|tập \d+)/iu, NOT_BOOK = /kệ sách|giá sách|túi|bìa bọc|bọc sách|đèn|kẹp sách|bút|balo|sách vải|máy đọc/iu;
const PER_RUN = num('--per-run', 3), SLOT = argv.includes('--slot') ? num('--slot', 0) : Math.floor(Date.now() / (4 * 3600000));
const QSET = BOOKS ? BOOK_QUERIES : QUERIES;
const RUN_QUERIES = Array.from({length: Math.min(PER_RUN, QSET.length)}, (_, i) => QSET[(SLOT * PER_RUN + i) % QSET.length]);
const IMG_OK =h => /(^|\.)slatic\.net$/.test(h) || h === 'filebroker-cdn.lazada.vn';
const n = v => { const d = String(v ?? '').replace(/[^\d]/g, ''); return d ? Number(d) : NaN; };
(async () => {
  const browser = await pw.chromium.launch({headless: true});
  const ctx = await browser.newContext({locale: 'vi-VN', extraHTTPHeaders: {'accept-language': 'vi-VN,vi;q=0.9'}, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'});
  await ctx.addCookies([{name: 'hng', value: 'VN|vi|VND|704', domain: '.lazada.vn', path: '/'}]);
  const page = await ctx.newPage(); page.setDefaultTimeout(30000);
  setTimeout(() => { stats.blocked = true; stats.blockedAt = 'HARVEST_TIMEOUT_8MIN'; finish(); }, 8 * 60000).unref();
  await page.goto('https://www.lazada.vn/', {waitUntil: 'domcontentloaded', timeout: 45000}).catch(() => null); await page.waitForTimeout(4000);
  const byId = new Map(), stats = {requests: 0, rows: 0, blocked: false, perQuery: {}}, reasons = {};
  const drop = r => { reasons[r] = (reasons[r] || 0) + 1; };
  outer: for (const q of RUN_QUERIES) for (let pg = 1; pg <= PAGES; pg++) {
    const res = await Promise.race([new Promise(r => setTimeout(() => r({ok: false, t: 'QUERY_TIMEOUT_25S'}), 25000)), page.evaluate(async ({q, pg}) => { try { const r = await fetch('/catalog/?ajax=true&q=' + encodeURIComponent(q) + '&page=' + pg, {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(20000)}); const t = await r.text(); try { return {ok: true, j: JSON.parse(t)}; } catch { return {ok: false, s: r.status, t: t.slice(0, 120)}; } } catch (e) { return {ok: false, t: String(e.message)}; } }, {q, pg}).catch(e => ({ok: false, t: String(e.message).slice(0, 80)}))]);
    stats.requests++;
    if (!res.ok) {
      stats.fails = (stats.fails || 0) + 1; process.stdout.write(`${q}:FAIL(${res.t || res.s}) `);
      if (stats.fails >= 3) { stats.blocked = true; stats.blockedAt = q + ' ' + (res.s || '') + ' ' + (res.t || ''); break outer; }
      await page.goto('https://www.lazada.vn/', {waitUntil: 'domcontentloaded', timeout: 30000}).catch(() => null); await page.waitForTimeout(5000); continue;
    }
    const items = res.j?.mods?.listItems || []; stats.rows += items.length; let kept = 0;
    for (const x of items) {
      const id = String(x.itemId || x.nid || '').trim(), price = n(x.price), list = n(x.originalPrice), rating = Number(x.ratingScore), reviews = n(x.review);
      let url, im; try { url = new URL(String(x.itemUrl || '').replace(/^\/\//, 'https://')); im = new URL(String(x.image || '').replace(/^\/\//, 'https://')); } catch { drop('BAD_URL'); continue; }
      if (!/^\d{5,}$/.test(id) || byId.has(id)) { drop('DUP_OR_NO_ID'); continue; }
      if (String(x.location || '') !== 'Vietnam' && !/Việt Nam|Hà Nội|Hồ Chí Minh/i.test(String(x.location || ''))) { drop('NOT_DOMESTIC'); continue; }
      if (url.hostname !== 'www.lazada.vn' || !/^\/products\/[^/]*i\d+/.test(url.pathname) || !IMG_OK(im.hostname)) { drop('HOST'); continue; }
      if (!(price >= (BOOKS ? 15000 : 20000) && price < 2000000) || !(list > price)) { drop('PRICE'); continue; }
      const pct = Math.round(100 * (list - price) / list);
      if (pct < (BOOKS ? 20 : 10) || pct > 50) { drop('PCT'); continue; }
      if (BOOKS ? !(rating >= 4.5) || !(reviews >= 5) : !(rating >= 4.6) || !(reviews >= 50)) { drop('RATING'); continue; }
      const name = String(x.name || '').replace(/\s+/g, ' ').trim(); if (!name) { drop('NO_NAME'); continue; }
      if (BOOKS && (!BOOK_WORD.test(name) || NOT_BOOK.test(name))) { drop('NOT_BOOK'); continue; }
      byId.set(id, {product_id: id, sku_id: x.skuId ? String(x.skuId) : null, name: name.slice(0, 160), name_lang: /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(name) ? 'vi' : 'en',
        price_vnd: price, listing_price_vnd: list, sale_pct_declared: pct, price_kind: 'LISTING_DISPLAYED_PRICE', price_verification: 'LAZADA_SEARCH_LISTING_READ',
        rating: Math.round(rating * 10) / 10, reviews, brand: x.brandName || null, seller: x.sellerName || null, category_id: Array.isArray(x.categories) && x.categories.length ? String(x.categories[x.categories.length - 1]) : null,
        query: q, ...(BOOKS ? {kind: 'book'} : {}), image: im.href, product_url: 'https://www.lazada.vn' + url.pathname, verified_at: new Date().toISOString()});
      kept++;
    }
    stats.perQuery[q] = (stats.perQuery[q] || 0) + kept; process.stdout.write(`${q}:${items.length}/${kept} `);
    await new Promise(r => setTimeout(r, GAP));
  }
  await browser.close().catch(() => {});
  finish();
  function finish() {
  // Most-reviewed first, then cap; a per-query cap keeps the shelf varied (not 30 tissue packs).
  const perQ = {}, offers = [...byId.values()].sort((a, b) => b.reviews - a.reviews).filter(o => (perQ[o.query] = (perQ[o.query] || 0) + 1) <= (BOOKS ? 12 : 8)).slice(0, MAX);
  const now = new Date(), day = now.toISOString().slice(0, 10), out = path.join(INBOX, `lazada-portal-offers-${day}-catalog-${BOOKS ? 'books-' : ''}${String(now.getUTCHours()).padStart(2, '0')}.json`);
  fs.mkdirSync(INBOX, {recursive: true});
  fs.writeFileSync(out, JSON.stringify({schema: 'lazada-portal-offers-v1', platform: 'lazada', observed_at: now.toISOString(), source: 'lazada.vn search listing /catalog/?ajax=true read in Chromium (qa/lazada-catalog-harvest.cjs)',
    price_verification: 'LAZADA_SEARCH_LISTING_READ', count: offers.length, stats, reasons, offers}, null, 1));
  const vi = offers.filter(o => o.name_lang === 'vi').length;
  console.log(`lazada-catalog-harvest: kept ${offers.length} (vi ${vi}) from ${stats.rows} rows, ${stats.requests} requests${stats.blocked ? ' BLOCKED at ' + stats.blockedAt : ''} reasons ${JSON.stringify(reasons)} -> ${out}`);
  process.exit(offers.length ? 0 : 2);
  }
})().catch(e => { console.error('HARVEST_FAILED ' + String(e.message).slice(0, 150)); process.exit(1); });
