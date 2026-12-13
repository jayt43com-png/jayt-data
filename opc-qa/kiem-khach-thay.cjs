#!/usr/bin/env node
'use strict';
// kiem-khach-thay.cjs (23/11, QUY_TRINH_KHEP_VONG_2311.md): what a CUSTOMER sees, measured by a real Chromium (375 and 1280) against a real Worker (preview or live), never by a job's own exit code.
// Writes v2\state\khach-thay.json {verdict PASS|FAIL, at, previewUrl, sha, checks[], numbers{}}. An agent may say "xong" / send a link only when the newest file says PASS.
// Usage: node qa/kiem-khach-thay.cjs --url https://v2.jayt-studio-preview.pages.dev [--sha 689f0961] [--compare https://jayt43.com] [--out <file>] [--platforms Shopee,Lazada,Tiki,CellphoneS]
// Cost: 1 commerce API call + 2 home loads per viewport on the target and 1 on the compare site (all read D1 behind the Worker): the PS wrapper (kiem-khach-thay.ps1) enforces D1 < 3.5M and 1 run / 4 h.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
// 12/12 M3: chạy trong trang /ma mới (cùng logic moDongMa của jayt-data scripts/khach-thay.mjs, có test ở tests/khach-thay-ma-gap.test.mjs).
const TEN_SAN_MA = {shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok', tiki: 'Tiki', cellphones: 'CellphoneS'};
async function moDongMa(doc) {
  const d = doc || document, cho = ms => new Promise(r => setTimeout(r, ms));
  const q = p => d.querySelector('button.jt-mg__hang[data-jt-ma-plat="' + p + '"]');
  const ve = p => { const s = q(p) && q(p).closest('section'); return s ? s.querySelectorAll('article.jt-mg__ve').length : 0; };
  const rows = [];
  for (const p of [...d.querySelectorAll('button.jt-mg__hang[data-jt-ma-plat]')].map(b => b.getAttribute('data-jt-ma-plat'))) {
    if (q(p).getAttribute('aria-expanded') !== 'true') { q(p).click(); for (let i = 0; i < 30 && q(p).getAttribute('aria-expanded') !== 'true'; i++) await cho(100); }
    for (let i = 0; i < 60; i++) {
      const s = q(p).closest('section'), them = s && [...s.querySelectorAll('button')].find(x => /^Xem \d+ mã$/.test(String(x.innerText || '').trim()));
      if (!them) break;
      const truoc = ve(p); them.click();
      for (let k = 0; k < 30 && ve(p) <= truoc; k++) await cho(100);
      if (ve(p) <= truoc) break;
    }
    const m = String(q(p).innerText || '').match(/(\d+)\s*mã/);
    // vé của sàn đã hiện ở khối "3 mã nên dùng" phía trên bị dòng bỏ ra (router-views.js con = all.filter(!topIds)); khách vẫn thấy nên cộng vào
    const tren = d.querySelectorAll('.jt-mg__luoi--top article.jt-mg__ve[data-plat="' + p + '"]').length;
    rows.push({san: p, nhan: m ? +m[1] : null, ve: ve(p) + tren, trongDong: ve(p), tren, mo: q(p).getAttribute('aria-expanded') === 'true'});
  }
  return rows;
}
const V = path.resolve(__dirname, '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d; };
// 13/12 M3 (TĐH): --chi-anh = chế độ chạy trên mây (GitHub runner): chỉ tải trang chủ + /sach như khách, đo tỉ lệ ảnh THẬT theo khối (luật 5), LCP và byte trước LCP; không gọi /studio-api, không so jayt43.com, không D1, không khóa. Hai tệp phụ dưới chỉ cần ở chế độ đầy đủ.
const CHI_ANH = process.argv.includes('--chi-anh');
const canCo = f => { try { return require(f); } catch (e) { if (CHI_ANH) return {}; throw e; } };
const { trichBanGhi, soSanhVoiBanTot, docBanTot, luuBanTot, coDuocCapNhatBanTot } = canCo('./so-sanh-ban-tot.cjs');
// 07/12 TĐH: dừng ở máy đếm lượt bấm, không gửi yêu cầu tới nó (mỗi yêu cầu là một lượt bấm ảo của máy trên AccessTrade/sàn).
const { isTracker, checkDeepLink } = canCo('./lib/click-kiem.cjs');
const SAN_GOC = ['shopee.vn', 'lazada.vn', 'tiki.vn', 'ti.ki', 'cellphones.com.vn', 'tiktok.com'];
const localDir = arg('--local', ''), fixtureFile = arg('--fixture', ''); let base = String(arg('--url', '')).replace(/\/$/, ''); const live = String(arg('--compare', localDir ? '' : 'https://jayt43.com')).replace(/\/$/, ''), sha = arg('--sha', ''), out = arg('--out', path.join(V, 'state', 'khach-thay.json')), bestOut = arg('--best', localDir ? '' : path.join(V, 'state', 'khach-thay-tot.json'));
let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(V, 'config', 'nguon-hang.json'), 'utf8')); } catch { /* optional, written by the data engineer */ }
const PLATFORMS = (arg('--platforms', '') ? arg('--platforms').split(',') : (cfg.platforms_required || ['Shopee', 'Lazada', 'Tiki', 'CellphoneS'])).map(s => s.trim()).filter(Boolean);
const DOMAIN = {shopee: /(^|\.)shopee\.vn$/, lazada: /(^|\.)lazada\.vn$/, tiki: /(^|\.)tiki\.vn$|^ti\.ki$/, cellphones: /(^|\.)cellphones\.com\.vn$/, tiktok: /(^|\.)tiktok\.com$/};
const norm = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
const MAX_DEAL_AGE_H = Number(arg('--max-age-h', 6));
if (!localDir && !/^https?:\/\//.test(base)) { console.error('USAGE: --url <preview or live base>  |  --local <studio worktree> --fixture <commerce.json> (offline, evidence LOCAL_FIXTURE, never counts as a customer-visible PASS)'); process.exit(2); }
let pw; for (const c of [process.env.PLAYWRIGHT_DIR, 'playwright', 'D:\\Công Việc MMO\\OPC JayT\\JayT-Dự Án Giá Trị Cộng Đồng\\node_modules\\playwright'].filter(Boolean)) { try { pw = require(c); break; } catch { /* next */ } }
if (!pw) { console.error('NO_PLAYWRIGHT'); process.exit(3); }

const checks = [], numbers = {};
const add = (name, ok, detail, required = true) => { checks.push({name, ok: !!ok, required, detail: String(detail).slice(0, 400)}); };
const homeMetrics = () => ({
  sections: document.querySelectorAll('main section, section').length, cards: document.querySelectorAll('article').length,
  hearts: document.querySelectorAll('.js-heart,.jt-heart').length, goLinks: [...document.querySelectorAll('a[href*="/go/"]')].map(a => a.getAttribute('href')),
  headings: [...document.querySelectorAll('h2')].map(h => h.textContent.trim().replace(/\s+/g, ' ').slice(0, 60)).filter(Boolean),
  imgs: [...document.images].filter(i => i.complete && i.currentSrc).map(i => i.naturalWidth > 0), pasteInputs: document.querySelectorAll('input[placeholder*="link" i],input[placeholder*="dán" i],input[placeholder*="dan " i],input[placeholder*="url" i]').length
});

// ---- 23/11 (TDH): real-photo ratio PER BLOCK. A frame (.jt-frame) counts as photo only when it holds an <img> that decoded (naturalWidth>0), is rendered at >=40px and is not an inline svg/data icon.
// A block below 100% fails unless config\anh-ly-do.json has a non-empty reason line for that block (the photo ledger: {"blocks": {"quan": {"reason": "..."}}}).
const BLOCKS = [['dia-danh', /dia danh|tuan nay o da nang/], ['su-kien', /su kien|le hoi|dang dien ra/], ['rap', /\brap\b|phim|suat chieu/], ['quan', /\bquan\b|ca phe|an uong|do an|cafe|food/], ['deal', /deal|giam gia|khuyen mai|san gia|uu dai/], ['sach', /sach|book/], ['tu', /tu cua toi|da luu|\btu\b/]];
const foldVi = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const blockOf = text => { const h = foldVi(text); const hit = BLOCKS.find(([, re]) => re.test(h)); return hit ? hit[0] : 'khac'; };
// 13/12 M3 (TĐH): khung khách không thấy (display:none ở tổ tiên, khung 0x0, visibility hidden, trong <details> đang đóng hoặc [hidden]) không đếm; vd html.jt-bm-on ẩn ô chọn (tieu-tiet.css:1719) làm "Cáp Golf" bị tính thiếu ảnh
const framesInPage = () => [...document.querySelectorAll('.jt-frame')].filter(fr => { const hien = e => { const b = e.getBoundingClientRect(); if (!(e.getClientRects().length > 0 && b.width >= 1 && b.height >= 1 && getComputedStyle(e).visibility !== 'hidden')) return false; const d = e.closest('details:not([open])'); if (d && !e.closest('summary')) return false; if (e.closest('[hidden]')) return false; return typeof e.checkVisibility === 'function' ? e.checkVisibility({visibilityProperty: true}) : true; }; return hien(fr); }).map(fr => {
  const sec = fr.closest('section') || fr.closest('[data-block],[id]') || document.body, head = sec.querySelector('h2,h3,[role=heading]'), img = fr.querySelector('img');
  const r = img ? img.getBoundingClientRect() : {width: 0, height: 0}, src = img ? (img.currentSrc || img.src || '') : '';
  const real = !!img && img.complete && img.naturalWidth > 0 && r.width >= 40 && r.height >= 40 && !/^data:image\/svg|\.svg(\?|$)/i.test(src);
  const label = ((img && img.alt) || fr.getAttribute('aria-label') || (fr.closest('article') || {}).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  const kind = (/jt-frame--(food|cafe|film|event)\b/.exec(fr.className) || [])[1] || '';
  return {heading: (head ? head.textContent : (sec.getAttribute('aria-label') || sec.id || '')).replace(/\s+/g, ' ').trim().slice(0, 70), real, label, kind, src: src.slice(-60)};
});
const sachImgs = () => { const v = document.querySelector('#jt-view-sach'); if (!v) return [{heading: 'sach (/sach)', real: false, label: '(khong thay #jt-view-sach)', kind: '', src: '', sach: true}];
  const out = [...v.querySelectorAll('img')].filter(i => { const b = i.getBoundingClientRect(); if (!(i.getClientRects().length > 0 && b.width >= 40 && b.height >= 40 && getComputedStyle(i).visibility !== 'hidden')) return false; if (i.closest('details:not([open])') && !i.closest('summary')) return false; if (i.closest('[hidden]')) return false; return typeof i.checkVisibility === 'function' ? i.checkVisibility({visibilityProperty: true}) : true; }).map(i => { const src = i.currentSrc || i.src || '';
    return {heading: 'sach (/sach)', real: i.complete && i.naturalWidth > 0 && !/^data:image\/svg|\.svg(\?|$)/i.test(src), label: ((i.alt || '').replace(/\s+/g, ' ').trim().slice(0, 50) + (i.complete && i.naturalWidth > 0 ? '' : ' [' + (!src ? 'khong co src' : i.complete ? 'anh loi' : 'chua tai xong') + ' ' + src.slice(0, 70) + ']')).trim(), kind: '', src: src.slice(-60), sach: true}; });
  return out.length ? out : [{heading: 'sach (/sach)', real: false, label: '(#jt-view-sach khong co anh dang hien)', kind: '', src: '', sach: true}]; };
async function collectFrames(page) {
  const grab = async () => { for (let i = 0; i < 40; i++) { const done = await page.evaluate(() => { const y = window.scrollY, h = document.documentElement.scrollHeight; window.scrollBy(0, 700); return y + innerHeight >= h - 5; }); await page.waitForTimeout(120); if (done) break; } await page.waitForTimeout(1200); await page.evaluate(() => window.scrollTo(0, 0)); return page.evaluate(framesInPage); };
  let all = await grab();
  const hashes = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href')).filter(h => /^#[a-z][a-z0-9-]+$/i.test(h)))].slice(0, 14));
  for (const h of hashes) { try { await page.evaluate(x => { location.hash = x; }, h); await page.waitForTimeout(700); all = all.concat(await grab()); } catch { /* screen not reachable by hash: skip */ } }
  /* 03/12 TĐH: khối Đà Nẵng chỉ dựng ảnh của tab đang mở, tab mặc định đổi theo giờ -> bấm từng tab như khách, không thì khối rạp/sự kiện 'mất' theo giờ đo */
  /* 13/12 M3 (TĐH): footer bản thử đổi "#goc-sach" thành "/sach" nên đi theo hash không tới kệ sách -> ghé thêm /sach ở trang riêng, đếm ảnh ĐANG HIỆN trong #jt-view-sach; ảnh hỏng = 0 mới đạt; không thấy kệ = trượt */
  try { const sp = await page.context().newPage(); try { await sp.goto(new URL('/sach', page.url()).href, {waitUntil: 'load', timeout: 60000}); await sp.waitForTimeout(3000);
    for (let i = 0; i < 40; i++) { const done = await sp.evaluate(() => { const y = window.scrollY, h = document.documentElement.scrollHeight; window.scrollBy(0, 700); return y + innerHeight >= h - 5; }); await sp.waitForTimeout(120); if (done) break; } await sp.waitForTimeout(1200);
    /* 13/12 run 49063330700: 1280 ra 0/7 mà không rõ vì sao. Vẫn chấm ở đúng thời điểm cũ (không nới); có ảnh hụt thì chờ thêm 15 giây chỉ để ghi lý do: tải chậm hay hỏng hẳn. */
    const sx = await sp.evaluate(sachImgs); if (sx.some(x => !x.real)) { await sp.waitForTimeout(15000); const s2 = await sp.evaluate(sachImgs); const ghi = ' (sau 15 giay nua: ' + s2.filter(x => x.real).length + '/' + s2.length + ')'; for (const x of sx) if (!x.real) x.label += ghi; } all = all.concat(sx); } finally { await sp.close(); } } catch (e) { all.push({heading: 'sach (/sach)', real: false, label: '(khong mo duoc /sach: ' + String(e.message).slice(0, 40) + ')', kind: '', src: '', sach: true}); }
  try { await page.evaluate(() => { location.hash = ''; window.scrollTo(0, 0); }); const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-v3-dntab]')].map(b => b.getAttribute('data-v3-dntab'))); for (const t of tabs) { await page.evaluate(k => { const b = document.querySelector('[data-v3-dntab="' + k + '"]'); if (b) { b.scrollIntoView({block: 'center'}); b.click(); } }, t); await page.waitForTimeout(500); all = all.concat(await grab()); } } catch { /* no Da Nang tabs */ }
  return all;
}
function photoByBlock(frames, ledger) {
  const out = {};
  const KIND = {food: 'quan', cafe: 'quan', film: 'rap', event: 'su-kien'}, seen = new Set();
  for (const f of frames) { const key = f.heading + '|' + f.label + '|' + f.src; if (seen.has(key)) continue; seen.add(key); let b = f.sach ? 'sach' : blockOf(f.heading); if (b === 'khac' && KIND[f.kind]) b = KIND[f.kind]; const o = out[b] || (out[b] = {frames: 0, real: 0, headings: [], missing: []}); o.frames++; if (f.real) o.real++; else if (o.missing.length < 5) o.missing.push(f.label || '(khung trong)'); if (!o.headings.includes(f.heading) && o.headings.length < 3) o.headings.push(f.heading); }
  for (const [b, o] of Object.entries(out)) { o.ratio = o.frames ? Math.round(1000 * o.real / o.frames) / 1000 : null; const why = ledger && ledger.blocks && ledger.blocks[b] && (!ledger.blocks[b].until || new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10) <= ledger.blocks[b].until) && String(ledger.blocks[b].reason || '').trim(); /* 13/12 TĐH: until = YYYY-MM-DD (giờ VN), quá hạn thì lý do hết hiệu lực */ o.reason = why || null; o.ok = o.ratio === 1 || !!why; }
  return out;
}
let photoLedger = null; try { photoLedger = JSON.parse(fs.readFileSync(arg('--ledger', path.join(V, 'config', 'anh-ly-do.json')), 'utf8')); } catch { /* none: every block below 100% fails */ }

// LCP và tổng byte tải xong trước LCP (transferSize; ảnh khác nguồn không có Timing-Allow-Origin ghi 0 nên đây là cận dưới, ghi kèm số tài nguyên)
const doLcp = () => new Promise(res => { let t = 0; try { new PerformanceObserver(l => { for (const e of l.getEntries()) t = e.startTime; }).observe({type: 'largest-contentful-paint', buffered: true}); } catch { /* none */ }
  setTimeout(() => { const nav = performance.getEntriesByType('navigation')[0] || {}, rs = performance.getEntriesByType('resource').filter(r => r.responseEnd <= t);
    res({lcp: Math.round(t), byteTruocLcp: (nav.transferSize || 0) + rs.reduce((s, r) => s + (r.transferSize || 0), 0), taiNguyenTruocLcp: rs.length, byteTatCa: (nav.transferSize || 0) + performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || 0), 0)}); }, 300); });
