// 12/12 M4 (TĐH): flash sale Tiki (/deal-hot) và CellphoneS (khối Flash Sale trang chủ) bằng Chromium chạy ngầm trên runner GitHub.
// Đọc robots.txt trước; mỗi trang cách >= 2 giây; gặp captcha/trang kiểm tra thì dừng sàn đó, đánh dấu BLOCKED. Không đăng nhập.
// Ra tệp JSON {tiki:{...}, cellphones:{...}} cho scripts/flash-multi-job.mjs gộp.
import {createRequire} from 'node:module';
import {writeFileSync, mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {robotsAllows, cpsCard, tikiDeal} from '../lib/flash-browser.mjs';

const require = createRequire((process.env.PW_ROOT || '.') + '/');
const {chromium} = require('playwright');
const OUT = process.argv[2] || 'state/out/flash-browser.json';
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BLOCK_TITLE = /captcha|verify|access denied|just a moment|attention required|kiểm tra/i;

async function robots(origin) { return fetch(origin + '/robots.txt', {headers: {'user-agent': UA}}).then((r) => (r.ok ? r.text() : '')).catch(() => ''); }

async function visit(ctx, origin, path) {
  const page = await ctx.newPage();
  const jsons = [];
  page.on('response', async (res) => {
    try {
      if (!/json/.test(res.headers()['content-type'] || '')) return;
      const body = await res.text(); if (body.length < 300 || body.length > 3e6) return;
      jsons.push({url: res.url(), body});
    } catch {}
  });
  const resp = await page.goto(origin + path, {waitUntil: 'domcontentloaded', timeout: 45000});
  await sleep(3000);
  for (let k = 0; k < 5; k++) { await page.mouse.wheel(0, 1500); await sleep(2000); }
  const title = await page.title();
  const status = resp?.status() ?? 0;
  const blocked = [403, 429].includes(status) || BLOCK_TITLE.test(title);
  return {page, jsons, title, status, blocked};
}

async function cellphones(browser, now) {
  const origin = 'https://cellphones.com.vn', path = '/';
  const rb = await robots(origin);
  if (!robotsAllows(rb, path)) return {status: 'NO_SOURCE', source: origin, reason: 'robots.txt không cho phép'};
  const ctx = await browser.newContext({userAgent: UA, locale: 'vi-VN', viewport: {width: 412, height: 915}});
  try {
    const v = await visit(ctx, origin, path);
    if (v.blocked) return {status: 'BLOCKED', source: origin, reason: `trang kiểm tra/chặn (${v.status} ${v.title.slice(0, 40)})`};
    const cards = await v.page.evaluate(() => [...document.querySelectorAll('[class*="@container/flash-sale"]')].map((el) => {
      let a = el; while (a && !(a.querySelector && a.querySelector('a[href$=".html"]'))) a = a.parentElement;
      const link = a?.querySelector('a[href$=".html"]'); const img = link?.querySelector('img[alt]');
      // Chữ "Flash Sale" trên thẻ là ảnh: đọc cả alt của ảnh theo đúng thứ tự, mỗi mẩu chữ cách nhau một dấu cách.
      const parts = [];
      const w = document.createTreeWalker(a || el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {acceptNode: (n) => (/^(svg|script|style)$/i.test(n.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)});
      while (w.nextNode()) { const n = w.currentNode; if (n.nodeType === 3) { const s = n.nodeValue.trim(); if (s) parts.push(s); } else if (n.nodeName === 'IMG' && n.alt) parts.push(n.alt); }
      return {href: link?.getAttribute('href') || null, name: img?.getAttribute('alt') || link?.textContent?.trim()?.slice(0, 140), image: img?.currentSrc || img?.getAttribute('src') || null, text: parts.join(' ')};
    }));
    const items = [], seen = new Set(), drops = {};
    for (const c of cards) { const r = cpsCard(c, now); if (r.drop) { drops[r.drop] = (drops[r.drop] || 0) + 1; continue; } if (!seen.has(r.item.key)) { seen.add(r.item.key); items.push(r.item); } }
    items.sort((a, b) => b.pct - a.pct);
    return {source: 'cellphones.com.vn khối Flash Sale (trình duyệt chạy ngầm)', items, found: cards.length, drops, reason: items.length ? null : `khối Flash Sale có ${cards.length} thẻ, 0 thẻ đọc được`};
  } finally { await ctx.close(); }
}

async function tiki(browser, now) {
  const origin = 'https://tiki.vn', path = '/deal-hot';
  const rb = await robots(origin);
  if (!robotsAllows(rb, path)) return {status: 'NO_SOURCE', source: origin, reason: 'robots.txt không cho phép /deal-hot'};
  const ctx = await browser.newContext({userAgent: UA, locale: 'vi-VN', viewport: {width: 412, height: 915}});
  try {
    const v = await visit(ctx, origin, path);
    if (v.blocked) return {status: 'BLOCKED', source: origin, reason: `trang kiểm tra/chặn (${v.status} ${v.title.slice(0, 40)})`};
    const items = [], seen = new Set(), drops = {}, apis = new Set();
    // Tìm mọi mảng có món mang giá (id + price/special_price) trong JSON của tiki.vn (cả api.tiki.vn), không đoán tên trường bọc ngoài.
    const findArrays = (o, out = [], d = 0) => {
      if (d > 8 || !o || typeof o !== 'object') return out;
      if (Array.isArray(o)) { if (o.length >= 3 && o.slice(0, 5).every((x) => x && typeof x === 'object' && (x.special_price ?? x.price ?? x.product?.price) != null)) out.push(o); else o.slice(0, 40).forEach((x) => findArrays(x, out, d + 1)); return out; }
      for (const v2 of Object.values(o)) findArrays(v2, out, d + 1);
      return out;
    };
    for (const {url, body} of v.jsons) {
      if (!/tiki\.vn\//.test(url) || /\/api\/v2\/me\b/.test(url)) continue;
      let j; try { j = JSON.parse(body); } catch { continue; }
      for (const arr of findArrays(j)) {
      apis.add(url.split('?')[0]);
      for (const x of arr) { const r = tikiDeal(x, now); if (r.drop) { drops[r.drop] = (drops[r.drop] || 0) + 1; continue; } if (!seen.has(r.item.key)) { seen.add(r.item.key); items.push(r.item); } }
      }
    }
    items.sort((a, b) => b.pct - a.pct);
    const sample = [...new Set(v.jsons.filter((x) => !/\/api\/v2\/me\b/.test(x.url)).map((x) => x.url.split('?')[0].slice(0, 120)))].slice(0, 12);
    return {source: 'tiki.vn/deal-hot (trình duyệt chạy ngầm)', items, apis: [...apis], drops, api_seen: sample, reason: items.length ? null : 'trang Giá sốc không trả món đọc được lúc này'};
  } finally { await ctx.close(); }
}

const now = Date.now();
const browser = await chromium.launch({headless: true});
const out = {at: new Date(now).toISOString()};
out.cellphones = await cellphones(browser, now).catch((e) => ({status: 'ERROR', reason: String(e.message || e).slice(0, 100)}));
await sleep(2000);
out.tiki = await tiki(browser, now).catch((e) => ({status: 'ERROR', reason: String(e.message || e).slice(0, 100)}));
await browser.close();
mkdirSync(dirname(OUT), {recursive: true});
writeFileSync(OUT, JSON.stringify(out));
for (const p of ['cellphones', 'tiki']) { const v = out[p]; console.log('FLASH_BROWSER ' + JSON.stringify({p, status: v.status || 'OK', n: v.items?.length || 0, found: v.found, drops: v.drops, reason: v.reason, apis: v.apis, api_seen: v.api_seen, sample: v.items?.[0]}).slice(0, 2500)); }