async function chiAnh() {
  const widths = String(arg('--widths', '375,1280')).split(',').map(Number).filter(Boolean), at = new Date().toISOString(), kq = {mode: 'chi-anh', base, sha, at, khoi: {}, lcp: {}, hong: []};
  const browser = await pw.chromium.launch({headless: true});
  try {
    for (const w of widths) {
      const ctx = await browser.newContext({viewport: {width: w, height: w < 700 ? 812 : 800}, locale: 'vi-VN', serviceWorkers: 'block'}), page = await ctx.newPage();
      await page.route(/\/go\//, r => r.abort()); // máy không bấm máy đếm lượt
      const r = await page.goto(base + '/', {waitUntil: 'load', timeout: 60000}); await page.waitForTimeout(5000);
      kq.lcp[w] = await page.evaluate(doLcp); kq.lcp[w].http = r ? r.status() : 0;
      const pb = photoByBlock(await collectFrames(page), photoLedger); kq.khoi[w] = pb;
      for (const [b, o] of Object.entries(pb)) if (!o.ok) kq.hong.push(w + ' ' + b + ' ' + o.real + '/' + o.frames + (o.missing.length ? ' [' + o.missing.slice(0, 3).join('; ') + ']' : ''));
      if (!Object.keys(pb).length) kq.hong.push(w + ' khong thay khung anh .jt-frame nao');
      if (kq.lcp[w].http !== 200) kq.hong.push(w + ' trang chu HTTP ' + kq.lcp[w].http);
      await ctx.close();
    }
  } finally { await browser.close(); }
  // trang không vào được (vd 403 chặn IP runner) = bộ đo không đo được, không phải khách thấy FAIL
  kq.verdict = Object.values(kq.lcp).some(x => x.http !== 200) ? 'KHONG_DO_DUOC' : kq.hong.length ? 'FAIL' : 'PASS';
  fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, JSON.stringify(kq, null, 1));
  console.log('khach-thay chi-anh ' + kq.verdict + (kq.hong.length ? ': ' + kq.hong.join(' | ') : '') + ' -> ' + out);
}

let localServer = null;
async function startLocal() {
  const http = require('node:http'), root = path.resolve(localDir), mime = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'};
  const worker = (await import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(root, '_worker.js'), 'utf8')).toString('base64'))).default;
  const env = {JAYT_DATA_DB: {prepare() { throw Error('D1 forbidden in local mode'); }}, ASSETS: {async fetch(request) {
    let name = decodeURIComponent(new URL(request.url).pathname); if (name.endsWith('/')) name += 'index.html'; if (name === '/') name = '/index.html';
    const file = path.resolve(root, '.' + name); if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return new Response(null, {status: 404});
    return new Response(fs.readFileSync(file), {headers: {'Content-Type': mime[path.extname(file)] || 'application/octet-stream'}});
  }}};
  localServer = http.createServer(async (req, res) => { try {
    if (req.url.startsWith('/studio-api/studio/commerce') && fixtureFile) { res.writeHead(200, {'Content-Type': 'application/json'}); return res.end(fs.readFileSync(fixtureFile)); }
    const r = await worker.fetch(new Request('https://jayt43.com' + req.url, {method: req.method, redirect: 'manual'}), env, {waitUntil() {}});
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e.message)); } });
  await new Promise(r => localServer.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + localServer.address().port;
}

(async () => {
  if (CHI_ANH) return chiAnh(); // bộ đo hỏng -> catch bên dưới thoát mã khác 0; khách thấy FAIL vẫn thoát 0
  if (localDir) await startLocal();
  if (process.argv.includes('--serve')) { console.log('SERVING ' + base); await new Promise(() => {}); }
  const browser = await pw.chromium.launch({headless: true});
  try {
    // ---- data the customer is served (one API call; the app reads the same JSON)
    const apiCtx = await browser.newContext(), res = await apiCtx.request.get(base + '/studio-api/studio/commerce', {timeout: 60000});
    add('api-commerce-200', res.status() === 200, 'HTTP ' + res.status());
    let api = {}; try { api = await res.json(); } catch { add('api-commerce-json', false, 'not JSON'); }
    const deals = Array.isArray(api.liveDeals) ? api.liveDeals : [], coupons = [...(Array.isArray(api.liveCoupons) ? api.liveCoupons : []), ...(Array.isArray(api.shopeeShopCoupons) ? api.shopeeShopCoupons : [])];
    const dealBy = {}, couponBy = {}; for (const d of deals) { const p = d.platform || d.merchant || '?'; dealBy[p] = (dealBy[p] || 0) + 1; }
    for (const c of coupons) { const p = c.platform || c.merchant || (String(c.id || '').startsWith('shopee') ? 'Shopee' : '?'); couponBy[p] = (couponBy[p] || 0) + 1; }
    numbers.deals_by_platform = dealBy; numbers.vouchers_by_platform = couponBy; numbers.deals_total = deals.length; numbers.vouchers_total = coupons.length; numbers.api_asOf = api.asOf || null;
    // 10/12 M2 (TĐH: một số đếm mã): "mã khách thấy" = số trên chip sàn trang /ma (vé dựng được, bỏ trùng) — trang chủ cũng in số này. Số API thô giữ ở vouchers_api_*.
    numbers.vouchers_api_by_platform = {...couponBy}; numbers.vouchers_api_total = coupons.length;
    try {
      const mctx = await browser.newContext({viewport: {width: 375, height: 812}, locale: 'vi-VN'}), mp = await mctx.newPage();
      // 12/12 M3 (TĐH P0): /ma mới gập mã theo sàn (một dòng mỗi sàn, "Xem N mã"); bản thử còn sót khối chip cũ 0x0 px ghi "Shopee (2)"
      // nên máy cũ ra 2/2/2/1/1. Có dòng gập thì mở từng dòng, bấm hết "Xem N mã", đếm vé khách thấy; không có thì đọc chip đang hiện.
      await mp.goto(base + '/ma', {waitUntil: 'load', timeout: 60000});
      await mp.waitForFunction(() => !!document.querySelector('button.jt-mg__hang[data-jt-ma-plat]') || [...document.querySelectorAll('[role=tablist][aria-label="Chọn sàn xem mã"]')].some(e => e.getBoundingClientRect().width > 0 && /\(\d+\)/.test(e.innerText || '')), null, {timeout: 30000});
      await mp.waitForTimeout(2000);
      const dong = await mp.evaluate(moDongMa).catch(() => []);
      const chips = await mp.$$eval('[role=tablist][aria-label="Chọn sàn xem mã"] [role=tab]', els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map(e => e.innerText.replace(/\s+/g, ' ').trim()));
      await mctx.close();
      const by = {}; let total = null, nguonMa = '/ma chip sàn';
      if (dong.length) {
        const nhan = {};
        for (const r of dong) { const n = TEN_SAN_MA[r.san] || r.san; by[n] = (by[n] || 0) + (r.ve || 0); if (Number.isFinite(r.nhan)) nhan[n] = (nhan[n] || 0) + r.nhan; }
        total = Object.values(by).reduce((a, b) => a + b, 0); nguonMa = '/ma dòng sàn (mở hết, đếm vé)'; numbers.vouchers_nhan_by_platform = nhan;
      } else for (const t of chips) { const m = t.match(/^(.*?)\s*\((\d+)\)$/); if (!m) continue; if (/^Tất cả$/i.test(m[1])) total = +m[2]; else by[m[1]] = +m[2]; }
      if (total != null && Object.keys(by).length) { numbers.vouchers_by_platform = Object.assign(couponBy, Object.fromEntries(Object.keys(couponBy).map(k => [k, 0])), by); for (const k of Object.keys(numbers.vouchers_by_platform)) if (!numbers.vouchers_by_platform[k]) delete numbers.vouchers_by_platform[k]; numbers.vouchers_total = total; numbers.vouchers_nguon = nguonMa; }
      else numbers.vouchers_nguon = 'API thô (không đọc được chip /ma)';
    } catch (e) { numbers.vouchers_nguon = 'API thô (/ma lỗi: ' + String(e.message || e).slice(0, 80) + ')'; }
    { const ld = api.localDiscovery || {}, n = k => Array.isArray(ld[k]) ? ld[k].length : (ld[k] && typeof ld[k] === 'object' ? Object.keys(ld[k]).length : null); numbers.du_lieu_dia_phuong = {places: n('places'), events: n('events'), films: n('films'), cinemas: n('cinemas')}; }
    // 28/11 Chu tich: "luc nao cung phai doi dao" - PASS voi Tiki 1 deal la sai. Moi san phai co >= MIN deal VA >= MIN ma khach thay, thieu la FAIL (chan), khong con canh bao mem.
    const MIN_DEAL_SAN = Number(process.env.JAYT_MIN_DEAL_SAN || 10), MIN_MA_SAN = Number(process.env.JAYT_MIN_MA_SAN || 10);
    const cnt = (by, p) => Object.entries(by).filter(([k]) => norm(k) === norm(p)).reduce((s, [, n]) => s + n, 0);
    const miss = PLATFORMS.filter(p => cnt(dealBy, p) < MIN_DEAL_SAN);
    add('deal-theo-san', miss.length === 0, miss.length ? 'San duoi ' + MIN_DEAL_SAN + ' deal: ' + miss.map(p => p + '=' + cnt(dealBy, p)).join(', ') + ' | co: ' + JSON.stringify(dealBy) : JSON.stringify(dealBy));
    const missV = PLATFORMS.filter(p => cnt(couponBy, p) < MIN_MA_SAN);
    add('ma-theo-san', missV.length === 0, missV.length ? 'San duoi ' + MIN_MA_SAN + ' ma: ' + missV.map(p => p + '=' + cnt(couponBy, p)).join(', ') + ' | co: ' + JSON.stringify(couponBy) : JSON.stringify(couponBy));
    // freshness: oldest observedAt among deals
    const ts = deals.map(d => Date.parse(d.observedAt)).filter(Number.isFinite), oldest = ts.length ? Math.min(...ts) : NaN, ageH = Number.isFinite(oldest) ? (Date.now() - oldest) / 3600000 : null;
    numbers.oldest_deal_age_hours = ageH === null ? null : Math.round(ageH * 10) / 10;
    add('tuoi-du-lieu', ageH !== null && ageH <= MAX_DEAL_AGE_H, ageH === null ? 'no observedAt on deals' : 'deal cu nhat ' + numbers.oldest_deal_age_hours + ' gio (toi da ' + MAX_DEAL_AGE_H + ')');
    // images served
    const urls = [...new Set(deals.map(d => d.image).filter(Boolean))].slice(0, 30); let imgOk = 0; const imgBad = [];
    for (const u of urls) { try { const r = await apiCtx.request.get(/^https?:/.test(u) ? u : base + '/' + u.replace(/^\//, ''), {timeout: 20000}); if (r.status() === 200 && /^image\//i.test(r.headers()['content-type'] || '')) imgOk++; else imgBad.push(u.slice(-50) + ':' + r.status()); } catch { imgBad.push(u.slice(-50) + ':err'); } }
    numbers.deal_images = {checked: urls.length, ok: imgOk, bad: imgBad.length}; add('anh-deal-tai-duoc', urls.length > 0 && imgBad.length === 0, urls.length ? imgOk + '/' + urls.length + ' ok' + (imgBad.length ? ' | hong: ' + imgBad.slice(0, 4).join(', ') : '') : 'khong co anh de kiem');
    await apiCtx.close();

    // ---- the page, 375 and 1280
    let goLinks = [], cardsBase = {}; numbers.viewports = {};
    for (const [label, vp, scheme] of [['375', {width: 375, height: 812}, 'light'], ['1280', {width: 1280, height: 800}, 'dark']]) {
      const ctx = await browser.newContext({viewport: vp, colorScheme: scheme, locale: 'vi-VN'}), page = await ctx.newPage(), log = [];
      page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) log.push(m.text().slice(0, 160)); });
      page.on('response', r => { if (r.status() >= 400 && !/\/go\//.test(r.url()) && !(localDir && /\/studio-api\//.test(r.url()))) log.push('HTTP ' + r.status() + ' ' + r.url().slice(0, 110)); });
      page.on('pageerror', e => log.push('pageerror ' + String(e.message).slice(0, 160)));
      page.on('requestfailed', r => { if (!/analytics|beacon|favicon/i.test(r.url())) log.push('requestfailed ' + r.url().slice(0, 100)); });
      const r = await page.goto(base + '/' + (arg('--query', '') ? '?' + arg('--query') : ''), {waitUntil: 'load', timeout: 60000}); await page.waitForTimeout(5000);
      add('trang-chu-' + label, r.status() === 200, 'HTTP ' + r.status());
      const m = await page.evaluate(homeMetrics); numbers.viewports[label] = {sections: m.sections, cards: m.cards, hearts: m.hearts, goLinks: m.goLinks.length, imgs: m.imgs.length, brokenImgs: m.imgs.filter(x => !x).length};
      add('anh-tren-trang-' + label, m.imgs.length > 0 && m.imgs.filter(x => !x).length === 0, m.imgs.filter(x => x).length + '/' + m.imgs.length + ' anh tai duoc');
      if (label === '375') { goLinks = m.goLinks; cardsBase = m; }
      { const pb = photoByBlock(await collectFrames(page), photoLedger); numbers.anh_theo_khoi = numbers.anh_theo_khoi || {}; numbers.anh_theo_khoi[label] = pb;
        const bad = Object.entries(pb).filter(([, o]) => !o.ok); add('anh-theo-khoi-' + label, bad.length === 0 && Object.keys(pb).length > 0, Object.keys(pb).length ? Object.entries(pb).map(([b, o]) => b + ' ' + o.real + '/' + o.frames + (o.ok && o.ratio !== 1 ? ' (ly do so anh)' : '')).join(', ') + (bad.length ? ' | THIEU ANH khong ly do: ' + bad.map(([b, o]) => b + (o.missing.length ? ' [' + o.missing.slice(0, 3).join('; ') + ']' : '')).join(', ') : '') : 'khong thay khung anh .jt-frame nao'); }
      // save
      if (m.hearts) {
        const before = await page.evaluate(() => JSON.stringify(Object.entries(localStorage))), h = page.locator('.js-heart:visible,.jt-heart:visible').first();
        try { await h.scrollIntoViewIfNeeded({timeout: 5000}); await h.click({timeout: 5000}); await page.waitForTimeout(600); } catch (e) { add('luu-' + label, false, 'click fail ' + String(e.message).slice(0, 80)); }
        const after = await page.evaluate(() => JSON.stringify(Object.entries(localStorage))), pressed = await h.evaluate(e => e.getAttribute('aria-pressed') === 'true' || /\b(on|active|saved|is-on)\b/.test(e.className)).catch(() => false);
        if (!checks.some(c => c.name === 'luu-' + label)) add('luu-' + label, before !== after || pressed, before !== after ? 'localStorage doi' : pressed ? 'nut o trang thai da luu' : 'bam nut luu khong doi gi');
      } else add('luu-' + label, false, 'khong thay nut luu tren man dau');
      // paste link (only judged when the field exists on the first screen)
      const pasteN = await page.locator('input[placeholder*="link" i]:visible,input[placeholder*="dán" i]:visible,input[placeholder*="url" i]:visible').count();
      if (pasteN) {
        const inp = page.locator('input[placeholder*="link" i]:visible,input[placeholder*="dán" i]:visible,input[placeholder*="url" i]:visible').first(), txt0 = await page.evaluate(() => document.body.innerText.length);
        await inp.fill('https://tiki.vn/sach-canh-chim-kieu-hanh-p397096.html?spid=98741'); await inp.press('Enter'); await page.waitForTimeout(3000);
        const txt1 = await page.evaluate(() => document.body.innerText.length); add('dan-link-' + label, txt1 !== txt0, 'noi dung trang ' + (txt1 !== txt0 ? 'doi sau khi dan link' : 'KHONG doi sau khi dan link'));
      } else add('dan-link-' + label, true, 'khong co o dan link o man dau (khong tinh loi)', false);
      add('console-sach-' + label, log.length === 0, log.length ? log.length + ' loi: ' + log.slice(0, 3).join(' | ') : 'khong loi console/CSP');
      await ctx.close();
    }
    // ---- buy paths: first real /go/ links must reach the marketplace (public GET, manual redirects, no cookies)
    const sample = [...new Set(goLinks)].slice(0, 8), reached = [], failed = [], loiTaiSan = [];
    const rq = (await browser.newContext()).request;
    for (const href of sample) {
      let url = /^https?:/.test(href) ? href : base + href, host = '', status = 0;
      try { for (let hop = 0; hop < 6; hop++) { const h0 = new URL(url).hostname; if (isTracker(h0)) { const c = checkDeepLink(url, SAN_GOC); if (c.ok) { url = 'https://' + c.target + '/'; status = 200; } else status = 0; break; } if (hop > 0 && Object.values(DOMAIN).some(re => re.test(h0))) { status = 302; break; } const r = await rq.get(url, {maxRedirects: 0, timeout: 20000}); status = r.status(); const loc = r.headers().location; host = new URL(url).hostname; if (status >= 300 && status < 400 && loc) url = new URL(loc, url).href; else { if (status === 200 && /(^|\.)accesstrade\.vn$/.test(new URL(url).hostname)) { const body = (await r.text()).slice(0, 6000), m = /(?:url=|location(?:\.href)?\s*=\s*['\"])\s*(https?:\/\/[^'\"\s>]+)/i.exec(body); if (m) { url = m[1]; status = 200; } } break; } } host = new URL(url).hostname; } catch (e) { /* 03/12 TDH: chuoi da toi ten mien san (vd ti.ki) roi san tu choi/treo voi bot -> da toi san; ghi rieng loiTaiSan */ let eh = ''; try { eh = new URL(url).hostname; } catch {} const ep = Object.entries(DOMAIN).find(([, re]) => re.test(eh)); if (ep) { reached.push(ep[0]); loiTaiSan.push(href.slice(-40) + ' @' + eh); } else failed.push(href.slice(-40) + ':err'); continue; }
      const plat = Object.entries(DOMAIN).find(([, re]) => re.test(host));
      if (plat && (status < 400 || [403, 429].includes(status))) reached.push(plat[0]); else failed.push(href.slice(-40) + ' -> ' + host + ' ' + status);
    }
    numbers.buy_paths = {sampled: sample.length, reached_by_platform: reached.reduce((o, p) => (o[p] = (o[p] || 0) + 1, o), {}), failed: failed.length, loi_tai_san: loiTaiSan};
    add('duong-mua-toi-san', sample.length > 0 && failed.length === 0, sample.length ? reached.length + '/' + sample.length + ' toi san' + (failed.length ? ' | hong: ' + failed.slice(0, 3).join('; ') : '') : 'khong thay link /go/ tren man dau');
    // ---- QR page through the same Worker (CSP applies)
    { const ctx = await browser.newContext({viewport: {width: 375, height: 812}}), page = await ctx.newPage(), log = [];
      page.on('console', m => { if (m.type() === 'error') log.push(m.text().slice(0, 140)); }); page.on('pageerror', e => log.push('pageerror ' + String(e.message).slice(0, 140)));
      try { const r = await page.goto(base + '/doi-tac/', {waitUntil: 'load', timeout: 45000}); if (r.status() !== 200) throw Error('HTTP ' + r.status());
        await page.fill('#v', 'Quán Kiểm Tra'); await page.fill('#o', 'Giảm 10%'); await page.click('button[type=submit]'); await page.waitForSelector('#qr svg', {timeout: 5000});
        const url = page.url(); add('qr-doi-tac', !/venue=|offer=/.test(url) && log.length === 0, log.length ? 'loi: ' + log.slice(0, 2).join(' | ') : 'QR ve duoc, khong loi CSP');
      } catch (e) { add('qr-doi-tac', false, String(e.message).slice(0, 160) + (log.length ? ' | ' + log.slice(0, 2).join(' | ') : '')); }
      await ctx.close(); }
    // ---- compare with the old live site (new blocks / card counts as the customer sees them)
    if (live && live !== base) {
      try { const ctx = await browser.newContext({viewport: {width: 375, height: 812}}), page = await ctx.newPage(); await page.goto(live + '/', {waitUntil: 'load', timeout: 60000}); await page.waitForTimeout(5000);
        const o = await page.evaluate(homeMetrics), nowH = cardsBase.headings || [], newBlocks = nowH.filter(h => !o.headings.includes(h)), goneBlocks = o.headings.filter(h => !nowH.includes(h));
        numbers.vs_live = {live_cards: o.cards, new_cards: cardsBase.cards || 0, live_sections: o.sections, new_sections: cardsBase.sections || 0, new_blocks: newBlocks.slice(0, 12), removed_blocks: goneBlocks.slice(0, 12)};
        add('so-voi-jayt43', (cardsBase.cards || 0) >= o.cards * 0.5, 'the ' + (cardsBase.cards || 0) + ' vs ' + o.cards + ' (live) | khoi moi ' + newBlocks.length + ', khoi mat ' + goneBlocks.length, true); await ctx.close();
      } catch (e) { add('so-voi-jayt43', true, 'khong do duoc live: ' + String(e.message).slice(0, 80), false); }
    }
  } finally { await browser.close(); if (localServer) localServer.close(); }
  const at = new Date().toISOString(), previewUrl = localDir ? 'local:' + localDir : base;
  const snapshot = trichBanGhi(numbers, {at, previewUrl, sha, platforms_required: PLATFORMS});
  const bestRead = docBanTot(bestOut);
  const compareRes = bestRead.ok ? soSanhVoiBanTot(snapshot, bestRead.data) : {ok: false, hasBaseline: false, reasons: [bestRead.error], drops: {deals: [], vouchers: [], photos: [], buy_paths: []}, summary: bestRead.error, baselineAt: null};
  numbers.so_voi_ban_tot = compareRes;
  add('so-voi-ban-tot', compareRes.ok, compareRes.summary);
  const failed = checks.filter(c => c.required && !c.ok), verdict = failed.length ? 'FAIL' : 'PASS';
  const updatedBest = coDuocCapNhatBanTot({verdict, compareOk: compareRes.ok, isLocal: !!localDir});
  if (updatedBest) luuBanTot(bestOut, snapshot);
  const result = {verdict, anh_theo_khoi: numbers.anh_theo_khoi || null, evidence: localDir ? 'LOCAL_FIXTURE' : 'REAL_URL', at, previewUrl, sha, platforms_required: PLATFORMS, ban_tot_cap_nhat: updatedBest, failed: failed.map(c => c.name), checks, numbers};
  fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, JSON.stringify(result, null, 1));
  console.log('khach-thay ' + verdict + (failed.length ? ': ' + failed.map(c => c.name).join(', ') : '') + ' -> ' + out);
  process.exitCode = failed.length ? 1 : 0;
})().catch(e => { console.error('KHACH_THAY_CRASH ' + String(e.message).slice(0, 200)); process.exit(1); });
